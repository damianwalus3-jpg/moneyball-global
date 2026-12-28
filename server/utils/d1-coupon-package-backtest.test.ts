import { describe, expect, it } from "vitest";
import {
  evaluateThreeLegMegaHistoryQualitySweep,
  evaluateThreeLegMegaPackageBacktest,
  evaluateThreeLegMegaPackageThresholdSweep,
  type CouponPackageHistoricalPick,
} from "./d1-coupon-package-backtest";

const date = "2026-03-01T12:00:00.000Z";

describe("three-leg MEGA package benchmark", () => {
  it("uses the current EUROPA minimum history as the benchmark baseline when requested", () => {
    const report = evaluateThreeLegMegaHistoryQualitySweep([], [
      { minimum_history_matches_per_team: 10, picks: [] },
      { minimum_history_matches_per_team: 12, picks: [] },
    ], 30, 10);
    expect(report.baseline_minimum_history_matches_per_team).toBe(10);
    expect(report.candidates.map(item => item.minimum_history_matches_per_team)).toEqual([12]);
    expect(report.promotion_gate_passed).toBe(false);
  });

  it("reserves the three MAIN selections before comparing current and league-diverse MEGA grouping", () => {
    const result = evaluateThreeLegMegaPackageBacktest([
      // The three highest-probability picks are reserved for MAIN.
      { fixture_id: 1, league_id: 10, kickoff_at: date, probability_percent: 95, hit: true },
      { fixture_id: 2, league_id: 10, kickoff_at: date, probability_percent: 94, hit: true },
      { fixture_id: 3, league_id: 10, kickoff_at: date, probability_percent: 93, hit: true },
      // Current MEGA baseline picks the next six by probability.
      { fixture_id: 4, league_id: 20, kickoff_at: date, probability_percent: 87, hit: true },
      { fixture_id: 5, league_id: 20, kickoff_at: date, probability_percent: 86, hit: false },
      { fixture_id: 6, league_id: 20, kickoff_at: date, probability_percent: 85, hit: false },
      { fixture_id: 7, league_id: 20, kickoff_at: date, probability_percent: 84, hit: false },
      { fixture_id: 8, league_id: 20, kickoff_at: date, probability_percent: 83, hit: false },
      { fixture_id: 9, league_id: 20, kickoff_at: date, probability_percent: 82, hit: false },
      // The diversified candidate must search beyond the current top six MEGA picks.
      { fixture_id: 10, league_id: 30, kickoff_at: date, probability_percent: 81, hit: true },
      { fixture_id: 11, league_id: 40, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 12, league_id: 50, kickoff_at: date, probability_percent: 79, hit: true },
    ]);

    expect(result.eligible_days).toBe(1);
    expect(result.days_with_nine_eligible_picks).toBe(1);
    expect(result.holdout.paired_packages).toBe(2);
    expect(result.holdout.baseline.hit_rate_percent).toBe(0);
    expect(result.holdout.league_diversified.hit_rate_percent).toBe(50);
    expect(result.holdout.hit_rate_change_percentage_points).toBe(50);
    expect(result.league_diversified_promotion_gate_passed).toBe(false);
  });

  it("measures stricter P thresholds without changing the live P>65 baseline", () => {
    const picks = [
      { fixture_id: 1, league_id: 1, kickoff_at: date, probability_percent: 95, hit: true },
      { fixture_id: 2, league_id: 2, kickoff_at: date, probability_percent: 90, hit: true },
      { fixture_id: 3, league_id: 3, kickoff_at: date, probability_percent: 88, hit: true },
      { fixture_id: 4, league_id: 4, kickoff_at: date, probability_percent: 86, hit: true },
      { fixture_id: 5, league_id: 5, kickoff_at: date, probability_percent: 84, hit: false },
      { fixture_id: 6, league_id: 6, kickoff_at: date, probability_percent: 82, hit: true },
      { fixture_id: 7, league_id: 7, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 8, league_id: 8, kickoff_at: date, probability_percent: 78, hit: true },
      { fixture_id: 9, league_id: 9, kickoff_at: date, probability_percent: 75, hit: true },
      { fixture_id: 10, league_id: 10, kickoff_at: date, probability_percent: 74, hit: true },
      { fixture_id: 11, league_id: 11, kickoff_at: date, probability_percent: 72, hit: true },
      { fixture_id: 12, league_id: 12, kickoff_at: date, probability_percent: 70, hit: true },
    ];
    const sweep = evaluateThreeLegMegaPackageThresholdSweep(picks);
    expect(sweep.map((row) => row.threshold_probability_percent)).toEqual([65, 70, 75, 80, 85, 90]);
    expect(sweep[0]?.days_with_nine_eligible_picks).toBe(1);
    expect(sweep[0]?.holdout.packages).toBe(2);
    expect(sweep[1]?.days_with_nine_eligible_picks).toBe(1);
    expect(sweep[1]?.holdout.packages).toBe(2);
    expect(sweep[2]?.days_with_nine_eligible_picks).toBe(0);
    expect(sweep[2]?.holdout.packages).toBe(0);
    for (const stricter of sweep.slice(3)) {
      expect(stricter?.days_with_nine_eligible_picks).toBe(0);
      expect(stricter?.holdout.packages).toBe(0);
    }
  });

  it("selects a soft-diversification margin on development and checks it on untouched periods", () => {
    const picks = Array.from({ length: 100 }, (_, dayIndex) => {
      const kickoff = new Date(Date.parse(date) + dayIndex * 86_400_000).toISOString();
      const day = dayIndex * 12;
      return [
        { fixture_id: day + 1, league_id: 1, kickoff_at: kickoff, probability_percent: 99, hit: true },
        { fixture_id: day + 2, league_id: 2, kickoff_at: kickoff, probability_percent: 98, hit: true },
        { fixture_id: day + 3, league_id: 3, kickoff_at: kickoff, probability_percent: 97, hit: true },
        // Baseline MEGA picks remain in one league and produce two losing packages.
        { fixture_id: day + 4, league_id: 10, kickoff_at: kickoff, probability_percent: 90, hit: true },
        { fixture_id: day + 5, league_id: 10, kickoff_at: kickoff, probability_percent: 89, hit: false },
        { fixture_id: day + 6, league_id: 10, kickoff_at: kickoff, probability_percent: 88, hit: false },
        { fixture_id: day + 7, league_id: 10, kickoff_at: kickoff, probability_percent: 87, hit: false },
        { fixture_id: day + 8, league_id: 10, kickoff_at: kickoff, probability_percent: 86, hit: false },
        { fixture_id: day + 9, league_id: 10, kickoff_at: kickoff, probability_percent: 85, hit: false },
        // Within an 8pp probability margin, other leagues provide better outcomes.
        { fixture_id: day + 10, league_id: 20, kickoff_at: kickoff, probability_percent: 84, hit: true },
        { fixture_id: day + 11, league_id: 30, kickoff_at: kickoff, probability_percent: 83, hit: true },
        { fixture_id: day + 12, league_id: 40, kickoff_at: kickoff, probability_percent: 82, hit: true },
      ];
    }).flat();

    const result = evaluateThreeLegMegaPackageBacktest(picks);
    const sweep = result.soft_diversification_sweep;
    expect(sweep.candidates.map((candidate) => candidate.max_probability_drop_percentage_points)).toEqual([1, 2, 3, 5, 8]);
    expect(sweep.selected_max_probability_drop_percentage_points).toBe(8);
    expect(sweep.selected_development?.paired_packages).toBeGreaterThanOrEqual(30);
    expect(sweep.selected_development?.hit_rate_change_percentage_points).toBeGreaterThan(0);
    expect(sweep.validation?.paired_packages).toBeGreaterThanOrEqual(30);
    expect(sweep.holdout?.paired_packages).toBeGreaterThanOrEqual(30);
    expect(sweep.validation?.hit_rate_change_percentage_points).toBeGreaterThan(0);
    expect(sweep.holdout?.hit_rate_change_percentage_points).toBeGreaterThan(0);
    expect(sweep.promotion_gate_passed).toBe(true);
  });

  it("accepts negative signed D1 fixture and league identifiers", () => {
    const result = evaluateThreeLegMegaPackageBacktest([
      { fixture_id: -1, league_id: -10, kickoff_at: date, probability_percent: 95, hit: true },
      { fixture_id: -2, league_id: -20, kickoff_at: date, probability_percent: 94, hit: true },
      { fixture_id: -3, league_id: -30, kickoff_at: date, probability_percent: 93, hit: true },
      { fixture_id: -4, league_id: -40, kickoff_at: date, probability_percent: 88, hit: true },
      { fixture_id: -5, league_id: -50, kickoff_at: date, probability_percent: 87, hit: true },
      { fixture_id: -6, league_id: -60, kickoff_at: date, probability_percent: 86, hit: true },
      { fixture_id: -7, league_id: -70, kickoff_at: date, probability_percent: 85, hit: true },
      { fixture_id: -8, league_id: -80, kickoff_at: date, probability_percent: 84, hit: true },
      { fixture_id: -9, league_id: -90, kickoff_at: date, probability_percent: 83, hit: true },
    ]);

    expect(result.eligible_days).toBe(1);
    expect(result.days_with_nine_eligible_picks).toBe(1);
    expect(result.holdout.paired_packages).toBe(2);
    expect(result.holdout.baseline.packages).toBe(2);
  });

  it("uses Brussels calendar dates rather than UTC date boundaries", () => {
    const result = evaluateThreeLegMegaPackageBacktest([
      { fixture_id: 1, league_id: 1, kickoff_at: "2026-03-01T23:30:00.000Z", probability_percent: 95, hit: true },
      { fixture_id: 2, league_id: 2, kickoff_at: "2026-03-01T23:35:00.000Z", probability_percent: 94, hit: true },
      { fixture_id: 3, league_id: 3, kickoff_at: "2026-03-01T23:40:00.000Z", probability_percent: 93, hit: true },
      { fixture_id: 4, league_id: 4, kickoff_at: "2026-03-01T23:45:00.000Z", probability_percent: 87, hit: true },
      { fixture_id: 5, league_id: 5, kickoff_at: "2026-03-01T23:50:00.000Z", probability_percent: 86, hit: true },
      { fixture_id: 6, league_id: 6, kickoff_at: "2026-03-01T23:55:00.000Z", probability_percent: 85, hit: true },
      { fixture_id: 7, league_id: 7, kickoff_at: "2026-03-02T00:05:00.000Z", probability_percent: 84, hit: true },
      { fixture_id: 8, league_id: 8, kickoff_at: "2026-03-02T00:10:00.000Z", probability_percent: 83, hit: true },
      { fixture_id: 9, league_id: 9, kickoff_at: "2026-03-02T00:15:00.000Z", probability_percent: 82, hit: true },
    ]);

    expect(result.eligible_days).toBe(1);
    expect(result.days_with_nine_eligible_picks).toBe(1);
    expect(result.holdout.paired_packages).toBe(2);
  });

  it("requires nine unique eligible fixtures: three MAIN and six MEGA selections", () => {
    const result = evaluateThreeLegMegaPackageBacktest([
      { fixture_id: 1, league_id: 1, kickoff_at: date, probability_percent: 90, hit: true },
      { fixture_id: 2, league_id: 2, kickoff_at: date, probability_percent: 89, hit: true },
      { fixture_id: 3, league_id: 3, kickoff_at: date, probability_percent: 88, hit: true },
      { fixture_id: 4, league_id: 4, kickoff_at: date, probability_percent: 85, hit: true },
      { fixture_id: 5, league_id: 5, kickoff_at: date, probability_percent: 84, hit: true },
      { fixture_id: 6, league_id: 6, kickoff_at: date, probability_percent: 83, hit: true },
      { fixture_id: 7, league_id: 7, kickoff_at: date, probability_percent: 82, hit: true },
      { fixture_id: 8, league_id: 8, kickoff_at: date, probability_percent: 65, hit: true },
    ]);

    expect(result.days_with_nine_eligible_picks).toBe(0);
    expect(result.holdout.paired_packages).toBe(0);
    expect(result.holdout.baseline.hit_rate_percent).toBeNull();
  });

  it("ignores duplicate fixtures and invalid or ineligible predictions", () => {
    const result = evaluateThreeLegMegaPackageBacktest([
      { fixture_id: 1, league_id: 1, kickoff_at: date, probability_percent: 90, hit: true },
      { fixture_id: 1, league_id: 1, kickoff_at: date, probability_percent: 91, hit: false },
      { fixture_id: 2, league_id: 2, kickoff_at: date, probability_percent: 70, hit: true },
      { fixture_id: 3, league_id: 3, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 4, league_id: 4, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 5, league_id: 5, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 6, league_id: 6, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 7, league_id: 7, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 8, league_id: 8, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 9, league_id: 9, kickoff_at: date, probability_percent: 80, hit: true },
      { fixture_id: 10, league_id: 10, kickoff_at: "invalid", probability_percent: 99, hit: true },
      { fixture_id: 11, league_id: 11, kickoff_at: date, probability_percent: 110, hit: true },
    ]);

    expect(result.days_with_nine_eligible_picks).toBe(1);
    expect(result.holdout.paired_packages).toBe(2);
  });
});


describe("MEGA minimum-history quality gate", () => {
  const makePicks = (days: number, includeCandidate: (day: number) => boolean) => {
    const baseline: Array<{ fixture_id: number; league_id: number; kickoff_at: string; probability_percent: number; hit: boolean }> = [];
    const candidate: typeof baseline = [];
    for (let day = 0; day < days; day += 1) {
      const kickoff = new Date(Date.parse(date) + day * 86_400_000).toISOString();
      const base = day * 20;
      // The three highest P picks are reserved for MAIN and remain eligible in both pools.
      const main = [99, 98, 97].map((probability, index) => ({
        fixture_id: base + index + 1, league_id: index + 1, kickoff_at: kickoff,
        probability_percent: probability, hit: true,
      }));
      // The baseline's next six picks all lose.
      const weakMega = [96, 95, 94, 93, 92, 91].map((probability, index) => ({
        fixture_id: base + index + 4, league_id: index + 10, kickoff_at: kickoff,
        probability_percent: probability, hit: false,
      }));
      // A stricter history gate admits these six lower-probability but correct picks.
      const strongMega = [90, 89, 88, 87, 86, 85].map((probability, index) => ({
        fixture_id: base + index + 10, league_id: index + 20, kickoff_at: kickoff,
        probability_percent: probability, hit: true,
      }));
      baseline.push(...main, ...weakMega, ...strongMega);
      if (includeCandidate(day)) candidate.push(...main, ...strongMega);
    }
    return { baseline, candidate };
  };

  it("compares strict history on identical dates and selects only a validation/holdout winner", () => {
    const { baseline, candidate } = makePicks(100, () => true);
    const sweep = evaluateThreeLegMegaHistoryQualitySweep(baseline, [
      { minimum_history_matches_per_team: 6, picks: candidate },
    ]);
    const result = sweep.candidates[0];
    expect(result?.development.paired_packages).toBe(120);
    expect(result?.validation.paired_packages).toBe(40);
    expect(result?.holdout.paired_packages).toBe(40);
    expect(result?.development.hit_rate_change_percentage_points).toBe(100);
    expect(result?.validation.hit_rate_change_percentage_points).toBe(100);
    expect(result?.holdout.hit_rate_change_percentage_points).toBe(100);
    expect(sweep.selected_minimum_history_matches_per_team).toBe(6);
    expect(sweep.promotion_gate_passed).toBe(true);
  });

  it("does not promote a history gate that has insufficient complete validation/holdout supply", () => {
    const { baseline, candidate } = makePicks(100, (day) => day < 10);
    const sweep = evaluateThreeLegMegaHistoryQualitySweep(baseline, [
      { minimum_history_matches_per_team: 8, picks: candidate },
    ]);
    expect(sweep.selected_minimum_history_matches_per_team).toBeNull();
    expect(sweep.promotion_gate_passed).toBe(false);
    expect(sweep.candidates[0]?.validation.paired_packages).toBe(0);
    expect(sweep.candidates[0]?.holdout.paired_packages).toBe(0);
  });
});


describe("balanced allocation of two MEGA coupons", () => {
  function syntheticDailyPicks(): CouponPackageHistoricalPick[] {
    const picks: CouponPackageHistoricalPick[] = [];
    for (let day = 0; day < 100; day += 1) {
      const kickoff = new Date(Date.UTC(2026, 0, 1 + day, 12)).toISOString();
      const probabilities = [99, 98, 97, 90, 88, 86, 80, 78, 76];
      probabilities.forEach((probability, index) => {
        // The hit pattern matches a balanced group [90, 80, 78], but neither
        // contiguous baseline group [90, 88, 86] / [80, 78, 76].
        const hit = index === 3 || index === 6 || index === 7;
        picks.push({
          fixture_id: day * 20 + index + 1,
          league_id: 100 + index,
          kickoff_at: kickoff,
          probability_percent: probability,
          hit,
        });
      });
    }
    return picks;
  }

  it("measures complete three-leg coupon outcomes on fixed chronological blocks", () => {
    const result = evaluateThreeLegMegaPackageBacktest(syntheticDailyPicks());
    const balanced = result.balanced_allocation;

    expect(balanced.development.paired_packages).toBe(120);
    expect(balanced.validation.paired_packages).toBe(40);
    expect(balanced.holdout.paired_packages).toBe(40);
    expect(balanced.development.baseline.wins).toBe(0);
    expect(balanced.development.candidate.wins).toBe(60);
    expect(balanced.validation.candidate.wins).toBe(20);
    expect(balanced.holdout.candidate.wins).toBe(20);
    expect(balanced.development.hit_rate_change_percentage_points).toBe(50);
    expect(balanced.validation.hit_rate_change_percentage_points).toBe(50);
    expect(balanced.holdout.hit_rate_change_percentage_points).toBe(50);
    expect(balanced.promotion_gate_passed).toBe(true);
    expect(balanced.development.baseline_portfolio.days).toBe(60);
    expect(balanced.development.baseline_portfolio.days_with_at_least_one_win).toBe(0);
    expect(balanced.development.candidate_portfolio.days_with_at_least_one_win).toBe(60);
    expect(balanced.development.candidate_portfolio.days_with_exactly_one_win).toBe(60);
    expect(balanced.development.candidate_portfolio.days_with_two_wins).toBe(0);
    expect(balanced.development.candidate_portfolio.mean_wins_per_day).toBe(1);
    expect(balanced.development.at_least_one_win_day_rate_change_percentage_points).toBe(100);
    expect(result.rank_partition_sweep.candidates).toHaveLength(9);
    expect(result.rank_partition_sweep.selected_first_coupon_ranks).toEqual([0, 3, 4]);
    expect(result.rank_partition_sweep.validation?.hit_rate_change_percentage_points).toBe(50);
    expect(result.rank_partition_sweep.holdout?.hit_rate_change_percentage_points).toBe(50);
    expect(result.rank_partition_sweep.validation?.baseline_portfolio.days_with_at_least_one_win).toBe(0);
    expect(result.rank_partition_sweep.validation?.candidate_portfolio.days_with_at_least_one_win).toBe(20);
    expect(result.rank_partition_sweep.validation?.mean_wins_per_day_change).toBe(1);
    expect(result.rank_partition_sweep.promotion_gate_passed).toBe(true);
  });

  it("does not claim promotion when validation and holdout are underpowered", () => {
    const incomplete = syntheticDailyPicks().filter((pick) => {
      const day = Math.floor((pick.fixture_id - 1) / 20);
      return day < 70;
    });
    const result = evaluateThreeLegMegaPackageBacktest(incomplete);
    expect(result.balanced_allocation.eligible_package_days.validation).toBe(14);
    expect(result.balanced_allocation.eligible_package_days.holdout).toBe(14);
    expect(result.balanced_allocation.validation.paired_packages).toBe(28);
    expect(result.balanced_allocation.holdout.paired_packages).toBe(28);
    expect(result.balanced_allocation.promotion_gate_passed).toBe(false);
    expect(result.balanced_allocation.promotion_gate_reason).toContain("minimum 30");
    expect(result.rank_partition_sweep.promotion_gate_passed).toBe(false);
    expect(result.rank_partition_sweep.promotion_gate_reason).toContain("minimum 30");
  });
});
