import { TABLES_IN_ORDER } from "../../src/lib/types";

const ALLOWED_TABLES = new Set<string>(TABLES_IN_ORDER);

export interface D1TableExportQuery {
  sql: string;
  bindings: [ownerId: string, cursor: string, sourceLimit: number];
  sourceLimit: number;
}

/**
 * Build a parameterized owner-scoped export page query.
 * Table names must come from the closed D1 allowlist; row values remain
 * bound parameters and can never be interpolated into SQL.
 */
export function buildD1TableExportQuery(
  table: string,
  ownerId: string,
  cursor: string,
  requestedLimit: number,
): D1TableExportQuery {
  if (!ALLOWED_TABLES.has(table)) throw new Error("INVALID_TABLE");
  if (!ownerId.trim()) throw new Error("OWNER_REQUIRED");
  if (cursor.length > 128 || cursor.includes("\u0000")) throw new Error("INVALID_CURSOR");
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 500) {
    throw new Error("INVALID_PAGE_LIMIT");
  }

  const sourceLimit = table === "predictions" ? requestedLimit * 3 + 1 : requestedLimit + 1;
  return {
    sql: "SELECT * FROM " + table + " WHERE owner_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
    bindings: [ownerId, cursor, sourceLimit],
    sourceLimit,
  };
}
