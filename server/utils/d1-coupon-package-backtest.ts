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

export interface CouponPackageStrategyComparisonBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  candidate: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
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

export interface CouponPackageBacktest {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: CouponPackageComparisonBlock;
  validation: CouponPackageComparisonBlock;
  holdout: CouponPackageComparisonBlock;
  soft_diversification_sweep: CouponPackageSoftDiversificationSweep;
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
  for (const date of dates) {
    const picks = picksByDate.get(date) ?? [];
    if (picks.length < 9) continue;
    baseline.push(...buildBaselinePackages(picks));
    candidate.push(...buildCandidate(picks));
  }
  const pairedPackages = Math.min(baseline.length, candidate.length);
  const pairedBaseline = baseline.slice(0, pairedPackages);
  const pairedCandidate = candidate.slice(0, pairedPackages);
  const baselineMetric = metric(pairedBaseline);
  const candidateMetric = metric(pairedCandidate);
  const hitChange = baselineMetric.hit_rate_percent == null || candidateMetric.hit_rate_percent == null
    ? null
    : Math.round((candidateMetric.hit_rate_percent - baselineMetric.hit_rate_percent) * 10) / 10;
  const brierImprovement = baselineMetric.brier_score == null || candidateMetric.brier_score == null
    ? null
    : Math.round((baselineMetric.brier_score - candidateMetric.brier_score) * 10000) / 10000;
  return {
    paired_packages: pairedPackages,
    baseline: baselineMetric,
    candidate: candidateMetric,
    hit_rate_change_percentage_points: hitChange,
    brier_improvement: brierImprovement,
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
    league_diversified_promotion_gate_passed: gatePassed,
    promotion_gate_reason: gateReason,
    methodology: "Dla każdej daty Europe/Brussels bierzemy prognozy ściśle powyżej " + minimumProbabilityPercent + "%. Trzy najwyższe rezerwujemy dla MAIN, a następne sześć unikalnych meczów tworzy dwa kupony MEGA po trzy zdarzenia. Baseline dzieli je według P 3+3; wariant eksperymentalny preferuje różne ligi. Osobny soft sweep wybiera na development dopuszczalny spadek P o 1/2/3/5/8 pp i dopiero wybrany wariant sprawdza na validation oraz nietkniętym holdoucie. Do pełnych dwóch MEGA potrzeba co najmniej dziewięciu kwalifikujących się spotkań. Daty są dzielone chronologicznie 60/20/20.",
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



export interface CouponMegaAllocationDailyMetrics {
  complete_days: number;
  any_win_days: number;
  any_win_rate_percent: number | null;
  both_win_days: number;
  both_win_rate_percent: number | null;
  weaker_coupon_wins: number;
  weaker_coupon_count: number;
  weaker_coupon_hit_rate_percent: number | null;
  mean_weaker_coupon_probability_percent: number | null;
}

export interface CouponMegaAllocationBlock {
  paired_packages: number;
  baseline: CouponPackageMetrics;
  balanced: CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
  baseline_daily: CouponMegaAllocationDailyMetrics;
  balanced_daily: CouponMegaAllocationDailyMetrics;
  weaker_coupon_hit_rate_change_percentage_points: number | null;
}

export interface CouponMegaAllocationBacktest {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: CouponMegaAllocationBlock;
  validation: CouponMegaAllocationBlock;
  holdout: CouponMegaAllocationBlock;
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
  methodology: string;
  limitations: string;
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

function buildBalancedMegaPackages(picks: CouponPackageHistoricalPick[]): PackageOutcome[] {
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  const pool = ordered.slice(3, 9);
  if (pool.length !== 6) return [];
  let best: { first: CouponPackageHistoricalPick[]; second: CouponPackageHistoricalPick[]; weakest: number; total: number; gap: number } | null = null;
  // Enumerate the ten unique 3+3 partitions. Fix rank 4 in the first group
  // to avoid evaluating mirrored combinations twice.
  for (let firstIndex = 1; firstIndex < pool.length - 1; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < pool.length; secondIndex += 1) {
      const firstIndexes = new Set([0, firstIndex, secondIndex]);
      const first = pool.filter((_, index) => firstIndexes.has(index));
      const second = pool.filter((_, index) => !firstIndexes.has(index));
      const p1 = first.reduce((value, pick) => value * pick.probability_percent / 100, 1);
      const p2 = second.reduce((value, pick) => value * pick.probability_percent / 100, 1);
      const weakest = Math.min(p1, p2), total = p1 + p2, gap = Math.abs(p1 - p2);
      if (!best || weakest > best.weakest + 1e-12 ||
          (Math.abs(weakest - best.weakest) <= 1e-12 && total > best.total + 1e-12) ||
          (Math.abs(weakest - best.weakest) <= 1e-12 &&
           Math.abs(total - best.total) <= 1e-12 && gap < best.gap - 1e-12)) {
        best = { first, second, weakest, total, gap };
      }
    }
  }
  if (!best) return [];
  const first = buildPackage(best.first), second = buildPackage(best.second);
  return first && second ? [first, second] : [];
}

function dailyAllocationMetrics(days: Array<{ packages: PackageOutcome[] }>): CouponMegaAllocationDailyMetrics {
  if (!days.length) return {
    complete_days: 0, any_win_days: 0, any_win_rate_percent: null,
    both_win_days: 0, both_win_rate_percent: null,
    weaker_coupon_wins: 0, weaker_coupon_count: 0,
    weaker_coupon_hit_rate_percent: null, mean_weaker_coupon_probability_percent: null,
  };
  const any = days.filter((day) => day.packages.some((item) => item.hit)).length;
  const both = days.filter((day) => day.packages.length === 2 && day.packages.every((item) => item.hit)).length;
  const weaker = days.flatMap((day) => {
    const ordered = [...day.packages].sort((a, b) => a.probability - b.probability);
    return ordered[0] ? [ordered[0]] : [];
  });
  const weakerWins = weaker.filter((item) => item.hit).length;
  const meanWeaker = weaker.length
    ? weaker.reduce((sum, item) => sum + item.probability, 0) / weaker.length
    : null;
  return {
    complete_days: days.length,
    any_win_days: any,
    any_win_rate_percent: Math.round(any / days.length * 1000) / 10,
    both_win_days: both,
    both_win_rate_percent: Math.round(both / days.length * 1000) / 10,
    weaker_coupon_wins: weakerWins,
    weaker_coupon_count: weaker.length,
    weaker_coupon_hit_rate_percent: weaker.length ? Math.round(weakerWins / weaker.length * 1000) / 10 : null,
    mean_weaker_coupon_probability_percent: meanWeaker == null ? null : Math.round(meanWeaker * 1000) / 10,
  };
}

/**
 * Compare contiguous ranks 4–6 / 7–9 against an exhaustive 3+3 allocation
 * that maximizes the lower predicted coupon probability. The six fixtures are
 * identical in both strategies; outcomes are never used to select the split.
 */
export function evaluateThreeLegMegaBalancedAllocationBacktest(
  picksInput: CouponPackageHistoricalPick[],
  minimumProbabilityPercent = 65,
): CouponMegaAllocationBacktest {
  if (!Number.isFinite(minimumProbabilityPercent) || minimumProbabilityPercent < 65 || minimumProbabilityPercent > 95) {
    throw new Error("Threshold musi mieścić się w zakresie 65–95%.");
  }
  const eligibleInput = picksInput.filter((pick) => pick.probability_percent > minimumProbabilityPercent);
  const picksByDate = normalizedHistoryGatePicks(eligibleInput);
  const dates = [...picksByDate.keys()].sort();
  const developmentEnd = Math.floor(dates.length * 0.6);
  const validationEnd = Math.floor(dates.length * 0.8);
  const blocks = {
    development: dates.slice(0, developmentEnd),
    validation: dates.slice(developmentEnd, validationEnd),
    holdout: dates.slice(validationEnd),
  };
  const compare = (blockDates: string[]): CouponMegaAllocationBlock => {
    const base: PackageOutcome[] = [], balanced: PackageOutcome[] = [];
    const baseDays: Array<{ packages: PackageOutcome[] }> = [];
    const balancedDays: Array<{ packages: PackageOutcome[] }> = [];
    for (const date of blockDates) {
      const picks = picksByDate.get(date) ?? [];
      if (picks.length < 9) continue;
      const basePackages = buildBaselinePackages(picks);
      const balancedPackages = buildBalancedMegaPackages(picks);
      if (basePackages.length !== 2 || balancedPackages.length !== 2) continue;
      base.push(...basePackages); balanced.push(...balancedPackages);
      baseDays.push({ packages: basePackages }); balancedDays.push({ packages: balancedPackages });
    }
    const baseline = metric(base), candidate = metric(balanced);
    const baselineDaily = dailyAllocationMetrics(baseDays), balancedDaily = dailyAllocationMetrics(balancedDays);
    return {
      paired_packages: Math.min(base.length, balanced.length),
      baseline, balanced: candidate,
      hit_rate_change_percentage_points: baseline.hit_rate_percent == null || candidate.hit_rate_percent == null
        ? null : Math.round((candidate.hit_rate_percent - baseline.hit_rate_percent) * 10) / 10,
      brier_improvement: baseline.brier_score == null || candidate.brier_score == null
        ? null : Math.round((baseline.brier_score - candidate.brier_score) * 10000) / 10000,
      baseline_daily, balanced_daily,
      weaker_coupon_hit_rate_change_percentage_points:
        baselineDaily.weaker_coupon_hit_rate_percent == null || balancedDaily.weaker_coupon_hit_rate_percent == null
          ? null : Math.round((balancedDaily.weaker_coupon_hit_rate_percent -
            baselineDaily.weaker_coupon_hit_rate_percent) * 10) / 10,
    };
  };
  const development = compare(blocks.development), validation = compare(blocks.validation), holdout = compare(blocks.holdout);
  const enough = validation.paired_packages >= 30 && holdout.paired_packages >= 30;
  const weakImproved = (b: CouponMegaAllocationBlock) =>
    b.weaker_coupon_hit_rate_change_percentage_points != null &&
    b.weaker_coupon_hit_rate_change_percentage_points > 0;
  const averageSafe = (b: CouponMegaAllocationBlock) =>
    b.hit_rate_change_percentage_points != null && b.hit_rate_change_percentage_points >= -1;
  const brierSafe = (b: CouponMegaAllocationBlock) => b.brier_improvement != null && b.brier_improvement >= -0.01;
  const passed = enough && weakImproved(validation) && weakImproved(holdout) &&
    averageSafe(validation) && averageSafe(holdout) && brierSafe(validation) && brierSafe(holdout);
  const reason = !enough
    ? "Walidacja i nietknięty holdout wymagają co najmniej 30 parowanych kuponów każdy."
    : !weakImproved(validation) || !weakImproved(holdout)
      ? "Wyrównany podział nie poprawił trafności słabszego kuponu jednocześnie na walidacji i holdoucie."
      : !averageSafe(validation) || !averageSafe(holdout)
        ? "Łączna trafność wszystkich kuponów MEGA spadła o więcej niż 1 pp na walidacji lub holdoucie."
        : !brierSafe(validation) || !brierSafe(holdout)
          ? "Brier pełnych kuponów pogorszył się o więcej niż 0,01 na walidacji lub holdoucie."
          : "Wyrównany podział poprawił słabszy kupon bez istotnego pogorszenia łącznej trafności i Brier.";
  return {
    threshold_probability_percent: minimumProbabilityPercent,
    eligible_days: dates.length,
    days_with_nine_eligible_picks: dates.filter((date) => (picksByDate.get(date)?.length ?? 0) >= 9).length,
    development, validation, holdout,
    promotion_gate_passed: passed,
    promotion_gate_reason: reason,
    methodology: "Dla każdego dnia wybieramy identyczne 3 MAIN i sześć kolejnych unikalnych typów >" +
      minimumProbabilityPercent + "%. Baseline grupuje rankingi 4–6 i 7–9. Kandydat sprawdza wszystkie 10 unikalnych podziałów 3+3 i maksymalizuje niższe przewidywane prawdopodobieństwo kuponu; rozstrzyga wyższa suma. Wyniki nie uczestniczą w wyborze. Chronologiczny podział 60/20/20 jest ustalany na tych samych dniach.",
    limitations: "Archiwum nie zawiera historycznych kursów, więc test nie odtwarza EV >= +3%, świeżości kursów ani ROI. To test rozdziału tych samych sześciu typów między dwa MEGA; przed wdrożeniem wymagany jest test z rzeczywistymi, świeżymi kursami.",
  };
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
