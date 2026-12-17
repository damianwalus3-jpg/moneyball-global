import { defineHandler } from "nitro";
import { TABLES_IN_ORDER, type TableName } from "../../../../src/lib/types";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
  type D1Statement,
} from "../../../utils/d1-auth";
import { predictionShardForUuid } from "../../../utils/d1-shards";
import { partitionD1PredictionRows, toD1ImportValue } from "../../../utils/d1-table-data";

const ALLOWED = new Set<string>(TABLES_IN_ORDER);
const MAX_ROWS = 50;
const MAX_CELL_TEXT = 250_000;
const ID_CHUNK = 80;
const USER_COLUMNS = ["id", "email", "password_hash", "password_salt", "created_at", "updated_at", "disabled"] as const;

async function liveColumns(db: D1DatabaseBinding, table: string): Promise<string[]> {
  const result = await db.prepare("PRAGMA table_info(" + table + ")").all<{ name: string }>();
  return (result.results ?? []).map((column) => column.name);
}

async function selectRowsByIds(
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

async function selectReferencedPredictionIds(
  db: D1DatabaseBinding,
  ownerId: string,
  table: "coupon_legs" | "odds_snapshots",
  predictionIds: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  const unique = [...new Set(predictionIds.filter(Boolean))];
  for (let offset = 0; offset < unique.length; offset += ID_CHUNK) {
    const chunk = unique.slice(offset, offset + ID_CHUNK);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const rows = await db.prepare(
      "SELECT DISTINCT prediction_id FROM " + table +
      " WHERE owner_id = ? AND prediction_id IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<{ prediction_id: string | null }>();
    for (const row of rows.results ?? []) if (row.prediction_id) found.add(row.prediction_id);
  }
  return found;
}

function normalizeRow(
  table: TableName,
  row: Record<string, unknown>,
  ownerId: string,
  columns: readonly string[],
): Record<string, unknown> | null {
  const id = row["id"];
  if (typeof id !== "string" || !id.trim() || id.length > 128) {
    throw new Error("IMPORT_ROW_ID_REQUIRED");
  }
  if (table === "moneyball_tracker_categories" &&
      (row["is_system"] === true || Number(row["is_system"] ?? 0) === 1 || row["owner_id"] === null)) {
    return null;
  }
  if (row["owner_id"] !== undefined && String(row["owner_id"]) !== ownerId) {
    throw new Error("IMPORT_ROW_WRONG_OWNER");
  }
  const available = new Set(columns);
  if (!available.has("id") || !available.has("owner_id")) throw new Error("D1_TARGET_SCHEMA_UNAVAILABLE");

  const normalized: Record<string, unknown> = {};
  for (const column of columns) {
    if (column === "owner_id") {
      normalized[column] = ownerId;
    } else if (Object.prototype.hasOwnProperty.call(row, column)) {
      normalized[column] = row[column];
    }
  }
  return normalized;
}

async function applyBatch(db: D1DatabaseBinding, statements: D1Statement[]): Promise<number> {
  let changes = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const result = await db.batch(statements.slice(offset, offset + 40));
    if (result.some((item) => !item.success)) throw new Error("D1 rejected one or more imported records.");
    changes += result.reduce((sum, item) => sum + Number(item.meta?.changes ?? 0), 0);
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
  const columns = await liveColumns(db, table);
  const normalized = rows.map((row) => normalizeRow(table, row, ownerId, columns)).filter(
    (row): row is Record<string, unknown> => row !== null,
  );
  const statements = normalized.map((row) => {
    const presentColumns = columns.filter((column) => Object.prototype.hasOwnProperty.call(row, column));
    const sql = "INSERT OR IGNORE INTO " + table + " (" + presentColumns.join(",") + ") VALUES (" +
      presentColumns.map(() => "?").join(",") + ")";
    const values = presentColumns.map((column) => toD1ImportValue(column, row[column]));
    return db.prepare(sql).bind(...values);
  });
  return applyBatch(db, statements);
}

async function ensureUserOnShard(
  main: D1DatabaseBinding,
  target: D1DatabaseBinding,
  ownerId: string,
): Promise<void> {
  const user = await main.prepare(
    "SELECT " + USER_COLUMNS.join(",") + " FROM app_users WHERE id = ? LIMIT 1",
  ).bind(ownerId).first<Record<string, unknown>>();
  if (!user) throw new Error("OWNER_NOT_FOUND_IN_MAIN_DATABASE");
  const values = USER_COLUMNS.map((column) => toD1ImportValue(column, user[column]));
  const statement = target.prepare(
    "INSERT OR IGNORE INTO app_users (" + USER_COLUMNS.join(",") + ") VALUES (" +
      USER_COLUMNS.map(() => "?").join(",") + ")",
  ).bind(...values);
  await applyBatch(target, [statement]);
}

/** Shards retain their own FK-safe owner, scan_run and match copies. */
async function mirrorArchiveDependencies(
  main: D1DatabaseBinding,
  target: D1DatabaseBinding,
  ownerId: string,
  predictions: Record<string, unknown>[],
): Promise<void> {
  await ensureUserOnShard(main, target, ownerId);
  const matchIds = [...new Set(predictions.map((row) => String(row["match_id"] ?? "")).filter(Boolean))];
  const matches = await selectRowsByIds(main, "matches", ownerId, matchIds);
  const foundMatches = new Set(matches.map((row) => String(row["id"])));
  if (matchIds.some((id) => !foundMatches.has(id))) {
    throw new Error("PREDICTION_MATCH_DEPENDENCY_MISSING");
  }
  const scanIds = [...new Set([
    ...predictions.map((row) => String(row["scan_run_id"] ?? "")),
    ...matches.map((row) => String(row["scan_run_id"] ?? "")),
  ].filter(Boolean))];
  const scans = await selectRowsByIds(main, "scan_runs", ownerId, scanIds);
  const foundScans = new Set(scans.map((row) => String(row["id"])));
  if (scanIds.some((id) => !foundScans.has(id))) {
    throw new Error("PREDICTION_SCAN_RUN_DEPENDENCY_MISSING");
  }
  await insertRows(target, "scan_runs", scans, ownerId);
  await insertRows(target, "matches", matches, ownerId);
}

async function ensureMainPredictions(
  main: D1DatabaseBinding,
  predictionsA: D1DatabaseBinding,
  predictionsB: D1DatabaseBinding,
  ownerId: string,
  ids: string[],
): Promise<number> {
  const unique = [...new Set(ids.filter(Boolean))];
  const currentMain = await selectRowsByIds(main, "predictions", ownerId, unique);
  const mainIds = new Set(currentMain.map((row) => String(row["id"])));
  const missing = unique.filter((id) => !mainIds.has(id));
  if (!missing.length) return 0;

  const [rowsA, rowsB] = await Promise.all([
    selectRowsByIds(predictionsA, "predictions", ownerId, missing),
    selectRowsByIds(predictionsB, "predictions", ownerId, missing),
  ]);
  const found = new Map<string, Record<string, unknown>>();
  for (const row of [...rowsA, ...rowsB]) found.set(String(row["id"]), row);
  const absent = missing.filter((id) => !found.has(id));
  if (absent.length) throw new Error("LINKED_PREDICTION_NOT_FOUND_IN_ANY_STORE");
  return insertRows(main, "predictions", [...found.values()], ownerId);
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

  const body = await parseJson<Record<string, unknown>>(request);
  const tableValue = typeof body?.["table"] === "string" ? body["table"] : "";
  const rowsValue = body?.["rows"];
  if (!ALLOWED.has(tableValue) || !Array.isArray(rowsValue) || rowsValue.length > MAX_ROWS) {
    return jsonResponse({ ok: false, error: "INVALID_TABLE_IMPORT_BODY" }, 400);
  }
  if (rowsValue.length === 0) return jsonResponse({ ok: true, inserted: 0, skipped: 0 });
  const table = tableValue as TableName;
  if (rowsValue.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    return jsonResponse({ ok: false, error: "INVALID_IMPORT_ROW" }, 400);
  }

  const referencedInput = body?.["referenced_prediction_ids"];
  if (referencedInput !== undefined && (!Array.isArray(referencedInput) || referencedInput.length > 500 ||
      referencedInput.some((id) => typeof id !== "string" || id.length > 128))) {
    return jsonResponse({ ok: false, error: "INVALID_REFERENCED_PREDICTION_IDS" }, 400);
  }

  try {
    const rows = rowsValue as Record<string, unknown>[];
    const ids = new Set<string>();
    const validRows: Record<string, unknown>[] = [];
    const columns = await liveColumns(db, table);
    for (const [index, raw] of rows.entries()) {
      const id = raw["id"];
      if (typeof id !== "string" || !id.trim() || id.length > 128) {
        return jsonResponse({ ok: false, error: "IMPORT_ROW_ID_REQUIRED", row: index + 1 }, 400);
      }
      if (ids.has(id)) return jsonResponse({ ok: false, error: "DUPLICATE_IMPORT_ROW_ID", row: index + 1 }, 400);
      ids.add(id);
      for (const value of Object.values(raw)) {
        if (typeof value === "string" && value.length > MAX_CELL_TEXT) {
          return jsonResponse({ ok: false, error: "IMPORT_CELL_TOO_LARGE", row: index + 1 }, 413);
        }
      }
      const normalized = normalizeRow(table, raw, user.id, columns);
      if (normalized) validRows.push(normalized);
    }
    if (!validRows.length) return jsonResponse({ ok: true, inserted: 0, skipped: rows.length });

    let inserted = 0;
    let linkedPredictionsMirrored = 0;
    if (table === "predictions") {
      const predictionIds = validRows.map((row) => String(row["id"]));
      const [couponRefs, oddsRefs, idsInMain, idsInA, idsInB] = await Promise.all([
        selectReferencedPredictionIds(db, user.id, "coupon_legs", predictionIds),
        selectReferencedPredictionIds(db, user.id, "odds_snapshots", predictionIds),
        selectRowsByIds(db, "predictions", user.id, predictionIds),
        selectRowsByIds(predictionsA, "predictions", user.id, predictionIds),
        selectRowsByIds(predictionsB, "predictions", user.id, predictionIds),
      ]);
      const referenced = new Set<string>([
        ...((referencedInput as string[] | undefined) ?? []),
        ...couponRefs,
        ...oddsRefs,
      ]);
      const placement = partitionD1PredictionRows(validRows, referenced);
      const existingIds = new Set([
        ...idsInMain.map((row) => String(row["id"])),
        ...idsInA.map((row) => String(row["id"])),
        ...idsInB.map((row) => String(row["id"])),
      ]);

      // Linked predictions are copied to main for coupon/odds foreign keys even
      // when an archive copy already exists in one of the prediction shards.
      inserted += await insertRows(db, "predictions", placement.main, user.id);
      for (const [shard, target] of [
        ["predictions_a", predictionsA],
        ["predictions_b", predictionsB],
      ] as const) {
        const archiveRows = placement[shard].filter((row) => !existingIds.has(String(row["id"])));
        if (!archiveRows.length) continue;
        await mirrorArchiveDependencies(db, target, user.id, archiveRows);
        inserted += await insertRows(target, "predictions", archiveRows, user.id);
      }
    } else {
      if (table === "coupon_legs" || table === "odds_snapshots") {
        linkedPredictionsMirrored = await ensureMainPredictions(
          db,
          predictionsA,
          predictionsB,
          user.id,
          validRows.map((row) => String(row["prediction_id"] ?? "")),
        );
      }
      inserted = await insertRows(db, table, validRows, user.id);
    }

    return jsonResponse({
      ok: true,
      inserted,
      skipped: rows.length - inserted,
      ...(linkedPredictionsMirrored ? { linked_predictions_mirrored: linkedPredictionsMirrored } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[d1-table-import] failed", table, message);
    const status = message === "IMPORT_ROW_WRONG_OWNER" ? 400 : 409;
    const errorCode = message === "IMPORT_ROW_WRONG_OWNER" ? "IMPORT_ROW_WRONG_OWNER" : "TABLE_IMPORT_CONSTRAINT_FAILED";
    return jsonResponse({ ok: false, error: errorCode, message }, status);
  }
});
