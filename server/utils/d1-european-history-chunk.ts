import { isEligibleApiFootballHistoryLookupRecord } from "./d1-owner-history-eligibility";

export interface D1EuropeanHistoryChunkRow {
  external_id: string;
  competition: string;
  country: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  home_score: number;
  away_score: number;
}

export interface D1EuropeanHistoryChunkNormalization {
  fixtures_received: number;
  eligible_fixtures: number;
  rows: Map<string, D1EuropeanHistoryChunkRow>;
}

export const D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX = 250;
export const D1_EUROPEAN_HISTORY_START_AT = "2025-01-01T00:00:00.000Z";

/**
 * Validate one bounded browser-delivered history chunk before writing it.
 * The API-Football key never reaches this Worker route. Each chunk is
 * independently idempotent by provider fixture ID and can be replayed after
 * an interrupted Worker request without another provider call.
 */
export function normalizeD1EuropeanHistoryChunk(
  raw: unknown,
  nowMs = Date.now(),
): D1EuropeanHistoryChunkNormalization {
  if (!Array.isArray(raw) || raw.length > D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX) {
    throw new Error("D1_EUROPEAN_HISTORY_CHUNK_INVALID");
  }

  const rows = new Map<string, D1EuropeanHistoryChunkRow>();
  const historyStartMs = Date.parse(D1_EUROPEAN_HISTORY_START_AT);
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const value = item as Record<string, unknown>;
    const externalId = String(value["external_id"] ?? "").trim();
    const country = String(value["country"] ?? "").trim();
    const competition = String(value["competition"] ?? "").trim();
    const leagueType = String(value["league_type"] ?? "").trim();
    const homeTeam = String(value["home_team"] ?? "").trim();
    const awayTeam = String(value["away_team"] ?? "").trim();
    const kickoff = new Date(String(value["kickoff_at"] ?? ""));
    const homeScore = Number(value["home_score"]);
    const awayScore = Number(value["away_score"]);
    const eligible = isEligibleApiFootballHistoryLookupRecord({
      scan_scope: "europe",
      country,
      competition,
      league_type: leagueType,
      home_team: homeTeam,
      away_team: awayTeam,
      gender: "men",
    });

    if (
      !externalId ||
      !country ||
      !competition ||
      !homeTeam ||
      !awayTeam ||
      homeTeam === awayTeam ||
      !Number.isFinite(kickoff.getTime()) ||
      kickoff.getTime() < historyStartMs ||
      kickoff.getTime() >= nowMs ||
      !Number.isSafeInteger(homeScore) ||
      homeScore < 0 ||
      !Number.isSafeInteger(awayScore) ||
      awayScore < 0 ||
      !eligible
    ) continue;

    rows.set(externalId, {
      external_id: externalId,
      competition,
      country,
      home_team: homeTeam,
      away_team: awayTeam,
      kickoff_at: kickoff.toISOString(),
      home_score: homeScore,
      away_score: awayScore,
    });
  }

  return {
    fixtures_received: raw.length,
    eligible_fixtures: rows.size,
    rows,
  };
}
