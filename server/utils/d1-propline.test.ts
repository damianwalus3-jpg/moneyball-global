import { describe, expect, it } from "vitest";
import {
  americanToDecimalOdds,
  listActivePropLineSoccerCatalog,
  diagnosePropLineSportCoverage,
  parsePropLineBulkOdds,
  propLineSportAliasesForTarget,
  selectPropLineSportKeys,
  type PropLineTarget,
} from "./d1-propline";

const target: PropLineTarget = {
  id: "owner-match-1",
  owner_id: "owner-1",
  country: "United States",
  competition: "MLS",
  home_team: "Inter Miami",
  away_team: "Orlando City",
  kickoff_at: "2026-12-25T19:00:00.000Z",
  status: "scheduled",
};
const now = Date.parse("2026-12-25T18:00:00.000Z");
const baseEvent = {
  id: "prop-line-event-1",
  sport_key: "soccer_mls",
  home_team: "Inter Miami CF",
  away_team: "Orlando City SC",
  commence_time: "2026-12-25T19:00:00.000Z",
  live: false,
  bookmakers: [{
    key: "pinnacle",
    title: "Pinnacle",
    markets: [{
      key: "h2h",
      last_update: "2026-12-25T17:59:30.000Z",
      suspended_at: null,
      outcomes: [
        { name: "Inter Miami", side: "home", price: -150, last_seen_at: "2026-12-25T17:59:30.000Z", last_change_at: "2026-12-25T17:50:00.000Z" },
        { name: "Orlando City", side: "away", price: 250, last_seen_at: "2026-12-25T17:59:30.000Z", last_change_at: "2026-12-25T17:48:00.000Z" },
        { name: "Draw", side: "draw", price: 300, last_seen_at: "2026-12-25T17:59:30.000Z", last_change_at: "2026-12-25T17:49:00.000Z" },
      ],
    }],
  }],
};

describe("PropLine live soccer catalog diagnostics", () => {
  it("returns only unique active soccer sport keys with safe titles", () => {
    expect(listActivePropLineSoccerCatalog([
      { key: "soccer_brazil_serie_a", title: "Brazil Serie A", active: true },
      { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX", active: true },
      { key: "soccer_brazil_serie_a", title: "Duplicate Brazil", active: true },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League", active: true },
      { key: "soccer_england_premier_league", title: "England Premier League", active: true },
      { key: "soccer_japan_j1", title: "Japan J1", active: false },
      { key: "basketball_nba", title: "NBA", active: true },
      { key: "soccer bad key", title: "Malformed", active: true },
    ])).toEqual([
      { key: "soccer_brazil_serie_a", title: "Brazil Serie A" },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League" },
      { key: "soccer_england_premier_league", title: "England Premier League" },
      { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX" },
    ]);
  });

  it("caps the diagnostic catalogue at 150 active soccer keys", () => {
    const sports = Array.from({ length: 180 }, (_, index) => ({
      key: "soccer_test_" + String(index).padStart(3, "0"),
      title: "Soccer Test " + index,
      active: true,
    }));
    expect(listActivePropLineSoccerCatalog(sports)).toHaveLength(150);
  });
});

describe("PropLine free-tier GLOBAL scope mapping", () => {
  it("uses only explicit country and competition combinations", () => {
    expect(propLineSportAliasesForTarget("United States", "MLS")).toEqual(["soccer_mls"]);
    expect(propLineSportAliasesForTarget("Brazil", "Serie A")).toContain("soccer_brasileirao");
    expect(propLineSportAliasesForTarget("Argentina", "Liga Profesional")).toContain("soccer_argentina_primera");
    expect(propLineSportAliasesForTarget("Saudi Arabia", "Saudi Pro League")).toContain("soccer_saudi_pro");
    expect(propLineSportAliasesForTarget("Brazil", "Serie B")).toContain("soccer_brazil_serie_b");
    expect(propLineSportAliasesForTarget("Japan", "J1 League")).toContain("soccer_japan_j_league");
    expect(propLineSportAliasesForTarget("Japan", "J2 League")).toContain("soccer_japan_j2_league");
    expect(propLineSportAliasesForTarget("Mexico", "Liga MX")).toContain("soccer_liga_mx");
    expect(propLineSportAliasesForTarget("Australia", "A-League")).toContain("soccer_a_league");
    expect(propLineSportAliasesForTarget("South America", "Copa Libertadores")).toEqual(["soccer_copa_libertadores"]);
    expect(propLineSportAliasesForTarget("World", "Copa Sudamericana")).toEqual(["soccer_copa_sudamericana"]);
    expect(propLineSportAliasesForTarget("Egypt", "Premier League")).toEqual([]);
    expect(propLineSportAliasesForTarget("Libya", "Premier League")).toContain("soccer_libya_premier_league");
    expect(propLineSportAliasesForTarget("Jamaica", "Premier League")).toContain("soccer_jamaica_premier_league");
    expect(propLineSportAliasesForTarget("Morocco", "Botola Pro")).toContain("soccer_morocco_botola_pro");
    expect(propLineSportAliasesForTarget("Bahrain", "Premier League")).toContain("soccer_bahrain_premier_league");
  });

  it("explains unsupported free-tier country/competition coverage without guessing sport keys", () => {
    const diagnostics = diagnosePropLineSportCoverage(
      [
        { key: "soccer_mls", title: "MLS", active: true },
      ],
      [
        target,
        { ...target, id: "mauritania-1", country: "Mauritania", competition: "Premier League" },
        { ...target, id: "iran-1", country: "Iran", competition: "Persian Gulf Pro League" },
      ],
    );
    expect(diagnostics).toEqual([
      {
        country: "Iran",
        competition: "Persian Gulf Pro League",
        fixture_count: 1,
        reason: "sport_not_active",
        candidate_sport_keys: ["soccer_iran_pro_league", "soccer_iran_persian_gulf_pro_league"],
      },
      {
        country: "Mauritania",
        competition: "Premier League",
        fixture_count: 1,
        reason: "competition_not_mapped",
        candidate_sport_keys: [],
      },
    ]);
  });

  it("distinguishes known aliases that are absent from the provider's active catalogue", () => {
    const diagnostics = diagnosePropLineSportCoverage(
      [{ key: "soccer_mls", title: "MLS", active: true }],
      [{ ...target, id: "libya-1", country: "Libya", competition: "Premier League" }],
    );
    expect(diagnostics).toEqual([{
      country: "Libya",
      competition: "Premier League",
      fixture_count: 1,
      reason: "sport_not_active",
      candidate_sport_keys: ["soccer_libya_premier_league", "soccer_libyan_premier_league"],
    }]);
  });

  it("maps only real non-European active leagues from the production PropLine catalogue", () => {
    const actualCatalogue = [
      { key: "soccer_a_league", title: "A-League", active: true },
      { key: "soccer_argentina_primera", title: "Liga Profesional", active: true },
      { key: "soccer_brasileirao", title: "Brasileirão", active: true },
      { key: "soccer_la_liga", title: "La Liga", active: true },
      { key: "soccer_serie_a", title: "Serie A", active: true },
      { key: "soccer_bundesliga", title: "Bundesliga", active: true },
      { key: "soccer_ligue_1", title: "Ligue 1", active: true },
      { key: "soccer_eredivisie", title: "Eredivisie", active: true },
      { key: "soccer_primeira_liga", title: "Primeira Liga", active: true },
      { key: "soccer_copa_libertadores", title: "Copa Libertadores", active: true },
      { key: "soccer_copa_sudamericana", title: "Copa Sudamericana", active: true },
      { key: "soccer_japan_j_league", title: "J1 League", active: true },
      { key: "soccer_japan_j2_league", title: "J2 League", active: true },
      { key: "soccer_liga_mx", title: "Liga MX", active: true },
      { key: "soccer_mls", title: "MLS", active: true },
      { key: "soccer_saudi_pro", title: "Saudi Pro League", active: true },
      { key: "soccer_belgium_pro_league", title: "Belgian Pro League", active: true },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League", active: true },
      { key: "soccer_epl", title: "EPL", active: true },
    ];
    const targets = [
      { ...target, id: "au", country: "Australia", competition: "A-League" },
      { ...target, id: "ar", country: "Argentina", competition: "Liga Profesional" },
      { ...target, id: "br", country: "Brazil", competition: "Brasileirão" },
      { ...target, id: "lib", country: "South America", competition: "Copa Libertadores" },
      { ...target, id: "sud", country: "World", competition: "Copa Sudamericana" },
      { ...target, id: "j1", country: "Japan", competition: "J1 League" },
      { ...target, id: "j2", country: "Japan", competition: "J2 League" },
      { ...target, id: "mx", country: "Mexico", competition: "Liga MX" },
      { ...target, id: "us", country: "United States", competition: "MLS" },
      { ...target, id: "sa", country: "Saudi Arabia", competition: "Saudi Pro League" },
      { ...target, id: "be", country: "Belgium", competition: "Pro League" },
      { ...target, id: "eg", country: "Egypt", competition: "Premier League" },
      { ...target, id: "en", country: "England", competition: "Premier League" },
    ];
    const selected = selectPropLineSportKeys(actualCatalogue, targets);
    expect([...selected.keys()].sort()).toEqual([
      "soccer_a_league",
      "soccer_argentina_primera",
      "soccer_brasileirao",
      "soccer_copa_libertadores",
      "soccer_copa_sudamericana",
      "soccer_japan_j2_league",
      "soccer_japan_j_league",
      "soccer_liga_mx",
      "soccer_mls",
      "soccer_saudi_pro",
    ]);
    const selectedIds = [...selected.values()].flat().map(row => row.id);
    expect(selectedIds).not.toContain("be");
    expect(selectedIds).not.toContain("eg");
    expect(selectedIds).not.toContain("en");
  });

  it("selects only aliases confirmed active in the provider sports catalogue", () => {
    const selected = selectPropLineSportKeys([
      { key: "soccer_mls", title: "MLS", active: true },
      { key: "soccer_epl", title: "EPL", active: true },
      { key: "soccer_saudi_professional_league", title: "Saudi Pro", active: false },
    ], [target]);
    expect([...selected.keys()]).toEqual(["soccer_mls"]);
    expect(selected.get("soccer_mls")?.map(row => row.id)).toEqual(["owner-match-1"]);
  });
});

describe("PropLine price normalization", () => {
  it("converts American prices to decimal odds without rounding the input incorrectly", () => {
    expect(americanToDecimalOdds(-110)).toBe(1.9091);
    expect(americanToDecimalOdds(150)).toBe(2.5);
    expect(americanToDecimalOdds(0)).toBeNull();
    expect(americanToDecimalOdds(Number.NaN)).toBeNull();
  });
});

describe("PropLine bulk 1X2 matching", () => {
  it("accepts a complete ordered pre-match bookmaker triplet with real source timestamps", () => {
    const result = parsePropLineBulkOdds([baseEvent], [target], "soccer_mls", now);
    expect(result).toHaveLength(3);
    expect(result.map(row => row.selection).sort()).toEqual(["1", "2", "X"]);
    expect(result.every(row => row.matchId === target.id)).toBe(true);
    expect(result.every(row => row.fixtureId === "prop-line-event-1")).toBe(true);
    expect(result.every(row => row.bookmaker === "Pinnacle")).toBe(true);
    expect(result.find(row => row.selection === "1")?.odds).toBe(1.6667);
    expect(result.every(row => row.priceTimestamp === "2026-12-25T17:59:30.000Z")).toBe(true);
  });

  it("rejects reversed teams, live fixtures and incomplete or stale triplets", () => {
    const reversed = {
      ...baseEvent,
      home_team: "Orlando City SC",
      away_team: "Inter Miami CF",
      bookmakers: baseEvent.bookmakers,
    };
    const live = { ...baseEvent, live: true };
    const incomplete = {
      ...baseEvent,
      bookmakers: [{
        ...baseEvent.bookmakers[0]!,
        markets: [{
          ...baseEvent.bookmakers[0]!.markets[0]!,
          outcomes: baseEvent.bookmakers[0]!.markets[0]!.outcomes.slice(0, 2),
        }],
      }],
    };
    const stale = {
      ...baseEvent,
      bookmakers: [{
        ...baseEvent.bookmakers[0]!,
        markets: [{
          ...baseEvent.bookmakers[0]!.markets[0]!,
          last_update: "2026-12-25T10:00:00.000Z",
          outcomes: baseEvent.bookmakers[0]!.markets[0]!.outcomes.map(outcome => ({
            ...outcome,
            last_seen_at: "2026-12-25T10:00:00.000Z",
          })),
        }],
      }],
    };
    expect(parsePropLineBulkOdds([reversed, live, incomplete, stale], [target], "soccer_mls", now)).toEqual([]);
  });

  it("rejects a triplet when the provider omits outcome-level last-seen timestamps", () => {
    const noOutcomeTimestamp = {
      ...baseEvent,
      bookmakers: [{
        ...baseEvent.bookmakers[0]!,
        markets: [{
          ...baseEvent.bookmakers[0]!.markets[0]!,
          outcomes: baseEvent.bookmakers[0]!.markets[0]!.outcomes.map(({ last_seen_at, ...outcome }) => outcome),
        }],
      }],
    };
    expect(parsePropLineBulkOdds([noOutcomeTimestamp], [target], "soccer_mls", now)).toEqual([]);
  });

  it("rejects unrecognized, exchange and DFS books even when they return a complete 1X2 row", () => {
    for (const bookmakerKey of ["sleeper", "parlayplay", "betfair_ex", "polymarket", "unknown_book"]) {
      const event = {
        ...baseEvent,
        bookmakers: [{
          ...baseEvent.bookmakers[0],
          key: bookmakerKey,
          title: bookmakerKey,
        }],
      };
      expect(parsePropLineBulkOdds([event], [target], "soccer_mls", now)).toEqual([]);
    }
  });

  it("accepts documented Belgian books and recognized global sportsbooks", () => {
    for (const bookmakerKey of ["ladbrokes_be", "napoleon", "toto", "bovada", "pinnacle", "bet365"]) {
      const event = {
        ...baseEvent,
        bookmakers: [{
          ...baseEvent.bookmakers[0],
          key: bookmakerKey,
          title: bookmakerKey,
        }],
      };
      const result = parsePropLineBulkOdds([event], [target], "soccer_mls", now);
      expect(result).toHaveLength(3);
      expect(result.every(row => row.bookmakerKey === bookmakerKey)).toBe(true);
    }
  });

  it("keeps all source-specific DFS, exchange and copy-book variants out", () => {
    for (const bookmakerKey of [
      "prizepicks", "underdog", "sleeper", "kalshi", "polymarket",
      "betfair_ex", "betdaq", "matchbook", "smarkets", "novig", "prophetx",
      "sxbet", "pred", "hyperliquid", "thrillzz", "sportzino",
      "dk_predictions", "sportsbetting_ag", "betano_uk",
    ]) {
      const event = {
        ...baseEvent,
        bookmakers: [{
          ...baseEvent.bookmakers[0],
          key: bookmakerKey,
          title: bookmakerKey,
        }],
      };
      expect(parsePropLineBulkOdds([event], [target], "soccer_mls", now)).toEqual([]);
    }
  });

  it("accepts a documented traditional sportsbook", () => {
    const event = {
      ...baseEvent,
      bookmakers: [{
        ...baseEvent.bookmakers[0],
        key: "unibet",
        title: "Unibet",
      }],
    };
    const result = parsePropLineBulkOdds([event], [target], "soccer_mls", now);
    expect(result).toHaveLength(3);
    expect(result.every(row => row.bookmakerKey === "unibet")).toBe(true);
  });

  it("excludes synthetic DFS and prediction-market prices", () => {
    const event = {
      ...baseEvent,
      bookmakers: [
        { ...baseEvent.bookmakers[0]!, key: "prizepicks", title: "PrizePicks" },
        { ...baseEvent.bookmakers[0]!, key: "kalshi", title: "Kalshi" },
      ],
    };
    expect(parsePropLineBulkOdds([event], [target], "soccer_mls", now)).toEqual([]);
  });

  it("fails closed when multiple provider fixtures map to one owner target", () => {
    const duplicate = { ...baseEvent, id: "prop-line-event-2" };
    expect(parsePropLineBulkOdds([baseEvent, duplicate], [target], "soccer_mls", now)).toEqual([]);
  });

  it("fails closed when one provider fixture could map to multiple owner targets", () => {
    const secondTarget = { ...target, id: "owner-match-2" };
    expect(parsePropLineBulkOdds([baseEvent], [target, secondTarget], "soccer_mls", now)).toEqual([]);
  });
});


describe("PropLine additional soccer match markets", () => {
  it("maps game totals, Double Chance and BTTS to exact Moneyball market selections", () => {
    const seenAt = "2026-12-25T17:59:30.000Z";
    const market = (key: string, outcomes: Array<Record<string, unknown>>, team?: string) => ({
      key,
      last_update: seenAt,
      suspended_at: null,
      ...(team ? { team } : { team: null }),
      outcomes,
    });
    const baseBook = baseEvent.bookmakers[0]!;
    const event = {
      ...baseEvent,
      bookmakers: [{
        ...baseBook,
        markets: [
          ...baseBook.markets,
          market("totals", [
            { name: "Over", point: 1.5, price: -250, last_seen_at: seenAt },
            { name: "Under", point: 1.5, price: 180, last_seen_at: seenAt },
          ]),
          market("totals", [
            { name: "Over", point: 2.5, price: -110, last_seen_at: seenAt },
            { name: "Under", point: 2.5, price: -110, last_seen_at: seenAt },
          ], "Inter Miami CF"),
          market("double_chance", [
            { name: "Inter Miami or Draw", price: -450, last_seen_at: seenAt },
            { name: "Inter Miami or Orlando City", price: -300, last_seen_at: seenAt },
            { name: "Draw or Orlando City", price: -400, last_seen_at: seenAt },
          ]),
          market("both_teams_to_score", [
            { name: "Yes", price: -105, last_seen_at: seenAt },
            { name: "No", price: -115, last_seen_at: seenAt },
          ]),
        ],
      }],
    };

    const result = parsePropLineBulkOdds([event], [target], "soccer_mls", now);
    const goals = result.filter(row => row.mappedMarket === "GOALS");
    const doubleChance = result.filter(row => row.mappedMarket === "DOUBLE_CHANCE");

    expect(result.filter(row => row.mappedMarket === "1X2")).toHaveLength(3);
    expect(goals.map(row => row.selection).sort()).toEqual([
      "BTTS_NO", "BTTS_YES", "OVER_1.5", "UNDER_1.5",
    ]);
    expect(doubleChance.map(row => row.selection).sort()).toEqual(["12", "1X", "X2"]);
    expect(goals.every(row => row.matchId === target.id && row.bookmaker === "Pinnacle")).toBe(true);
    expect(result.find(row => row.selection === "OVER_1.5")?.odds).toBe(1.4);
    // Team totals must not be mistaken for the whole-match goals market.
    expect(goals.some(row => row.marketId === "totals_2_5")).toBe(false);
  });

  it("rejects incomplete or stale goal-market pairs", () => {
    const baseBook = baseEvent.bookmakers[0]!;
    const incomplete = {
      ...baseEvent,
      bookmakers: [{
        ...baseBook,
        markets: [{
          key: "totals",
          team: null,
          last_update: "2026-12-25T17:59:30.000Z",
          outcomes: [
            { name: "Over", point: 1.5, price: -250, last_seen_at: "2026-12-25T17:59:30.000Z" },
          ],
        }],
      }],
    };
    const stale = {
      ...baseEvent,
      bookmakers: [{
        ...baseBook,
        markets: [{
          key: "both_teams_to_score",
          last_update: "2026-12-25T17:59:30.000Z",
          outcomes: [
            { name: "Yes", price: -105, last_seen_at: "2026-12-25T17:00:00.000Z" },
            { name: "No", price: -115, last_seen_at: "2026-12-25T17:00:00.000Z" },
          ],
        }],
      }],
    };
    expect(parsePropLineBulkOdds([incomplete, stale], [target], "soccer_mls", now)).toEqual([]);
  });
});


describe("PropLine separate EUROPA scope mapping", () => {
  it("maps exact European country/competition aliases only in the Europe scope", () => {
    expect(propLineSportAliasesForTarget("Belgium", "Pro League", "europe"))
      .toContain("soccer_belgium_pro_league");
    expect(propLineSportAliasesForTarget("England", "Premier League", "europe"))
      .toContain("soccer_epl");
    expect(propLineSportAliasesForTarget("Spain", "La Liga", "europe"))
      .toContain("soccer_la_liga");
    expect(propLineSportAliasesForTarget("Belgium", "Pro League")).toEqual([]);
    expect(propLineSportAliasesForTarget("Egypt", "Premier League", "europe")).toEqual([]);
    expect(propLineSportAliasesForTarget("Brazil", "Serie A", "europe")).toEqual([]);
  });

  it("only queries active European sport keys for EUROPA targets", () => {
    const sports = [
      { key: "soccer_belgium_pro_league", title: "Belgian Pro League", active: true },
      { key: "soccer_epl", title: "EPL", active: true },
      { key: "soccer_brasileirao", title: "Brasileirão", active: true },
      { key: "soccer_bundesliga", title: "Bundesliga", active: true },
      { key: "soccer_eredivisie", title: "Eredivisie", active: true },
      { key: "soccer_la_liga", title: "La Liga", active: true },
      { key: "soccer_ligue_1", title: "Ligue 1", active: true },
      { key: "soccer_primeira_liga", title: "Primeira Liga", active: true },
      { key: "soccer_serie_a", title: "Serie A", active: true },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League", active: true },
    ];
    const targets = [
      { ...target, id: "be", country: "Belgium", competition: "Pro League" },
      { ...target, id: "eng", country: "England", competition: "Premier League" },
      { ...target, id: "br", country: "Brazil", competition: "Serie A" },
      { ...target, id: "es", country: "Spain", competition: "La Liga" },
      { ...target, id: "it", country: "Italy", competition: "Serie A" },
      { ...target, id: "de", country: "Germany", competition: "Bundesliga" },
      { ...target, id: "fr", country: "France", competition: "Ligue 1" },
      { ...target, id: "nl", country: "Netherlands", competition: "Eredivisie" },
      { ...target, id: "pt", country: "Portugal", competition: "Primeira Liga" },
      { ...target, id: "eg", country: "Egypt", competition: "Premier League" },
    ];
    const selected = selectPropLineSportKeys(sports, targets, "europe");
    expect([...selected.keys()].sort()).toEqual([
      "soccer_belgium_pro_league", "soccer_bundesliga", "soccer_epl",
      "soccer_eredivisie", "soccer_la_liga", "soccer_ligue_1",
      "soccer_primeira_liga", "soccer_serie_a",
    ]);
    expect([...selected.values()].flat().map(row => row.id).sort()).toEqual(["be", "de", "eng", "es", "fr", "it", "nl", "pt"]);
  });
});


describe("PropLine multiple totals lines", () => {
  it("extracts complete Over/Under pairs separately when one market contains multiple points", () => {
    const seenAt = "2026-12-25T17:59:30.000Z";
    const event = {
      ...baseEvent,
      bookmakers: [{
        ...baseEvent.bookmakers[0]!,
        markets: [{
          key: "totals",
          team: null,
          last_update: seenAt,
          suspended_at: null,
          outcomes: [
            { name: "Over", point: 1.5, side: "over", price: -250, last_seen_at: seenAt },
            { name: "Under", point: 1.5, side: "under", price: 180, last_seen_at: seenAt },
            { name: "Over", point: 2.5, side: "over", price: -110, last_seen_at: seenAt },
            { name: "Under", point: 2.5, side: "under", price: -110, last_seen_at: seenAt },
          ],
        }],
      }],
    };
    const result = parsePropLineBulkOdds([event], [target], "soccer_mls", now);
    expect(result.map(row => row.selection).sort()).toEqual([
      "OVER_1.5", "OVER_2.5", "UNDER_1.5", "UNDER_2.5",
    ]);
    expect(result.map(row => row.marketId).sort()).toEqual([
      "totals_1_5", "totals_1_5", "totals_2_5", "totals_2_5",
    ]);
  });
});
