import { describe, expect, it } from "vitest";
import {
  globalBetaAnalysisDisposition,
  hasGlobalBetaModelHistory,
  isGlobalBetaModelPick,
  isGlobalBetaPlaceholderPrediction,
  selectGlobalBetaAnalysisPicks,
  summarizeGlobalBetaCountryHistoryCoverage,
} from "./d1-global-beta-analysis";

describe("Global Beta analysis-only result handling", () => {
  it("requires ten verified prior matches for each GLOBAL team and at least 55% coverage", () => {
    expect(hasGlobalBetaModelHistory({ homeMatches: 10, awayMatches: 10, coveragePercent: 55 })).toBe(true);
    expect(hasGlobalBetaModelHistory({ homeMatches: 9, awayMatches: 12, coveragePercent: 75 })).toBe(false);
    expect(hasGlobalBetaModelHistory({ homeMatches: 10, awayMatches: 9, coveragePercent: 75 })).toBe(false);
    expect(hasGlobalBetaModelHistory({ homeMatches: 10, awayMatches: 10, coveragePercent: 54.9 })).toBe(false);
    expect(hasGlobalBetaModelHistory({ homeMatches: 10.5, awayMatches: 10, coveragePercent: 75 })).toBe(false);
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
      homeMatches: 9, awayMatches: 10, coveragePercent: 75,
    })).toEqual([]);
  });

  it("retains every real calculated market after the strict history gate", () => {
    const picks = [
      { market: "1X2", selection: "1", probability: 70 },
      { market: "1X2", selection: "X", probability: 21 },
      { market: "GOALS", selection: "—", probability: null },
    ];
    expect(selectGlobalBetaAnalysisPicks(picks, {
      homeMatches: 10, awayMatches: 11, coveragePercent: 60,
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


describe("Global Beta country history coverage diagnostics", () => {
  it("counts model-ready and insufficient-history fixtures per exact country", () => {
    expect(summarizeGlobalBetaCountryHistoryCoverage([
      { country: "Brazil", competition: "Serie A", home: "A", away: "B", homeMatches: 10, awayMatches: 11, coveragePercent: 60, hasHistory: true },
      { country: "Brazil", competition: "Serie B", home: "C", away: "D", homeMatches: 2, awayMatches: 0, coveragePercent: 15, hasHistory: false },
      { country: "Japan", competition: "J1 League", home: "E", away: "F", homeMatches: 0, awayMatches: 0, coveragePercent: 0, hasHistory: false },
      { country: "brazil", competition: "Serie C", home: "G", away: "H", homeMatches: 10, awayMatches: 10, coveragePercent: 56, hasHistory: true },
    ])).toEqual([
      { country: "Brazil", fixtures: 3, fixtures_with_history: 2, fixtures_without_history: 1 },
      { country: "Japan", fixtures: 1, fixtures_with_history: 0, fixtures_without_history: 1 },
    ]);
  });

  it("does not collapse different countries or infer history from row counts", () => {
    expect(summarizeGlobalBetaCountryHistoryCoverage([
      { country: "Congo", homeMatches: 8, awayMatches: 8, coveragePercent: 100, hasHistory: false },
      { country: "Democratic Republic of the Congo", homeMatches: 8, awayMatches: 8, coveragePercent: 100, hasHistory: false },
      { country: "", homeMatches: 0, awayMatches: 0, coveragePercent: 0, hasHistory: false },
    ])).toEqual([
      { country: "Congo", fixtures: 1, fixtures_with_history: 0, fixtures_without_history: 1 },
      { country: "Democratic Republic of the Congo", fixtures: 1, fixtures_with_history: 0, fixtures_without_history: 1 },
      { country: "Nieznany kraj", fixtures: 1, fixtures_with_history: 0, fixtures_without_history: 1 },
    ]);
  });
});
