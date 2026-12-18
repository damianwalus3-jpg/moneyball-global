import { classifyApiFootballFailure, fetchApiFootball, readRateLimitRemaining } from "./api-football";
import { normalizeResultTeam } from "./d1-results-settlement";
import type { D1WorkerEnv } from "./d1-auth";
import type { PublicScoreFixture } from "./d1-results-public-feeds";

function brusselsDay(value: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function safeScore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseD1ApiFootballFixtures(payload: unknown, date: string): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const response = (payload as Record<string, unknown>)['response'];
  if (!Array.isArray(response)) return [];
  const fixtures: PublicScoreFixture[] = [];
  const seen = new Set<string>();
  for (const raw of response) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const fixture = item['fixture'] as Record<string, unknown> | undefined;
    const status = fixture?.['status'] as Record<string, unknown> | undefined;
    const teams = item['teams'] as Record<string, unknown> | undefined;
    const goals = item['goals'] as Record<string, unknown> | undefined;
    const id = String(fixture?.['id'] ?? "").trim();
    const home = String((teams?.['home'] as Record<string, unknown> | undefined)?.['name'] ?? "").trim();
    const away = String((teams?.['away'] as Record<string, unknown> | undefined)?.['name'] ?? "").trim();
    const kickoff = String(fixture?.['date'] ?? "");
    const statusShort = String(status?.['short'] ?? "NS").trim().toUpperCase();
    if (!/^\d+$/.test(id) || Number(id) <= 0 || seen.has(id) || !home || !away || !kickoff || brusselsDay(kickoff) !== date) continue;
    const terminal = ["FT", "AET", "PEN", "AWD", "WO"].includes(statusShort);
    const homeScore = terminal ? safeScore(goals?.['home']) : null;
    const awayScore = terminal ? safeScore(goals?.['away']) : null;
    if (terminal && (homeScore == null || awayScore == null)) continue;
    seen.add(id);
    fixtures.push({
      source: "API-Football",
      external_match_id: id,
      fixture_id: id,
      status_short: statusShort,
      kickoff_at: new Date(kickoff).toISOString(),
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    });
  }
  return fixtures;
}

export interface D1ApiFootballDateResult {
  fixtures: PublicScoreFixture[];
  error: string | null;
  configured: boolean;
  http_status: number | null;
  remaining_per_minute: number | null;
  remaining_daily: number | null;
}

export async function fetchD1ApiFootballResults(
  env: D1WorkerEnv,
  date: string,
): Promise<D1ApiFootballDateResult> {
  const apiKey = (env.API_FOOTBALL_API_KEY?.trim() || env.API_FOOTBALL_KEY?.trim() || "");
  const proxyUrl = env.API_FOOTBALL_PROXY_URL?.trim();
  const proxyToken = env.API_FOOTBALL_PROXY_TOKEN?.trim();
  const configured = Boolean(apiKey || (proxyUrl && proxyToken));
  if (!configured) {
    return { fixtures: [], error: "API_FOOTBALL_NOT_CONFIGURED", configured: false, http_status: null, remaining_per_minute: null, remaining_daily: null };
  }
  try {
    const query = "/fixtures?date=" + encodeURIComponent(date) + "&timezone=Europe%2FBrussels";
    const response = await fetchApiFootball({ apiKey, proxyUrl, proxyToken }, query, 20_000);
    const remainingPerMinute = readRateLimitRemaining(response.headers);
    const dailyHeader = response.headers.get("x-ratelimit-requests-remaining");
    const remainingDaily = dailyHeader != null && Number.isFinite(Number(dailyHeader)) ? Number(dailyHeader) : null;
    let payload: unknown = null;
    try { payload = await response.json(); } catch { /* classified below */ }
    const body = payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : {};
    const errors = body['errors'];
    const hasErrors = Array.isArray(errors) ? errors.length > 0
      : Boolean(errors && typeof errors === "object" && Object.keys(errors).length > 0);
    if (!response.ok || hasErrors) {
      const failure = classifyApiFootballFailure(response.status, errors);
      return { fixtures: [], error: failure.code, configured: true, http_status: response.status, remaining_per_minute: remainingPerMinute, remaining_daily: remainingDaily };
    }
    if (!Array.isArray(body['response'])) {
      return { fixtures: [], error: "INVALID_RESPONSE", configured: true, http_status: response.status, remaining_per_minute: remainingPerMinute, remaining_daily: remainingDaily };
    }
    return {
      fixtures: parseD1ApiFootballFixtures(payload, date),
      error: null,
      configured: true,
      http_status: response.status,
      remaining_per_minute: remainingPerMinute,
      remaining_daily: remainingDaily,
    };
  } catch {
    return {
      fixtures: [],
      error: "API_FOOTBALL_NETWORK_OR_TRANSPORT_ERROR",
      configured: true,
      http_status: null,
      remaining_per_minute: null,
      remaining_daily: null,
    };
  }
}

/** API-Football fixture IDs are immutable; require ID, teams and kickoff to match. */
export function getExactD1ApiFootballFixture(
  match: { external_id: string; home_team: string; away_team: string; kickoff_at: string },
  fixtures: PublicScoreFixture[],
): PublicScoreFixture[] {
  return fixtures.filter((fixture) =>
    fixture.source === "API-Football" &&
    String(fixture.fixture_id) === String(match.external_id) &&
    normalizeResultTeam(match.home_team) === normalizeResultTeam(fixture.home_team) &&
    normalizeResultTeam(match.away_team) === normalizeResultTeam(fixture.away_team) &&
    Number.isFinite(Date.parse(match.kickoff_at)) &&
    Number.isFinite(Date.parse(String(fixture.kickoff_at ?? ""))) &&
    Math.abs(Date.parse(match.kickoff_at) - Date.parse(String(fixture.kickoff_at))) <= 6 * 60 * 60 * 1000
  );
}
