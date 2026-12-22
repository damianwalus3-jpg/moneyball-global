import { describe, expect, it } from "vitest";
import {
  globalBetaAnalysisDisposition,
  hasGlobalBetaModelHistory,
  isGlobalBetaModelPick,
  isGlobalBetaPlaceholderPrediction,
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
      data_coverage: { global_analysis_only: true, model_method: "POISSON" },
    })).toBe(false);

    expect(isGlobalBetaPlaceholderPrediction({
      model_version: "MONEYBALL D1 POISSON 1.0",
      probability: null,
      selection: "—",
      data_coverage: { model_method: "NOT_CALCULATED" },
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
