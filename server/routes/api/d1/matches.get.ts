import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { D1_EUROPE_MATCHES_SELECT, D1_MATCHES_SELECT, d1MatchesSelectBindings, filterD1MatchRowsForScope, latestD1MatchPredictions } from "../../../utils/d1-match-page";
import { classifyD1ApiFootballCooldownReadError, getSafeD1ApiFootballCooldownErrorDetail } from "../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";

function dayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function coverage(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  // Keep the stage name safe to return to the authenticated client. The
  // underlying exception is written only to Worker logs, never to the response.
  let diagnosticStage = "session_lookup";

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const day = new URL(request.url).searchParams.get("date") ?? dayKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
    }

    const rawScope = new URL(request.url).searchParams.get("scope");
    const requestedScope = rawScope === "europe" || rawScope === "europe_tomorrow" || rawScope === "global"
      ? rawScope
      : null;

    diagnosticStage = "matches_query";
    const matchSelect = requestedScope === "europe" || requestedScope === "europe_tomorrow"
      ? D1_EUROPE_MATCHES_SELECT
      : D1_MATCHES_SELECT;
    const matchResult = await withD1PreflightReadRetry(() =>
      db.prepare(matchSelect)
        .bind(...d1MatchesSelectBindings(user.id, day))
        .all<Record<string, unknown>>(),
    );

    // Scope the fixture IDs before querying prediction shards and provider
    // history. The old route fanned out up to 5,000 worldwide fixtures into
    // three prediction stores, even when the EUROPA page displayed only
    // European/UEFA fixtures. That unnecessary fan-out could terminate this
    // Worker before React could render the Matches screen.
    const matches = filterD1MatchRowsForScope(matchResult.results ?? [], requestedScope);
    const ids = matches.map((match) => String(match["id"]));
    const predictionRows: Record<string, unknown>[] = [];

    const predictionStores = [
      { name: "main", binding: db },
      ...(env.PREDICTIONS_A ? [{ name: "predictions_a", binding: env.PREDICTIONS_A }] : []),
      ...(env.PREDICTIONS_B ? [{ name: "predictions_b", binding: env.PREDICTIONS_B }] : []),
    ];

    for (const store of predictionStores) {
      diagnosticStage = "predictions_" + store.name;
      for (let offset = 0; offset < ids.length; offset += 80) {
        const chunk = ids.slice(offset, offset + 80);
        if (!chunk.length) continue;
        const placeholders = chunk.map(() => "?").join(",");
        const result = await store.binding
          .prepare(
            "SELECT id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,data_source,data_coverage,rejection_reason,decision_status " +
            "FROM (" +
              "SELECT id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,data_source,data_coverage,rejection_reason,decision_status," +
              "ROW_NUMBER() OVER (PARTITION BY match_id,market,selection," +
                "CASE WHEN INSTR(UPPER(COALESCE(model_version,'')),'GLOBAL_BETA')>0 THEN 'GLOBAL_BETA' ELSE 'EUROPE' END " +
                "ORDER BY created_at DESC,id DESC) AS d1_rank " +
              "FROM predictions WHERE owner_id=? AND match_id IN (" + placeholders + ")" +
            ") WHERE d1_rank=1",
          )
          .bind(user.id, ...chunk)
          .all<Record<string, unknown>>();
        predictionRows.push(...(result.results ?? []));
      }
    }

    const predictions = latestD1MatchPredictions(predictionRows).map((row) => ({
      ...row,
      data_coverage: coverage(row["data_coverage"]),
    }));

    const providerForecasts: Record<string, unknown>[] = [];
    diagnosticStage = "api_football_forecasts_query";
    for (let offset = 0; offset < ids.length; offset += 80) {
      const chunk = ids.slice(offset, offset + 80);
      if (!chunk.length) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db
        .prepare(
          "SELECT match_id,external_fixture_id,source,status,captured_at,winner_id,winner_name,winner_comment,home_percent,draw_percent,away_percent,win_or_draw,under_over,home_goals,away_goals,advice " +
          "FROM (" +
            "SELECT match_id,external_fixture_id,source,status,captured_at,winner_id,winner_name,winner_comment,home_percent,draw_percent,away_percent,win_or_draw,under_over,home_goals,away_goals,advice," +
            "ROW_NUMBER() OVER (PARTITION BY match_id ORDER BY captured_at DESC) AS d1_rank " +
            "FROM api_football_forecasts WHERE owner_id=? AND match_id IN (" + placeholders + ")" +
          ") WHERE d1_rank=1",
        )
        .bind(user.id, ...chunk)
        .all<Record<string, unknown>>();
      providerForecasts.push(...(result.results ?? []));
    }

    diagnosticStage = "latest_scan_query";
    const scanSource = requestedScope === "global"
      ? "API-Football Global Beta · analysis only"
      : requestedScope === "europe_tomorrow"
        ? "API-Football Europe Tomorrow + D1 Poisson"
        : requestedScope === "europe"
          ? "API-Football Europe + D1 Poisson"
          : null;
    const scanQuery = scanSource
      ? db.prepare(
        "SELECT id,status,started_at,completed_at,matches_found,notes FROM scan_runs WHERE owner_id=? AND scan_date=? AND source=? ORDER BY started_at DESC LIMIT 1",
      ).bind(user.id, day, scanSource)
      : db.prepare(
        "SELECT id,status,started_at,completed_at,matches_found,notes FROM scan_runs WHERE owner_id=? AND scan_date=? ORDER BY started_at DESC LIMIT 1",
      ).bind(user.id, day);
    const scan = await scanQuery.first<Record<string, unknown>>();

    return jsonResponse({
      ok: true,
      date: day,
      matches,
      predictions,
      api_football_forecasts: providerForecasts,
      latest_scan: scan ?? null,
      api_football_configured: Boolean(env.API_FOOTBALL_KEY),
    });
  } catch (error) {
    const detail = getSafeD1ApiFootballCooldownErrorDetail(error) || "no_safe_error_detail";
    const code = classifyD1ApiFootballCooldownReadError(error);

    console.error("[d1-matches] request failed", {
      stage: diagnosticStage,
      diagnostic_code: code,
      diagnostic_hint: detail,
    });

    return jsonResponse({
      ok: false,
      error: "MATCHES_QUERY_FAILED",
      diagnostic_stage: diagnosticStage,
      diagnostic_code: code,
      diagnostic_hint: detail,
    }, 503);
  }
});
