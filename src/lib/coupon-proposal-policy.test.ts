import { describe, expect, it } from "vitest";
import { buildEuropeanCouponProposalPlan, buildEuropeanModelTrackingPlan, getEuropeanModelTrackingOutcome, isEuropeanWaitingForFreshQuote, selectEuropeanModelTrackingMatchIds } from "./coupon-proposal-policy";

describe("EUROPA quote-free coupon proposal planner", () => {
  it("waits only for true missing fresh-quote rejections, not a price that fails EV", () => {
    expect(isEuropeanWaitingForFreshQuote({
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
    })).toBe(true);
    expect(isEuropeanWaitingForFreshQuote({
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
    })).toBe(true);
    expect(isEuropeanWaitingForFreshQuote({
      verdict: "ODRZUCONY",
      rejection_reason: "Świeży kurs istnieje, ale EV modelu jest niższe niż wymagane +3%.",
    })).toBe(false);
    expect(isEuropeanWaitingForFreshQuote({
      verdict: "WYBRANY",
      rejection_reason: null,
    })).toBe(false);
  });

  it("keeps qualified candidates when no bookmaker price exists", () => {
    const groups = buildEuropeanCouponProposalPlan([
      { predictionId: "p1", matchId: "m1", calibratedProbability: 79 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: 74 },
      { predictionId: "p3", matchId: "m3", calibratedProbability: 69 },
    ]);
    expect(groups.filter(group => group.proposalType === "MAIN")).toHaveLength(3);
    expect(groups.find(group => group.proposalType === "MEGA")?.predictionIds).toEqual(["p1", "p2", "p3"]);
    expect(groups.find(group => group.proposalType === "TADZIA")?.predictionIds).toEqual(["p1", "p2", "p3"]);
    expect(groups.some(group => group.proposalType === "JACKPOT")).toBe(false);
  });

  it("requires three calibrated probabilities of at least 80 for JACKPOT", () => {
    const groups = buildEuropeanCouponProposalPlan([
      { predictionId: "p1", matchId: "m1", calibratedProbability: 81 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: 80 },
      { predictionId: "p3", matchId: "m3", calibratedProbability: 79.99 },
      { predictionId: "p4", matchId: "m4", calibratedProbability: 76 },
    ]);
    expect(groups.some(group => group.proposalType === "JACKPOT")).toBe(false);
  });

  it("does not put the same match twice in a proposal and keeps its strongest market prediction", () => {
    const groups = buildEuropeanCouponProposalPlan([
      { predictionId: "weak", matchId: "same-match", calibratedProbability: 68 },
      { predictionId: "strong", matchId: "same-match", calibratedProbability: 91 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: 85 },
      { predictionId: "p3", matchId: "m3", calibratedProbability: 82 },
      { predictionId: "p4", matchId: "m4", calibratedProbability: 78 },
    ]);
    expect(groups.find(group => group.proposalType === "MEGA")?.predictionIds).toEqual(["strong", "p2", "p3"]);
    expect(groups.find(group => group.proposalType === "JACKPOT")?.predictionIds).toEqual(["strong", "p2", "p3"]);
    expect(groups.every(group => new Set(group.predictionIds).size === group.predictionIds.length)).toBe(true);
  });

  it("does not construct a proposal from probabilities at or below 65 or invalid rows", () => {
    const groups = buildEuropeanCouponProposalPlan([
      { predictionId: "p1", matchId: "m1", calibratedProbability: 65 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: Number.NaN },
      { predictionId: "p3", matchId: "", calibratedProbability: 91 },
      { predictionId: "", matchId: "m4", calibratedProbability: 92 },
      { predictionId: "p5", matchId: "m5", calibratedProbability: 101 },
    ]);
    expect(groups).toEqual([]);
  });

  it("has no quote, EV, stake or payout fields in its inputs or output", () => {
    const groups = buildEuropeanCouponProposalPlan([
      { predictionId: "p1", matchId: "m1", calibratedProbability: 90 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: 85 },
      { predictionId: "p3", matchId: "m3", calibratedProbability: 82 },
    ]);
    expect(groups.every(group => Object.keys(group).sort().join(",") === "predictionIds,proposalType")).toBe(true);
  });


  it("builds up to three independent one-leg recommendations by calibrated win probability without odds inputs", () => {
    const plan = buildEuropeanModelTrackingPlan([
      { predictionId: "p1", matchId: "m1", calibratedProbability: 79 },
      { predictionId: "p2", matchId: "m2", calibratedProbability: 74 },
      { predictionId: "p3", matchId: "m3", calibratedProbability: 71 },
      { predictionId: "p4", matchId: "m4", calibratedProbability: 69 },
      { predictionId: "p5", matchId: "m5", calibratedProbability: 64 },
    ]);
    expect(plan).toEqual([
      { proposalType: "MAIN", predictionIds: ["p1"] },
      { proposalType: "MAIN", predictionIds: ["p2"] },
      { proposalType: "MAIN", predictionIds: ["p3"] },
    ]);
  });

  it("keeps only the strongest selection per fixture and rejects the 65% boundary", () => {
    const plan = buildEuropeanModelTrackingPlan([
      { predictionId: "lower", matchId: "same", calibratedProbability: 70 },
      { predictionId: "higher", matchId: "same", calibratedProbability: 76 },
      { predictionId: "boundary", matchId: "other", calibratedProbability: 65 },
      { predictionId: "next", matchId: "third", calibratedProbability: 73 },
    ]);
    expect(plan).toEqual([
      { proposalType: "MAIN", predictionIds: ["higher"] },
      { proposalType: "MAIN", predictionIds: ["next"] },
    ]);
  });

  it("limits model tracking to three unique picks per day and ignores already saved predictions", () => {
    expect(selectEuropeanModelTrackingMatchIds(
      ["already", "new-1", "already", "new-2", "new-3", "new-4"],
      ["already"],
      3,
    )).toEqual(["new-1", "new-2"]);
    expect(selectEuropeanModelTrackingMatchIds(["new-1", "new-2"], ["a", "b", "c"], 3))
      .toEqual([]);
  });

  it("settles only complete verified scores for model tracking picks", () => {
    expect(getEuropeanModelTrackingOutcome(
      { market: "1X2", selection: "1" },
      { verified: false, home_score: 2, away_score: 0 },
    )).toBeNull();
    expect(getEuropeanModelTrackingOutcome(
      { market: "1X2", selection: "1" },
      { verified: true, home_score: null, away_score: null },
    )).toBeNull();
    expect(getEuropeanModelTrackingOutcome(
      { market: "1X2", selection: "1" },
      { verified: true, home_score: 2, away_score: 0 },
    )).toBe("won");
    expect(getEuropeanModelTrackingOutcome(
      { market: "GOALS", selection: "OVER_2.5" },
      { verified: true, home_goals: 1, away_goals: 1 },
    )).toBe("lost");
  });
});
