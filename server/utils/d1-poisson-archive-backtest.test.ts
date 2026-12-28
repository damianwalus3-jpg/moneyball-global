describe("paired MEGA model-package comparison", () => {
  function packagePicks(candidateMode: boolean): CouponPackageHistoricalPick[] {
    const picks: CouponPackageHistoricalPick[] = [];
    for (let day = 0; day < 100; day += 1) {
      const kickoff = new Date(Date.UTC(2026, 0, 1 + day, 12)).toISOString();
      for (let leg = 0; leg < 9; leg += 1) {
        picks.push({
          fixture_id: day * 20 + leg + 1,
          league_id: 100 + leg,
          kickoff_at: kickoff,
          probability_percent: 90 - leg,
          hit: candidateMode ? leg >= 3 : false,
        });
      }
    }
    return picks;
  }

  it("compares baseline and candidate on the same Brussels dates and fixed 60/20/20 blocks", () => {
    const result = compareThreeLegMegaPackageModels(
      packagePicks(false),
      packagePicks(true),
    );
    expect(result.development.paired_packages).toBe(120);
    expect(result.validation.paired_packages).toBe(40);
    expect(result.holdout.paired_packages).toBe(40);
    expect(result.development.baseline.wins).toBe(0);
    expect(result.development.candidate.wins).toBe(120);
    expect(result.validation.hit_rate_change_percentage_points).toBe(100);
    expect(result.holdout.hit_rate_change_percentage_points).toBe(100);
    expect(result.development.baseline_full_package_days).toBe(60);
    expect(result.development.candidate_full_package_days).toBe(60);
  });

  it("does not shift the holdout window when the candidate lacks complete package supply", () => {
    const baseline = packagePicks(false);
    const candidate = packagePicks(true).filter((pick) => {
      const day = Math.floor((pick.fixture_id - 1) / 20);
      return day < 70;
    });
    const result = compareThreeLegMegaPackageModels(baseline, candidate);
    expect(result.development.baseline_full_package_days).toBe(60);
    expect(result.development.candidate_full_package_days).toBe(60);
    expect(result.validation.candidate_full_package_days).toBe(10);
    expect(result.holdout.candidate_full_package_days).toBe(0);
    expect(result.holdout.paired_packages).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  compareThreeLegMegaPackageModels,
  type CouponPackageHistoricalPick,
} from "./d1-coupon-package-backtest";
import {
  buildSyntheticLimitedArchiveBaseline,
  evaluateChronologicalEuropeanArchiveBacktest,
  calculateChronologicalLeagueElo,
  evaluateEuropeanArchiveHistoryDepthBacktest,
  isCouponSelectionProbabilityEligible,
  runD1EuropeanArchiveBacktest,
  type EuropeanArchiveBacktestTarget,
} from "./d1-poisson-archive-backtest";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

const TARGET: EuropeanArchiveBacktestTarget = {
  fixture_id: -9001,
  league_id: -39,
  competition: "Premier League",
  country: "England",
  kickoff_at: "2026-12-10T20:00:00.000Z",
  home_team: "Arsenal",
  away_team: "Chelsea",
  home_score: 2,
  away_score: 0,
};

function ownerHistory(): HistoricalMatchRow[] {
  return [
    { id: "a1", home_team: "Arsenal", away_team: "Millwall", country: "England", kickoff_at: "2026-12-01T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a2", home_team: "Arsenal", away_team: "Fulham", country: "England", kickoff_at: "2026-11-25T18:00:00.000Z", home_score: 3, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "a3", home_team: "Tottenham", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-18T18:00:00.000Z", home_score: 1, away_score: 2, source_type: "OWNER_VERIFIED" },
    { id: "a4", home_team: "Arsenal", away_team: "Derby County", country: "England", kickoff_at: "2026-11-11T18:00:00.000Z", home_score: 2, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c1", home_team: "Liverpool", away_team: "Chelsea", country: "England", kickoff_at: "2026-12-02T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c2", home_team: "Chelsea", away_team: "Newcastle", country: "England", kickoff_at: "2026-11-24T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c3", home_team: "Brighton", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-17T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c4", home_team: "Chelsea", away_team: "Aston Villa", country: "England", kickoff_at: "2026-11-10T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a5", home_team: "Arsenal", away_team: "Luton Town", country: "England", kickoff_at: "2026-10-31T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a6", home_team: "Middlesbrough", away_team: "Arsenal", country: "England", kickoff_at: "2026-10-24T18:00:00.000Z", home_score: 1, away_score: 2, source_type: "OWNER_VERIFIED" },
    { id: "a7", home_team: "Arsenal", away_team: "Portsmouth", country: "England", kickoff_at: "2026-10-17T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a8", home_team: "Preston North End", away_team: "Arsenal", country: "England", kickoff_at: "2026-10-10T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "OWNER_VERIFIED" },
    { id: "a9", home_team: "Arsenal", away_team: "Coventry City", country: "England", kickoff_at: "2026-10-03T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a10", home_team: "Arsenal", away_team: "West Brom", country: "England", kickoff_at: "2026-09-26T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c5", home_team: "Chelsea", away_team: "West Ham", country: "England", kickoff_at: "2026-10-30T18:00:00.000Z", home_score: 2, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c6", home_team: "Oxford United", away_team: "Chelsea", country: "England", kickoff_at: "2026-10-23T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "OWNER_VERIFIED" },
    { id: "c7", home_team: "Chelsea", away_team: "Blackburn Rovers", country: "England", kickoff_at: "2026-10-16T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c8", home_team: "Hull City", away_team: "Chelsea", country: "England", kickoff_at: "2026-10-09T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c9", home_team: "Chelsea", away_team: "Everton", country: "England", kickoff_at: "2026-10-02T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c10", home_team: "Chelsea", away_team: "Wolves", country: "England", kickoff_at: "2026-09-25T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    // This later result must never be allowed into a 10 December forecast.
    { id: "future", home_team: "Arsenal", away_team: "Manchester City", country: "England", kickoff_at: "2026-12-11T18:00:00.000Z", home_score: 0, away_score: 5, source_type: "OWNER_VERIFIED" },
  ];
}

function archiveHistory(): HistoricalMatchRow[] {
  return [
    { id: "EUROPEAN_ARCHIVE:101", home_team: "Arsenal", away_team: "Bournemouth", country: "England", kickoff_at: "2026-12-05T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:102", home_team: "Brentford", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-29T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:103", home_team: "Arsenal", away_team: "Crystal Palace", country: "England", kickoff_at: "2026-11-22T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:104", home_team: "Wolves", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-15T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:105", home_team: "Chelsea", away_team: "Portsmouth", country: "England", kickoff_at: "2026-12-04T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:106", home_team: "Leicester", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-28T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:107", home_team: "Chelsea", away_team: "Ipswich", country: "England", kickoff_at: "2026-11-21T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:108", home_team: "Nottingham Forest", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-14T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:111", home_team: "Arsenal", away_team: "Luton Town", country: "England", kickoff_at: "2026-10-31T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:112", home_team: "Middlesbrough", away_team: "Arsenal", country: "England", kickoff_at: "2026-10-24T18:00:00.000Z", home_score: 1, away_score: 2, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:113", home_team: "Arsenal", away_team: "Burnley", country: "England", kickoff_at: "2026-10-17T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:114", home_team: "Preston North End", away_team: "Arsenal", country: "England", kickoff_at: "2026-10-10T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:115", home_team: "Arsenal", away_team: "Coventry City", country: "England", kickoff_at: "2026-10-03T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:116", home_team: "Chelsea", away_team: "Derby County", country: "England", kickoff_at: "2026-10-30T18:00:00.000Z", home_score: 2, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:117", home_team: "Oxford United", away_team: "Chelsea", country: "England", kickoff_at: "2026-10-23T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:118", home_team: "Chelsea", away_team: "Blackburn Rovers", country: "England", kickoff_at: "2026-10-16T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:119", home_team: "Hull City", away_team: "Chelsea", country: "England", kickoff_at: "2026-10-09T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:120", home_team: "Chelsea", away_team: "Millwall", country: "England", kickoff_at: "2026-10-02T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    // A prior head-to-head fixture appears in both teams' form but is counted once.
    { id: "EUROPEAN_ARCHIVE:110", home_team: "Arsenal", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-07T18:00:00.000Z", home_score: 1, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    // Same fixture as the target must be removed by the strict kickoff cutoff.
    { id: "EUROPEAN_ARCHIVE:9001", home_team: "Arsenal", away_team: "Chelsea", country: "England", kickoff_at: TARGET.kickoff_at, home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    // Same-named clubs from another country must not affect either team.
    { id: "EUROPEAN_ARCHIVE:109", home_team: "Arsenal", away_team: "Valencia", country: "Spain", kickoff_at: "2026-12-06T18:00:00.000Z", home_score: 0, away_score: 5, source_type: "EUROPEAN_ARCHIVE" },
  ];
}

describe("chronological European archive Poisson backtest", () => {
  it("uses the strict greater-than-65% Moneyball coupon threshold", () => {
    expect(isCouponSelectionProbabilityEligible(65)).toBe(false);
    expect(isCouponSelectionProbabilityEligible(65.0)).toBe(false);
    expect(isCouponSelectionProbabilityEligible(65.1)).toBe(true);
    expect(isCouponSelectionProbabilityEligible(100)).toBe(true);
    expect(isCouponSelectionProbabilityEligible(null)).toBe(false);
    expect(isCouponSelectionProbabilityEligible(Number.NaN)).toBe(false);
  });

  it("scores the best eligible coupon pick and market breakdown on the same chronological fixture", () => {
    const target = { ...TARGET, home_score: 2, away_score: 0 };
    const history: HistoricalMatchRow[] = [
      ...Array.from({ length: 10 }, (_, index) => ({
        id: "EUROPEAN_ARCHIVE:coupon-home-" + index,
        league_id: target.league_id,
        home_team: target.home_team,
        away_team: "Coupon Opponent H" + index,
        competition: target.competition,
        country: target.country,
        kickoff_at: new Date(Date.parse(target.kickoff_at) - (index + 1) * 3 * 86400000).toISOString(),
        home_score: 3,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        id: "EUROPEAN_ARCHIVE:coupon-away-" + index,
        league_id: target.league_id,
        home_team: "Coupon Opponent A" + index,
        away_team: target.away_team,
        competition: target.competition,
        country: target.country,
        kickoff_at: new Date(Date.parse(target.kickoff_at) - (index + 1) * 3 * 86400000 - 3600000).toISOString(),
        home_score: 0,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      // A result after kickoff must not leak into the forecast.
      {
        id: "EUROPEAN_ARCHIVE:coupon-future",
        league_id: target.league_id,
        home_team: target.home_team,
        away_team: target.away_team,
        competition: target.competition,
        country: target.country,
        kickoff_at: new Date(Date.parse(target.kickoff_at) + 86400000).toISOString(),
        home_score: 0,
        away_score: 9,
        source_type: "EUROPEAN_ARCHIVE",
      },
    ];
    const result = evaluateEuropeanArchiveHistoryDepthBacktest(
      [target],
      new Map([[target.fixture_id, history]]),
    );
    const comparison = result.coupon_selection_comparison;

    expect(comparison.threshold_probability_percent).toBe(65);
    expect(comparison.paired_fixtures).toBe(1);
    expect(comparison.baseline.overall.eligible_picks).toBe(1);
    expect(comparison.baseline.overall.wins).toBe(1);
    expect(comparison.baseline.overall.hit_rate_percent).toBe(100);
    expect(comparison.baseline.markets["1X2"].eligible_picks).toBe(1);
    expect(comparison.baseline.markets["DOUBLE_CHANCE"].eligible_picks).toBe(1);
    expect(comparison.baseline.markets["GOALS"].eligible_picks).toBe(1);
    expect(comparison.candidates.map((candidate) => candidate.half_life_days)).toEqual([180, 365, 730]);
    expect(comparison.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(comparison.limitations).toContain("historycznych kursów");
  });

  it("compares coupon-focused model refinements against the deployed 730-day recency baseline", () => {
    const history = archiveHistory().map((row) => ({ ...row, league_id: TARGET.league_id }));
    const result = evaluateEuropeanArchiveHistoryDepthBacktest(
      [TARGET],
      new Map([[TARGET.fixture_id, history]]),
      { includeElo: true },
    );
    const comparison = result.coupon_model_enhancement_comparison;

    // One target fixture has a qualifying pick, but cannot form the daily
    // production supply of three MAIN selections plus six MEGA legs.
    expect(result.coupon_package_comparison.eligible_days).toBe(1);
    expect(result.coupon_package_comparison.days_with_nine_eligible_picks).toBe(0);
    expect(result.coupon_package_comparison.holdout.paired_packages).toBe(0);
    expect(result.coupon_package_comparison.league_diversified_promotion_gate_passed).toBe(false);
    expect(result.coupon_package_comparison.limitations).toContain("historycznych kursów");
    expect(comparison.baseline_model_id).toBe("poisson_recency_730d");
    expect(comparison.baseline_label).toContain("730 dni");
    expect(comparison.paired_fixtures).toBe(1);
    expect(comparison.baseline.overall.eligible_picks).toBeGreaterThanOrEqual(0);
    expect(comparison.candidates.some((candidate) => candidate.model_id === "dixon_coles_recency_730d_rho_-0.03")).toBe(true);
    expect(comparison.candidates.some((candidate) => candidate.model_id === "temperature_recency_730d_0.7")).toBe(true);
    expect(comparison.candidates.some((candidate) => candidate.model_id === "elo_recency_730d_weight_0.1")).toBe(true);
    expect(comparison.candidates.some((candidate) => candidate.model_id === "xg_recency_730d_weight_0.2")).toBe(true);
    expect(comparison.xg_eligible_targets).toBe(0);
    expect(comparison.candidates.every((candidate) => candidate.options.recency_half_life_days === 730)).toBe(true);
    // With one chronological target the first 60% development block is empty;
    // the single observation must remain in the final holdout, never leak into selection.
    expect(comparison.candidates.every((candidate) => candidate.paired_fixtures === 0)).toBe(true);
    expect(comparison.candidates.every((candidate) => candidate.validation_paired_fixtures === 0)).toBe(true);
    expect(comparison.candidates.filter((candidate) => !candidate.model_id.startsWith("xg_"))
      .every((candidate) => candidate.holdout_paired_fixtures === 1)).toBe(true);
    expect(comparison.candidates.filter((candidate) => candidate.model_id.startsWith("xg_"))
      .every((candidate) => candidate.holdout_paired_fixtures === 0)).toBe(true);
    expect(comparison.candidates.every((candidate) => candidate.baseline_metrics.overall.eligible_picks === 0)).toBe(true);
    expect(comparison.methodology).toContain("pierwsze 60% development");
    expect(comparison.methodology).toContain("ostatnie 20% końcowy holdout");
  });

  it("tests xG blends only when both teams have at least four complete prior xG matches", () => {
    const history = archiveHistory().map((row) => ({
      ...row,
      league_id: TARGET.league_id,
      home_expected_goals: row.home_team === "Arsenal" || row.home_team === "Chelsea" ? 2.4 : 0.5,
      away_expected_goals: row.away_team === "Arsenal" || row.away_team === "Chelsea" ? 2.2 : 0.4,
    }));
    const result = evaluateEuropeanArchiveHistoryDepthBacktest(
      [TARGET],
      new Map([[TARGET.fixture_id, history]]),
    );
    const comparison = result.coupon_model_enhancement_comparison;
    const candidate = comparison.candidates.find((item) => item.model_id === "xg_recency_730d_weight_0.35");

    expect(comparison.xg_eligible_targets).toBe(1);
    expect(candidate).toBeDefined();
    expect(candidate?.options.xg_blend_weight).toBe(0.35);
    // A single target is in the untouched holdout, never in development or validation.
    expect(candidate?.paired_fixtures).toBe(0);
    expect(candidate?.validation_paired_fixtures).toBe(0);
    expect(candidate?.holdout_paired_fixtures).toBe(1);
  });

  it("rebuilds same-league Elo only from results strictly before kickoff", () => {
    const history = [
      ...Array.from({ length: 5 }, (_, index) => ({
        id: "EUROPEAN_ARCHIVE:elo-home-" + index,
        league_id: TARGET.league_id,
        country: TARGET.country,
        home_team: "Arsenal", away_team: "Opponent " + index,
        kickoff_at: new Date(Date.parse(TARGET.kickoff_at) - (index + 2) * 86400000).toISOString(),
        home_score: 3, away_score: 0, source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      ...Array.from({ length: 5 }, (_, index) => ({
        id: "EUROPEAN_ARCHIVE:elo-away-" + index,
        league_id: TARGET.league_id,
        country: TARGET.country,
        home_team: "Opponent A" + index, away_team: "Chelsea",
        kickoff_at: new Date(Date.parse(TARGET.kickoff_at) - (index + 10) * 86400000).toISOString(),
        home_score: 0, away_score: 2, source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      { id: "EUROPEAN_ARCHIVE:elo-future", league_id: TARGET.league_id, country: TARGET.country,
        home_team: "Chelsea", away_team: "Arsenal", kickoff_at: new Date(Date.parse(TARGET.kickoff_at) + 86400000).toISOString(),
        home_score: 0, away_score: 9, source_type: "EUROPEAN_ARCHIVE" as const },
      { id: "EUROPEAN_ARCHIVE:elo-other-league", league_id: TARGET.league_id + 1, country: TARGET.country,
        home_team: "Chelsea", away_team: "Arsenal", kickoff_at: new Date(Date.parse(TARGET.kickoff_at) - 86400000).toISOString(),
        home_score: 0, away_score: 10, source_type: "EUROPEAN_ARCHIVE" as const },
    ];
    const snapshot = calculateChronologicalLeagueElo(TARGET, history);
    const withoutFutureAndOtherLeague = calculateChronologicalLeagueElo(TARGET, history.slice(0, 10));
    expect(snapshot).not.toBeNull();
    expect(snapshot?.home_matches).toBe(5);
    expect(snapshot?.away_matches).toBe(5);
    expect(snapshot?.home_expectation).toBeCloseTo(withoutFutureAndOtherLeague?.home_expectation ?? 0, 12);
    expect(snapshot?.away_rating).toBeGreaterThan(snapshot?.home_rating ?? 0);
  });

  it("compares ELO blend candidates on the same eligible chronological fixtures", () => {
    const history = archiveHistory().map((row) => ({ ...row, league_id: TARGET.league_id }));
    const result = evaluateEuropeanArchiveHistoryDepthBacktest([TARGET], new Map([[TARGET.fixture_id, history]]), { includeElo: true });
    expect(result.elo_blend_comparison?.eligible_targets).toBe(1);
    expect(result.elo_blend_comparison?.paired_fixtures).toBe(1);
    expect(result.elo_blend_comparison?.candidates.map((candidate) => candidate.blend_weight)).toEqual([0.1, 0.2, 0.3]);
    expect(result.elo_blend_comparison?.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(result.elo_blend_comparison?.methodology).toContain("strictly before kickoff");
  });

  it("compares ten versus up to eighty 2025+ archive matches on identical chronological targets", () => {
    const target = { ...TARGET };
    const archiveRows: HistoricalMatchRow[] = [];
    for (let index = 0; index < 80; index += 1) {
      const kickoffAt = new Date(
        Date.parse(target.kickoff_at) - (index + 1) * 4 * 24 * 60 * 60 * 1000,
      ).toISOString();
      archiveRows.push({
        id: "EUROPEAN_ARCHIVE:arsenal-depth-" + index,
        home_team: index % 2 === 0 ? target.home_team : "Arsenal Opponent " + index,
        away_team: index % 2 === 0 ? "Arsenal Opponent " + index : target.home_team,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 3 === 0 ? 1 : 2,
        away_score: index % 3 === 0 ? 0 : 1,
        source_type: "EUROPEAN_ARCHIVE",
      });
      archiveRows.push({
        id: "EUROPEAN_ARCHIVE:chelsea-depth-" + index,
        home_team: index % 2 === 0 ? target.away_team : "Chelsea Opponent " + index,
        away_team: index % 2 === 0 ? "Chelsea Opponent " + index : target.away_team,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 4 === 0 ? 0 : 1,
        away_score: index % 4 === 0 ? 2 : 0,
        source_type: "EUROPEAN_ARCHIVE",
      });
    }

    const result = evaluateEuropeanArchiveHistoryDepthBacktest(
      [target],
      new Map([[target.fixture_id, archiveRows]]),
    );

    expect(result.target_fixtures).toBe(1);
    expect(result.paired_fixtures).toBe(1);
    expect(result.history_10.predictions).toBe(1);
    expect(result.history_80.predictions).toBe(1);
    expect(result.archive_matches_used_10).toBe(20);
    expect(result.archive_matches_used_80).toBe(160);
    expect(result.history_10.brier_score).not.toBeNull();
    expect(result.history_80.log_loss).not.toBeNull();
    expect(result.reliability).toBe("small_sample");
    expect(result.methodology).toContain("10 vs");
    expect(result.methodology).toContain("80");
    expect(result.recency_weighting_comparison.paired_fixtures).toBe(1);
    expect(result.recency_weighting_comparison.baseline_equal_weighted_80.predictions).toBe(1);
    expect(result.recency_weighting_comparison.candidates.map((candidate) => candidate.half_life_days)).toEqual([180, 365, 730]);
    expect(result.recency_weighting_comparison.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(result.dixon_coles_comparison.paired_fixtures).toBe(1);
    expect(result.dixon_coles_comparison.baseline_independent_poisson_80.predictions).toBe(1);
    expect(result.dixon_coles_comparison.candidates.map((candidate) => candidate.rho)).toEqual([-0.03, -0.06, -0.09, -0.12]);
    expect(result.dixon_coles_comparison.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(result.dixon_coles_comparison.methodology).toContain("nie zmienia skanera produkcyjnego");
    expect(result.probability_calibration_comparison.paired_fixtures).toBe(1);
    expect(result.probability_calibration_comparison.candidates.map((candidate) => candidate.temperature)).toEqual(
      [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2],
    );
    const identityTemperature = result.probability_calibration_comparison.candidates.find((candidate) => candidate.temperature === 1);
    expect(identityTemperature?.metrics).toEqual(result.probability_calibration_comparison.baseline_equal_weighted_80);
    expect(result.probability_calibration_comparison.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(result.probability_calibration_comparison.methodology).toContain("test-only");
  });

  it("benchmarks league-relative strength using only the target league's prior results", () => {
    const target = { ...TARGET };
    const kickoffMs = Date.parse(target.kickoff_at);
    const teamRows: HistoricalMatchRow[] = [];
    for (let index = 0; index < 10; index += 1) {
      const kickoffAt = new Date(kickoffMs - (index + 1) * 5 * 24 * 60 * 60 * 1000).toISOString();
      teamRows.push({
        id: "EUROPEAN_ARCHIVE:league-arsenal-" + index,
        league_id: target.league_id,
        home_team: index % 2 === 0 ? target.home_team : "Arsenal Opponent " + index,
        away_team: index % 2 === 0 ? "Arsenal Opponent " + index : target.home_team,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 2 === 0 ? 2 : 1,
        away_score: index % 2 === 0 ? 0 : 1,
        source_type: "EUROPEAN_ARCHIVE",
      });
      teamRows.push({
        id: "EUROPEAN_ARCHIVE:league-chelsea-" + index,
        league_id: target.league_id,
        home_team: index % 2 === 0 ? "Chelsea Opponent " + index : target.away_team,
        away_team: index % 2 === 0 ? target.away_team : "Chelsea Opponent " + index,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 2 === 0 ? 0 : 1,
        away_score: index % 2 === 0 ? 2 : 0,
        source_type: "EUROPEAN_ARCHIVE",
      });
    }

    const leagueRows: HistoricalMatchRow[] = Array.from({ length: 24 }, (_, index) => ({
      id: "EUROPEAN_ARCHIVE:league-average-" + index,
      league_id: target.league_id,
      home_team: "League Home " + index,
      away_team: "League Away " + index,
      country: target.country,
      kickoff_at: new Date(kickoffMs - (index + 10) * 24 * 60 * 60 * 1000).toISOString(),
      home_score: 3,
      away_score: 1,
      source_type: "EUROPEAN_ARCHIVE",
    }));
    const wrongLeagueRows: HistoricalMatchRow[] = Array.from({ length: 30 }, (_, index) => ({
      id: "EUROPEAN_ARCHIVE:wrong-league-" + index,
      league_id: target.league_id - 1,
      home_team: "Other Division Home " + index,
      away_team: "Other Division Away " + index,
      country: target.country,
      kickoff_at: new Date(kickoffMs - (index + 40) * 24 * 60 * 60 * 1000).toISOString(),
      home_score: 0,
      away_score: 4,
      source_type: "EUROPEAN_ARCHIVE",
    }));
    const futureLeagueRows: HistoricalMatchRow[] = Array.from({ length: 30 }, (_, index) => ({
      id: "EUROPEAN_ARCHIVE:future-league-" + index,
      league_id: target.league_id,
      home_team: "Future Home " + index,
      away_team: "Future Away " + index,
      country: target.country,
      kickoff_at: new Date(kickoffMs + (index + 1) * 24 * 60 * 60 * 1000).toISOString(),
      home_score: 0,
      away_score: 5,
      source_type: "EUROPEAN_ARCHIVE",
    }));
    const cleanRows = [...teamRows, ...leagueRows];
    const noisyRows = [...cleanRows, ...wrongLeagueRows, ...futureLeagueRows];
    const cleanMap = new Map([[target.fixture_id, cleanRows]]);
    const noisyMap = new Map([[target.fixture_id, noisyRows]]);

    const comparison = evaluateEuropeanArchiveHistoryDepthBacktest([target], noisyMap, {
      includeLeagueStrength: true,
    });
    const cleanComparison = evaluateEuropeanArchiveHistoryDepthBacktest([target], cleanMap, {
      includeLeagueStrength: true,
    });
    const standardComparison = evaluateEuropeanArchiveHistoryDepthBacktest([target], noisyMap);

    expect(comparison.league_strength_comparison?.eligible_targets).toBe(1);
    expect(comparison.league_strength_comparison?.minimum_league_history_matches).toBe(20);
    expect(comparison.league_strength_comparison?.paired_fixtures).toBe(1);
    expect(comparison.league_strength_comparison?.candidates.map((candidate) => candidate.venue_shrinkage_matches))
      .toEqual([4, 8, 12]);
    expect(comparison.league_strength_comparison?.candidates.every((candidate) => candidate.paired_fixtures === 1)).toBe(true);
    expect(comparison.league_strength_comparison?.candidates[0]?.metrics)
      .not.toEqual(comparison.league_strength_comparison?.baseline_equal_weighted_80);
    expect(comparison.league_strength_comparison).toEqual(cleanComparison.league_strength_comparison);
    expect(standardComparison.league_strength_comparison).toBeUndefined();
  });

  it("builds a per-target synthetic baseline with no look-ahead and ten matches per team", () => {
    const target = { ...TARGET };
    const baseline = buildSyntheticLimitedArchiveBaseline(
      [target],
      new Map([[target.fixture_id, archiveHistory()]]),
      10,
    );
    const rows = baseline.get(target.fixture_id) ?? [];
    const homeAppearances = rows.filter((row) =>
      row.home_team === target.home_team || row.away_team === target.home_team
    ).length;
    const awayAppearances = rows.filter((row) =>
      row.home_team === target.away_team || row.away_team === target.away_team
    ).length;

    expect(rows).toHaveLength(19);
    expect(homeAppearances).toBe(10);
    expect(awayAppearances).toBe(10);
    expect(rows.every((row) => row.source_type === "OWNER_VERIFIED")).toBe(true);
    expect(rows.every((row) => Date.parse(row.kickoff_at ?? "") < Date.parse(target.kickoff_at))).toBe(true);
    expect(rows.some((row) => row.id === "EUROPEAN_ARCHIVE:9001")).toBe(false);
    expect(rows.some((row) => row.id === "EUROPEAN_ARCHIVE:109")).toBe(false);
  });

  it("produces a paired synthetic limited-history versus full-archive comparison", () => {
    const target = { ...TARGET };
    const archive = new Map([[target.fixture_id, archiveHistory()]]);
    const baselineHistoryByTarget = buildSyntheticLimitedArchiveBaseline([target], archive, 10);
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: [],
      archiveHistory: archive,
      baselineHistoryByTarget,
      baselineMode: "synthetic_limited_archive",
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.baseline_mode).toBe("synthetic_limited_archive");
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(1);
    expect(result.paired.baseline.brier_score).not.toBeNull();
    expect(result.paired.with_archive.log_loss).not.toBeNull();
    expect(result.notes.some((note) => note.includes("kontrolowana symulacja"))).toBe(true);
    expect(result.notes.some((note) => note.includes("a nie historia konta użytkownika"))).toBe(true);
  });

  it("compares baseline and archive-augmented forecasts on the exact same chronological fixtures", () => {
    const target = { ...TARGET };
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: ownerHistory(),
      archiveHistory: new Map([[target.fixture_id, archiveHistory()]]),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
      generatedAt: "2026-12-18T12:00:00.000Z",
      modelOptions: {recency_half_life_days: 730},
    });

    expect(result.notes.some((note) => note.includes("konfiguracji Poissona co skaner produkcyjny") &&
      note.includes("730 dni"))).toBe(true);
    expect(result.status).toBe("completed");
    expect(result.target_fixtures).toBe(1);
    expect(result.archive_history_matches_used).toBe(19);
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(1);
    expect(result.targets_with_archive_history).toBe(1);
    expect(result.archive_history_links).toBe(19);
    expect(result.archive_history_matches_used).toBe(19);
    expect(result.paired.baseline.brier_score).not.toBeNull();
    expect(result.paired.with_archive.log_loss).not.toBeNull();
    expect(result.notes.some((note) => note.includes("chronologicznie"))).toBe(true);
    expect(result.reliability).toBe("small_sample");
  });

  it("can show increased coverage even when there is no baseline prediction to pair", () => {
    const target = { ...TARGET };
    const archive = archiveHistory().filter((row) => row.id !== "EUROPEAN_ARCHIVE:9001");
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: [],
      archiveHistory: new Map([[target.fixture_id, archive]]),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.status).toBe("completed");
    expect(result.baseline.predictions).toBe(0);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(0);
    expect(result.archive_history_matches_used).toBe(19);
    expect(result.paired.accuracy_change_percentage_points).toBeNull();
    expect(result.notes.some((note) => note.includes("Brak wspólnych meczów"))).toBe(true);
  });

  it("does not claim a completed archive backtest when no archive history matched any target", () => {
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [{ ...TARGET }],
      ownerHistory: ownerHistory(),
      archiveHistory: new Map(),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.status).toBe("insufficient_data");
    expect(result.targets_with_archive_history).toBe(0);
    expect(result.archive_history_matches_used).toBe(0);
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.notes.some((note) => note.includes("nie znaleziono wcześniejszych meczów"))).toBe(true);
  });

  it("rejects incomplete archive target scores instead of treating null as zero", async () => {
    const db = {
      prepare(sql: string) {
        return {
          async first<T>() {
            return { fixtures_count: 100, results_count: 70 } as T;
          },
          bind() {
            return {
              async first<T>() {
                return { fixtures_count: 100, results_count: 70 } as T;
              },
              async all<T>() {
                if (sql.includes("WITH eligible AS")) {
                  return { results: [{
                    fixture_id: 44,
                    league_id: 39,
                    competition: "Premier League",
                    country: "England",
                    kickoff_at: "2026-12-10T20:00:00.000Z",
                    home_team: "Arsenal",
                    away_team: "Chelsea",
                    fulltime_home: null,
                    fulltime_away: 0,
                  }] as T[] };
                }
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;
    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    expect(result.target_fixtures).toBe(0);
    expect(result.status).toBe("insufficient_data");
  });

  it("queries a bounded chronological sample and at most 80 prior archive matches per country/team/target since 2025", async () => {
    const sqlStatements: string[] = [];
    const bindingsBySql = new Map<string, unknown[]>();
    const db = {
      prepare(sql: string) {
        sqlStatements.push(sql);
        return {
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) {
              return { fixtures_count: 1000, results_count: 850 } as T;
            }
            return null;
          },
          bind(...values: unknown[]) {
            bindingsBySql.set(sql, values);
            return {
              async first<T>() {
                if (sql.includes("COUNT(*) AS fixtures_count")) {
                  return { fixtures_count: 1000, results_count: 850 } as T;
                }
                return null;
              },
              async all<T>() {
                if (sql.includes("WITH eligible AS")) {
                  return { results: [{
                    fixture_id: TARGET.fixture_id,
                    league_id: TARGET.league_id,
                    competition: TARGET.competition,
                    country: TARGET.country,
                    kickoff_at: TARGET.kickoff_at,
                    home_team: TARGET.home_team,
                    away_team: TARGET.away_team,
                    fulltime_home: TARGET.home_score,
                    fulltime_away: TARGET.away_score,
                  }] as T[] };
                }
                if (sql.includes("FROM match_results")) return { results: [
                  {
                    id: "owner-arsenal-one",
                    home_team: "Arsenal",
                    away_team: "Everton",
                    competition: TARGET.competition,
                    country: TARGET.country,
                    kickoff_at: "2026-12-01T18:00:00.000Z",
                    home_score: 2,
                    away_score: 0,
                  },
                  {
                    id: "owner-chelsea-one",
                    home_team: "Newcastle",
                    away_team: "Chelsea",
                    competition: TARGET.competition,
                    country: TARGET.country,
                    kickoff_at: "2026-11-30T18:00:00.000Z",
                    home_score: 1,
                    away_score: 1,
                  },
                ] as T[] };
                if (sql.includes("mb_european_archive_seasons_country_league_idx") && sql.includes("mb_european_archive_fixtures f")) {
                  return { results: archiveHistory().filter((row) => row.source_type === "EUROPEAN_ARCHIVE").map((row, index) => ({
                    fixture_id: 1000 + index,
                    league_id: TARGET.league_id,
                    season: 2026,
                    competition: TARGET.competition,
                    country: row.country ?? TARGET.country,
                    kickoff_at: row.kickoff_at,
                    status_short: "FT",
                    home_team: row.home_team,
                    away_team: row.away_team,
                    fulltime_home: row.home_score,
                    fulltime_away: row.away_score,
                  })) as T[] };
                }
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    const targetSql = sqlStatements.find((sql) => sql.includes("WITH eligible AS")) ?? "";
    const historySql = sqlStatements.find((sql) => sql.includes("mb_european_archive_seasons_country_league_idx") && sql.includes("mb_european_archive_fixtures f")) ?? "";
    const targetBinds = bindingsBySql.get(targetSql) ?? [];
    const historyBinds = bindingsBySql.get(historySql) ?? [];

    expect(result.window_days).toBeGreaterThan(365);
    expect(result.window_start_date).toBe("2025-01-01");
    expect(result.history_start_date).toBe("2025-01-01");
    expect(result.history_lookback_days).toBeGreaterThan(240);
    expect(result.target_fixtures).toBe(1);
    // Personal rows are deliberately fewer than the ten-match live gate for both teams.
    // The fallback must be based on forecast eligibility rather than row count.
    expect(result.baseline_mode).toBe("synthetic_limited_archive");
    expect(result.owner_history_predictions_available).toBe(0);
    expect(result.owner_history_minimum_predictions_required).toBe(1);
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(1);
    expect(result.notes.some((note) => note.includes("kontrolowana symulacja"))).toBe(true);
    expect(targetSql).toContain("ROW_NUMBER() OVER (PARTITION BY league_id,season");
    expect(targetSql).toContain("league_rank<=8");
    expect(targetSql).toContain("LIMIT 200");
    expect(historySql).toContain("FROM mb_european_archive_seasons ls INDEXED BY mb_european_archive_seasons_country_league_idx");
    expect(historySql).toContain("CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx");
    expect(historySql).toContain("ls.country IN (?)");
    expect(historySql).toContain("f.league_id=ls.league_id AND f.season=ls.season");
    expect(historySql).toContain("f.kickoff_at>=? AND f.kickoff_at<?");
    expect(historySql).toContain("IN ('FT','AET','PEN')");
    expect(historySql).toContain("ORDER BY f.kickoff_at DESC,f.fixture_id DESC LIMIT 20000");
    expect(historySql).not.toContain("json_each");
    expect(historySql).not.toContain("ROW_NUMBER() OVER");
    expect(historySql).not.toContain("instr(");
    expect(String(targetBinds[0])).toBe("2025-01-01T00:00:00.000Z");
    expect(historyBinds[0]).toBe("England");
    expect(historyBinds[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(String(historyBinds[2])).toBe(TARGET.kickoff_at);
    expect(result.archive_history_links).toBe(19);
    expect(result.archive_history_matches_used).toBe(19);
  });
  it("uses one indexed shared archive snapshot for a full 200-target backtest", async () => {
    const fixtures = Array.from({ length: 200 }, (_, index) => ({
      fixture_id: 10000 + index,
      league_id: 39 + Math.floor(index / 7),
      competition: "League " + Math.floor(index / 7),
      country: index % 2 === 0 ? "England" : "France",
      kickoff_at: new Date(Date.parse("2026-12-10T20:00:00.000Z") + index * 60_000).toISOString(),
      home_team: "Home Club H" + String(index).padStart(3, "0"),
      away_team: "Away Club A" + String(index).padStart(3, "0"),
      fulltime_home: index % 4,
      fulltime_away: (index + 1) % 3,
    }));
    let targetFixtureSql = "";
    let archiveSnapshotQueries = 0;
    let archiveSnapshotCountries: string[] = [];
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        if (sql.includes("PARTITION BY league_id,season")) targetFixtureSql = sql;
        const statement = {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) return { fixtures_count: 5393, results_count: 5393 } as T;
            return null;
          },
          async all<T>() {
            if (sql.includes("WITH eligible AS") && !sql.includes("INDEXED BY mb_european_archive_seasons_country_league_idx")) {
              return { results: fixtures as T[] };
            }
            if (sql.includes("FROM match_results")) return { results: [] as T[] };
            if (sql.includes("INDEXED BY mb_european_archive_seasons_country_league_idx")) {
              archiveSnapshotQueries += 1;
              archiveSnapshotCountries = this.values.slice(0, -2) as string[];
              return { results: [] as T[] };
            }
            return { results: [] as T[] };
          },
        };
        return statement;
      },
      async batch() {
        batchCalls += 1;
        return [];
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    expect(result.target_fixtures).toBe(200);
    expect(targetFixtureSql).toContain("PARTITION BY league_id,season");
    expect(archiveSnapshotQueries).toBe(1);
    expect(archiveSnapshotCountries).toEqual(["England", "France"]);
    expect(batchCalls).toBe(0);
    expect(result.history_read_strategy).toBe("indexed_candidates");
    expect(result.history_read_fallback_batches).toBe(0);
    expect(result.status).toBe("insufficient_data");
  });

  it("reports the exact failing initial D1 stage and nested SQLite cause", async () => {
    const d1Failure = Object.assign(new Error("D1_ERROR"), {
      cause: new Error("SQLITE_ERROR: no such column: archive_missing_column"),
    });
    const db = {
      prepare(sql: string) {
        return {
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) throw d1Failure;
            return null;
          },
          bind() {
            return {
              async all<T>() {
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    await expect(
      runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z")),
    ).rejects.toThrow("EUROPEAN_ARCHIVE_STAGE_FAILED:archive_counts:D1_ERROR | SQLITE_ERROR: no such column: archive_missing_column");
  });

  it("uses one shared archive snapshot and preserves the strict kickoff cutoff", async () => {
    const targetRow = {
      fixture_id: TARGET.fixture_id,
      league_id: TARGET.league_id,
      competition: TARGET.competition,
      country: TARGET.country,
      kickoff_at: TARGET.kickoff_at,
      home_team: TARGET.home_team,
      away_team: TARGET.away_team,
      fulltime_home: TARGET.home_score,
      fulltime_away: TARGET.away_score,
    };
    const rawHistory = archiveHistory().map((row, index) => ({
      fixture_id: Number(String(row.id).split(":")[1]) || index + 1000,
      league_id: TARGET.league_id,
      season: 2026,
      competition: TARGET.competition,
      country: row.country ?? TARGET.country,
      kickoff_at: row.kickoff_at,
      status_short: "FT",
      home_team: row.home_team,
      away_team: row.away_team,
      fulltime_home: row.home_score,
      fulltime_away: row.away_score,
    }));
    let snapshotQueries = 0;
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        const statement = {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) {
              return { fixtures_count: 1000, results_count: 850 } as T;
            }
            return null;
          },
          async all<T>() {
            if (sql.includes("PARTITION BY league_id,season")) {
              return { results: [targetRow] as T[] };
            }
            if (sql.includes("FROM match_results")) return { results: [] as T[] };
            if (sql.includes("INDEXED BY mb_european_archive_seasons_country_league_idx")) {
              snapshotQueries += 1;
              return { results: rawHistory as T[] };
            }
            return { results: [] as T[] };
          },
        };
        return statement;
      },
      async batch() {
        batchCalls += 1;
        return [];
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1EuropeanArchiveBacktest(
      db,
      "owner-1",
      new Date("2026-12-18T12:00:00.000Z"),
    );

    expect(snapshotQueries).toBe(1);
    expect(batchCalls).toBe(0);
    expect(result.status).toBe("completed");
    expect(result.target_fixtures).toBe(1);
    expect(result.archive_history_matches_used).toBe(19);
    expect(result.history_read_strategy).toBe("indexed_candidates");
    expect(result.history_read_fallback_batches).toBe(0);
    expect(result.notes.some((note) => note.includes("konfiguracji Poissona co skaner produkcyjny") &&
      note.includes("730 dni"))).toBe(true);
    expect(result.notes.some((note) => note.includes("zapasową metodą per mecz"))).toBe(false);
  });

});
