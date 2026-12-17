import { fetchD1SchemaReport } from "./d1-api";
import type { TableName } from "./types";

export type TableCheck =
  | { table: TableName; status: "ok"; count: number | null }
  | { table: TableName; status: "missing_table"; message: string }
  | { table: TableName; status: "missing_columns"; missing: string[]; count: number | null }
  | { table: TableName; status: "error"; message: string };

export interface SchemaReport {
  checkedAt: string;
  ownerColumn: "owner_id";
  tables: TableCheck[];
  warnings: string[];
  anonymousAccess: "blocked" | "no_rows" | "exposed" | "unknown";
  backend?: string;
}

/** Read-only diagnostics against the authenticated D1 owner dataset and its shards. */
export async function runSchemaCheck(): Promise<SchemaReport> {
  return await fetchD1SchemaReport();
}
