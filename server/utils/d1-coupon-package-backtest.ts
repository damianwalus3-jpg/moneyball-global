import { splitBalancedThreeLegCoupons } from "../../supabase/functions/_shared/mega-allocation.ts";
export interface CouponPackageHistoricalPick {
  fixture_id: number;
  league_id: number;
  kickoff_at: string;
  probability_percent: number;
  hit: boolean;
}

export interface CouponPackageMetrics {
  packages: number;
  wins: number;
  hit_rate_percent: number | null;
  mean_predicted_combined_probability_percent: number | null;
  brier_score: number | null;
}

export interface CouponPackageComparisonBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  league_diversified: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
}

export interface CouponPackageThresholdSweepItem {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: CouponPackageMetrics;
  validation: CouponPackageMetrics;
  holdout: CouponPackageMetrics;
}

export interface CouponPackagePortfolioMetrics {
  days: number;
  days_with_at_least_one_win: number;
  days_with_exactly_one_win: number;
  days_with_two_wins: number;
  at_least_one_win_day_rate_percent: number | null;
  mean_wins_per_day: number | null;
}

export interface CouponPackageStrategyComparisonBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  candidate: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
  baseline_portfolio: CouponPackagePortfolioMetrics;
  candidate_portfolio: CouponPackagePortfolioMetrics;
  at_least_one_win_day_rate_change_percentage_points: number | null;
  mean_wins_per_day_change: number | null;
}

export interface CouponPackageSoftDiversificationSweep {
  candidates: Array<{
    max_probability_drop_percentage_points: number;
    development: CouponPackageStrategyComparisonBlock;
  }>;
  selected_max_probability_drop_percentage_points: number | null;
  selected_development: CouponPackageStrategyComparisonBlock | null;
  validation: CouponPackageStrategyComparisonBlock | null;
  holdout: CouponPackageStrategyComparisonBlock | null;
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
}

export interface CouponPackageRankPartitionSweep {
  candidates: Array<{
    first_coupon_ranks: [number, number, number];
    development: CouponPackageStrategyComparisonBlock;
    development_portfolio: CouponPackagePortfolioMetrics;
  }>;
  selected_first_coupon_ranks: [number, number, number] | null;
  selected_development: CouponPackageStrategyComparisonBlock | null;
  development_portfolio: CouponPackagePortfolioMetrics | null;
  baseline_portfolio: {
    development: CouponPackagePortfolioMetrics;
    validation: CouponPackagePortfolioMetrics;
    holdout: CouponPackagePortfolioMetrics;
  };
  validation: CouponPackageStrategyComparisonBlock | null;
  validation_portfolio: CouponPackagePortfolioMetrics | null;
  holdout: CouponPackageStrategyComparisonBlock | null;
  holdout_portfolio: CouponPackagePortfolioMetrics | null;
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
}

export interface CouponPackageBalancedAllocationComparison {
  development: CouponPackageStrategyComparisonBlock;
  validation: CouponPackageStrategyComparisonBlock;
  holdout: CouponPackageStrategyComparisonBlock;
  eligible_package_days: {
    development: number;
    validation: number;
    holdout: number;
  };
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
}

export interface CouponPackageBacktest {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: CouponPackageComparisonBlock;
  validation: CouponPackageComparisonBlock;
  holdout: CouponPackageComparisonBlock;
  soft_diversification_sweep: CouponPackageSoftDiversificationSweep;
  balanced_allocation: CouponPackageBalancedAllocationComparison;
  rank_partition_sweep: CouponPackageRankPartitionSweep;
  league_diversified_promotion_gate_passed: boolean;
  promotion_gate_reason: string;
  methodology: string;
  limitations: string;
}

interface PackageOutcome {
  probability: number;
  hit: boolean;
}

function brusselsDayKey(value: string): string | null {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  return year && month && day ? year + "-" + month + "-" + day : null;
}

function metric(rows: PackageOutcome[]): CouponPackageMetrics {
  if (!rows.length) {
    return {
      packages: 0,
      wins: 0,
      hit_rate_percent: null,
      mean_predicted_combined_probability_percent: null,
      brier_score: null,
    };
  }
  const wins = rows.filter((row) => row.hit).length;
  const meanProbability = rows.reduce((sum, row) => sum + row.probability, 0) / rows.length;
  const brier = rows.reduce((sum, row) => sum + (row.probability - (row.hit ? 1 : 0)) ** 2, 0) / rows.length;
  return {
    packages: rows.length,
    wins,
    hit_rate_percent: Math.round((wins / rows.length) * 1000) / 10,
    mean_predicted_combined_probability_percent: Math.round(meanProbability * 1000) / 10,
    brier_score: Math.round(brier * 10000) / 10000,
  };
}

function portfolioMetric(rowsByDay: PackageOutcome[][]): CouponPackagePortfolioMetrics {
  if (!rowsByDay.length) {
    return {
      days: 0,
      days_with_at_least_one_win: 0,
      days_with_exactly_one_win: 0,
      days_with_two_wins: 0,
      at_least_one_win_day_rate_percent: null,
      mean_wins_per_day: null,
    };
  }
  const winsPerDay = rowsByDay.map((rows) => rows.filter((row) => row.hit).length);
  const daysWithAtLeastOneWin = winsPerDay.filter((wins) => wins >= 1).length;
  const daysWithExactlyOneWin = winsPerDay.filter((wins) => wins === 1).length;
  const daysWithTwoWins = winsPerDay.filter((wins) => wins === 2).length;
  const totalWins = winsPerDay.reduce((sum, wins) => sum + wins, 0);
  return {
    days: rowsByDay.length,
    days_with_at_least_one_win: daysWithAtLeastOneWin,
    days_with_exactly_one_win: daysWithExactlyOneWin,
    days_with_two_wins: daysWithTwoWins,
    at_least_one_win_day_rate_percent: Math.round((daysWithAtLeastOneWin / rowsByDay.length) * 1000) / 10,
    mean_wins_per_day: Math.round((totalWins / rowsByDay.length) * 1000) / 1000,
  };
}

function buildPackage(picks: CouponPackageHistoricalPick[]): PackageOutcome | null {
  if (picks.length !== 3) return null;
  return {
    probability: picks.reduce((probability, pick) => probability * (pick.probability_percent / 100), 1),
    hit: picks.every((pick) => pick.hit),
  };
}

function buildBaselinePackages(picks: CouponPackageHistoricalPick[]): PackageOutcome[] {
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  const megaPool = ordered.slice(3, 9);
  const packages: PackageOutcome[] = [];
  for (let index = 0; index + 3 <= megaPool.length; index += 3) {
    const next = buildPackage(megaPool.slice(index, index + 3));
    if (next) packages.push(next);
  }
  return packages;
}

function portfolioMetrics(
  dates: string[],
  picksByDate: Map<string, CouponPackageHistoricalPick[]>,
  buildCandidate: (picks: CouponPackageHistoricalPick[]) => PackageOutcome[],
): CouponPackagePortfolioMetrics {
  let daysWithAtLeastOneWin = 0;
  let daysWithExactlyOneWin = 0;
  let daysWithTwoWins = 0;
  let totalWins = 0;
  let eligibleDays = 0;
  for (const date of dates) {
    const picks = picksByDate.get(date) ?? [];
    if (picks.length < 9) continue;
    const packages = buildCandidate(picks);
    if (packages.length !== 2) continue;
    eligibleDays += 1;
    const wins = packages.filter((item) => item.hit).length;
    totalWins += wins;
    if (wins >= 1) daysWithAtLeastOneWin += 1;
    if (wins === 1) daysWithExactlyOneWin += 1;
    if (wins === 2) daysWithTwoWins += 1;
  }
  return {
    eligible_days: eligibleDays,
    days_with_at_least_one_win: daysWithAtLeastOneWin,
    days_with_exactly_one_win: daysWithExactlyOneWin,
    days_with_two_wins: daysWithTwoWins,
    at_least_one_win_day_rate_percent: eligibleDays
      ? Math.round((daysWithAtLeastOneWin / eligibleDays) * 1000) / 10
      : null,
    mean_wins_per_day: eligibleDays
      ? Math.round((totalWins / eligibleDays) * 1000) / 1000
      : null,
  };
}

function buildRankPartitionPackages(
  picks: CouponPackageHistoricalPick[],
  firstCouponRanks: [number, number, number],
): PackageOutcome[] {
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  const megaPool = ordered.slice(3, 9);
  if (megaPool.length < 6) return [];
  const selected = new Set(firstCouponRanks);
  if (selected.size !== 3 || [...selected].some((rank) => !Number.isInteger(rank) || rank < 0 || rank > 5)) return [];
  const first = megaPool.filter((_pick, index) => selected.has(index));
  const second = megaPool.filter((_pick, index) => !selected.has(index));
  const packages = [buildPackage(first), buildPackage(second)];
  return packages.flatMap((next) => next ? [next] : []);
}

/** Keep the same six fixtures after MAIN, but balance the predicted hit chance of the two MEGA groups. */
function buildBalancedPackages(picks: CouponPackageHistoricalPick[]): PackageOutcome[] {
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  const megaPool = ordered.slice(3, 9);
  const balanced = splitBalancedThreeLegCoupons(
    megaPool.map((pick) => ({ probability: pick.probability_percent, pick })),
  );
  return balanced.flatMap((group) => {
    const next = buildPackage(group.map((item) => item.pick));
    return next ? [next] : [];
  });
}

function buildLeagueDiversifiedPackages(picks: CouponPackageHistoricalPick[]): PackageOutcome[] {
  // MAIN reserves the three highest-probability fixtures. Unlike the baseline,
  // the diversified candidate may search the entire remaining pool so it can
  // replace correlated same-league picks with lower-ranked alternatives.
  let remaining = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id).slice(3);
  const packages: PackageOutcome[] = [];
  for (let packageIndex = 0; packageIndex < 2; packageIndex += 1) {
    const selected: CouponPackageHistoricalPick[] = [];
    const leagues = new Set<number>();
    for (const pick of remaining) {
      if (leagues.has(pick.league_id)) continue;
      selected.push(pick);
      leagues.add(pick.league_id);
      if (selected.length === 3) break;
    }
    // When fewer than three leagues are represented, fill remaining places
    // with the highest-probability unused fixtures. Never fabricate diversity.
    if (selected.length < 3) {
      for (const pick of remaining) {
        if (selected.some((item) => item.fixture_id === pick.fixture_id)) continue;
        selected.push(pick);
        if (selected.length === 3) break;
      }
    }
    if (selected.length < 3) break;
    const next = buildPackage(selected);
    if (next) packages.push(next);
    const usedIds = new Set(selected.map((pick) => pick.fixture_id));
    remaining = remaining.filter((pick) => !usedIds.has(pick.fixture_id));
  }
  return packages;
}

function buildSoftDiversifiedPackages(
  picks: CouponPackageHistoricalPick[],
  maxProbabilityDrop: number,
): PackageOutcome[] {
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  let remaining = ordered.slice(3);
  const packages: PackageOutcome[] = [];

  for (let packageIndex = 0; packageIndex < 2; packageIndex += 1) {
    const selected: CouponPackageHistoricalPick[] = [];
    const leagues = new Set<number>();
    const highestRemainingProbability = remaining[0]?.probability_percent;
    if (highestRemainingProbability == null) break;
    const floor = highestRemainingProbability - maxProbabilityDrop;

    // Prefer a new league only while its forecast remains within the selected
    // probability margin from the best unused fixture. This avoids forcing a
    // large probability sacrifice merely to obtain league diversity.
    for (const pick of remaining) {
      if (pick.probability_percent < floor) break;
      if (leagues.has(pick.league_id)) continue;
      selected.push(pick);
      leagues.add(pick.league_id);
      if (selected.length === 3) break;
    }

    // Fill any remaining legs by probability, even when that repeats a league.
    if (selected.length < 3) {
      for (const pick of remaining) {
        if (selected.some((item) => item.fixture_id === pick.fixture_id)) continue;
        selected.push(pick);
        if (selected.length === 3) break;
      }
    }
    if (selected.length < 3) break;
    const next = buildPackage(selected);
    if (next) packages.push(next);
    const usedIds = new Set(selected.map((pick) => pick.fixture_id));
    remaining = remaining.filter((pick) => !usedIds.has(pick.fixture_id));
  }
  return packages;
}

function comparePackageBlock(
  dates: string[],
  picksByDate: Map<string, CouponPackageHistoricalPick[]>,
  buildCandidate: (picks: CouponPackageHistoricalPick[]) => PackageOutcome[],
): CouponPackageStrategyComparisonBlock {
  const baseline: PackageOutcome[] = [];
  const candidate: PackageOutcome[] = [];
  const baselineByDay: PackageOutcome[][] = [];
  const candidateByDay: PackageOutcome[][] = [];
  for (const date of dates) {
    const picks = picksByDate.get(date) ?? [];
    if (picks.length < 9) continue;
    const baselineDay = buildBaselinePackages(picks);
    const candidateDay = buildCandidate(picks);
    // Compare daily portfolios only when both strategies produce the exact
    // same package count: two complete, three-leg MEGA coupons for the day.
    if (baselineDay.length !== 2 || candidateDay.length !== 2) continue;
    baseline.push(...baselineDay);
    candidate.push(...candidateDay);
    baselineByDay.push(baselineDay);
    candidateByDay.push(candidateDay);
  }
  const pairedPackages = Math.min(baseline.length, candidate.length);
  const pairedBaseline = baseline.slice(0, pairedPackages);
  const pairedCandidate = candidate.slice(0, pairedPackages);
  const baselineMetric = metric(pairedBaseline);
  const candidateMetric = metric(pairedCandidate);
  const baselinePortfolio = portfolioMetric(baselineByDay);
  const candidatePortfolio = portfolioMetric(candidateByDay);
  const hitChange = baselineMetric.hit_rate_percent == null || candidateMetric.hit_rate_percent == null
    ? null
    : Math.round((candidateMetric.hit_rate_percent - baselineMetric.hit_rate_percent) * 10) / 10;
  const brierImprovement = baselineMetric.brier_score == null || candidateMetric.brier_score == null
    ? null
    : Math.round((baselineMetric.brier_score - candidateMetric.brier_score) * 10000) / 10000;
  const atLeastOneWinDayRateChange = baselinePortfolio.at_least_one_win_day_rate_percent == null ||
      candidatePortfolio.at_least_one_win_day_rate_percent == null
    ? null
    : Math.round((candidatePortfolio.at_least_one_win_day_rate_percent -
      baselinePortfolio.at_least_one_win_day_rate_percent) * 10) / 10;
  const meanWinsPerDayChange = baselinePortfolio.mean_wins_per_day == null ||
      candidatePortfolio.mean_wins_per_day == null
    ? null
    : Math.round((candidatePortfolio.mean_wins_per_day - baselinePortfolio.mean_wins_per_day) * 1000) / 1000;
  return {
    paired_packages: pairedPackages,
    baseline: baselineMetric,
    candidate: candidateMetric,
    hit_rate_change_percentage_points: hitChange,
    brier_improvement: brierImprovement,
    baseline_portfolio: baselinePortfolio,
    candidate_portfolio: candidatePortfolio,
    at_least_one_win_day_rate_change_percentage_points: atLeastOneWinDayRateChange,
    mean_wins_per_day_change: meanWinsPerDayChange,
  };
}

function blockMetrics(
  dates: string[],
  picksByDate: Map<string, CouponPackageHistoricalPick[]>,
): CouponPackageComparisonBlock {
  const result = comparePackageBlock(dates, picksByDate, buildLeagueDiversifiedPackages);
  return {
    paired_packages: result.paired_packages,
    baseline: result.baseline,
    league_diversified: result.candidate,
    hit_rate_change_percentage_points: result.hit_rate_change_percentage_points,
    brier_improvement: result.brier_improvement,
  };
}

function evaluateSoftDiversificationSweep(
  developmentDates: string[],
  validationDates: string[],
  holdoutDates: string[],
  picksByDate: Map<string, CouponPackageHistoricalPick[]>,
  probabilityDrops: number[] = [1, 2, 3, 5, 8],
): CouponPackageSoftDiversificationSweep {
  const candidates = probabilityDrops.map((drop) => ({
    max_probability_drop_percentage_points: drop,
    development: comparePackageBlock(
      developmentDates,
      picksByDate,
      (picks) => buildSoftDiversifiedPackages(picks, drop),
    ),
  }));
  const minimumPackages = 30;
  const selected = candidates
    .filter((candidate) =>
      candidate.development.paired_packages >= minimumPackages &&
      candidate.development.candidate.hit_rate_percent != null &&
      candidate.development.candidate.brier_score != null)
    .sort((left, right) =>
      (right.development.candidate.hit_rate_percent ?? -Infinity) -
        (left.development.candidate.hit_rate_percent ?? -Infinity) ||
      (left.development.candidate.brier_score ?? Infinity) -
        (right.development.candidate.brier_score ?? Infinity) ||
      left.max_probability_drop_percentage_points - right.max_probability_drop_percentage_points
    )[0] ?? null;

  const validation = selected
    ? comparePackageBlock(validationDates, picksByDate,
      (picks) => buildSoftDiversifiedPackages(picks, selected.max_probability_drop_percentage_points))
    : null;
  const holdout = selected
    ? comparePackageBlock(holdoutDates, picksByDate,
      (picks) => buildSoftDiversifiedPackages(picks, selected.max_probability_drop_percentage_points))
    : null;

  const gatePassed = Boolean(selected && validation && holdout &&
    validation.paired_packages >= minimumPackages &&
    holdout.paired_packages >= minimumPackages &&
    validation.hit_rate_change_percentage_points != null &&
    validation.hit_rate_change_percentage_points > 0 &&
    validation.brier_improvement != null &&
    validation.brier_improvement >= -0.01 &&
    holdout.hit_rate_change_percentage_points != null &&
    holdout.hit_rate_change_percentage_points > 0 &&
    holdout.brier_improvement != null &&
    holdout.brier_improvement >= -0.01);

  let reason = "Brak wystarczających danych do wyboru wariantu na development.";
  if (!selected) {
    reason = "Development wymaga co najmniej 30 parowanych kuponów dla kandydata.";
  } else if (!validation || !holdout ||
      validation.paired_packages < minimumPackages || holdout.paired_packages < minimumPackages) {
    reason = "Walidacja i nietknięty holdout wymagają co najmniej 30 parowanych kuponów każdy.";
  } else if (!gatePassed) {
    reason = "Wariant wybrany wyłącznie na development nie poprawił trafności jednocześnie na walidacji i holdoucie przy Brier nie gorszym o więcej niż 0,01.";
  } else {
    reason = "Wariant wybrany na development poprawił trafność w walidacji i holdoucie; nadal wymaga testu ze świeżymi kursami, EV i rzeczywistymi zapisami kuponów.";
  }

  return {
    candidates,
    selected_max_probability_drop_percentage_points: selected?.max_probability_drop_percentage_points ?? null,
    selected_development: selected?.development ?? null,
    validation,
    holdout,
    promotion_gate_passed: gatePassed,
    promotion_gate_reason: reason,
  };
}

/**
 * Read-only simulation of the current daily MEGA supply rule (up to two
 * three-leg coupons per Brussels date) versus a league-diversified variant.
 * Historical bookmaker prices are unavailable, so this is not an EV/ROI test.
 */
export function evaluateThreeLegMegaPackageBacktest(
  picksInput: CouponPackageHistoricalPick[],
  minimumProbabilityPercent = 65,
): CouponPackageBacktest {
  if (!Number.isFinite(minimumProbabilityPercent) || minimumProbabilityPercent < 65 || minimumProbabilityPercent > 95) {
    throw new Error("Threshold musi mieścić się w zakresie 65–95%.");
  }
  const picksByDate = new Map<string, CouponPackageHistoricalPick[]>();
  const bestByFixture = new Map<number, CouponPackageHistoricalPick>();
  for (const pick of picksInput) {
    if (!Number.isSafeInteger(pick.fixture_id) || pick.fixture_id === 0 ||
        !Number.isSafeInteger(pick.league_id) || pick.league_id === 0 ||
        !Number.isFinite(pick.probability_percent) ||
        pick.probability_percent <= minimumProbabilityPercent || pick.probability_percent > 100 ||
        typeof pick.hit !== "boolean") continue;
    const date = brusselsDayKey(pick.kickoff_at);
    if (!date) continue;
    const current = bestByFixture.get(pick.fixture_id);
    if (!current || pick.probability_percent > current.probability_percent) {
      bestByFixture.set(pick.fixture_id, pick);
    }
  }
  for (const pick of bestByFixture.values()) {
    const date = brusselsDayKey(pick.kickoff_at);
    if (!date) continue;
    const rows = picksByDate.get(date) ?? [];
    rows.push(pick);
    picksByDate.set(date, rows);
  }
  const orderedDates = [...picksByDate.keys()].sort();
  const developmentEnd = Math.floor(orderedDates.length * 0.6);
  const validationEnd = Math.floor(orderedDates.length * 0.8);
  const developmentDates = orderedDates.slice(0, developmentEnd);
  const validationDates = orderedDates.slice(developmentEnd, validationEnd);
  const holdoutDates = orderedDates.slice(validationEnd);
  const development = blockMetrics(developmentDates, picksByDate);
  const validation = blockMetrics(validationDates, picksByDate);
  const holdout = blockMetrics(holdoutDates, picksByDate);
  const softDiversificationSweep = evaluateSoftDiversificationSweep(
    developmentDates, validationDates, holdoutDates, picksByDate,
  );
  // For a package-generation test, dates without nine unique eligible picks
  // are not observable package opportunities. Split only complete-package
  // dates chronologically so sparse non-generatable days cannot starve the
  // validation and untouched holdout samples.
  const balancedEligibleDates = orderedDates.filter((date) =>
    (picksByDate.get(date)?.length ?? 0) >= 9
  );
  const balancedDevelopmentEnd = Math.floor(balancedEligibleDates.length * 0.6);
  const balancedValidationEnd = Math.floor(balancedEligibleDates.length * 0.8);
  const balancedDevelopmentDates = balancedEligibleDates.slice(0, balancedDevelopmentEnd);
  const balancedValidationDates = balancedEligibleDates.slice(balancedDevelopmentEnd, balancedValidationEnd);
  const balancedHoldoutDates = balancedEligibleDates.slice(balancedValidationEnd);
  const balancedAllocation = {
    development: comparePackageBlock(balancedDevelopmentDates, picksByDate, buildBalancedPackages),
    validation: comparePackageBlock(balancedValidationDates, picksByDate, buildBalancedPackages),
    holdout: comparePackageBlock(balancedHoldoutDates, picksByDate, buildBalancedPackages),
    eligible_package_days: {
      development: balancedDevelopmentDates.length,
      validation: balancedValidationDates.length,
      holdout: balancedHoldoutDates.length,
    },
  };
  const rankPartitions: [number, number, number][] = [];
  for (let first = 1; first < 5; first += 1) {
    for (let second = first + 1; second < 6; second += 1) {
      const partition: [number, number, number] = [0, first, second];
      if (first === 1 && second === 2) continue; // Existing contiguous 3+3 baseline.
      rankPartitions.push(partition);
    }
  }
  const rankPartitionCandidates = rankPartitions.map((partition) => ({
    first_coupon_ranks: partition,
    development: comparePackageBlock(
      balancedDevelopmentDates,
      picksByDate,
      (picks) => buildRankPartitionPackages(picks, partition),
    ),
    development_portfolio: portfolioMetrics(
      balancedDevelopmentDates,
      picksByDate,
      (picks) => buildRankPartitionPackages(picks, partition),
    ),
  }));
  const rankPartitionBaselineDevelopmentPortfolio = portfolioMetrics(
    balancedDevelopmentDates, picksByDate, buildBaselinePackages,
  );
  const selectedRankPartition = rankPartitionCandidates
    .filter((candidate) =>
      candidate.development.paired_packages >= 30 &&
      candidate.development.brier_improvement != null &&
      candidate.development.brier_improvement >= -0.01 &&
      candidate.development_portfolio.eligible_days >= 20 &&
      candidate.development_portfolio.at_least_one_win_day_rate_percent != null &&
      rankPartitionBaselineDevelopmentPortfolio.at_least_one_win_day_rate_percent != null &&
      candidate.development_portfolio.at_least_one_win_day_rate_percent >
        rankPartitionBaselineDevelopmentPortfolio.at_least_one_win_day_rate_percent
    )
    .sort((left, right) =>
      (right.development_portfolio.at_least_one_win_day_rate_percent ?? -Infinity) -
        (left.development_portfolio.at_least_one_win_day_rate_percent ?? -Infinity) ||
      (right.development_portfolio.mean_wins_per_day ?? -Infinity) -
        (left.development_portfolio.mean_wins_per_day ?? -Infinity) ||
      (right.development.hit_rate_change_percentage_points ?? -Infinity) -
        (left.development.hit_rate_change_percentage_points ?? -Infinity) ||
      (right.development.brier_improvement ?? -Infinity) -
        (left.development.brier_improvement ?? -Infinity) ||
      left.first_coupon_ranks.join(",").localeCompare(right.first_coupon_ranks.join(","))
    )[0] ?? null;
  const rankPartitionValidation = selectedRankPartition
    ? comparePackageBlock(
        balancedValidationDates,
        picksByDate,
        (picks) => buildRankPartitionPackages(picks, selectedRankPartition.first_coupon_ranks),
      )
    : null;
  const rankPartitionHoldout = selectedRankPartition
    ? comparePackageBlock(
        balancedHoldoutDates,
        picksByDate,
        (picks) => buildRankPartitionPackages(picks, selectedRankPartition.first_coupon_ranks),
      )
    : null;
  const rankPartitionValidationPortfolio = selectedRankPartition
    ? portfolioMetrics(
        balancedValidationDates,
        picksByDate,
        (picks) => buildRankPartitionPackages(picks, selectedRankPartition.first_coupon_ranks),
      )
    : null;
  const rankPartitionHoldoutPortfolio = selectedRankPartition
    ? portfolioMetrics(
        balancedHoldoutDates,
        picksByDate,
        (picks) => buildRankPartitionPackages(picks, selectedRankPartition.first_coupon_ranks),
      )
    : null;
  const rankPartitionBaselineValidationPortfolio = portfolioMetrics(
    balancedValidationDates, picksByDate, buildBaselinePackages,
  );
  const rankPartitionBaselineHoldoutPortfolio = portfolioMetrics(
    balancedHoldoutDates, picksByDate, buildBaselinePackages,
  );
  const rankPartitionSamplesSufficient = Boolean(selectedRankPartition &&
    rankPartitionValidation && rankPartitionHoldout &&
    selectedRankPartition.development.paired_packages >= 30 &&
    rankPartitionValidation.paired_packages >= 30 &&
    rankPartitionHoldout.paired_packages >= 30 &&
    selectedRankPartition.development_portfolio.eligible_days >= 20 &&
    (rankPartitionValidationPortfolio?.eligible_days ?? 0) >= 20 &&
    (rankPartitionHoldoutPortfolio?.eligible_days ?? 0) >= 20);
  const rankPartitionGatePassed = Boolean(rankPartitionSamplesSufficient &&
    rankPartitionValidationPortfolio?.at_least_one_win_day_rate_percent != null &&
    rankPartitionBaselineValidationPortfolio.at_least_one_win_day_rate_percent != null &&
    rankPartitionValidationPortfolio.at_least_one_win_day_rate_percent >
      rankPartitionBaselineValidationPortfolio.at_least_one_win_day_rate_percent &&
    rankPartitionHoldoutPortfolio?.at_least_one_win_day_rate_percent != null &&
    rankPartitionBaselineHoldoutPortfolio.at_least_one_win_day_rate_percent != null &&
    rankPartitionHoldoutPortfolio.at_least_one_win_day_rate_percent >
      rankPartitionBaselineHoldoutPortfolio.at_least_one_win_day_rate_percent &&
    rankPartitionValidation?.brier_improvement != null &&
    rankPartitionValidation.brier_improvement >= -0.01 &&
    rankPartitionHoldout?.brier_improvement != null &&
    rankPartitionHoldout.brier_improvement >= -0.01);
  const rankPartitionGateReason = !selectedRankPartition
    ? "Brak alternatywnego podziału, który poprawił dzienną szansę co najmniej jednego MEGA na development."
    : !rankPartitionSamplesSufficient
      ? "Za mało parowanych kuponów lub pełnych dni (minimum 30 kuponów i 20 dni w każdym bloku)."
      : !rankPartitionGatePassed
        ? "Podział wybrany na development nie poprawił odsetka dni z co najmniej jednym wygranym MEGA jednocześnie na validation i holdoucie albo pogorszył Brier."
        : "Podział poprawił dzienną skuteczność pary MEGA na validation i holdoucie przy bezpiecznym Brier.";

  const minimumBalancedPackages = 30;
  const balancedBlocks = [
    balancedAllocation.development,
    balancedAllocation.validation,
    balancedAllocation.holdout,
  ];
  const balancedSampleSufficient = balancedBlocks.every((block) =>
    block.paired_packages >= minimumBalancedPackages &&
    block.hit_rate_change_percentage_points != null &&
    block.brier_improvement != null
  );
  const balancedAllocationGatePassed = balancedSampleSufficient &&
    balancedAllocation.development.hit_rate_change_percentage_points! >= 0 &&
    balancedAllocation.validation.hit_rate_change_percentage_points! > 0 &&
    balancedAllocation.holdout.hit_rate_change_percentage_points! > 0 &&
    balancedAllocation.validation.brier_improvement! >= -0.01 &&
    balancedAllocation.holdout.brier_improvement! >= -0.01;
  const balancedAllocationGateReason = !balancedSampleSufficient
    ? "Za mało parowanych pełnych MEGA (minimum 30 w każdym bloku 60/20/20), aby zmienić generator."
    : balancedAllocation.development.hit_rate_change_percentage_points! < 0
      ? "Wyrównany podział obniżył trafność w development."
      : balancedAllocation.validation.hit_rate_change_percentage_points! <= 0 ||
          balancedAllocation.holdout.hit_rate_change_percentage_points! <= 0
        ? "Wyrównany podział nie poprawił trafności pełnych MEGA jednocześnie na validation i untouched holdout."
        : balancedAllocation.validation.brier_improvement! < -0.01 ||
            balancedAllocation.holdout.brier_improvement! < -0.01
          ? "Brier pełnych kuponów pogorszył się o więcej niż 0,01 na validation lub holdout."
          : "Wyrównany podział poprawił pełne kupony na validation i holdout przy wymaganej próbie i dopuszczalnym Brier.";
  const minimumPackages = 30;
  const gatePassed = validation.paired_packages >= minimumPackages &&
    holdout.paired_packages >= minimumPackages &&
    validation.hit_rate_change_percentage_points != null &&
    validation.hit_rate_change_percentage_points > 0 &&
    validation.brier_improvement != null &&
    validation.brier_improvement >= -0.01 &&
    holdout.hit_rate_change_percentage_points != null &&
    holdout.hit_rate_change_percentage_points > 0 &&
    holdout.brier_improvement != null &&
    holdout.brier_improvement >= -0.01;
  let gateReason = "Brak wystarczających danych do promocji wariantu.";
  if (validation.paired_packages < minimumPackages || holdout.paired_packages < minimumPackages) {
    gateReason = "Walidacja i nietknięty holdout wymagają co najmniej 30 parowanych kuponów każdy.";
  } else if (!gatePassed) {
    gateReason = "Wariant z różnymi ligami nie poprawił jednocześnie trafności w walidacji i holdoucie bez istotnego pogorszenia Brier.";
  } else {
    gateReason = "Wariant spełnił wstępny próg statystyczny; nadal wymaga testu ze świeżymi kursami, EV i rzeczywistym zapisem kuponów przed promocją.";
  }
  return {
    threshold_probability_percent: minimumProbabilityPercent,
    eligible_days: orderedDates.length,
    days_with_nine_eligible_picks: orderedDates.filter((date) => (picksByDate.get(date)?.length ?? 0) >= 9).length,
    development,
    validation,
    holdout,
    soft_diversification_sweep: softDiversificationSweep,
    balanced_allocation: {
      ...balancedAllocation,
      promotion_gate_passed: balancedAllocationGatePassed,
      promotion_gate_reason: balancedAllocationGateReason,
    },
    rank_partition_sweep: {
      candidates: rankPartitionCandidates,
      selected_first_coupon_ranks: selectedRankPartition?.first_coupon_ranks ?? null,
      selected_development: selectedRankPartition?.development ?? null,
      development_portfolio: selectedRankPartition?.development_portfolio ?? null,
      validation: rankPartitionValidation,
      validation_portfolio: rankPartitionValidationPortfolio,
      holdout: rankPartitionHoldout,
      holdout_portfolio: rankPartitionHoldoutPortfolio,
      promotion_gate_passed: rankPartitionGatePassed,
      promotion_gate_reason: rankPartitionGateReason,
    },
    league_diversified_promotion_gate_passed: gatePassed,
    promotion_gate_reason: gateReason,
    methodology: "Dla każdej daty Europe/Brussels bierzemy prognozy ściśle powyżej " + minimumProbabilityPercent + "%. Trzy najwyższe rezerwujemy dla MAIN, a następne sześć unikalnych meczów tworzy dwa kupony MEGA po trzy zdarzenia. Baseline dzieli je według P 3+3. Testy miękkiej dywersyfikacji i progu są osobne. Wyrównany podział prawdopodobieństwa oraz dziewięć alternatywnych układów pozycji 1–6 są oceniane na identycznych dniach z kompletną podażą (minimum 9 spotkań), podziałem chronologicznym 60/20/20. Dla sweepu pozycji wariant jest wybierany wyłącznie na development i sprawdzany bez zmian na validation oraz nietkniętym holdoucie.",
    limitations: "To symulacja jakości trzech połączonych prognoz, nie pełne odtworzenie kuponów na prawdziwych kursach. Archiwum nie zawiera wiarygodnych historycznych kursów, więc nie odtwarza świeżości, EV>=+3%, dostępności bukmachera, dokładnych składów pakietów live, kursu łącznego ani ROI. Wyniki nie uzasadniają zmiany produkcyjnego generatora bez kolejnego testu na świeżych kursach.",
  };
}

/** Read-only sweep of stricter probability cutoffs; does not change live coupon thresholds. */
export function evaluateThreeLegMegaPackageThresholdSweep(
  picksInput: CouponPackageHistoricalPick[],
  thresholds: number[] = [65, 70, 75, 80, 85, 90],
): CouponPackageThresholdSweepItem[] {
  const unique = [...new Set(thresholds)];
  if (unique.length === 0 || unique.some((value) =>
    !Number.isFinite(value) || value < 65 || value > 95)) {
    throw new Error("Sweep progów musi zawierać wartości w zakresie 65–95%.");
  }
  return unique.sort((a, b) => a - b).map((threshold) => {
    const result = evaluateThreeLegMegaPackageBacktest(picksInput, threshold);
    return {
      threshold_probability_percent: threshold,
      eligible_days: result.eligible_days,
      days_with_nine_eligible_picks: result.days_with_nine_eligible_picks,
      development: result.development.baseline,
      validation: result.validation.baseline,
      holdout: result.holdout.baseline,
    };
  });
}



export interface CouponHistoryGatePool {
  minimum_history_matches_per_team: number;
  picks: CouponPackageHistoricalPick[];
}

export interface CouponHistoryGateComparisonBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  candidate: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
  baseline_full_package_days: number;
  candidate_full_package_days: number;
}

export interface CouponHistoryGateCandidate {
  minimum_history_matches_per_team: number;
  eligible_picks: number;
  eligible_days: number;
  development: CouponHistoryGateComparisonBlock;
  validation: CouponHistoryGateComparisonBlock;
  holdout: CouponHistoryGateComparisonBlock;
}

export interface CouponPackageModelComparisonBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  candidate: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
  baseline_full_package_days: number;
  candidate_full_package_days: number;
}

export interface CouponPackageModelComparison {
  development: CouponPackageModelComparisonBlock;
  validation: CouponPackageModelComparisonBlock;
  holdout: CouponPackageModelComparisonBlock;
}

export interface CouponHistoryGateSweep {
  baseline_minimum_history_matches_per_team: number;
  baseline_eligible_picks: number;
  baseline_eligible_days: number;
  minimum_paired_packages_per_period: number;
  candidates: CouponHistoryGateCandidate[];
  selected_minimum_history_matches_per_team: number | null;
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
}

function normalizedHistoryGatePicks(
  input: CouponPackageHistoricalPick[],
): Map<string, CouponPackageHistoricalPick[]> {
  const bestByFixture = new Map<number, CouponPackageHistoricalPick>();
  for (const pick of input) {
    if (!Number.isSafeInteger(pick.fixture_id) || pick.fixture_id === 0 ||
        !Number.isSafeInteger(pick.league_id) || pick.league_id === 0 ||
        !Number.isFinite(pick.probability_percent) ||
        pick.probability_percent <= 65 || pick.probability_percent > 100 ||
        typeof pick.hit !== "boolean") continue;
    const day = brusselsDayKey(pick.kickoff_at);
    if (!day) continue;
    const current = bestByFixture.get(pick.fixture_id);
    if (!current || pick.probability_percent > current.probability_percent) {
      bestByFixture.set(pick.fixture_id, pick);
    }
  }
  const byDate = new Map<string, CouponPackageHistoricalPick[]>();
  for (const pick of bestByFixture.values()) {
    const day = brusselsDayKey(pick.kickoff_at);
    if (!day) continue;
    const rows = byDate.get(day) ?? [];
    rows.push(pick);
    byDate.set(day, rows);
  }
  for (const rows of byDate.values()) {
    rows.sort((left, right) =>
      right.probability_percent - left.probability_percent || left.fixture_id - right.fixture_id);
  }
  return byDate;
}

/**
 * Compare two model-selection variants on identical Brussels dates and only
 * when both can form the complete two-MEGA package (nine unique fixtures).
 * The chronological split is fixed by the baseline date series, not by the
 * candidate's coverage, so dropping days cannot shift the holdout window.
 */
export function compareThreeLegMegaPackageModels(
  baselinePicksInput: CouponPackageHistoricalPick[],
  candidatePicksInput: CouponPackageHistoricalPick[],
): CouponPackageModelComparison {
  const baselineByDate = normalizedHistoryGatePicks(baselinePicksInput);
  const candidateByDate = normalizedHistoryGatePicks(candidatePicksInput);
  const orderedDates = [...baselineByDate.keys()].sort();
  const developmentEnd = Math.floor(orderedDates.length * 0.6);
  const validationEnd = Math.floor(orderedDates.length * 0.8);
  const blocks = {
    development: orderedDates.slice(0, developmentEnd),
    validation: orderedDates.slice(developmentEnd, validationEnd),
    holdout: orderedDates.slice(validationEnd),
  };

  const compareBlock = (dates: string[]): CouponPackageModelComparisonBlock => {
    const baselinePackages: PackageOutcome[] = [];
    const candidatePackages: PackageOutcome[] = [];
    let baselineFullDays = 0;
    let candidateFullDays = 0;
    for (const date of dates) {
      const baselineRows = baselineByDate.get(date) ?? [];
      const candidateRows = candidateByDate.get(date) ?? [];
      const baselineComplete = baselineRows.length >= 9;
      const candidateComplete = candidateRows.length >= 9;
      if (baselineComplete) baselineFullDays += 1;
      if (candidateComplete) candidateFullDays += 1;
      if (!baselineComplete || !candidateComplete) continue;
      const baselineDayPackages = buildBaselinePackages(baselineRows);
      const candidateDayPackages = buildBaselinePackages(candidateRows);
      const paired = Math.min(baselineDayPackages.length, candidateDayPackages.length);
      baselinePackages.push(...baselineDayPackages.slice(0, paired));
      candidatePackages.push(...candidateDayPackages.slice(0, paired));
    }
    const baseline = metric(baselinePackages);
    const candidate = metric(candidatePackages);
    return {
      paired_packages: baselinePackages.length,
      baseline,
      candidate,
      hit_rate_change_percentage_points:
        baseline.hit_rate_percent == null || candidate.hit_rate_percent == null
          ? null
          : Math.round((candidate.hit_rate_percent - baseline.hit_rate_percent) * 10) / 10,
      brier_improvement:
        baseline.brier_score == null || candidate.brier_score == null
          ? null
          : Math.round((baseline.brier_score - candidate.brier_score) * 10000) / 10000,
      baseline_full_package_days: baselineFullDays,
      candidate_full_package_days: candidateFullDays,
    };
  };

  return {
    development: compareBlock(blocks.development),
    validation: compareBlock(blocks.validation),
    holdout: compareBlock(blocks.holdout),
  };
}

/**
 * Compare stricter minimum-history filters with the current four-match gate.
 * Both strategies are evaluated on the same Brussels dates and only dates
 * where both can form the complete two-MEGA package (nine unique fixtures)
 * contribute paired outcomes. Dates are split chronologically 60/20/20.
 */
export function evaluateThreeLegMegaHistoryQualitySweep(
  baselinePicksInput: CouponPackageHistoricalPick[],
  candidatePools: CouponHistoryGatePool[],
  minimumPairedPackagesPerPeriod = 30,
): CouponHistoryGateSweep {
  if (!Number.isSafeInteger(minimumPairedPackagesPerPeriod) || minimumPairedPackagesPerPeriod < 1) {
    throw new Error("Minimum parowanych kuponów musi być dodatnią liczbą całkowitą.");
  }
  const baselineByDate = normalizedHistoryGatePicks(baselinePicksInput);
  const orderedDates = [...baselineByDate.keys()].sort();
  const developmentEnd = Math.floor(orderedDates.length * 0.6);
  const validationEnd = Math.floor(orderedDates.length * 0.8);
  const blocks = {
    development: orderedDates.slice(0, developmentEnd),
    validation: orderedDates.slice(developmentEnd, validationEnd),
    holdout: orderedDates.slice(validationEnd),
  };

  const compareBlock = (
    dates: string[],
    candidateByDate: Map<string, CouponPackageHistoricalPick[]>,
  ): CouponHistoryGateComparisonBlock => {
    const baselinePackages: PackageOutcome[] = [];
    const candidatePackages: PackageOutcome[] = [];
    let baselineFullDays = 0;
    let candidateFullDays = 0;
    for (const date of dates) {
      const baselineRows = baselineByDate.get(date) ?? [];
      const candidateRows = candidateByDate.get(date) ?? [];
      const baselineIsComplete = baselineRows.length >= 9;
      const candidateIsComplete = candidateRows.length >= 9;
      if (baselineIsComplete) baselineFullDays += 1;
      if (candidateIsComplete) candidateFullDays += 1;
      if (!baselineIsComplete || !candidateIsComplete) continue;
      const base = buildBaselinePackages(baselineRows);
      const candidate = buildBaselinePackages(candidateRows);
      if (base.length !== 2 || candidate.length !== 2) continue;
      baselinePackages.push(...base);
      candidatePackages.push(...candidate);
    }
    const baseline = metric(baselinePackages);
    const candidate = metric(candidatePackages);
    return {
      paired_packages: baselinePackages.length,
      baseline,
      candidate,
      hit_rate_change_percentage_points:
        baseline.hit_rate_percent == null || candidate.hit_rate_percent == null
          ? null
          : Math.round((candidate.hit_rate_percent - baseline.hit_rate_percent) * 10) / 10,
      brier_improvement:
        baseline.brier_score == null || candidate.brier_score == null
          ? null
          : Math.round((baseline.brier_score - candidate.brier_score) * 10000) / 10000,
      baseline_full_package_days: baselineFullDays,
      candidate_full_package_days: candidateFullDays,
    };
  };

  const candidates = candidatePools
    .filter((pool) =>
      Number.isSafeInteger(pool.minimum_history_matches_per_team) &&
      pool.minimum_history_matches_per_team > 4)
    .map((pool): CouponHistoryGateCandidate => {
      const candidateByDate = normalizedHistoryGatePicks(pool.picks);
      return {
        minimum_history_matches_per_team: pool.minimum_history_matches_per_team,
        eligible_picks: [...candidateByDate.values()].reduce((sum, rows) => sum + rows.length, 0),
        eligible_days: candidateByDate.size,
        development: compareBlock(blocks.development, candidateByDate),
        validation: compareBlock(blocks.validation, candidateByDate),
        holdout: compareBlock(blocks.holdout, candidateByDate),
      };
    });

  const selected = candidates
    .filter((candidate) =>
      candidate.development.paired_packages >= minimumPairedPackagesPerPeriod &&
      candidate.development.hit_rate_change_percentage_points != null &&
      candidate.development.hit_rate_change_percentage_points > 0 &&
      candidate.development.brier_improvement != null &&
      candidate.development.brier_improvement >= -0.01)
    .sort((left, right) =>
      (right.development.hit_rate_change_percentage_points ?? -Infinity) -
        (left.development.hit_rate_change_percentage_points ?? -Infinity) ||
      (right.development.brier_improvement ?? -Infinity) -
        (left.development.brier_improvement ?? -Infinity) ||
      right.development.paired_packages - left.development.paired_packages
    )[0] ?? null;

  const validation = selected?.validation;
  const holdout = selected?.holdout;
  const gatePassed = Boolean(selected && validation && holdout &&
    validation.paired_packages >= minimumPairedPackagesPerPeriod &&
    holdout.paired_packages >= minimumPairedPackagesPerPeriod &&
    validation.hit_rate_change_percentage_points != null &&
    validation.hit_rate_change_percentage_points > 0 &&
    validation.brier_improvement != null && validation.brier_improvement >= -0.01 &&
    holdout.hit_rate_change_percentage_points != null &&
    holdout.hit_rate_change_percentage_points > 0 &&
    holdout.brier_improvement != null && holdout.brier_improvement >= -0.01);

  let reason = "Development nie wskazał filtra historii z poprawą trafności i dopuszczalnym Brier.";
  if (!selected) {
    reason = "Żaden filtr historii nie poprawił MEGA na development przy wymaganej liczbie parowanych kuponów.";
  } else if (!validation || !holdout ||
      validation.paired_packages < minimumPairedPackagesPerPeriod ||
      holdout.paired_packages < minimumPairedPackagesPerPeriod) {
    reason = "Wybrany filtr ma za mało kompletnych, parowanych kuponów na validation lub untouched holdout.";
  } else if (!gatePassed) {
    reason = "Filtr wybrany na development nie poprawił jednocześnie trafności na validation i holdoucie przy Brier nie gorszym o więcej niż 0,01.";
  } else {
    reason = "Filtr poprawił trafność na validation i untouched holdout przy wystarczającej próbie; przed wdrożeniem wymagany jest shadow test z rzeczywistymi świeżymi kursami i EV.";
  }
  return {
    baseline_minimum_history_matches_per_team: 4,
    baseline_eligible_picks: [...baselineByDate.values()].reduce((sum, rows) => sum + rows.length, 0),
    baseline_eligible_days: baselineByDate.size,
    minimum_paired_packages_per_period: minimumPairedPackagesPerPeriod,
    candidates,
    selected_minimum_history_matches_per_team: selected?.minimum_history_matches_per_team ?? null,
    promotion_gate_passed: gatePassed,
    promotion_gate_reason: reason,
  };
}
