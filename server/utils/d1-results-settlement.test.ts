import { describe, expect, it } from "vitest";
import {
  calculateD1PredictionSettlement,
  classifyApiFootballFixtureStatus,
  getVerifiedApiFootballScore,
  getRotatingBatchOffset,
  isExactApiFootballMatch,
  shouldFetchPublicResultFallback,
  resolveD1PredictionSettlementStatus,
  getD1MatchTerminalStatus,
  assertD1BatchSucceeded,
  isD1PendingSettlementStatus,
  isD1RejectedPredictionForSettlement,
  shouldIgnoreD1RejectedPredictionForSettlement,
  isD1GlobalAnalysisOnlyPrediction,
  D1_PENDING_RESULT_LOOKBACK_MS,
  getD1PendingResultCutoffIso,
} from "./d1-results-settlement";

describe("pending result retry window", () => {
  it("keeps the whole current season eligible for late independent results", () => {
    const now = new Date("2026-12-18T12:00:00.000Z");
    expect(D1_PENDING_RESULT_LOOKBACK_MS).toBe(180 * 24 * 60 * 60 * 1000);
    expect(getD1PendingResultCutoffIso(now)).toBe("2026-06-21T12:00:00.000Z");
  });
});

describe("API-Football result status", () => {
  it.each(["FT", "AET", "PEN"])("%s is a final result", (status) => {
    expect(classifyApiFootballFixtureStatus(status)).toBe("finished");
  });
  it.each(["PST", "CANC", "ABD"])("%s voids an unplayed fixture", (status) => {
    expect(classifyApiFootballFixtureStatus(status)).toBe("void");
  });
  it.each(["1H", "HT", "2H", "ET", "LIVE", "SUSP"])("%s is never settled", (status) => {
    expect(classifyApiFootballFixtureStatus(status)).toBe("live");
  });
  it("does not accept missing or negative scores as a verified result", () => {
    expect(getVerifiedApiFootballScore({fixture_id:"1",status_short:"FT",kickoff_at:null,home_team:"A",away_team:"B",home_score:null,away_score:1})).toBeNull();
    expect(getVerifiedApiFootballScore({fixture_id:"1",status_short:"FT",kickoff_at:null,home_team:"A",away_team:"B",home_score:-1,away_score:1})).toBeNull();
  });
  it("accepts only a final status with integer scores", () => {
    expect(getVerifiedApiFootballScore({fixture_id:"1",status_short:"FT",kickoff_at:null,home_team:"A",away_team:"B",home_score:2,away_score:1})).toEqual({home:2,away:1});
    expect(getVerifiedApiFootballScore({fixture_id:"1",status_short:"1H",kickoff_at:null,home_team:"A",away_team:"B",home_score:2,away_score:1})).toBeNull();
  });
});

describe("API-Football fixture identity", () => {
  const match = { external_id:"123", kickoff_at:"2026-12-17T19:00:00.000Z", home_team:"Club Brugge", away_team:"KAA Gent" };
  const fixture = { fixture_id:"123", status_short:"FT", kickoff_at:"2026-12-17T19:00:00.000Z", home_team:"Club Brugge", away_team:"KAA Gent", home_score:2, away_score:1 };
  it("requires the exact provider fixture ID, teams and near-identical kickoff", () => {
    expect(isExactApiFootballMatch(match, fixture)).toBe(true);
    expect(isExactApiFootballMatch(match, {...fixture,fixture_id:"124"})).toBe(false);
    expect(isExactApiFootballMatch(match, {...fixture,away_team:"Anderlecht"})).toBe(false);
    expect(isExactApiFootballMatch(match, {...fixture,kickoff_at:"2026-12-18T05:30:00.000Z"})).toBe(false);
  });
});

describe("rotating due-match batch offset", () => {
  it("cycles through every full batch before returning to the first", () => {
    expect(getRotatingBatchOffset(1000, 0, 400)).toBe(0);
    expect(getRotatingBatchOffset(1000, 1, 400)).toBe(400);
    expect(getRotatingBatchOffset(1000, 2, 400)).toBe(800);
    expect(getRotatingBatchOffset(1000, 3, 400)).toBe(0);
  });
  it("keeps small queues at offset zero and safely handles invalid sizes", () => {
    expect(getRotatingBatchOffset(300, 10, 400)).toBe(0);
    expect(getRotatingBatchOffset(1000, 0, 0)).toBe(0);
  });
});

describe("public result fallback decision", () => {
  const match = { external_id:"123", kickoff_at:"2026-12-17T19:00:00.000Z", home_team:"Club Brugge", away_team:"KAA Gent" };
  const fixture = { fixture_id:"123", status_short:"NS", kickoff_at:"2026-12-17T19:00:00.000Z", home_team:"Club Brugge", away_team:"KAA Gent", home_score:null, away_score:null };

  it.each(["NS", "TBD", "1H", "LIVE", "SUSP"])("tries independent feeds when API-Football is %s", (status) => {
    expect(shouldFetchPublicResultFallback(match, {...fixture, status_short:status})).toBe(true);
  });
  it("tries independent feeds when API-Football marks FT but omits a valid score", () => {
    expect(shouldFetchPublicResultFallback(match, {...fixture, status_short:"FT", home_score:2, away_score:null})).toBe(true);
  });
  it("does not need fallback when API-Football provides a verified final score or void status", () => {
    expect(shouldFetchPublicResultFallback(match, {...fixture, status_short:"FT", home_score:2, away_score:1})).toBe(false);
    expect(shouldFetchPublicResultFallback(match, {...fixture, status_short:"PST"})).toBe(false);
  });
  it("requires public fallback when the fixture identity is not exact", () => {
    expect(shouldFetchPublicResultFallback(match, {...fixture, away_team:"Anderlecht"})).toBe(true);
  });
});

describe("D1 prediction settlement", () => {
  it("settles 1X2 and double chance outcomes", () => {
    expect(calculateD1PredictionSettlement("1X2","1",2,0)).toBe("won");
    expect(calculateD1PredictionSettlement("1X2","X",2,0)).toBe("lost");
    expect(calculateD1PredictionSettlement("DOUBLE_CHANCE","1X",0,0)).toBe("won");
    expect(calculateD1PredictionSettlement("DC","12",1,1)).toBe("lost");
  });
  it("settles all supported goal markets", () => {
    expect(calculateD1PredictionSettlement("GOALS","UNDER_3.5",0,3)).toBe("won");
    expect(calculateD1PredictionSettlement("GOALS","BTTS_YES",1,1)).toBe("won");
    expect(calculateD1PredictionSettlement("GOALS","BTTS_NO",0,2)).toBe("won");
    expect(calculateD1PredictionSettlement("GOALS","OVER_2.5",2,1)).toBe("won");
    expect(calculateD1PredictionSettlement("GOALS","UNDER_3.5",2,1)).toBe("won");
    expect(calculateD1PredictionSettlement("GOALS","OVER_3.5",2,1)).toBe("lost");
  });
  it("leaves unsupported markets and picks unsettled", () => {
    expect(calculateD1PredictionSettlement("GOALS","ASIAN_HANDICAP",2,1)).toBeNull();
    expect(calculateD1PredictionSettlement("1X2","HOME",2,1)).toBeNull();
  });
});


describe("complete active-market settlement matrix", () => {
  it.each([
    ["1X2 home", "1X2", "1", 2, 0, "won"],
    ["1X2 draw", "1X2", "X", 1, 1, "won"],
    ["1X2 away", "1X2", "2", 0, 2, "won"],
    ["1X2 incorrect home", "1X2", "1", 0, 2, "lost"],
    ["double chance 1X on home", "DOUBLE_CHANCE", "1X", 2, 0, "won"],
    ["double chance 1X on draw", "DOUBLE_CHANCE", "1X", 1, 1, "won"],
    ["double chance 1X against away", "DOUBLE_CHANCE", "1X", 0, 2, "lost"],
    ["double chance X2 on draw", "DC", "X2", 1, 1, "won"],
    ["double chance X2 on away", "DC", "X2", 0, 2, "won"],
    ["double chance X2 against home", "DC", "X2", 2, 0, "lost"],
    ["double chance 12 on home", "DOUBLE_CHANCE", "12", 2, 0, "won"],
    ["double chance 12 on away", "DOUBLE_CHANCE", "12", 0, 2, "won"],
    ["double chance 12 against draw", "DOUBLE_CHANCE", "12", 1, 1, "lost"],
    ["BTTS yes when both score", "GOALS", "BTTS_YES", 2, 1, "won"],
    ["BTTS yes when away scores zero", "GOALS", "BTTS_YES", 2, 0, "lost"],
    ["BTTS no when one side scores zero", "GOALS", "BTTS_NO", 0, 2, "won"],
    ["BTTS no when both score", "GOALS", "BTTS_NO", 1, 1, "lost"],
    ["over 1.5 at two goals", "GOALS", "OVER_1.5", 1, 1, "won"],
    ["under 1.5 at one goal", "GOALS", "UNDER_1.5", 1, 0, "won"],
    ["over 2.5 at three goals", "GOALS", "OVER_2.5", 2, 1, "won"],
    ["under 2.5 at two goals", "GOALS", "UNDER_2.5", 1, 1, "won"],
    ["over 3.5 at four goals", "GOALS", "OVER_3.5", 2, 2, "won"],
    ["under 3.5 at three goals", "GOALS", "UNDER_3.5", 2, 1, "won"],
  ] as const)(
    "calculates %s from the confirmed full-time score",
    (_label, market, selection, home, away, expected) => {
      expect(calculateD1PredictionSettlement(market, selection, home, away)).toBe(expected);
    },
  );

  it.each([
    ["production DOUBLE_CHANCE / 1X", "DOUBLE_CHANCE", "1X", 1, 1, "won"],
    ["production GOALS / BTTS_YES", "GOALS", "BTTS_YES", 2, 1, "won"],
    ["production GOALS / BTTS_YES losing case", "GOALS", "BTTS_YES", 2, 0, "lost"],
  ] as const)(
    "resolves the stored coupon market snapshot: %s",
    (_label, market, selection, home, away, expected) => {
      expect(resolveD1PredictionSettlementStatus(
        "pending", market, selection, { home, away }, null,
      )).toBe(expected);
    },
  );

  it("does not settle invalid scores, unsupported markets or ambiguous selections", () => {
    expect(calculateD1PredictionSettlement("DOUBLE_CHANCE", "1X", -1, 0)).toBeNull();
    expect(calculateD1PredictionSettlement("GOALS", "BTTS_YES", 1.5, 1)).toBeNull();
    expect(calculateD1PredictionSettlement("GOALS", "ASIAN_HANDICAP", 2, 1)).toBeNull();
    expect(resolveD1PredictionSettlementStatus(
      "pending", "GOALS", "YES", { home: 2, away: 1 }, null,
    )).toBeNull();
    expect(resolveD1PredictionSettlementStatus(
      "pending", "DOUBLE_CHANCE", "1X", null, null,
    )).toBeNull();
  });
});

describe("retry-safe D1 prediction settlement", () => {
  const result = { home: 2, away: 1 };

  it("treats pending, open and in-play records as unsettled", () => {
    expect(isD1PendingSettlementStatus("pending")).toBe(true);
    expect(isD1PendingSettlementStatus("OPEN")).toBe(true);
    expect(isD1PendingSettlementStatus("in_play")).toBe(true);
    expect(isD1PendingSettlementStatus("in play")).toBe(true);
    expect(isD1PendingSettlementStatus(null)).toBe(true);
    expect(isD1PendingSettlementStatus("won")).toBe(false);
    expect(isD1PendingSettlementStatus("lost")).toBe(false);
  });

  it("recognizes explicitly rejected model candidates as non-settleable diagnostics", () => {
    expect(isD1RejectedPredictionForSettlement("ODRZUCONY", "REJECTED")).toBe(true);
    expect(isD1RejectedPredictionForSettlement("odrzucony", null)).toBe(true);
    expect(isD1RejectedPredictionForSettlement(null, "rejected")).toBe(true);
    expect(isD1RejectedPredictionForSettlement("WYBRANY", "FINAL")).toBe(false);
    expect(isD1RejectedPredictionForSettlement(null, null)).toBe(false);
  });

  it("keeps rejection filtering isolated when one verified result serves both scopes", () => {
    expect(shouldIgnoreD1RejectedPredictionForSettlement(
      "europe", false, true, "ODRZUCONY", null,
    )).toBe(true);
    expect(shouldIgnoreD1RejectedPredictionForSettlement(
      "global", true, true, "ODRZUCONY", "REJECTED",
    )).toBe(false);
    expect(shouldIgnoreD1RejectedPredictionForSettlement(
      "both", true, true, "ODRZUCONY", "REJECTED",
    )).toBe(false);
    expect(shouldIgnoreD1RejectedPredictionForSettlement(
      "both", false, true, "ODRZUCONY", "REJECTED",
    )).toBe(true);
    expect(shouldIgnoreD1RejectedPredictionForSettlement(
      "both", false, false, "ODRZUCONY", "REJECTED",
    )).toBe(false);
  });

  it("reuses previously settled outcomes so a retry can finish pending coupon legs", () => {
    expect(resolveD1PredictionSettlementStatus("won", "1X2", "1", result, null)).toBe("won");
    expect(resolveD1PredictionSettlementStatus("lost", "1X2", "1", result, null)).toBe("lost");
    expect(resolveD1PredictionSettlementStatus("void", "1X2", "1", result, null)).toBe("void");
  });

  it("does not overwrite a terminal prediction outcome when a later replay is attempted", () => {
    expect(resolveD1PredictionSettlementStatus("lost", "1X2", "1", result, null)).toBe("lost");
  });

  it("calculates outcomes only for pending predictions", () => {
    expect(resolveD1PredictionSettlementStatus("pending", "1X2", "1", result, null)).toBe("won");
    expect(resolveD1PredictionSettlementStatus("open", "1X2", "1", result, null)).toBe("won");
    expect(resolveD1PredictionSettlementStatus("in_play", "1X2", "2", result, null)).toBe("lost");
    expect(resolveD1PredictionSettlementStatus(null, "1X2", "1", result, null)).toBe("won");
    expect(resolveD1PredictionSettlementStatus("pending", "1X2", "1", null, "Confirmed cancellation")).toBe("void");
    expect(resolveD1PredictionSettlementStatus("pending", "1X2", "1", null, null)).toBeNull();
    expect(resolveD1PredictionSettlementStatus("unknown", "1X2", "1", result, null)).toBeNull();
  });

  it("resolves legacy formats from prediction_type and pick without guessing ambiguous selections", () => {
    expect(resolveD1PredictionSettlementStatus(
      "pending", "legacy-market", "—", result, null, "1X2", "HOME",
    )).toBe("won");
    expect(resolveD1PredictionSettlementStatus(
      "pending", "1X2", "—", result, null, "DC", "HOME - DRAW",
    )).toBe("won");
    expect(resolveD1PredictionSettlementStatus(
      "pending", "GOALS", "OVER 2.5", result, null,
    )).toBe("won");
    expect(resolveD1PredictionSettlementStatus(
      "pending", "BTTS", "YES", result, null,
    )).toBe("won");
    expect(resolveD1PredictionSettlementStatus(
      "pending", "GOALS", "YES", result, null,
    )).toBeNull();
  });
});

describe("D1 terminal match status mapping", () => {
  it("preserves postponed, cancelled and abandoned reasons independently", () => {
    expect(getD1MatchTerminalStatus("PST")).toBe("postponed");
    expect(getD1MatchTerminalStatus("CANC")).toBe("cancelled");
    expect(getD1MatchTerminalStatus("ABD")).toBe("abandoned");
    expect(getD1MatchTerminalStatus("FT")).toBe("finished");
  });
});


describe("D1 settlement batch success guard", () => {
  it("accepts a fully successful D1 batch", () => {
    expect(() => assertD1BatchSucceeded([{ success: true }, { success: true }], "prediction update")).not.toThrow();
  });

  it("throws when any prediction or coupon-leg statement fails", () => {
    expect(() => assertD1BatchSucceeded(
      [{ success: true }, { success: false }, { success: true }],
      "coupon leg update",
    )).toThrow("coupon leg update: D1 batch statement failed at index 1");
  });

  it("accepts an empty batch without inventing a failure", () => {
    expect(() => assertD1BatchSucceeded([], "empty update")).not.toThrow();
  });
});


describe("Global Beta analysis-only result settlement gate", () => {
  it.each([
    [{ global_analysis_only: true }, true],
    ['{"global_analysis_only":true}', true],
    ['{"global_analysis_only":"true"}', true],
    [{ global_analysis_only: 1 }, true],
    [{ global_analysis_only: false }, false],
    ['{"global_analysis_only":false}', false],
    [{ model_coverage: 90 }, false],
    [null, false],
    ["invalid-json", false],
    [["global_analysis_only"], false],
  ])("detects analysis-only metadata %j", (coverage, expected) => {
    expect(isD1GlobalAnalysisOnlyPrediction(coverage)).toBe(expected);
  });
});
