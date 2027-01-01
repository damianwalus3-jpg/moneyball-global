import { describe, expect, it } from "vitest";
import {
  buildOddsPapiSettledFixturesPath,
  isOddsPapiSettledSoccerFixture,
  parseOddsPapiHistoricalTriplets,
  selectOddsPapiFullTime1X2Market,
  type OddsPapiHistoricalMarketDefinition,
} from "./d1-oddspapi-historical";

const market: OddsPapiHistoricalMarketDefinition = {
  marketId: "101",
  marketName: "Full Time Result",
  period: "fulltime",
  marketType: "1x2",
  outcomes: [
    { outcomeId: "101", outcomeName: "1" },
    { outcomeId: "102", outcomeName: "X" },
    { outcomeId: "103", outcomeName: "2" },
  ],
};

const kickoff = "2026-10-10T15:00:00.000Z";
const at = (hoursBefore: number) =>
  new Date(Date.parse(kickoff) - hoursBefore * 60 * 60 * 1000).toISOString();

function historyPrice(price: number, hoursBefore: number, active = true) {
  return { createdAt: at(hoursBefore), price, active, limit: 500, exchangeMeta: null };
}

function fixturePayload(overrides: {
  home?: unknown[];
  draw?: unknown[];
  away?: unknown[];
  fixtureId?: string;
} = {}) {
  return {
    fixtureId: overrides.fixtureId ?? "id-fixture-1",
    bookmakers: {
      "bwin.be": {
        markets: {
          "101": {
            outcomes: {
              "101": { players: { "0": overrides.home ?? [historyPrice(2.1, 24)] } },
              "102": { players: { "0": overrides.draw ?? [historyPrice(3.2, 23.5)] } },
              "103": { players: { "0": overrides.away ?? [historyPrice(3.7, 23)] } },
            },
          },
        },
      },
    },
  };
}

describe("OddsPapi finished fixture discovery", () => {
  it("requests settled fixtures without hasOdds or bookmaker live-board filters", () => {
    const url = new URL("https://api.oddspapi.io/v4" + buildOddsPapiSettledFixturesPath(12345));
    expect(url.pathname).toBe("/v4/fixtures");
    expect(url.searchParams.get("tournamentId")).toBe("12345");
    expect(url.searchParams.get("statusId")).toBe("2");
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.has("hasOdds")).toBe(false);
    expect(url.searchParams.has("bookmakers")).toBe(false);
  });

  it("accepts a settled soccer fixture when the live hasOdds flag is false", () => {
    expect(isOddsPapiSettledSoccerFixture({
      fixtureId: "id-finished",
      sportId: 10,
      statusId: 2,
      hasOdds: false,
    })).toBe(true);
    expect(isOddsPapiSettledSoccerFixture({
      fixtureId: "id-finished",
      sportId: 10,
      statusId: 2,
      hasOdds: true,
    })).toBe(true);
  });

  it("rejects upcoming, live, cancelled, non-soccer, and malformed fixtures", () => {
    expect(isOddsPapiSettledSoccerFixture({ sportId: 10, statusId: 0 })).toBe(false);
    expect(isOddsPapiSettledSoccerFixture({ sportId: 10, statusId: 1 })).toBe(false);
    expect(isOddsPapiSettledSoccerFixture({ sportId: 10, statusId: 3 })).toBe(false);
    expect(isOddsPapiSettledSoccerFixture({ sportId: 11, statusId: 2 })).toBe(false);
    expect(isOddsPapiSettledSoccerFixture(null)).toBe(false);
  });

  it("rejects invalid tournament IDs", () => {
    expect(() => buildOddsPapiSettledFixturesPath(0)).toThrow("ODDSPAPI_INVALID_TOURNAMENT_ID");
    expect(() => buildOddsPapiSettledFixturesPath(Number.NaN)).toThrow("ODDSPAPI_INVALID_TOURNAMENT_ID");
  });
});

describe("OddsPapi historical G3 1X2", () => {
  it("selects exactly one full-time, non-player 1X2 catalogue market with 1/X/2", () => {
    const selected = selectOddsPapiFullTime1X2Market([
      {
        marketId: 101, marketName: "Full Time Result", marketType: "1x2",
        period: "fulltime", playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 101, outcomeName: "1" },
          { outcomeId: 102, outcomeName: "X" },
          { outcomeId: 103, outcomeName: "2" },
        ],
      },
      {
        marketId: 102, marketName: "Half Time Result", marketType: "1x2",
        period: "first_half", playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 201, outcomeName: "1" },
          { outcomeId: 202, outcomeName: "X" },
          { outcomeId: 203, outcomeName: "2" },
        ],
      },
    ]);
    expect(selected).toEqual(market);
  });

  it("selects the soccer full-time 1X2 zero-handicap market when the optional playerProp flag is omitted", () => {
    const selected = selectOddsPapiFullTime1X2Market([
      {
        marketId: 101, marketName: "Full Time Result", marketType: "1x2",
        period: "fulltime", handicap: 0, sportId: 10,
        outcomes: [
          { outcomeId: 101, outcomeName: "1" },
          { outcomeId: 102, outcomeName: "X" },
          { outcomeId: 103, outcomeName: "2" },
        ],
      },
      {
        marketId: 1101, marketName: "Asian Handicap 1X2", marketType: "1x2",
        period: "fulltime", handicap: 0.5, playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 1101, outcomeName: "1" },
          { outcomeId: 1102, outcomeName: "X" },
          { outcomeId: 1103, outcomeName: "2" },
        ],
      },
      {
        marketId: 2101, marketName: "First Half Result", marketType: "1x2",
        period: "p1", handicap: 0, playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 2101, outcomeName: "1" },
          { outcomeId: 2102, outcomeName: "X" },
          { outcomeId: 2103, outcomeName: "2" },
        ],
      },
    ]);
    expect(selected).toEqual(market);
  });

  it("ignores a same-name market whose marketType is not 1x2", () => {
    const selected = selectOddsPapiFullTime1X2Market([
      {
        marketId: 101, marketName: "Full Time Result", marketType: "1x2",
        period: "fulltime", handicap: 0, playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 101, outcomeName: "1" },
          { outcomeId: 102, outcomeName: "X" },
          { outcomeId: 103, outcomeName: "2" },
        ],
      },
      {
        marketId: 999, marketName: "Match Winner", marketType: "moneyline",
        period: "fulltime", handicap: 0, playerProp: false, sportId: 10,
        outcomes: [
          { outcomeId: 991, outcomeName: "Home" },
          { outcomeId: 992, outcomeName: "Away" },
        ],
      },
    ]);
    expect(selected).toEqual(market);
  });

  it("rejects a catalogue without a complete and unique 1/X/2 market", () => {
    expect(selectOddsPapiFullTime1X2Market([
      { marketId: 101, marketName: "Full Time Result", marketType: "1x2", period: "fulltime",
        playerProp: false, sportId: 10, outcomes: [{ outcomeId: 1, outcomeName: "1" }, { outcomeId: 2, outcomeName: "X" }] },
    ])).toBeNull();
    expect(selectOddsPapiFullTime1X2Market([
      ...[1, 2].map(marketId => ({
        marketId, marketName: "Full Time Result", marketType: "1x2", period: "fulltime",
        playerProp: false, sportId: 10,
        outcomes: [{ outcomeId: 1, outcomeName: "1" }, { outcomeId: 2, outcomeName: "X" }, { outcomeId: 3, outcomeName: "2" }],
      })),
    ])).toBeNull();
  });

  it("returns only one bookmaker's complete 1/X/2 with source timestamps before kickoff", () => {
    const quotes = parseOddsPapiHistoricalTriplets(
      fixturePayload(), "id-fixture-1", kickoff, market, ["bwin.be"],
    );
    expect(quotes).toHaveLength(3);
    expect(quotes.map(item => item.selection).sort()).toEqual(["1", "2", "X"]);
    expect(quotes.every(item => Date.parse(item.priceTimestamp) < Date.parse(kickoff))).toBe(true);
    expect(quotes.every(item => Date.parse(item.priceTimestamp) >= Date.parse(kickoff) - 14 * 86400_000)).toBe(true);
    expect(new Set(quotes.map(item => item.bookmakerSlug))).toEqual(new Set(["bwin.be"]));
  });

  it("uses the last price-change record before kickoff, ignoring a later post-kickoff change", () => {
    const quotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [
        historyPrice(2.0, 48),
        { createdAt: new Date(Date.parse(kickoff) + 60_000).toISOString(), price: 2.2, active: false },
      ],
      draw: [historyPrice(3.2, 47.5)],
      away: [historyPrice(3.7, 47)],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(quotes.find(item => item.selection === "1")?.odds).toBe(2.0);
    expect(quotes.find(item => item.selection === "1")?.priceTimestamp).toBe(at(48));
  });

  it("accepts null or missing active flags; only an explicit false marks a price inactive", () => {
    const nullQuotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [{ ...historyPrice(2.0, 24), active: null }],
      draw: [{ ...historyPrice(3.0, 23.8), active: null }],
      away: [{ ...historyPrice(4.0, 23.6), active: null }],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(nullQuotes).toHaveLength(3);

    const missingQuotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [{ createdAt: at(24), price: 2.0 }],
      draw: [{ createdAt: at(23.8), price: 3.0 }],
      away: [{ createdAt: at(23.6), price: 4.0 }],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(missingQuotes).toHaveLength(3);
  });

  it("uses the last pre-kickoff price even when its current active flag is false", () => {
    const quotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [historyPrice(2.0, 48, true), historyPrice(2.1, 24, false)],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(quotes.find(item => item.selection === "1")?.odds).toBe(2.1);
    expect(quotes.find(item => item.selection === "1")?.priceTimestamp).toBe(at(24));
  });

  it("uses the last available pre-kickoff price even when it is older than 14 days", () => {
    const quotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [historyPrice(2.0, 24 * 35)],
      draw: [historyPrice(3.0, 24 * 35 + 0.1)],
      away: [historyPrice(4.0, 24 * 35 + 0.2)],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(quotes).toHaveLength(3);
    expect(quotes.find(item => item.selection === "1")?.odds).toBe(2.0);
  });

  it("rejects future prices, invalid odds and incomplete triplets", () => {
    expect(parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [{ createdAt: new Date(Date.parse(kickoff) + 1000).toISOString(), price: 2, active: true }],
    }), "id-fixture-1", kickoff, market, ["bwin.be"])).toHaveLength(0);
    expect(parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [historyPrice(1, 24)],
    }), "id-fixture-1", kickoff, market, ["bwin.be"])).toHaveLength(0);
    expect(parseOddsPapiHistoricalTriplets(fixturePayload({
      draw: [],
    }), "id-fixture-1", kickoff, market, ["bwin.be"])).toHaveLength(0);
  });

  it("excludes a price timestamp equal to kickoff because the closing cut is strictly pre-start", () => {
    const quotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [{ createdAt: kickoff, price: 2.1, active: true }],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(quotes).toHaveLength(0);
  });

  it("rejects a three-selection board whose timestamp spread exceeds one hour", () => {
    const quotes = parseOddsPapiHistoricalTriplets(fixturePayload({
      home: [historyPrice(2.0, 25)],
      draw: [historyPrice(3.0, 23)],
      away: [historyPrice(4.0, 22)],
    }), "id-fixture-1", kickoff, market, ["bwin.be"]);
    expect(quotes).toHaveLength(0);
  });

  it("does not combine selections across different bookmakers or unrequested bookmaker slugs", () => {
    const payload = {
      fixtureId: "id-fixture-1",
      bookmakers: {
        "bwin.be": { markets: { "101": { outcomes: {
          "101": { players: { "0": [historyPrice(2.0, 24)] } },
          "102": { players: { "0": [historyPrice(3.0, 24)] } },
        } } } },
        "pinnacle+30": { markets: { "101": { outcomes: {
          "103": { players: { "0": [historyPrice(4.0, 24)] } },
        } } } },
      },
    };
    expect(parseOddsPapiHistoricalTriplets(
      payload, "id-fixture-1", kickoff, market, ["bwin.be", "pinnacle"],
    )).toHaveLength(0);
    expect(parseOddsPapiHistoricalTriplets(
      payload, "id-fixture-1", kickoff, market, ["bwin.be"],
    )).toHaveLength(0);
  });

  it("rejects a response belonging to another fixture", () => {
    expect(parseOddsPapiHistoricalTriplets(
      fixturePayload(), "different-fixture", kickoff, market, ["bwin.be"],
    )).toHaveLength(0);
  });
});
