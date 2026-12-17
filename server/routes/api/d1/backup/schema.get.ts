import { defineHandler } from "nitro";
import { COLUMNS, OWNER_COLUMN } from "../../../../../src/lib/schema";
import { TABLES_IN_ORDER, type TableName } from "../../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin, type D1DatabaseBinding } from "../../../../../utils/d1-auth";

type TableCheck =
  | { table: TableName; status: "ok"; count: number | null }
  | { table: TableName; status: "missing_table"; message: string }
  | { table: TableName; status: "missing_columns"; missing: string[]; count: number | null }
  | { table: TableName; status: "error"; message: string };

type DatabaseCheck = {
  name: string;
  ready: boolean;
  migrations_applied: number;
  migrations_required: number;
  missing_tables: string[];
};

const REQUIRED_MIGRATIONS = [
  "0001_initial.sql",
  "0002_moneyball_tracker_scan_state.sql",
  "0003_d1_auth_rate_limits.sql",
  "0004_preserve_nullable_historical_odds.sql",
  "0005_durable_data_import_state.sql",
  "0006_preserve_project_work_log.sql",
  "0007_transactional_coupon_writes.sql",
  "0008_d1_automatic_results_sync.sql",
  "0009_highlightly_independent_results.sql",
] as const;

async function inspectDatabase(
  db: D1DatabaseBinding | undefined,
  name: string,
  requiredTables: readonly string[],
): Promise<DatabaseCheck> {
  if (!db) return { name, ready: false, migrations_applied: 0, migrations_required: REQUIRED_MIGRATIONS.length, missing_tables: ["binding"] };
  const [migrations, tables] = await Promise.all([
    db.prepare(
      "SELECT COUNT(*) AS count FROM d1_migrations WHERE name IN (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(...REQUIRED_MIGRATIONS).first<{ count: number }>(),
    db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (" + requiredTables.map(() => "?").join(",") + ")",
    ).bind(...requiredTables).all<{ name: string }>(),
  ]);
  const present = new Set((tables.results ?? []).map((row) => row.name));
  const missing = requiredTables.filter((table) => !present.has(table));
  const applied = Number(migrations?.count ?? 0);
  return {
    name,
    ready: applied === REQUIRED_MIGRATIONS.length && missing.length === 0,
    migrations_applied: applied,
    migrations_required: REQUIRED_MIGRATIONS.length,
    missing_tables: missing,
  };
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  if (!env?.DB || !env.PREDICTIONS_A || !env.PREDICTIONS_B || !env.ODDS) {
    return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  }
  const user = await getSessionUser(env.DB, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const tables: TableCheck[] = [];
  const warnings = [
    "Diagnostyka używa zalogowanej sesji D1; nie wykonuje testu anonimowego.",
    "Liczba prognoz sumuje wiersze z trzech baz i może zawierać kopie tych samych identyfikatorów.",
  ];

  try {
    const databases = await Promise.all([
      inspectDatabase(env.DB, "main", ["app_users", "app_sessions", ...TABLES_IN_ORDER, "moneyball_import_state", "moneyball_tracker_source_audit"]),
      inspectDatabase(env.PREDICTIONS_A, "predictions_a", ["app_users", "app_sessions", "scan_runs", "matches", "predictions", "moneyball_import_state"]),
      inspectDatabase(env.PREDICTIONS_B, "predictions_b", ["app_users", "app_sessions", "scan_runs", "matches", "predictions", "moneyball_import_state"]),
      inspectDatabase(env.ODDS, "odds", ["app_users", "matches", "provider_odds", "moneyball_import_state"]),
    ]);

    for (const table of TABLES_IN_ORDER) {
      const stores = table === "predictions" ? [env.DB, env.PREDICTIONS_A, env.PREDICTIONS_B] : [env.DB];
      const inspections = await Promise.all(stores.map(async (store) => {
        const exists = await store.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        ).bind(table).first<{ name: string }>();
        if (!exists) return { exists: false, missing: [...COLUMNS[table]], count: null as number | null };
        const info = await store.prepare("PRAGMA table_info(" + table + ")").all<{ name: string }>();
        const available = new Set((info.results ?? []).map((column) => column.name));
        const missing = COLUMNS[table].filter((column) => !available.has(column));
        const predicate = table === "moneyball_tracker_categories"
          ? "(owner_id IS NULL OR owner_id = ?)"
          : OWNER_COLUMN + " = ?";
        const count = await store.prepare(
          "SELECT COUNT(*) AS count FROM " + table + " WHERE " + predicate,
        ).bind(user.id).first<{ count: number }>();
        return { exists: true, missing, count: Number(count?.count ?? 0) };
      }));
      if (inspections.some((item) => !item.exists)) {
        tables.push({ table, status: "missing_table", message: table + " nie istnieje w co najmniej jednej wymaganej bazie D1." });
        continue;
      }
      const missing = [...new Set(inspections.flatMap((item) => item.missing))];
      const count = inspections.reduce((sum, item) => sum + Number(item.count ?? 0), 0);
      if (missing.length) tables.push({ table, status: "missing_columns", missing, count });
      else tables.push({ table, status: "ok", count });
    }

    return jsonResponse({
      ok: databases.every((database) => database.ready) && tables.every((table) => table.status === "ok"),
      report: {
        checkedAt: new Date().toISOString(),
        ownerColumn: OWNER_COLUMN,
        tables,
        databases,
        warnings,
        anonymousAccess: "blocked",
        backend: "Cloudflare D1 · main + 2 prediction shards + odds",
      },
    });
  } catch (error) {
    console.error("[d1-backup-schema] check failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "D1_SCHEMA_CHECK_FAILED" }, 503);
  }
});
