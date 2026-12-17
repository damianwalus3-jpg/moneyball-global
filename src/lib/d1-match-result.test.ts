import { describe, expect, it } from "vitest";
import { getVerifiedD1MatchResult } from "./d1-match-result";

describe("verified D1 match results", () => {
  it("returns a confirmed score and source metadata", () => {
    expect(getVerifiedD1MatchResult({
      result_home_score: 2,
      result_away_score: 1,
      result_verified: 1,
      result_source: "FootyNomad+ESPN",
      result_finished_at: "2026-12-17T18:00:00.000Z",
    })).toEqual({
      homeScore: 2,
      awayScore: 1,
      source: "FootyNomad+ESPN",
      finishedAt: "2026-12-17T18:00:00.000Z",
    });
  });

  it("does not display an unverified score", () => {
    expect(getVerifiedD1MatchResult({
      result_home_score: 3,
      result_away_score: 0,
      result_verified: 0,
      result_source: "ESPN",
    })).toBeNull();
  });

  it("does not display an incomplete or invalid score even when marked verified", () => {
    expect(getVerifiedD1MatchResult({
      result_home_score: 1,
      result_away_score: null,
      result_verified: 1,
    })).toBeNull();
    expect(getVerifiedD1MatchResult({
      result_home_score: -1,
      result_away_score: 0,
      result_verified: 1,
    })).toBeNull();
  });
});
