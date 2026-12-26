import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";

const PLAN_PREFIX = "global_g3_oddsapiio_hf_v1:";
const SOURCE_SCOPE_REASON = "ENGLAND_PREMIER_LEAGUE_IS_GEOGRAPHIC_EUROPE";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readPlan(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return null;
  }
}

function publicProgress(plan: Record<string, unknown> | null, status: string) {
  const stats = asRecord(plan?.["stats"]) ?? {};
  const numeric = (key: string) => {
    const value = Number(stats[key] ?? 0);
    return Number.isFinite(value) ? value : 0;
  };
  return {
    key_configured: true,
    source_scope_compatible_with_global: false,
    source_scope_reason: SOURCE_SCOPE_REASON,
    status,
    phase: String(plan?.["phase"] ?? "not_started"),
    targets: Array.isArray(plan?.["targets"]) ? (plan?.["targets"] as unknown[]).length : 0,
    source_rows_total: plan?.["total_rows"] == null ? null : Number(plan["total_rows"]),
    source_rows_processed: numeric("source_rows_seen"),
    offset: Number(plan?.["offset"] ?? 0),
    source_rows_matched: numeric("source_rows_matched"),
    unique_matches_linked: numeric("unique_matches_linked"),
    unmatched_rows: numeric("unmatched_rows"),
    ambiguous_rows: numeric("ambiguous_rows"),
    invalid_rows: numeric("invalid_rows"),
    quotes_inserted: numeric("quotes_inserted"),
    rows_rejected_by_reason: asRecord(stats["rows_rejected_by_reason"]) ?? {},
    updated_at: typeof plan?.["updated_at"] === "string" ? plan["updated_at"] : null,
    provider: "Odds-API.io",
    dataset_version: "1.1.0",
    license: "CC-BY-4.0",
    note: "Źródło wyłączone w GLOBAL: publiczne archiwum zawiera wyłącznie England Premier League (Europa), a GLOBAL wyklucza Europę. Nie uruchamiamy ponownie importu.",
  };
}

/**
 * The public Odds-API.io sample is England Premier League only. GLOBAL target
 * policy explicitly excludes geographic Europe, so this source cannot match a
 * valid GLOBAL target. Keep read-only status for legacy progress, but fail
 * closed for initialize/step so no further pages or D1 writes are spent.
 */
export async function runGlobalG3OddsApiIoHistoryAction(
  db: D1DatabaseBinding,
  _oddsDb: D1DatabaseBinding,
  ownerId: string,
  action: "status" | "initialize" | "step",
): Promise<Response> {
  if (action !== "status") {
    return jsonResponse({
      ok: false,
      error: "ODDSAPIIO_G3_SOURCE_OUTSIDE_GLOBAL_SCOPE",
      source_country: "England",
      source_competition: "Premier League",
      global_scope_excludes_europe: true,
      no_rows_processed: true,
    }, 409);
  }

  try {
    const row = await db.prepare(
      "SELECT last_id,status FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(PLAN_PREFIX + ownerId).first<{ last_id: string | null; status: string }>();
    const plan = readPlan(row?.last_id ?? null);
    return jsonResponse({
      ok: true,
      ...publicProgress(plan, row?.status ?? "not_started"),
    });
  } catch {
    return jsonResponse({ ok: false, error: "ODDSAPIIO_G3_STATUS_READ_FAILED" }, 503);
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const input = await parseJson<{ action?: string }>(request);
  const action = String(input?.action ?? "status");
  if (!["status", "initialize", "step"].includes(action)) {
    return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
  }
  return runGlobalG3OddsApiIoHistoryAction(
    db,
    db,
    user.id,
    action as "status" | "initialize" | "step",
  );
});
