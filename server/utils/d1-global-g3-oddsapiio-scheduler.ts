import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

interface OddsApiIoImportProgress {
  ok?: boolean;
  status?: string;
  phase?: string;
  targets?: number;
  source_rows_total?: number | null;
  source_rows_processed?: number;
  offset?: number;
  source_rows_matched?: number;
  unique_matches_linked?: number;
  unmatched_rows?: number;
  ambiguous_rows?: number;
  invalid_rows?: number;
  quotes_inserted?: number;
  error?: string;
  message?: string;
}

export type OddsApiIoScheduledImportAction = "initialize" | "step" | null;

const SCHEDULER_STATE_PREFIX = "global_g3_oddsapiio_scheduler_v1:";

export function getGlobalG3OddsApiIoSchedulerStateDataset(ownerId: string): string {
  return SCHEDULER_STATE_PREFIX + ownerId;
}

export function selectGlobalG3OddsApiIoScheduledImportAction(
  _progress: OddsApiIoImportProgress,
): OddsApiIoScheduledImportAction {
  // The only free sample is England Premier League (geographic Europe), which
  // is outside the non-European GLOBAL fixture set.
  return null;
}

async function readProgress(response: Response): Promise<OddsApiIoImportProgress> {
  const value: unknown = await response.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as OddsApiIoImportProgress
    : { ok: false, error: "ODDSAPIIO_G3_INVALID_PROGRESS_RESPONSE" };
}

/** Persist only aggregate, secret-free progress. The import plan remains in its own owner namespace. */
async function saveSchedulerState(
  db: D1DatabaseBinding,
  ownerId: string,
  state: Record<string, unknown>,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const status = String(state["status"] ?? "unknown").slice(0, 40);
  const payload = {
    status,
    action: String(state["action"] ?? "").slice(0, 20) || null,
    phase: String(state["phase"] ?? "").slice(0, 20) || null,
    reason: String(state["reason"] ?? "").slice(0, 120) || null,
    targets: Number(state["targets"] ?? 0),
    source_rows_processed: Number(state["source_rows_processed"] ?? 0),
    source_rows_total: state["source_rows_total"] == null ? null : Number(state["source_rows_total"]),
    source_rows_matched: Number(state["source_rows_matched"] ?? 0),
    unique_matches_linked: Number(state["unique_matches_linked"] ?? 0),
    quotes_inserted: Number(state["quotes_inserted"] ?? 0),
    unmatched_rows: Number(state["unmatched_rows"] ?? 0),
    ambiguous_rows: Number(state["ambiguous_rows"] ?? 0),
    invalid_rows: Number(state["invalid_rows"] ?? 0),
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getGlobalG3OddsApiIoSchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    payload.quotes_inserted,
    payload.targets,
    status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("ODDSAPIIO_G3_SCHEDULER_STATE_SAVE_FAILED");
}

/**
 * Advance one bounded step of the free public historical benchmark import.
 * It requires exactly one enabled owner and the production D1/ODDS bindings.
 * It uses no credentials or provider quota and writes only immutable G3
 * benchmark odds; no live quotes, predictions, coupons or settlements.
 */
export async function runD1ScheduledGlobalG3OddsApiIoStep(
  _env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  return {
    status: "disabled_by_policy",
    reason: "SOURCE_SCOPE_INCOMPATIBLE_EUROPEAN_SAMPLE",
    source_country: "England",
    source_competition: "Premier League",
    global_scope_excludes_europe: true,
    requests: 0,
    d1_writes: 0,
  };
}
