import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { D1_EUROPE_MATCHES_CORE_SELECT, d1MatchesSelectBindings } from "../../../utils/d1-match-page";
import {
  classifyD1ApiFootballCooldownReadError,
  getSafeD1ApiFootballCooldownErrorDetail,
} from "../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";

function dayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Availability fallback for the authenticated EUROPA page.
 *
 * The full matches endpoint also reads three prediction stores, all provider
 * forecast snapshots and verified result joins. If that optional fan-out
 * exhausts the Worker, the client can still display today's indexed fixture
 * list from this deliberately small read-only route. It never writes data,
 * spends provider quota, or fabricates predictions/odds.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  let stage = "session_lookup";
  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const params = new URL(request.url).searchParams;
    const day = params.get("date") ?? dayKey();
    const scope = params.get("scope") ?? "europe";
    if (scope !== "europe" && scope !== "europe_tomorrow") {
      return jsonResponse({ ok: false, error: "MATCHES_CORE_EUROPA_ONLY" }, 400);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
    }

    stage = "indexed_europe_fixtures";
    const matchResult = await withD1PreflightReadRetry(() =>
      db.prepare(D1_EUROPE_MATCHES_CORE_SELECT)
        .bind(...d1MatchesSelectBindings(user.id, day))
        .all<Record<string, unknown>>(),
    );

    const matches = (matchResult.results ?? []).map((row) => ({
      ...row,
      scan_source: null,
      result_home_score: null,
      result_away_score: null,
      result_verified: null,
      result_source: null,
      result_finished_at: null,
    }));

    const source = scope === "europe_tomorrow"
      ? "API-Football Europe Tomorrow + D1 Poisson"
      : "API-Football Europe + D1 Poisson";
    stage = "latest_europe_scan";
    const latestScan = await db.prepare(
      "SELECT id,status,started_at,completed_at,matches_found,notes " +
      "FROM scan_runs WHERE owner_id=? AND scan_date=? AND source=? " +
      "ORDER BY started_at DESC,id DESC LIMIT 1",
    ).bind(user.id, day, source).first<Record<string, unknown>>();

    return jsonResponse({
      ok: true,
      date: day,
      matches,
      predictions: [],
      api_football_forecasts: [],
      latest_scan: latestScan ?? null,
      api_football_configured: Boolean(env.API_FOOTBALL_KEY),
      core_fallback: true,
      note: "MATCHES_CORE_FALLBACK: fixture list loaded without prediction/forecast fan-out.",
    });
  } catch (error) {
    const detail = getSafeD1ApiFootballCooldownErrorDetail(error) || "no_safe_error_detail";
    const code = classifyD1ApiFootballCooldownReadError(error);
    console.error("[d1-matches-core] request failed", { stage, diagnostic_code: code, diagnostic_hint: detail });
    return jsonResponse({
      ok: false,
      error: "MATCHES_CORE_QUERY_FAILED",
      diagnostic_stage: stage,
      diagnostic_code: code,
      diagnostic_hint: detail,
    }, 503);
  }
});
