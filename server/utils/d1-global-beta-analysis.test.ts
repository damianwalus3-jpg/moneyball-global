import { describe, expect, it } from "vitest";
import {
  globalBetaAnalysisDisposition,
  hasGlobalBetaModelHistory,
  isGlobalBetaModelPick,
  isGlobalBetaPlaceholderPrediction,
  selectGlobalBetaAnalysisPicks,
} from "./d1-global-beta-analysis";

describe("Global Beta analysis-only result handling", () => {
  it("uses the same minimum verified-history floor as production model evidence", () => {
    expect(hasGlobalBetaModelHistory({ homeMatches: 4, awayMatches: 4, coveragePercent: 55 })).toBe(true);
    expect(hasGlobalBetaModelHistory({ homeMatches: 3, awayMatches: 8, coveragePercent: 75 })).toBe(false);
    expect(hasGlobalBetaModelHistory({ homeMatches: 10, awayMatches: 4, coveragePercent: 54.9 })).toBe(false);
    expect(hasGlobalBetaModelHistory({ homeMatches: 4.5, awayMatches: 4, coveragePercent: 75 })).toBe(false);
  });

  it("accepts only real finite market probabilities, never placeholder rows", () => {
    expect(isGlobalBetaModelPick({ probability: 51.2, selection: "1" })).toBe(true);
    expect(isGlobalBetaModelPick({ probability: 0, selection: "X" })).toBe(true);
    expect(isGlobalBetaModelPick({ probability: null, selection: "—" })).toBe(false);
    expect(isGlobalBetaModelPick({ probability: 80, selection: "—" })).toBe(false);
    expect(isGlobalBetaModelPick({ probability: Infinity, selection: "1" })).toBe(false);
  });

  it("creates no forecast rows when same-country history is below the gate", () => {
    const picks = [
      { market: "1X2", selection: "1", probability: 70 },
      { market: "GOALS", selection: "OVER_2_5", probability: 62 },
    ];
    expect(selectGlobalBetaAnalysisPicks(picks, {
      homeMatches: 3, awayMatches: 9, coveragePercent: 75,
    })).toEqual([]);
  });

  it("retains every real calculated market after the strict history gate", () => {
    const picks = [
      { market: "1X2", selection: "1", probability: 70 },
      { market: "1X2", selection: "X", probability: 21 },
      { market: "GOALS", selection: "—", probability: null },
    ];
    expect(selectGlobalBetaAnalysisPicks(picks, {
      homeMatches: 4, awayMatches: 5, coveragePercent: 60,
    })).toEqual(picks.slice(0, 2));
  });

  it("hides only legacy Global Beta no-forecast placeholders", () => {
    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA",
      probability: null,
      selection: "—",
      data_coverage: { global_analysis_only: true, model_method: "NOT_CALCULATED" },
    })).toBe(true);

    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA",
      probability: 72.4,
      selection: "1",
      rejection_reason: null,
      decision_status: "ANALYSIS_ONLY",
      data_coverage: { global_analysis_only: true, model_method: "POISSON" },
    })).toBe(false);

    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0",
      probability: null,
      selection: "—",
      data_coverage: { model_method: "NOT_CALCULATED" },
    })).toBe(false);
  });

  it("hides old calculated picks that were incorrectly rejected for missing bookmaker odds", () => {
    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA",
      probability: 72,
      selection: "1",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
      decision_status: "REJECTED",
      data_coverage: { global_analysis_only: true, model_method: "POISSON" },
    })).toBe(true);
    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA",
      probability: 72,
      selection: "1",
      rejection_reason: null,
      decision_status: "ANALYSIS_ONLY",
      data_coverage: { global_analysis_only: true, model_method: "POISSON" },
    })).toBe(false);
  });

  it("marks forecasts as analysis only and never as an approved bet", () => {
    expect(globalBetaAnalysisDisposition()).toEqual({
      verdict: "ODRZUCONY",
      rejectionReason: null,
      decisionStatus: "ANALYSIS_ONLY",
    });
  });
});
