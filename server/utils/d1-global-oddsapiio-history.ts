import { teamNamesMatch } from "./api-football-team-matching";
import type { GlobalOwnerHistoryInput } from "./d1-global-owner-history-benchmark";
import type { G3ArchiveCsvQuote } from "./global-g3-archive-csv-import";

export const ODDSAPIIO_HF_DATASET_URL =
  "https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample";
export const ODDSAPIIO_HF_FILTER_URL =
  "https://datasets-server.huggingface.co/filter";
export const ODDSAPIIO_HF_PROVIDER = "Odds-API.io";
export const ODDSAPIIO_HF_DATASET_VERSION = "1.1.0";
export const ODDSAPIIO_HF_LICENSE = "CC-BY-4.0";
export const ODDSAPIIO_HF_LEAGUE = "England Premier League";
export const ODDSAPIIO_HF_MARKET = "ML";
export const ODDSAPIIO_HF_SPORT = "Football";
export const ODDSAPIIO_HF_MAX_KICKOFF_DELTA_MS = 6 * 60 * 60 * 1000;

export interface OddsApiIoHistoricalClosingRow {
  event_id: number | string;
  sport: string;
  league: string;
  league_slug?: string | null;
  season?: string | null;
  kickoff_utc: string;
  home_team: string;
  away_team: string;
  home_score: number | string;
  away_score: number | string;
  result?: string | null;
  bookmaker: string;
  market: string;
  price_home: number | string;
  price_draw: number | string;
  price_away: number | string;
}

export interface OddsApiIoMatchedClosingQuote {
  target: GlobalOwnerHistoryInput;
  quote: G3ArchiveCsvQuote;
}

export interface OddsApiIoMatchResult {
  matched: OddsApiIoMatchedClosingQuote | null;
  ambiguous: boolean;
  reason:
    | "ACCEPTED"
    | "NOT_FOOTBALL_1X2"
    | "INVALID_SOURCE_ROW"
    | "NO_EXACT_SCOPE_MATCH"
    | "TEAM_OR_TIME_MISMATCH"
    | "SCORE_MISMATCH"
    | "AMBIGUOUS_TARGET";
}

function normalizeScope(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function validOdds(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 1 && number <= 1000 ? number : null;
}

/**
 * Matches an Odds-API.io public closing-odds row only to the owner's
 * validation/untouched-holdout result. Requires England + Premier League,
 * ordered home/away identity, kickoff within six hours, and identical FT
 * score. No fuzzy competition/country matching or reverse-side matching.
 */
export function matchOddsApiIoPremierLeagueClosingRow(
  input: OddsApiIoHistoricalClosingRow,
  targets: GlobalOwnerHistoryInput[],
): OddsApiIoMatchResult {
  if (input.sport !== ODDSAPIIO_HF_SPORT || input.league !== ODDSAPIIO_HF_LEAGUE ||
      input.market !== ODDSAPIIO_HF_MARKET) {
    return { matched: null, ambiguous: false, reason: "NOT_FOOTBALL_1X2" };
  }

  const eventId = String(input.event_id ?? "").trim();
  const bookmaker = String(input.bookmaker ?? "").trim();
  const kickoffMs = Date.parse(String(input.kickoff_utc ?? ""));
  const home = String(input.home_team ?? "").trim();
  const away = String(input.away_team ?? "").trim();
  const odds1 = validOdds(input.price_home);
  const oddsX = validOdds(input.price_draw);
  const odds2 = validOdds(input.price_away);
  const homeScore = Number(input.home_score);
  const awayScore = Number(input.away_score);

  if (!eventId || !bookmaker || !Number.isFinite(kickoffMs) || !home || !away ||
      odds1 == null || oddsX == null || odds2 == null ||
      !Number.isSafeInteger(homeScore) || homeScore < 0 ||
      !Number.isSafeInteger(awayScore) || awayScore < 0) {
    return { matched: null, ambiguous: false, reason: "INVALID_SOURCE_ROW" };
  }

  const exactScope = targets.filter(target =>
    normalizeScope(target.country) === "england" &&
    ["premier league", "english premier league"].includes(normalizeScope(target.competition))
  );
  if (!exactScope.length) {
    return { matched: null, ambiguous: false, reason: "NO_EXACT_SCOPE_MATCH" };
  }

  const candidates = exactScope.filter(target => {
    const targetKickoffMs = Date.parse(String(target.kickoff_at ?? ""));
    return Number.isFinite(targetKickoffMs) &&
      Math.abs(targetKickoffMs - kickoffMs) <= ODDSAPIIO_HF_MAX_KICKOFF_DELTA_MS &&
      teamNamesMatch(target.home_team, home) &&
      teamNamesMatch(target.away_team, away);
  });
  if (!candidates.length) {
    return { matched: null, ambiguous: false, reason: "TEAM_OR_TIME_MISMATCH" };
  }

  const scoreMatches = candidates.filter(target =>
    Number(target.home_score) === homeScore && Number(target.away_score) === awayScore
  );
  if (!scoreMatches.length) {
    return { matched: null, ambiguous: false, reason: "SCORE_MISMATCH" };
  }
  if (scoreMatches.length !== 1) {
    return { matched: null, ambiguous: true, reason: "AMBIGUOUS_TARGET" };
  }

  const target = scoreMatches[0]!;
  const sourceDate = new Date(kickoffMs);
  const quote: G3ArchiveCsvQuote = {
    row_number: Number(input.event_id) || 0,
    source_match_id: eventId,
    source_match_date: String(input.kickoff_utc),
    source_match_day: sourceDate.toISOString().slice(0, 10),
    country: "England",
    competition: ODDSAPIIO_HF_LEAGUE,
    home_team: home,
    away_team: away,
    provider: ODDSAPIIO_HF_PROVIDER,
    bookmaker,
    price_timestamp: null,
    odds_1: odds1,
    odds_x: oddsX,
    odds_2: odds2,
    raw_row: {
      event_id: eventId,
      sport: ODDSAPIIO_HF_SPORT,
      league: ODDSAPIIO_HF_LEAGUE,
      league_slug: String(input.league_slug ?? "england-premier-league"),
      season: String(input.season ?? ""),
      kickoff_utc: String(input.kickoff_utc),
      home_team: home,
      away_team: away,
      home_score: String(homeScore),
      away_score: String(awayScore),
      result: String(input.result ?? ""),
      bookmaker,
      market: ODDSAPIIO_HF_MARKET,
      price_home: String(input.price_home),
      price_draw: String(input.price_draw),
      price_away: String(input.price_away),
      source_license: ODDSAPIIO_HF_LICENSE,
      source_dataset_version: ODDSAPIIO_HF_DATASET_VERSION,
      closing_semantics: "last bookmaker price before scheduled kickoff",
    },
  };
  return { matched: { target, quote }, ambiguous: false, reason: "ACCEPTED" };
}
