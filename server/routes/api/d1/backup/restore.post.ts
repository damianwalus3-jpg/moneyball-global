import { defineHandler } from "nitro";
import { TABLES_IN_ORDER, type TableName } from "../../../../../src/lib/types";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
  type D1Statement,
} from "../../../../../utils/d1-auth";
import { makeD1BackupInsert, normalizeD1BackupRow, predictionRestorePlacement } from "../../../../../utils/d1-backup";

const MAX_ROWS = 50;
const ID_CHUNK = 80;
const USER_COLUMNS = ["id", "email", "password_hash", "password_salt", "created_at", "updated_at", "disabled"] as const;

async function tableColumns(db: D1DatabaseBinding, table: string): Promise<string[]> {
  const result = await db.prepare("PRAGMA table_info(" + table + ")").all<{ name: string }>();
  return (result.results ?? []).map((row) => row.name);
}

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
      "SELECT * FROM " + table + " WHERE owner_id = ? AND id IN (" + placeholders + ")",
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

async function insertRows(
  db: D1DatabaseBinding,
  table: TableName,
  rows: Record<string, unknown>[],
  ownerId: string,
): Promise<number> {
  if (!rows.length) return 0;
  const columns = await tableColumns(db, table);
  if (!columns.includes("id")) throw new Error("Brak kolumny id w tabeli D1: " + table);
  const normalized = rows.map((row) => normalizeD1BackupRow(table, row, ownerId, columns)).filter(
    (row): row is Record<string, unknown> => row !== null,
  );
  if (!normalized.length) return 0;
  return applyBatch(db, normalized.map((row) => makeD1BackupInsert(db, table, row, columns)));
}

async function mirrorArchiveDependencies(
  main: D1DatabaseBinding,
  target: D1DatabaseBinding,
  ownerId: string,
  predictions: Record<string, unknown>[],
): Promise<void> {
  const userRow = await main.prepare(
    "SELECT id,email,password_hash,password_salt,created_at,updated_at,disabled FROM app_users WHERE id = ? LIMIT 1",
  ).bind(ownerId).first<Record<string, unknown>>();
  if (!userRow) throw new Error("Brak konta D1 wymaganego do przywrócenia archiwum prognoz.");

  const userStatement = target.prepare(
    "INSERT OR IGNORE INTO app_users (" + USER_COLUMNS.join(",") + ") VALUES (?,?,?,?,?,?,?)",
  ).bind(
    String(userRow["id"]),
    String(userRow["email"]),
    String(userRow["password_hash"] ?? ""),
    String(userRow["password_salt"] ?? ""),
    String(userRow["created_at"] ?? new Date(0).toISOString()),
    String(userRow["updated_at"] ?? userRow["created_at"] ?? new Date(0).toISOString()),
    Number(userRow["disabled"] ?? 0),
  );
  await applyBatch(target, [userStatement]);

  const matchIds = [...new Set(predictions.map((row) => String(row["match_id"] ?? "")).filter(Boolean))];
  const mainMatches = await selectByIds(main, "matches", ownerId, matchIds);
  const targetMatches = await selectByIds(target, "matches", ownerId, matchIds);
  const matchMap = new Map([...targetMatches, ...mainMatches].map((row) => [String(row["id"]), row]));
  if (matchIds.some((id) => !matchMap.has(id))) {
    throw new Error("Nie można przywrócić prognoz: brakuje meczu nadrzędnego w bazie głównej i shardzie.");
  }

  const scanIds = [...new Set([...matchMap.values()].map((row) => String(row["scan_run_id"] ?? "")).filter(Boolean))];
  const [mainScans, targetScans] = await Promise.all([
    selectByIds(main, "scan_runs", ownerId, scanIds),
    selectByIds(target, "scan_runs", ownerId, scanIds),
  ]);
  const scanMap = new Map([...targetScans, ...mainScans].map((row) => [String(row["id"]), row]));
  if (scanIds.some((id) => !scanMap.has(id))) {
    throw new Error("Nie można przywrócić prognoz: brakuje skanu nadrzędnego w bazie głównej i shardzie.");
  }

  // Mirror the owner and FK dependencies using the live target D1 schema.
  await insertRows(target, "scan_runs", mainScans, ownerId);
  await insertRows(target, "matches", mainMatches, ownerId);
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
    throw new Error("Nie można przywrócić powiązań kuponu/kursu: brakuje prognozy w obu shardach D1.");
  }
  await insertRows(main, "predictions", [...found.values()], ownerId);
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
    const columns = await tableColumns(db, table);
    if (!columns.includes("id") || !columns.includes("owner_id")) {
      return jsonResponse({ ok: false, error: "BACKUP_TARGET_SCHEMA_UNAVAILABLE" }, 503);
    }
    let normalized: Record<string, unknown>[];
    try {
      normalized = (rawRows as Record<string, unknown>[])
        .map((row) => normalizeD1BackupRow(table, row, user.id, columns))
        .filter((row): row is Record<string, unknown> => row !== null);
    } catch (error) {
      return jsonResponse({
        ok: false,
        error: "INVALID_BACKUP_OWNER_OR_ROW",
        message: error instanceof Error ? error.message : "Nieprawidłowy rekord kopii.",
      }, 400);
    }

    const ids = normalized.map((row) => String(row["id"]));
    if (new Set(ids).size !== ids.length) {
      return jsonResponse({ ok: false, error: "DUPLICATE_IDS_IN_BACKUP_CHUNK" }, 400);
    }
    if (!normalized.length) return jsonResponse({ ok: true, table, inserted: 0, skipped: rawRows.length });

    let inserted = 0;
    if (table === "predictions") {
      const referenced = new Set((referencedInput as string[] | undefined) ?? []);
      const placement = predictionRestorePlacement(normalized, referenced);
      inserted += await insertRows(db, "predictions", placement.main, user.id);
      for (const [rows, target] of [
        [placement.predictions_a, predictionsA],
        [placement.predictions_b, predictionsB],
      ] as const) {
        if (!rows.length) continue;
        await mirrorArchiveDependencies(db, target, user.id, rows);
        inserted += await insertRows(target, "predictions", rows, user.id);
      }
    } else {
      if (table === "coupon_legs" || table === "odds_snapshots") {
        await ensureMainPredictions(
          db, predictionsA, predictionsB, user.id,
          normalized.map((row) => String(row["prediction_id"] ?? "")),
        );
      }
      inserted = await insertRows(db, table, normalized, user.id);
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
      error: "BACKUP_RESTORE_FAILED",
      message: error instanceof Error ? error.message : "Przywracanie kopii nie powiodło się.",
    }, 503);
  }
});
