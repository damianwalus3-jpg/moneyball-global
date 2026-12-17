import { defineHandler } from "nitro";
import { COLUMNS } from "../../../../src/lib/schema";
import { TABLES_IN_ORDER, type TableName } from "../../../../src/lib/types";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
  type D1Statement,
} from "../../../../utils/d1-auth";
import { makeD1BackupInsert, normalizeD1BackupRow, predictionRestorePlacement } from "../../../../utils/d1-backup";

const MAX_ROWS = 50;
const ID_CHUNK = 80;

async function selectByIds(
  db: D1DatabaseBinding,
  table: TableName,
  ownerId: string,
  ids: string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; offset < unique.length; offset += ID_CHUNK) {
    const chunk = unique.slice(offset, offset + ID_CHUNK);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const result = await db.prepare(
      "SELECT " + COLUMNS[table].join(",") + " FROM " + table +
      " WHERE owner_id = ? AND id IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<Record<string, unknown>>();
    rows.push(...(result.results ?? []));
  }
  return rows;
}

async function applyBatch(db: D1DatabaseBinding, statements: D1Statement[]): Promise<number> {
  let changes = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const results = await db.batch(statements.slice(offset, offset + 40));
    changes += results.reduce((sum, result) => sum + Number(result.meta?.changes ?? 0), 0);
  }
  return changes;
}

async function mirrorArchiveDependencies(
  main: D1DatabaseBinding,
  target: D1DatabaseBinding,
  ownerId: string,
  predictions: Record<string, unknown>[],
): Promise<void> {
  const matchIds = [...new Set(predictions.map((row) => String(row["match_id"] ?? "")).filter(Boolean))];
  const matches = await selectByIds(main, "matches", ownerId, matchIds);
  const matchMap = new Map(matches.map((row) => [String(row["id"]), row]));
  const missingMatches = matchIds.filter((id) => !matchMap.has(id));
  if (missingMatches.length) throw new Error("Nie można przywrócić prognoz: brakuje meczów nadrzędnych w D1.");

  const scanIds = [...new Set(matches.map((row) => String(row["scan_run_id"] ?? "")).filter(Boolean))];
  const scans = await selectByIds(main, "scan_runs", ownerId, scanIds);
  const scanMap = new Map(scans.map((row) => [String(row["id"]), row]));
  if (scanIds.some((id) => !scanMap.has(id))) {
    throw new Error("Nie można przywrócić prognoz: brakuje powiązanych skanów nadrzędnych w D1.");
  }

  await applyBatch(target, [
    ...scans.map((row) => makeD1BackupInsert(target, "scan_runs", normalizeD1BackupRow("scan_runs", row, ownerId)!)),
    ...matches.map((row) => makeD1BackupInsert(target, "matches", normalizeD1BackupRow("matches", row, ownerId)!)),
  ]);
}

async function ensureMainPredictions(
  main: D1DatabaseBinding,
  a: D1DatabaseBinding,
  b: D1DatabaseBinding,
  ownerId: string,
  predictionIds: string[],
): Promise<void> {
  const ids = [...new Set(predictionIds.filter(Boolean))];
  if (!ids.length) return;
  const existingMain = await selectByIds(main, "predictions", ownerId, ids);
  const known = new Set(existingMain.map((row) => String(row["id"])));
  const missing = ids.filter((id) => !known.has(id));
  if (!missing.length) return;

  const [fromA, fromB] = await Promise.all([
    selectByIds(a, "predictions", ownerId, missing),
    selectByIds(b, "predictions", ownerId, missing),
  ]);
  const found = new Map<string, Record<string, unknown>>();
  for (const row of [...fromA, ...fromB]) found.set(String(row["id"]), row);
  const absent = missing.filter((id) => !found.has(id));
  if (absent.length) {
    throw new Error("Nie można przywrócić powiązań kuponu/kursu: brakuje prognozy w D1.");
  }
  const normalized = [...found.values()].map((row) => normalizeD1BackupRow("predictions", row, ownerId)!);
  await applyBatch(main, normalized.map((row) => makeD1BackupInsert(main, "predictions", row)));
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, predictionsA = env?.PREDICTIONS_A, predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  let payload: unknown;
  try { payload = await request.json(); } catch { payload = null; }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return jsonResponse({ ok: false, error: "INVALID_BACKUP_RESTORE_PAYLOAD" }, 400);
  }
  const input = payload as Record<string, unknown>;
  const rawTable = input["table"];
  const rawRows = input["rows"];
  if (typeof rawTable !== "string" || !(TABLES_IN_ORDER as readonly string[]).includes(rawTable) ||
      !Array.isArray(rawRows) || rawRows.length > MAX_ROWS) {
    return jsonResponse({ ok: false, error: "INVALID_BACKUP_RESTORE_TABLE_OR_CHUNK" }, 400);
  }
  const table = rawTable as TableName;
  if (rawRows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    return jsonResponse({ ok: false, error: "INVALID_BACKUP_RESTORE_ROW" }, 400);
  }

  const referencedInput = input["referenced_prediction_ids"];
  if (referencedInput !== undefined && (!Array.isArray(referencedInput) || referencedInput.length > MAX_ROWS ||
      referencedInput.some((id) => typeof id !== "string" || id.length > 128))) {
    return jsonResponse({ ok: false, error: "INVALID_REFERENCED_PREDICTION_IDS" }, 400);
  }

  try {
    const normalized = (rawRows as Record<string, unknown>[])
      .map((row) => normalizeD1BackupRow(table, row, user.id))
      .filter((row): row is Record<string, unknown> => row !== null);
    const ids = normalized.map((row) => String(row["id"]));
    if (new Set(ids).size !== ids.length) {
      return jsonResponse({ ok: false, error: "DUPLICATE_IDS_IN_BACKUP_CHUNK" }, 400);
    }
    if (!normalized.length) return jsonResponse({ ok: true, table, inserted: 0, skipped: rawRows.length });

    let inserted = 0;
    if (table === "predictions") {
      const referenced = new Set((referencedInput as string[] | undefined) ?? []);
      const placement = predictionRestorePlacement(normalized, referenced);
      inserted += await applyBatch(db, placement.main.map((row) => makeD1BackupInsert(db, "predictions", row)));
      for (const [shard, rows, target] of [
        ["a", placement.predictions_a, predictionsA],
        ["b", placement.predictions_b, predictionsB],
      ] as const) {
        if (!rows.length) continue;
        await mirrorArchiveDependencies(db, target, user.id, rows);
        inserted += await applyBatch(target, rows.map((row) => makeD1BackupInsert(target, "predictions", row)));
      }
    } else {
      if (table === "coupon_legs" || table === "odds_snapshots") {
        await ensureMainPredictions(
          db, predictionsA, predictionsB, user.id,
          normalized.map((row) => String(row["prediction_id"] ?? "")),
        );
      }
      inserted = await applyBatch(db, normalized.map((row) => makeD1BackupInsert(db, table, row)));
    }

    return jsonResponse({
      ok: true,
      table,
      inserted,
      skipped: rawRows.length - inserted,
    });
  } catch (error) {
    console.error("[d1-backup-restore] import failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : "BACKUP_RESTORE_FAILED",
    }, 503);
  }
});
