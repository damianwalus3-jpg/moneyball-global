export type CouponPackageMarket = "1X2" | "DOUBLE_CHANCE" | "GOALS";

export interface CouponPackageMarketAlternative {
  market: CouponPackageMarket;
  probability_percent: number;
  hit: boolean;
}

export interface CouponPackageHistoricalPick {
  fixture_id: number;
  league_id: number;
  kickoff_at: string;
  probability_percent: number;
  hit: boolean;
  market?: CouponPackageMarket;
  market_alternatives?: CouponPackageMarketAlternative[];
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

export interface CouponPackageMarketSelectionSweep {
  candidates: Array<{
    preferred_market_order: CouponPackageMarket[];
    max_probability_drop_percentage_points: number;
    development: CouponPackageStrategyComparisonBlock;
  }>;
  selected_preferred_market_order: CouponPackageMarket[] | null;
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
  market_selection_sweep: CouponPackageMarketSelectionSweep;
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

function buildMarketAwarePackages(
  picks: CouponPackageHistoricalPick[],
  preferredMarkets: CouponPackageMarket[],
  maxProbabilityDrop: number,
): PackageOutcome[] {
  // Preserve the live package order: reserve the three top overall fixtures
  // for MAIN before any MEGA market substitution is attempted.
  const ordered = [...picks].sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);
  const remaining = ordered.slice(3);
  const selected = remaining.map((pick) => {
    // Compare each alternative with the highest market probability for the
    // same fixture, not with another fixture's probability.
    const minimumProbability = Math.max(65, pick.probability_percent - maxProbabilityDrop);
    const alternatives = pick.market_alternatives ?? [];
    for (const market of preferredMarkets) {
      const alternative = alternatives.find((candidate) =>
        candidate.market === market &&
        Number.isFinite(candidate.probability_percent) &&
        candidate.probability_percent > 65 &&
        candidate.probability_percent <= 100 &&
        candidate.probability_percent >= minimumProbability);
      if (alternative) {
        return {
          ...pick,
          probability_percent: alternative.probability_percent,
          hit: alternative.hit,
          market: alternative.market,
        };
      }
    }
    return pick;
  }).sort((a, b) =>
    b.probability_percent - a.probability_percent || a.fixture_id - b.fixture_id);

  const packages: PackageOutcome[] = [];
  for (let index = 0; index + 3 <= selected.length && packages.length < 2; index += 3) {
    const next = buildPackage(selected.slice(index, index + 3));
    if (next) packages.push(next);
  }
  return packages;
}

function evaluateMarketSelectionSweep(
  developmentDates: string[],
  validationDates: string[],
  holdoutDates: string[],
  picksByDate: Map<string, CouponPackageHistoricalPick[]>,
  probabilityDrops: number[] = [0, 1, 2, 3, 5, 8],
): CouponPackageMarketSelectionSweep {
  const marketOrders: CouponPackageMarket[][] = [
    ["DOUBLE_CHANCE", "GOALS", "1X2"],
    ["GOALS", "DOUBLE_CHANCE", "1X2"],
  ];
  const candidates = marketOrders.flatMap((order) => probabilityDrops.map((drop) => ({
    preferred_market_order: order,
    max_probability_drop_percentage_points: drop,
    development: comparePackageBlock(
      developmentDates,
      picksByDate,
      (picks) => buildMarketAwarePackages(picks, order, drop),
    ),
  })));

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
      left.max_probability_drop_percentage_points - right.max_probability_drop_percentage_points ||
      left.preferred_market_order.join(",").localeCompare(right.preferred_market_order.join(","))
    )[0] ?? null;

  const validation = selected
    ? comparePackageBlock(validationDates, picksByDate,
      (picks) => buildMarketAwarePackages(
        picks, selected.preferred_market_order, selected.max_probability_drop_percentage_points,
      ))
    : null;
  const holdout = selected
    ? comparePackageBlock(holdoutDates, picksByDate,
      (picks) => buildMarketAwarePackages(
        picks, selected.preferred_market_order, selected.max_probability_drop_percentage_points,
      ))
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
    reason = "Preferowanie innego rynku przy zbliżonym P nie poprawiło trafności jednocześnie na walidacji i holdoucie przy Brier nie gorszym o więcej niż 0,01.";
  } else {
    reason = "Wybrany na development porządek rynków poprawił trafność w walidacji i holdoucie; nadal wymaga testu ze świeżymi kursami, EV i rzeczywistymi zapisami kuponów.";
  }

  return {
    candidates,
    selected_preferred_market_order: selected?.preferred_market_order ?? null,
    selected_max_probability_drop_percentage_points: selected?.max_probability_drop_percentage_points ?? null,
    selected_development: selected?.development ?? null,
    validation,
    holdout,
    promotion_gate_passed: gatePassed,
    promotion_gate_reason: reason,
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
  const marketSelectionSweep = evaluateMarketSelectionSweep(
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
    market_selection_sweep: marketSelectionSweep,
    league_diversified_promotion_gate_passed: gatePassed,
    promotion_gate_reason: gateReason,
    methodology: "Dla każdej daty Europe/Brussels bierzemy prognozy ściśle powyżej " + minimumProbabilityPercent + "%. Trzy najwyższe rezerwujemy dla MAIN, a następne sześć unikalnych meczów tworzy dwa kupony MEGA po trzy zdarzenia. Baseline dzieli je według P 3+3; wariant eksperymentalny preferuje różne ligi. Osobny soft sweep wybiera na development dopuszczalny spadek P o 1/2/3/5/8 pp i sprawdza wybrany wariant na validation oraz holdoucie. Dodatkowy sweep porównuje priorytet rynku Double Chance/GOALS/1X2 przy maksymalnym spadku P 0/1/2/3/5/8 pp; trzy MAIN pozostają zarezerwowane według najwyższego ogólnego P. Oba warianty są wybierane tylko na development, a oceniane na tych samych okresach validation i holdout. Do pełnych dwóch MEGA potrzeba co najmniej dziewięciu kwalifikujących się spotkań. Daty są dzielone chronologicznie 60/20/20.",
    limitations: "To symulacja jakości trzech połączonych prognoz, nie pełne odtworzenie kuponów na prawdziwych kursach. Archiwum nie zawiera wiarygodnych historycznych kursów, więc nie odtwarza świeżości, EV>=+3%, dostępności bukmachera, dokładnych składów pakietów live, kursu łącznego ani ROI. Wyniki nie uzasadniają zmiany produkcyjnego generatora bez kolejnego testu na świeżych kursach.",
  };
}

/** Read-only sweep of stricter probability cutoffs; does not change live coupon thresholds. */
export function evaluateThreeLegMegaPackageThresholdSweep(
  picksInput: CouponPackageHistoricalPick[],
  thresholds: number[] = [65, 70, 75],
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

