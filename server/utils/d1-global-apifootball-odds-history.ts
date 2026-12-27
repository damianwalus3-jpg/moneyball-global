import {
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  type GlobalOwnerHistoryInput,
} from "./d1-global-owner-history-benchmark";

export const API_FOOTBALL_G3_ODDS_HISTORY_DAYS = 7;
export const API_FOOTBALL_G3_PRICE_MAX_AGE_DAYS = 14;

export interface ApiFootballGlobalG3Target {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
}

export interface ApiFootballGlobalG3OddsQuote {
  bookmaker_id: string;
  bookmaker: string;
  bet_id: string;
  market_name: string;
  selection_id: string;
  selection_label: string;
  selection: "1" | "X" | "2";
  odds: number;
  price_timestamp: string;
  provider_fixture_id: string;
  raw_event: Record<string, unknown>;
  raw_bookmaker: Record<string, unknown>;
  raw_bet: Record<string, unknown>;
  raw_value: Record<string, unknown>;
}

export interface ApiFootballGlobalG3OddsParseResult {
  fixture_matched: boolean;
  source_timestamp_valid: boolean;
  bookmakers_seen: number;
  complete_bookmaker_triplets: number;
  incomplete_bookmakers: number;
  quotes: ApiFootballGlobalG3OddsQuote[];
  reason: string | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalized(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().replace(/\s+/g, " ");
}

function mapFullTimeResult(value: unknown, home: string, away: string): "1" | "X" | "2" | null {
  const label = normalized(value);
  if (["1", "home", "home win", "1x2 home"].includes(label) || label === normalized(home)) return "1";
  if (["x", "draw", "the draw", "tie"].includes(label)) return "X";
  if (["2", "away", "away win", "1x2 away"].includes(label) || label === normalized(away)) return "2";
  return null;
}

/**
 * Reuse the exact chronological 60/20/20 G3 owner sample. Only the newest
 * validation + untouched-holdout targets which API-Football itself originally
 * identified by its immutable fixture ID can be queried through /odds?fixture.
 */
export function buildApiFootballGlobalG3RecentTargets(
  rows: GlobalOwnerHistoryInput[],
  ownerId: string,
  nowMs = Date.now(),
): ApiFootballGlobalG3Target[] {
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner || !Number.isFinite(nowMs)) return [];
  const earliest = nowMs - API_FOOTBALL_G3_ODDS_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const canonical = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow))
    .sort((a, b) =>
      Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
      String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
  const developmentEnd = Math.floor(canonical.length * 0.6);
  return canonical.slice(developmentEnd)
    .filter(row => {
      const kickoff = Date.parse(String(row.kickoff_at ?? ""));
      const source = String(row.source ?? "").trim().toLowerCase();
      const fixtureId = String(row.external_id ?? "").trim();
      return Number.isFinite(kickoff) &&
        kickoff >= earliest &&
        kickoff < nowMs &&
        source === "api-football-global-history" &&
        /^\d+$/.test(fixtureId);
    })
    .map(row => ({
      id: String(row.id),
      owner_id: safeOwner,
      external_id: String(row.external_id),
      source: String(row.source ?? ""),
      country: String(row.country ?? ""),
      competition: String(row.competition ?? ""),
      gender: String(row.gender ?? "men"),
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
    }));
}

/**
 * API-Football's /odds response has a fixture-level update timestamp, not a
 * separate createdAt timestamp for every bookmaker selection. Treat that
 * documented fixture-update timestamp as the source time for the complete
 * returned board, record its semantics in raw_quote, and reject it unless it
 * is strictly before kickoff and within the model's 14-day evidence window.
 */
export function parseApiFootballGlobalG3HistoricalOdds(
  payload: unknown,
  target: ApiFootballGlobalG3Target,
  capturedAt: string,
): ApiFootballGlobalG3OddsParseResult {
  const root = object(payload);
  const responses = array(root?.["response"]).map(object)
    .filter((item): item is Record<string, unknown> => item !== null);
  const exactEvents = responses.filter(event => {
    const fixture = object(event["fixture"]);
    return String(fixture?.["id"] ?? "").trim() === target.external_id;
  });
  if (exactEvents.length !== 1) {
    return {
      fixture_matched: false,
      source_timestamp_valid: false,
      bookmakers_seen: 0,
      complete_bookmaker_triplets: 0,
      incomplete_bookmakers: 0,
      quotes: [],
      reason: exactEvents.length === 0 ? "FIXTURE_ID_NOT_RETURNED" : "DUPLICATE_FIXTURE_ID_RESPONSE",
    };
  }

  const event = exactEvents[0]!;
  const fixture = object(event["fixture"]);
  const league = object(event["league"]);
  const fixtureTimestamp = Date.parse(String(fixture?.["date"] ?? ""));
  const kickoff = Date.parse(target.kickoff_at);
  const sourceTimestampRaw = String(event["update"] ?? "").trim();
  const sourceTimestamp = Date.parse(sourceTimestampRaw);
  const captured = Date.parse(capturedAt);
  const exactScope = normalized(league?.["country"]) === normalized(target.country) &&
    normalized(league?.["name"]) === normalized(target.competition);
  const exactKickoff = Number.isFinite(fixtureTimestamp) &&
    Number.isFinite(kickoff) &&
    Math.abs(fixtureTimestamp - kickoff) <= 4 * 60 * 60 * 1000;
  const sourceTimestampValid = Number.isFinite(sourceTimestamp) &&
    Number.isFinite(captured) &&
    Number.isFinite(kickoff) &&
    sourceTimestamp <= captured &&
    sourceTimestamp < kickoff &&
    kickoff - sourceTimestamp <= API_FOOTBALL_G3_PRICE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  if (!exactScope || !exactKickoff || !sourceTimestampValid) {
    return {
      fixture_matched: true,
      source_timestamp_valid: sourceTimestampValid,
      bookmakers_seen: 0,
      complete_bookmaker_triplets: 0,
      incomplete_bookmakers: 0,
      quotes: [],
      reason: !exactScope ? "FIXTURE_COUNTRY_OR_COMPETITION_MISMATCH"
        : !exactKickoff ? "FIXTURE_KICKOFF_MISMATCH"
        : "SOURCE_UPDATE_NOT_PREKICKOFF_OR_OUTSIDE_14_DAYS",
    };
  }

  const bookmakers = array(event["bookmakers"]).map(object)
    .filter((item): item is Record<string, unknown> => item !== null);
  const quotes: ApiFootballGlobalG3OddsQuote[] = [];
  let incompleteBookmakers = 0;
  let completeBookmakerTriplets = 0;
  for (const bookmaker of bookmakers) {
    const bookmakerName = String(bookmaker["name"] ?? "").trim();
    const bookmakerId = String(bookmaker["id"] ?? "").trim();
    if (!bookmakerName || !bookmakerId) {
      incompleteBookmakers++;
      continue;
    }
    const winnerBets = array(bookmaker["bets"]).map(object)
      .filter((bet): bet is Record<string, unknown> => bet !== null)
      .filter(bet => normalized(bet["name"]) === "match winner");
    // A duplicated full-time market is ambiguous. Do not mix it with another
    // bet ID or silently choose the first response object.
    if (winnerBets.length !== 1) {
      incompleteBookmakers++;
      continue;
    }
    const bet = winnerBets[0]!;
    const betId = String(bet["id"] ?? "").trim();
    const values = array(bet["values"]).map(object)
      .filter((value): value is Record<string, unknown> => value !== null);
    const mapped = new Map<string, Record<string, unknown>>();
    let ambiguous = false;
    for (const value of values) {
      const selection = mapFullTimeResult(value["value"], target.home_team, target.away_team);
      if (!selection) continue;
      if (mapped.has(selection)) ambiguous = true;
      mapped.set(selection, value);
    }
    if (ambiguous || !betId || !["1", "X", "2"].every(selection => mapped.has(selection))) {
      incompleteBookmakers++;
      continue;
    }
    const bookmakerQuotes: ApiFootballGlobalG3OddsQuote[] = [];
    let invalidPrice = false;
    for (const selection of ["1", "X", "2"] as const) {
      const value = mapped.get(selection)!;
      const price = Number(value["odd"]);
      if (value["suspended"] === true || !Number.isFinite(price) || price <= 1 || price > 1000) {
        invalidPrice = true;
        break;
      }
      const label = String(value["value"] ?? selection).trim();
      bookmakerQuotes.push({
        bookmaker_id: bookmakerId,
        bookmaker: bookmakerName,
        bet_id: betId,
        market_name: String(bet["name"] ?? "Match Winner"),
        selection_id: betId + ":" + selection,
        selection_label: label,
        selection,
        odds: price,
        price_timestamp: new Date(sourceTimestamp).toISOString(),
        provider_fixture_id: target.external_id,
        raw_event: event,
        raw_bookmaker: bookmaker,
        raw_bet: bet,
        raw_value: value,
      });
    }
    if (invalidPrice || bookmakerQuotes.length !== 3) {
      incompleteBookmakers++;
      continue;
    }
    completeBookmakerTriplets++;
    quotes.push(...bookmakerQuotes);
  }

  return {
    fixture_matched: true,
    source_timestamp_valid: true,
    bookmakers_seen: bookmakers.length,
    complete_bookmaker_triplets: completeBookmakerTriplets,
    incomplete_bookmakers: incompleteBookmakers,
    quotes,
    reason: quotes.length ? null : "NO_COMPLETE_FULL_TIME_1X2_BOOKMAKER_TRIPLETS",
  };
}
