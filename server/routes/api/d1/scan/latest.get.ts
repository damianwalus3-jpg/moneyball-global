import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { readD1ScanCompletion } from "../../../../utils/d1-scan-completion";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Brussels",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const params = new URL(request.url).searchParams;
    const requestedDate = params.get("date");
    const requestedScope = params.get("scope");
    if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
    }
    const sourceByScope: Record<string, string> = {
      europe: "API-Football Europe + D1 Poisson",
      europe_tomorrow: "API-Football Europe Tomorrow + D1 Poisson",
      global: "API-Football Global Beta · analysis only",
    };
    if (requestedScope && !sourceByScope[requestedScope]) {
      return jsonResponse({ ok: false, error: "INVALID_SCAN_SCOPE" }, 400);
    }
    const source = requestedScope ? sourceByScope[requestedScope] : null;
    const where = [
      "owner_id = ?",
      ...(requestedDate ? ["scan_date = ?"] : []),
      ...(source ? ["source = ?"] : []),
    ].join(" AND ");
    const scanBindings = [
      user.id,
      ...(requestedDate ? [requestedDate] : []),
      ...(source ? [source] : []),
    ];
    const scanQuery = db.prepare(
      "SELECT * FROM scan_runs WHERE " + where + " ORDER BY started_at DESC, id DESC LIMIT 1",
    ).bind(...scanBindings);
    const [scan, europeScanToday, globalScanToday] = await Promise.all([
      scanQuery.first<Record<string, unknown>>(),
      db.prepare(
        "SELECT id,started_at,completed_at,status,notes FROM scan_runs WHERE owner_id = ? AND scan_date = ? AND source = ? AND status = 'completed' ORDER BY started_at DESC LIMIT 1",
      ).bind(user.id, today, "API-Football Europe + D1 Poisson").first<{
        id: string; started_at: string; completed_at: string | null;
        status: string; notes: string | null;
      }>(),
      db.prepare(
        "SELECT id,started_at,completed_at,status,notes FROM scan_runs WHERE owner_id = ? AND scan_date = ? AND source = ? ORDER BY started_at DESC LIMIT 1",
      ).bind(user.id, today, "API-Football Global Beta · analysis only").first<{
        id: string; started_at: string; completed_at: string | null;
        status: string; notes: string | null;
      }>(),
    ]);

    const completion = scan
      ? readD1ScanCompletion(scan["notes"], scan["status"], requestedScope === "global" ? "global" : "europe")
      : null;
    const europeCompletion = europeScanToday
      ? readD1ScanCompletion(europeScanToday["notes"], europeScanToday["status"], "europe")
      : null;
    const globalCompletion = globalScanToday
      ? readD1ScanCompletion(globalScanToday["notes"], globalScanToday["status"], "global")
      : null;
    return jsonResponse({
      ok: true,
      scan: scan ? {
        ...scan,
        matches_count: scan["matches_found"] ?? 0,
        api_football_odds_complete: completion?.oddsComplete ?? null,
        history_complete: completion?.historyComplete ?? null,
        api_football_odds_pages_fetched: completion?.oddsPagesFetched ?? null,
        api_football_odds_pages_total: completion?.oddsPagesTotal ?? null,
        automatic_coupon_generation_ready: completion?.automaticCouponGenerationReady ?? false,
        europe_scan_completed_today: Boolean(europeScanToday),
        europe_scan_today: europeScanToday ? {
          id: europeScanToday.id,
          started_at: europeScanToday.started_at,
          completed_at: europeScanToday.completed_at,
          status: europeScanToday.status,
          automatic_coupon_generation_ready: europeCompletion?.automaticCouponGenerationReady ?? false,
          api_football_odds_complete: europeCompletion?.oddsComplete ?? null,
          history_complete: europeCompletion?.historyComplete ?? null,
        } : null,
        global_scan_today: globalScanToday ? {
          id: globalScanToday.id,
          started_at: globalScanToday.started_at,
          completed_at: globalScanToday.completed_at,
          status: globalScanToday.status,
          api_football_odds_complete: globalCompletion?.oddsComplete ?? null,
          history_complete: globalCompletion?.historyComplete ?? null,
        } : null,
      } : null,
    });
  } catch {
    return jsonResponse({ ok: false, error: "LATEST_SCAN_QUERY_FAILED" }, 503);
  }
});
