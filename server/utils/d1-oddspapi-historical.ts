import { mapOddsPapiSelection } from "./d1-oddspapi";

/**
 * OddsPapi drops the live hasOdds flag after a fixture is settled. Its
 * historical-odds endpoint still serves the recorded price history for
 * statusId=2 fixtures, so never require hasOdds=true when discovering history.
 */
export function isOddsPapiSettledSoccerFixture(value: unknown): boolean {
  const item = object(value);
  return item !== null &&
    Number(item["sportId"]) === 10 &&
    Number(item["statusId"]) === 2;
}

/** Query settled fixtures without hasOdds/bookmakers, which would filter out history-bearing finished matches. */
export function buildOddsPapiSettledFixturesPath(tournamentId: number): string {
  if (!Number.isSafeInteger(tournamentId) || tournamentId <= 0) {
    throw new Error("ODDSPAPI_INVALID_TOURNAMENT_ID");
  }
  return "/fixtures?tournamentId=" + encodeURIComponent(String(tournamentId)) +
    "&statusId=2&language=en";
}

export interface OddsPapiHistoricalMarketDefinition {
  [key: string]: unknown;
  marketId: string;
  marketName: string;
  period: string;
  marketType: string;
  outcomes: Array<{ outcomeId: string; outcomeName: string }>;
}

export interface OddsPapiHistoricalFixture {
  fixtureId: string;
  startTime: string;
  participant1Name: string;
  participant2Name: string;
  categoryName: string;
  tournamentName: string;
  statusId: number;
  hasOdds: boolean;
}

export interface OddsPapiHistoricalQuote {
  bookmakerSlug: string;
  bookmaker: string;
  marketId: string;
  marketName: string;
  outcomeId: string;
  outcomeName: string;
  selection: "1" | "X" | "2";
  odds: number;
  priceTimestamp: string;
  rawPrice: Record<string, unknown>;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function safeArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function selectOddsPapiFullTime1X2Market(value: unknown): OddsPapiHistoricalMarketDefinition | null {
  const candidates = safeArray(value).map(object).filter(
    (item): item is Record<string, unknown> => item !== null,
  );
  const matches = candidates.filter(item =>
    Number(item["sportId"]) === 10 &&
    item["playerProp"] === false &&
    String(item["period"] ?? "").trim().toLowerCase() === "fulltime" &&
    (String(item["marketType"] ?? "").trim().toLowerCase() === "1x2" ||
      /full.?time result|match winner/i.test(String(item["marketName"] ?? ""))),
  );
  if (matches.length !== 1) return null;
  const market = matches[0]!;
  const outcomes = safeArray(market["outcomes"]).map(object).filter(
    (item): item is Record<string, unknown> => item !== null,
  );
  const mapped = outcomes.map(item => ({
    outcomeId: String(item["outcomeId"] ?? "").trim(),
    outcomeName: String(item["outcomeName"] ?? "").trim(),
  })).filter(item => item.outcomeId && item.outcomeName);
  const selections = new Set(mapped.map(item => {
    const result = mapOddsPapiSelection(
      { marketType: "1x2", marketName: "Full Time Result", period: "fulltime" },
      item.outcomeName,
    );
    return result?.selection ?? "";
  }));
  if (mapped.length !== 3 || selections.size !== 3 ||
      !["1", "X", "2"].every(selection => selections.has(selection))) return null;
  return {
    marketId: String(market["marketId"] ?? "").trim(),
    marketName: String(market["marketName"] ?? "Full Time Result").trim(),
    period: "fulltime",
    marketType: "1x2",
    outcomes: mapped,
  };
}

/**
 * Reconstruct only a complete pre-kickoff 1/X/2 board for one bookmaker.
 * Each outcome uses its latest price-change record no later than kickoff and
 * no earlier than 14 days before kickoff. The provider's active flag describes
 * current availability, not historical availability at createdAt, so it is
 * retained as source metadata and never used to rewrite the historical price.
 */
export function parseOddsPapiHistoricalTriplets(
  payload: unknown,
  fixtureId: string,
  kickoffAt: string,
  market: OddsPapiHistoricalMarketDefinition,
  allowedBookmakerSlugs: readonly string[],
): OddsPapiHistoricalQuote[] {
  const root = object(payload);
  if (!root || String(root["fixtureId"] ?? "") !== fixtureId) return [];
  const bookmakers = object(root["bookmakers"]);
  if (!bookmakers) return [];
  const kickoff = Date.parse(kickoffAt);
  if (!Number.isFinite(kickoff)) return [];
  const minTime = kickoff - 14 * 24 * 60 * 60 * 1000;
  const allowed = new Set(allowedBookmakerSlugs.map(value => value.trim().toLowerCase()).filter(Boolean));
  if (!allowed.size || !market.marketId) return [];

  const catalogue = new Map(market.outcomes.map(outcome => {
    const mapped = mapOddsPapiSelection(
      { marketType: market.marketType, marketName: market.marketName, period: market.period },
      outcome.outcomeName,
    );
    return [outcome.outcomeId, { ...outcome, selection: mapped?.selection ?? "" }];
  }));
  const output: OddsPapiHistoricalQuote[] = [];

  for (const [bookmakerSlug, bookmakerValue] of Object.entries(bookmakers)) {
    const slug = bookmakerSlug.trim().toLowerCase();
    const baseSlug = slug.split("+", 1)[0] ?? slug;
    if (!allowed.has(slug) && !allowed.has(baseSlug)) continue;
    const bookmakerRecord = object(bookmakerValue);
    const markets = object(bookmakerRecord?.["markets"]);
    const marketRecord = object(markets?.[market.marketId]);
    const outcomes = object(marketRecord?.["outcomes"]);
    if (!outcomes) continue;

    const selected = new Map<string, OddsPapiHistoricalQuote>();
    for (const [outcomeId, outcomeValue] of Object.entries(outcomes)) {
      const catalogueOutcome = catalogue.get(outcomeId);
      if (!catalogueOutcome || !["1", "X", "2"].includes(catalogueOutcome.selection)) continue;
      const outcomeRecord = object(outcomeValue);
      const players = object(outcomeRecord?.["players"]);
      const history = safeArray(players?.["0"]).map(object).filter(
        (item): item is Record<string, unknown> => item !== null,
      );
      const eligible = history.map(item => ({
        item,
        timestamp: Date.parse(String(item["createdAt"] ?? "")),
      })).filter(item =>
        Number.isFinite(item.timestamp) &&
        item.timestamp >= minTime &&
        item.timestamp <= kickoff,
      ).sort((a, b) => a.timestamp - b.timestamp);
      const latest = eligible[eligible.length - 1];
      if (!latest) continue;
      const odds = Number(latest.item["price"]);
      if (!Number.isFinite(odds) || odds <= 1 || odds > 1000) continue;
      const priceTimestamp = new Date(latest.timestamp).toISOString();
      selected.set(catalogueOutcome.selection, {
        bookmakerSlug,
        bookmaker: bookmakerSlug.replace(/\+/g, " ").trim(),
        marketId: market.marketId,
        marketName: market.marketName,
        outcomeId,
        outcomeName: catalogueOutcome.outcomeName,
        selection: catalogueOutcome.selection as "1" | "X" | "2",
        odds,
        priceTimestamp,
        rawPrice: latest.item,
      });
    }

    const one = selected.get("1");
    const draw = selected.get("X");
    const two = selected.get("2");
    if (!one || !draw || !two) continue;
    const timestamps = [Date.parse(one.priceTimestamp), Date.parse(draw.priceTimestamp), Date.parse(two.priceTimestamp)];
    if (Math.max(...timestamps) - Math.min(...timestamps) > 60 * 60 * 1000) continue;
    output.push(one, draw, two);
  }
  return output;
}
