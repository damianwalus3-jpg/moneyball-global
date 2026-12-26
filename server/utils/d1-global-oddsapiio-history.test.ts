import { describe, expect, it } from "vitest";
import {
  ODDSAPIIO_HF_LICENSE,
  matchOddsApiIoPremierLeagueClosingRow,
  type OddsApiIoHistoricalClosingRow,
} from "./d1-global-oddsapiio-history";
import type { GlobalOwnerHistoryInput } from "./d1-global-owner-history-benchmark";

function target(overrides: Partial<GlobalOwnerHistoryInput> = {}): GlobalOwnerHistoryInput {
  return {
    id: "owner-match-1",
    source: "API-Football-Global-History",
    external_id: "fixture-1",
    country: "England",
    competition: "Premier League",
    gender: "men",
    home_team: "Wolverhampton Wanderers",
    away_team: "Manchester United",
    kickoff_at: "2026-01-03T12:30:00.000Z",
    home_score: 1,
    away_score: 4,
    ...overrides,
  };
}

function row(overrides: Partial<OddsApiIoHistoricalClosingRow> = {}): OddsApiIoHistoricalClosingRow {
  return {
    event_id: 64618978,
    sport: "Football",
    league: "England Premier League",
    league_slug: "england-premier-league",
    season: "2025-26",
    kickoff_utc: "2026-01-03T12:30:00.000Z",
    home_team: "Wolverhampton Wanderers",
    away_team: "Manchester United",
    home_score: 1,
    away_score: 4,
    result: "away",
    bookmaker: "Bet365",
    market: "ML",
    price_home: 5.0,
    price_draw: 4.1,
    price_away: 1.615,
    ...overrides,
  };
}

describe("Odds-API.io public Premier League closing archive matching", () => {
  it("accepts only exact England Premier League fixture, kickoff, ordered teams and FT score", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row(), [target()]);
    expect(result.reason).toBe("ACCEPTED");
    expect(result.matched?.target.id).toBe("owner-match-1");
    expect(result.matched?.quote).toMatchObject({
      provider: "Odds-API.io",
      bookmaker: "Bet365",
      price_timestamp: null,
      odds_1: 5,
      odds_x: 4.1,
      odds_2: 1.615,
      country: "England",
      competition: "England Premier League",
    });
    expect(result.matched?.quote.raw_row["source_license"]).toBe(ODDSAPIIO_HF_LICENSE);
  });

  it("accepts canonical team suffix variants using the shared conservative team matcher", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row({
      home_team: "Wolverhampton Wanderers FC",
      away_team: "Manchester United FC",
    }), [target()]);
    expect(result.reason).toBe("ACCEPTED");
  });

  it("rejects other competitions and countries even when the teams and result match", () => {
    expect(matchOddsApiIoPremierLeagueClosingRow(row({ league: "England Championship" }), [target()]).reason)
      .toBe("NOT_FOOTBALL_1X2");
    expect(matchOddsApiIoPremierLeagueClosingRow(row(), [target({ country: "Bahrain" })]).reason)
      .toBe("NO_EXACT_SCOPE_MATCH");
    // GLOBAL excludes geographic Europe, so this England-only sample can never
    // be used to benchmark a non-European fixture, even with matching team text.
    expect(matchOddsApiIoPremierLeagueClosingRow(row(), [target({ country: "Jamaica" })]).reason)
      .toBe("NO_EXACT_SCOPE_MATCH");
  });

  it("rejects reversed home and away teams", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row({
      home_team: "Manchester United",
      away_team: "Wolverhampton Wanderers",
    }), [target()]);
    expect(result.reason).toBe("TEAM_OR_TIME_MISMATCH");
  });

  it("rejects kickoff differences greater than six hours", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row({
      kickoff_utc: "2026-01-04T00:00:01.000Z",
    }), [target()]);
    expect(result.reason).toBe("TEAM_OR_TIME_MISMATCH");
  });

  it("rejects any full-time score disagreement", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row({ home_score: 2 }), [target()]);
    expect(result.reason).toBe("SCORE_MISMATCH");
  });

  it("rejects ambiguous duplicate owner targets with identical fixture identity", () => {
    const result = matchOddsApiIoPremierLeagueClosingRow(row(), [
      target({ id: "owner-match-1" }),
      target({ id: "owner-match-duplicate" }),
    ]);
    expect(result.reason).toBe("AMBIGUOUS_TARGET");
    expect(result.ambiguous).toBe(true);
  });

  it("rejects incomplete or invalid bookmaker triplets", () => {
    expect(matchOddsApiIoPremierLeagueClosingRow(row({ price_draw: null as unknown as number }), [target()]).reason)
      .toBe("INVALID_SOURCE_ROW");
    expect(matchOddsApiIoPremierLeagueClosingRow(row({ price_home: 1 }), [target()]).reason)
      .toBe("INVALID_SOURCE_ROW");
  });

  it("does not accept basketball or non-ML markets", () => {
    expect(matchOddsApiIoPremierLeagueClosingRow(row({ sport: "Basketball" }), [target()]).reason)
      .toBe("NOT_FOOTBALL_1X2");
    expect(matchOddsApiIoPremierLeagueClosingRow(row({ market: "Totals" }), [target()]).reason)
      .toBe("NOT_FOOTBALL_1X2");
  });
});
