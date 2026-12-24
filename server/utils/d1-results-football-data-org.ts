import type { D1WorkerEnv } from "./d1-auth";
import type { D1DueMatch } from "./d1-automatic-results-sync";
import { getExactPublicFixtures, type PublicScoreFixture } from "./d1-results-public-feeds";

interface FootballDataOrgMatch {
  id?: number | string;
  utcDate?: string;
  status?: string;
  homeTeam?: { name?: string };
  awayTeam?: { name?: string };
  score?: { fullTime?: { homeTeam?: number | null; awayTeam?: number | null } };
}

function safeScore(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function validDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value + "T12:00:00.000Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return time;
}

/** One UTC day of padding on each side covers fixtures belonging to a Brussels calendar day. */
export function getFootballDataOrgUtcWindow(date: string): { dateFrom: string; dateTo: string } | null {
  const timestamp = validDay(date);
  if (timestamp == null) return null;
  return {
    dateFrom: new Date(timestamp - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    dateTo: new Date(timestamp + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  };
}

export function parseFootballDataOrgMatches(
  payload: unknown,
  matches: D1DueMatch[],
): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const data = (payload as Record<string, unknown>)["matches"];
  if (!Array.isArray(data)) return [];
  const output: PublicScoreFixture[] = [];
  const seen = new Set<string>();
  for (const raw of data) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const match = raw as FootballDataOrgMatch;
    const id = String(match.id ?? "").trim();
    const status = String(match.status ?? "").trim().toUpperCase();
    const kickoff = String(match.utcDate ?? "");
    const home = String(match.homeTeam?.name ?? "").trim();
    const away = String(match.awayTeam?.name ?? "").trim();
    if (!/^\d+$/.test(id) || Number(id) <= 0 || seen.has(id) || !home || !away || !Number.isFinite(Date.parse(kickoff))) continue;

    const terminalStatus = status === "FINISHED" ? "FT"
      : status === "POSTPONED" ? "PST"
      : status === "CANCELLED" ? "CANC"
      : null;
    if (!terminalStatus) continue;

    const homeScore = status === "FINISHED" ? safeScore(match.score?.fullTime?.homeTeam) : null;
    const awayScore = status === "FINISHED" ? safeScore(match.score?.fullTime?.awayTeam) : null;
    if (status === "FINISHED" && (homeScore == null || awayScore == null)) continue;

    const fixture: PublicScoreFixture = {
      source: "FootballDataOrg",
      fixture_id: id,
      external_match_id: id,
      status_short: terminalStatus,
      kickoff_at: new Date(kickoff).toISOString(),
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    };
    const exactMatches = matches.filter(candidate => getExactPublicFixtures(candidate, [fixture]).length === 1);
    if (exactMatches.length === 0) continue;
    // The same public fixture may belong to several Moneyball owners, but a
    // single owner must never have two indistinguishable canonical match rows.
    const countsByOwner = new Map<string, number>();
    for (const candidate of exactMatches) {
      const ownerId = String(candidate.owner_id ?? "");
      countsByOwner.set(ownerId, (countsByOwner.get(ownerId) ?? 0) + 1);
    }
    if ([...countsByOwner.values()].some(count => count > 1)) continue;
    seen.add(id);
    output.push(fixture);
  }
  return output;
}

export interface FootballDataOrgFetchResult {
  fixtures: PublicScoreFixture[];
  configured: boolean;
  httpStatus: number | null;
  error: string | null;
}

export async function fetchFootballDataOrgResults(
  env: D1WorkerEnv,
  date: string,
  matches: D1DueMatch[],
): Promise<FootballDataOrgFetchResult> {
  const token = String(env.FOOTBALL_DATA_ORG_TOKEN ?? "").trim();
  if (!token || matches.length === 0) {
    return { fixtures: [], configured: Boolean(token), httpStatus: null, error: null };
  }
  const window = getFootballDataOrgUtcWindow(date);
  if (!window) return { fixtures: [], configured: true, httpStatus: null, error: "FOOTBALL_DATA_ORG_INVALID_DATE" };

  const url = new URL("https://api.football-data.org/v4/matches");
  url.searchParams.set("dateFrom", window.dateFrom);
  url.searchParams.set("dateTo", window.dateTo);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { "X-Auth-Token": token, "Accept": "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return {
        fixtures: [],
        configured: true,
        httpStatus: response.status,
        error: "FOOTBALL_DATA_ORG_HTTP_" + response.status,
      };
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        !Array.isArray((payload as Record<string, unknown>)["matches"])) {
      return { fixtures: [], configured: true, httpStatus: response.status, error: "FOOTBALL_DATA_ORG_INVALID_RESPONSE" };
    }
    return {
      fixtures: parseFootballDataOrgMatches(payload, matches),
      configured: true,
      httpStatus: response.status,
      error: null,
    };
  } catch {
    return { fixtures: [], configured: true, httpStatus: null, error: "FOOTBALL_DATA_ORG_NETWORK_ERROR" };
  }
}
