import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";
import { withD1OverloadReadRetry } from "../../../../utils/d1-safe-read";
import {
  BSD_SPORTS_API_BASE,
  BSD_SPORTS_GLOBAL_MAX_EVENT_PAGES,
  BSD_SPORTS_GLOBAL_MAX_LEAGUE_PAGES,
  BSD_SPORTS_PAGE_SIZE,
  mapBsdSportsGlobalFixtures,
  type BsdSportsEventRow,
  type BsdSportsLeagueRow,
} from "../../../../utils/bsd-sports-fixtures";
import { addCalendarDaysToDayKey, brusselsDayKey, GLOBAL_FIXTURE_WINDOW_DAYS } from "../../../../../src/lib/time";

type Page<T> = { count?: number; next?: string | null; results?: T[] };

async function fetchBsdPage<T>(path: string, token: string): Promise<Page<T>> {
  const url = path.startsWith("https://")
    ? new URL(path)
    : new URL(path.replace(/^\//, ""), BSD_SPORTS_API_BASE);
  if (url.protocol !== "https:" || url.hostname !== "sports.bzzoiro.com" ||
      !url.pathname.startsWith("/api/v2/")) {
    throw new Error("BSD_SPORTS_INVALID_PAGINATION_URL");
  }
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      headers: {
        Authorization: "Token " + token,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("BSD_SPORTS_NETWORK_UNAVAILABLE");
  }
  if (response.status === 401 || response.status === 403) throw new Error("BSD_SPORTS_AUTH_FAILED");
  if (response.status === 429) throw new Error("BSD_SPORTS_RATE_LIMITED");
  if (!response.ok) throw new Error("BSD_SPORTS_HTTP_" + response.status);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error("BSD_SPORTS_INVALID_JSON"); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("BSD_SPORTS_INVALID_RESPONSE");
  }
  const page = payload as Page<T>;
  if (!Array.isArray(page.results)) throw new Error("BSD_SPORTS_RESULTS_MISSING");
  return page;
}

async function fetchCatalogue(token: string): Promise<{ rows: BsdSportsLeagueRow[]; pages: number; count: number }> {
  const rows: BsdSportsLeagueRow[] = [];
  let offset = 0;
  let pages = 0;
  let count = Number.POSITIVE_INFINITY;
  while (pages < BSD_SPORTS_GLOBAL_MAX_LEAGUE_PAGES && rows.length < count) {
    const page = await fetchBsdPage<BsdSportsLeagueRow>(
      "leagues/?limit=" + BSD_SPORTS_PAGE_SIZE + "&offset=" + offset,
      token,
    );
    pages += 1;
    count = Number.isFinite(Number(page.count)) ? Number(page.count) : rows.length + page.results!.length;
    rows.push(...page.results!);
    if (!page.results!.length || page.results!.length < BSD_SPORTS_PAGE_SIZE) break;
    offset += page.results!.length;
  }
  return { rows, pages, count: Number.isFinite(count) ? count : rows.length };
}

async function fetchWindowEvents(
  token: string,
  from: string,
  to: string,
): Promise<{ rows: BsdSportsEventRow[]; pages: number; count: number; truncated: boolean }> {
  const rows: BsdSportsEventRow[] = [];
  let offset = 0;
  let pages = 0;
  let count = Number.POSITIVE_INFINITY;
  while (pages < BSD_SPORTS_GLOBAL_MAX_EVENT_PAGES && rows.length < count) {
    const query = "events/?date_from=" + encodeURIComponent(from) +
      "&date_to=" + encodeURIComponent(to) +
      "&limit=" + BSD_SPORTS_PAGE_SIZE + "&offset=" + offset;
    const page = await fetchBsdPage<BsdSportsEventRow>(query, token);
    pages += 1;
    count = Number.isFinite(Number(page.count)) ? Number(page.count) : rows.length + page.results!.length;
    rows.push(...page.results!);
    if (!page.results!.length || page.results!.length < BSD_SPORTS_PAGE_SIZE) break;
    offset += page.results!.length;
  }
  return { rows, pages, count: Number.isFinite(count) ? count : rows.length, truncated: rows.length < count };
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await withD1OverloadReadRetry(() => getSessionUser(db, request));
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const body = await parseJson<Record<string, unknown>>(request);
    const token = String(body?.["token"] ?? "").trim();
    if (token.length < 16 || token.length > 512 || /\s/.test(token)) {
      return jsonResponse({ ok: false, error: "BSD_SPORTS_TOKEN_INVALID" }, 400);
    }
    const requestedDay = String(body?.["date"] ?? brusselsDayKey(new Date())).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDay)) {
      return jsonResponse({ ok: false, error: "BSD_SPORTS_DATE_INVALID" }, 400);
    }
    const endDay = addCalendarDaysToDayKey(requestedDay, GLOBAL_FIXTURE_WINDOW_DAYS - 1);

    const catalogue = await fetchCatalogue(token);
    const eventPage = await fetchWindowEvents(token, requestedDay, endDay);
    const mapped = mapBsdSportsGlobalFixtures(
      eventPage.rows,
      catalogue.rows,
      requestedDay,
      GLOBAL_FIXTURE_WINDOW_DAYS,
    );

    return jsonResponse({
      ok: true,
      provider: "BSD Sports",
      source: "BSD Sports",
      date_from: requestedDay,
      date_to: endDay,
      fixtures: mapped.fixtures,
      catalogue: { rows: catalogue.rows.length, provider_count: catalogue.count, pages: catalogue.pages },
      events: { rows: eventPage.rows.length, provider_count: eventPage.count, pages: eventPage.pages, truncated: eventPage.truncated },
      mapping: mapped.stats,
      odds_policy: "FREE_PLAN_CONSENSUS_ONLY; NOT_A_NAMED_BOOKMAKER_PRICE",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "BSD_SPORTS_PROVIDER_ERROR";
    const status = code === "BSD_SPORTS_AUTH_FAILED" ? 401
      : code === "BSD_SPORTS_RATE_LIMITED" ? 429
      : 502;
    console.error("[bsd-global-fixtures] provider request failed", { code });
    return jsonResponse({
      ok: false,
      error: code.startsWith("BSD_SPORTS_") ? code : "BSD_SPORTS_PROVIDER_ERROR",
      provider: "BSD Sports",
    }, status);
  }
});
