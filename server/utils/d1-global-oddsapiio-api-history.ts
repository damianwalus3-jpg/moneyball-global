import {
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  type GlobalOwnerHistoryInput,
} from "./d1-global-owner-history-benchmark";
import { teamNamesMatch } from "./api-football-team-matching";

export const ODDS_API_IO_GLOBAL_HISTORY_START_AT = "2025-12-01T00:00:00.000Z";
export const ODDS_API_IO_GLOBAL_HISTORY_PROVIDER = "Odds-API.io-Historical";
export const ODDS_API_IO_GLOBAL_HISTORY_DOCS_URL = "https://docs.odds-api.io/guides/historical";
export const ODDS_API_IO_GLOBAL_HISTORY_ENDPOINT = "GET /v3/historical/odds";
export const ODDS_API_IO_GLOBAL_HISTORY_DAILY_REQUEST_LIMIT = 150;
export const ODDS_API_IO_GLOBAL_HISTORY_STEP_REQUEST_LIMIT = 10;
export const ODDS_API_IO_GLOBAL_HISTORY_REQUEST_DELAY_MS = 850;
export const ODDS_API_IO_GLOBAL_HISTORY_KICKOFF_TOLERANCE_MS = 4 * 60 * 60 * 1000;

export interface OddsApiIoGlobalG3Target {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
  kickoff_at: string;
  split: "validation" | "untouched_holdout";
}

export interface OddsApiIoGlobalHistoricalEvent {
  id: string | number;
  home: string;
  away: string;
  date: string;
  status: string;
  sport?: { name?: string; slug?: string };
  league?: { name?: string; slug?: string; country?: string };
  country?: string;
  scores?: { home?: number | string; away?: number | string };
  [key: string]: unknown;
}

export interface OddsApiIoGlobalHistoricalQuote {
  bookmaker: string;
  market: "ML";
  price_timestamp: string;
  odds_1: number;
  odds_x: number;
  odds_2: number;
  provider_event_id: string;
  raw_market: Record<string, unknown>;
}

export interface OddsApiIoGlobalEventMatchResult {
  event: OddsApiIoGlobalHistoricalEvent | null;
  reason:
    | "ACCEPTED"
    | "NO_EVENT"
    | "AMBIGUOUS_EVENT"
    | "SPORT_MISMATCH"
    | "NOT_SETTLED"
    | "COUNTRY_OR_COMPETITION_MISMATCH"
    | "TEAM_MISMATCH"
    | "KICKOFF_MISMATCH"
    | "SCORE_MISMATCH";
}

export interface OddsApiIoGlobalHistoricalOddsParseResult {
  fixture_matched: boolean;
  bookmakers_seen: number;
  complete_bookmaker_triplets: number;
  rejected_bookmakers: number;
  quotes: OddsApiIoGlobalHistoricalQuote[];
  reason: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalized(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")
    .trim().replace(/\s+/g, " ");
}

function validOdd(value: unknown): number | null {
  const odd = Number(value);
  return Number.isFinite(odd) && odd > 1 && odd <= 1000 ? odd : null;
}

function exactLeagueScopeMatches(
  league: Record<string, unknown> | null,
  event: Record<string, unknown>,
  target: OddsApiIoGlobalG3Target,
): boolean {
  const leagueName = normalized(league?.["name"]);
  const explicitCountry = normalized(league?.["country"] ?? event["country"]);
  const targetCountry = normalized(target.country);
  const targetCompetition = normalized(target.competition);

  if (explicitCountry) {
    if (explicitCountry !== targetCountry) return false;
    return leagueName === targetCompetition ||
      leagueName === normalized(target.country + " - " + target.competition);
  }

  // Historical search examples use the exact "Country - Competition" label.
  // Do not infer the country from a partial competition-name match.
  return leagueName === normalized(target.country + " - " + target.competition);
}

/**
 * Select only the existing chronological validation + untouched-holdout
 * owner targets. Development rows are deliberately excluded from G3 quote
 * acquisition and never mutated. The API's documented closing archive starts
 * in December 2025, so older targets are not sent to the provider.
 */
export function buildOddsApiIoGlobalG3Targets(
  rows: GlobalOwnerHistoryInput[],
  ownerId: string,
): OddsApiIoGlobalG3Target[] {
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner) return [];
  const chronological = deduplicateGlobalOwnerG3Targets(
    rows.filter(isEligibleGlobalOwnerHistoryRow),
  ).sort((left, right) =>
    Date.parse(String(left.kickoff_at ?? "")) - Date.parse(String(right.kickoff_at ?? "")) ||
    String(left.id ?? "").localeCompare(String(right.id ?? ""))
  );

  const developmentEnd = Math.floor(chronological.length * 0.6);
  const validationEnd = Math.floor(chronological.length * 0.8);
  const toTarget = (
    row: GlobalOwnerHistoryInput,
    split: "validation" | "untouched_holdout",
  ): OddsApiIoGlobalG3Target => ({
    id: String(row.id),
    owner_id: safeOwner,
    external_id: String(row.external_id ?? ""),
    source: String(row.source ?? ""),
    country: String(row.country ?? ""),
    competition: String(row.competition ?? ""),
    gender: String(row.gender ?? "men"),
    home_team: String(row.home_team ?? ""),
    away_team: String(row.away_team ?? ""),
    home_score: Number(row.home_score),
    away_score: Number(row.away_score),
    kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
    split,
  });

  // Preserve the exact chronological split before filtering by provider
  // retention. Do not allow old validation rows to be reclassified as holdout.
  const validation = chronological.slice(developmentEnd, validationEnd)
    .filter(row => Date.parse(String(row.kickoff_at ?? "")) >= Date.parse(ODDS_API_IO_GLOBAL_HISTORY_START_AT))
    .map(row => toTarget(row, "validation"));
  const holdout = chronological.slice(validationEnd)
    .filter(row => Date.parse(String(row.kickoff_at ?? "")) >= Date.parse(ODDS_API_IO_GLOBAL_HISTORY_START_AT))
    .map(row => toTarget(row, "untouched_holdout"));
  const interleaved: OddsApiIoGlobalG3Target[] = [];
  for (let index = 0; index < Math.max(validation.length, holdout.length); index++) {
    if (validation[index]) interleaved.push(validation[index]!);
    if (holdout[index]) interleaved.push(holdout[index]!);
  }
  return interleaved;
}

function extractEvents(payload: unknown): OddsApiIoGlobalHistoricalEvent[] {
  const root = record(payload);
  const rawEvents = Array.isArray(payload)
    ? payload
    : array(root?.["events"] ?? root?.["results"] ?? root?.["data"] ?? root?.["response"]);
  return rawEvents.map(record)
    .filter((item): item is Record<string, unknown> => item !== null)
    .filter(item => item["id"] != null)
    .map(item => item as unknown as OddsApiIoGlobalHistoricalEvent);
}

/** Match a team-search result to exactly one existing owner target. */
export function matchOddsApiIoGlobalHistoricalEvent(
  payload: unknown,
  target: OddsApiIoGlobalG3Target,
): OddsApiIoGlobalEventMatchResult {
  const events = extractEvents(payload);
  if (!events.length) return { event: null, reason: "NO_EVENT" };

  const footballEvents = events.filter(event => {
    const sport = record(event.sport);
    return normalized(sport?.["slug"] ?? sport?.["name"]) === "football";
  });
  if (!footballEvents.length) return { event: null, reason: "SPORT_MISMATCH" };

  const settled = footballEvents.filter(event => normalized(event.status) === "settled");
  if (!settled.length) return { event: null, reason: "NOT_SETTLED" };

  const exactScope = settled.filter(event =>
    exactLeagueScopeMatches(record(event.league), event as unknown as Record<string, unknown>, target)
  );
  if (!exactScope.length) return { event: null, reason: "COUNTRY_OR_COMPETITION_MISMATCH" };

  const orderedTeams = exactScope.filter(event =>
    teamNamesMatch(target.home_team, event.home) &&
    teamNamesMatch(target.away_team, event.away)
  );
  if (!orderedTeams.length) return { event: null, reason: "TEAM_MISMATCH" };

  const kickoff = Date.parse(target.kickoff_at);
  const exactKickoff = orderedTeams.filter(event => {
    const eventKickoff = Date.parse(String(event.date ?? ""));
    return Number.isFinite(kickoff) && Number.isFinite(eventKickoff) &&
      Math.abs(eventKickoff - kickoff) <= ODDS_API_IO_GLOBAL_HISTORY_KICKOFF_TOLERANCE_MS;
  });
  if (!exactKickoff.length) return { event: null, reason: "KICKOFF_MISMATCH" };

  const exactScore = exactKickoff.filter(event => {
    const scores = record(event.scores);
    return Number(scores?.["home"]) === target.home_score &&
      Number(scores?.["away"]) === target.away_score;
  });
  if (!exactScore.length) return { event: null, reason: "SCORE_MISMATCH" };
  if (exactScore.length !== 1) return { event: null, reason: "AMBIGUOUS_EVENT" };
  return { event: exactScore[0]!, reason: "ACCEPTED" };
}

/**
 * Parse a single Odds-API.io historical event board. Only a source-reported
 * ML updatedAt timestamp strictly before kickoff is accepted. The provider
 * documents this endpoint's result as the closing price, i.e. the last price
 * offered before start; no request/capture time is substituted for it.
 */
export function parseOddsApiIoGlobalHistoricalOdds(
  payload: unknown,
  target: OddsApiIoGlobalG3Target,
  expectedEventId: string,
  capturedAt: string,
): OddsApiIoGlobalHistoricalOddsParseResult {
  const root = record(payload);
  const event = root && String(root["id"] ?? "").trim() === expectedEventId
    ? root
    : extractEvents(payload).find(candidate => String(candidate.id).trim() === expectedEventId) as unknown as Record<string, unknown> | undefined;
  if (!event) {
    return {
      fixture_matched: false,
      bookmakers_seen: 0,
      complete_bookmaker_triplets: 0,
      rejected_bookmakers: 0,
      quotes: [],
      reason: "HISTORICAL_ODDS_EVENT_ID_MISMATCH",
    };
  }

  const eventDate = Date.parse(String(event["date"] ?? ""));
  const kickoff = Date.parse(target.kickoff_at);
  const captured = Date.parse(capturedAt);
  const league = record(event["league"]);
  const sport = record(event["sport"]);
  const exactFixture =
    normalized(sport?.["slug"] ?? sport?.["name"]) === "football" &&
    exactLeagueScopeMatches(league, event, target) &&
    teamNamesMatch(target.home_team, event["home"]) &&
    teamNamesMatch(target.away_team, event["away"]) &&
    Number.isFinite(eventDate) &&
    Number.isFinite(kickoff) &&
    Math.abs(eventDate - kickoff) <= ODDS_API_IO_GLOBAL_HISTORY_KICKOFF_TOLERANCE_MS &&
    Number.isFinite(captured);
  if (!exactFixture) {
    return {
      fixture_matched: false,
      bookmakers_seen: 0,
      complete_bookmaker_triplets: 0,
      rejected_bookmakers: 0,
      quotes: [],
      reason: "HISTORICAL_ODDS_FIXTURE_IDENTITY_MISMATCH",
    };
  }

  const bookmakers = record(event["bookmakers"]) ?? {};
  const quotes: OddsApiIoGlobalHistoricalQuote[] = [];
  let rejectedBookmakers = 0;
  let completeBookmakerTriplets = 0;
  for (const [bookmakerName, rawMarkets] of Object.entries(bookmakers)) {
    const name = String(bookmakerName ?? "").trim();
    if (!name) {
      rejectedBookmakers++;
      continue;
    }
    const mlMarkets = array(rawMarkets).map(record)
      .filter((market): market is Record<string, unknown> => market !== null)
      .filter(market => normalized(market["name"]) === "ml");
    if (mlMarkets.length !== 1) {
      rejectedBookmakers++;
      continue;
    }
    const market = mlMarkets[0]!;
    const timestamp = Date.parse(String(market["updatedAt"] ?? ""));
    const oddsRows = array(market["odds"]).map(record)
      .filter((odds): odds is Record<string, unknown> => odds !== null);
    if (!Number.isFinite(timestamp) || timestamp > captured || timestamp >= kickoff || oddsRows.length !== 1) {
      rejectedBookmakers++;
      continue;
    }
    const odds = oddsRows[0]!;
    const home = validOdd(odds["home"]);
    const draw = validOdd(odds["draw"]);
    const away = validOdd(odds["away"]);
    if (home == null || draw == null || away == null) {
      rejectedBookmakers++;
      continue;
    }
    const priceTimestamp = new Date(timestamp).toISOString();
    quotes.push({
      bookmaker: name,
      market: "ML",
      price_timestamp: priceTimestamp,
      odds_1: home,
      odds_x: draw,
      odds_2: away,
      provider_event_id: expectedEventId,
      raw_market: market,
    });
    completeBookmakerTriplets++;
  }

  return {
    fixture_matched: true,
    bookmakers_seen: Object.keys(bookmakers).length,
    complete_bookmaker_triplets: completeBookmakerTriplets,
    rejected_bookmakers: rejectedBookmakers,
    quotes,
    reason: quotes.length ? null : "NO_VERIFIED_PRE_KICKOFF_ML_TRIPLETS",
  };
}
