export interface SettledMegaCandidateRow {
  id: string;
  match_id: string;
  kickoff_at: string;
  market: string;
  selection: string;
  probability: number | string | null;
  odds: number | string | null;
  verdict: string;
  settlement_status: string;
  verified: boolean | number;
  created_at: string | null;
  data_coverage: Record<string, unknown> | string | null;
}

export type MegaRankingStrategy =
  | "MODEL_PROBABILITY"
  | "MARKET_FAIR_PROBABILITY"
  | "BLENDED_50_50"
  | "CONSERVATIVE_MIN";

export interface MegaPackageMetrics {
  packages: number;
  wins: number;
  losses: number;
  hit_rate_percent: number | null;
  mean_model_package_probability_percent: number | null;
  mean_market_package_probability_percent: number | null;
  model_brier_score: number | null;
  market_brier_score: number | null;
}

export interface MegaPackageStrategySplit {
  days: number;
  main_reservations: number;
  mega_packages: MegaPackageMetrics;
}

export interface MegaPackageStrategyReport {
  strategy: MegaRankingStrategy;
  development: MegaPackageStrategySplit;
  validation: MegaPackageStrategySplit;
  holdout: MegaPackageStrategySplit;
}

export interface MegaPackageMarketBacktestReport {
  status: "insufficient_sample" | "reviewable";
  eligible_days: number;
  paired_days: number;
  packages_per_day: number;
  legs_per_package: number;
  minimum_validation_holdout_packages: number;
  development_winner: MegaRankingStrategy | null;
  strategies: MegaPackageStrategyReport[];
  live_promotion_allowed: false;
  note: string;
}

interface Candidate {
  id: string;
  match_id: string;
  kickoff_at: string;
  day: string;
  market: string;
  selection: string;
  model_probability: number;
  market_probability: number;
  odds: number;
  hit: boolean;
}

interface PackageObservation {
  model_probability: number;
  market_probability: number;
  hit: boolean;
}

interface DayPackageSet {
  day: string;
  strategies: Record<MegaRankingStrategy, PackageObservation[]>;
}

const STRATEGIES: MegaRankingStrategy[] = [
  "MODEL_PROBABILITY",
  "MARKET_FAIR_PROBABILITY",
  "BLENDED_50_50",
  "CONSERVATIVE_MIN",
];
const MAX_MARKET_SNAPSHOT_SPREAD_MS = 15 * 60 * 1000;

function coverageObject(value: SettledMegaCandidateRow["data_coverage"]): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* malformed legacy coverage is excluded */ }
  }
  return {};
}

function numberValue(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isFinite(parsed) ? null : parsed;
}

function brusselsDayKey(iso: string): string | null {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function isDecisionQuoteValidAt(
  coverage: Record<string, unknown>,
  decisionAtMs: number,
): boolean {
  const source = String(coverage["decision_quote_source"] ?? "").trim().toLowerCase();
  const bookmaker = String(coverage["decision_quote_bookmaker"] ?? "").trim();
  const phase = String(coverage["decision_quote_phase"] ?? "").trim().toLowerCase();
  const suspended = coverage["decision_quote_suspended"] === true ||
    String(coverage["decision_quote_suspended"] ?? "").toLowerCase() === "true" ||
    Number(coverage["decision_quote_suspended"]) === 1;
  const captured = Date.parse(String(coverage["decision_quote_captured_at"] ?? ""));
  const withinSixHours = (timestamp: number) =>
    Number.isFinite(timestamp) && timestamp <= decisionAtMs && decisionAtMs - timestamp <= 6 * 60 * 60 * 1000;

  if (!source || /(tipsaudit|fair.?market|strikerapi)/i.test(source) ||
      !bookmaker || /^(unknown|n\/a|none|null)$/i.test(bookmaker) ||
      phase !== "prematch" || suspended || !withinSixHours(captured)) return false;

  if (source === "manual") {
    return /^https?:\/\/[^\s]+$/i.test(String(coverage["decision_quote_source_url"] ?? ""));
  }

  const polled = Date.parse(String(coverage["decision_quote_provider_polled_at"] ?? ""));
  const priced = Date.parse(String(coverage["decision_quote_price_timestamp"] ?? ""));
  if (!withinSixHours(polled) || !Number.isFinite(priced) || priced > decisionAtMs) return false;

  // OddsPapi reports when a price last changed. Its capture and poll times must
  // be fresh, while a quiet active price can legitimately be older than 6 hours.
  return source === "oddspapi" || withinSixHours(priced);
}

function candidateFromRow(row: SettledMegaCandidateRow): Candidate | null {
  const modelProbability = numberValue(row.probability);
  const kickoffMs = Date.parse(String(row.kickoff_at ?? ""));
  const createdMs = Date.parse(String(row.created_at ?? ""));
  const status = String(row.settlement_status ?? "").trim().toLowerCase();
  if (!Number.isFinite(kickoffMs) || !Number.isFinite(createdMs) || createdMs >= kickoffMs) return null;
  const coverage = coverageObject(row.data_coverage);
  const decisionQuoteStatus = String(coverage["decision_quote_status"] ?? "");
  const useDecisionQuote = decisionQuoteStatus === "FRESH_CONFIRMED";
  if (decisionQuoteStatus && !useDecisionQuote) return null;
  const decisionAtMs = useDecisionQuote && coverage["decision_quote_decided_at"] != null
    ? Date.parse(String(coverage["decision_quote_decided_at"]))
    : createdMs;
  if (useDecisionQuote &&
      (!Number.isFinite(decisionAtMs) || decisionAtMs < createdMs || decisionAtMs >= kickoffMs ||
       !isDecisionQuoteValidAt(coverage, decisionAtMs))) return null;
  const hasDecisionConsensusStatus = Object.prototype.hasOwnProperty.call(coverage, "decision_market_consensus_status");
  if (useDecisionQuote && hasDecisionConsensusStatus &&
      String(coverage["decision_market_consensus_status"]) !== "FRESH_COMPLETE") return null;
  const odds = numberValue(useDecisionQuote ? coverage["decision_quote_odds"] : row.odds);
  if (!row.id || !row.match_id || !Number.isFinite(kickoffMs) || !Number.isFinite(createdMs) ||
      createdMs >= kickoffMs || !["won", "lost"].includes(status) ||
      String(row.verdict).toUpperCase() !== "WYBRANY" ||
      (row.verified !== true && Number(row.verified) !== 1) ||
      modelProbability == null || modelProbability <= 65 || modelProbability > 100 ||
      odds == null || odds <= 1) return null;

  const marketSnapshot = useDecisionQuote && hasDecisionConsensusStatus
    ? coverage["decision_market_consensus_snapshot"]
    : coverage["market_consensus_snapshot"];
  if (!marketSnapshot || typeof marketSnapshot !== "object" || Array.isArray(marketSnapshot)) return null;
  const snapshot = marketSnapshot as Record<string, unknown>;
  const marketProbability = numberValue(snapshot["probability_percent"]);
  const bookmakerCount = Number(snapshot["bookmakers"]);
  const snapshotMs = Date.parse(String(snapshot["captured_at"] ?? ""));
  const snapshotSpreadMs = Number(snapshot["snapshot_spread_ms"]);
  const ev = numberValue(useDecisionQuote ? coverage["decision_quote_ev_percent"] : coverage["ev_percent"]);
  const kickoffSnapshotMs = Date.parse(String(snapshot["kickoff_at"] ?? ""));
  const market = String(row.market ?? "").trim().toUpperCase();
  const selection = String(row.selection ?? "").trim().toUpperCase();
  const phase = String(useDecisionQuote ? coverage["decision_quote_phase"] : coverage["odds_phase"] ?? "").toLowerCase();
  const suspendedValue = useDecisionQuote ? coverage["decision_quote_suspended"] : coverage["odds_suspended"];
  const suspended = suspendedValue === true ||
    String(suspendedValue ?? "").toLowerCase() === "true" || Number(suspendedValue) === 1;

  if (marketProbability == null || marketProbability < 0 || marketProbability > 100 ||
      String(snapshot["method"] ?? "") !== "PROPORTIONAL_NO_VIG_MEDIAN" ||
      String(snapshot["market"] ?? "").toUpperCase() !== market ||
      String(snapshot["selection"] ?? "").toUpperCase() !== selection ||
      !Number.isSafeInteger(bookmakerCount) || bookmakerCount < 2 ||
      !Number.isFinite(snapshotMs) || snapshotMs > (useDecisionQuote ? decisionAtMs : createdMs) || snapshotMs >= kickoffMs ||
      !Number.isFinite(kickoffSnapshotMs) || kickoffSnapshotMs !== kickoffMs ||
      !Number.isFinite(snapshotSpreadMs) || snapshotSpreadMs < 0 ||
      snapshotSpreadMs > MAX_MARKET_SNAPSHOT_SPREAD_MS ||
      ev == null || ev < 3 ||
      (!useDecisionQuote && coverage["odds_locked"] !== true) ||
      (!useDecisionQuote && String(coverage["odds_status"] ?? "").toUpperCase() !== "CONFIRMED") ||
      phase !== "prematch" ||
      suspended) return null;

  const day = brusselsDayKey(row.kickoff_at);
  if (!day) return null;
  return {
    id: row.id,
    match_id: row.match_id,
    kickoff_at: row.kickoff_at,
    day,
    market,
    selection,
    model_probability: modelProbability,
    market_probability: marketProbability,
    odds,
    hit: status === "won",
  };
}

function score(candidate: Candidate, strategy: MegaRankingStrategy): number {
  switch (strategy) {
    case "MARKET_FAIR_PROBABILITY":
      return candidate.market_probability;
    case "BLENDED_50_50":
      return (candidate.model_probability + candidate.market_probability) / 2;
    case "CONSERVATIVE_MIN":
      return Math.min(candidate.model_probability, candidate.market_probability);
    default:
      return candidate.model_probability;
  }
}

function rankedUniqueFixtures(
  rows: readonly Candidate[],
  strategy: MegaRankingStrategy,
): Candidate[] {
  const sorted = [...rows].sort((a, b) =>
    score(b, strategy) - score(a, strategy) ||
    b.model_probability - a.model_probability ||
    b.market_probability - a.market_probability ||
    a.match_id.localeCompare(b.match_id) ||
    a.market.localeCompare(b.market) ||
    a.selection.localeCompare(b.selection) ||
    a.id.localeCompare(b.id)
  );
  const seen = new Set<string>();
  const output: Candidate[] = [];
  for (const candidate of sorted) {
    if (seen.has(candidate.match_id)) continue;
    seen.add(candidate.match_id);
    output.push(candidate);
  }
  return output;
}

function packageMetric(rows: readonly PackageObservation[]): MegaPackageMetrics {
  if (!rows.length) return {
    packages: 0, wins: 0, losses: 0, hit_rate_percent: null,
    mean_model_package_probability_percent: null,
    mean_market_package_probability_percent: null,
    model_brier_score: null, market_brier_score: null,
  };
  const wins = rows.filter(row => row.hit).length;
  const modelMean = rows.reduce((sum, row) => sum + row.model_probability, 0) / rows.length;
  const marketMean = rows.reduce((sum, row) => sum + row.market_probability, 0) / rows.length;
  const modelBrier = rows.reduce((sum, row) => sum + (row.model_probability - (row.hit ? 1 : 0)) ** 2, 0) / rows.length;
  const marketBrier = rows.reduce((sum, row) => sum + (row.market_probability - (row.hit ? 1 : 0)) ** 2, 0) / rows.length;
  const round = (value: number, digits = 4) => {
    const scale = 10 ** digits;
    return Math.round((value + Number.EPSILON) * scale) / scale;
  };
  return {
    packages: rows.length, wins, losses: rows.length - wins,
    hit_rate_percent: round(wins / rows.length * 100, 1),
    mean_model_package_probability_percent: round(modelMean * 100, 2),
    mean_market_package_probability_percent: round(marketMean * 100, 2),
    model_brier_score: round(modelBrier),
    market_brier_score: round(marketBrier),
  };
}

function splitMetrics(daySets: readonly DayPackageSet[]): MegaPackageStrategySplit {
  const observations = daySets.flatMap(day => day.strategies.MODEL_PROBABILITY);
  return {
    days: daySets.length,
    main_reservations: daySets.length * 3,
    mega_packages: packageMetric(observations),
  };
}

/**
 * Replays the production daily allocation rule on the same settled candidate
 * pool: reserve the top three model-P fixtures for MAIN, then build two MEGA
 * coupons of three distinct fixtures. Only ranking differs between strategies.
 * This is a counterfactual shadow test of settled picks, not a reconstruction of
 * official coupon records. It never authorizes or changes live coupon selection.
 */
export function buildMegaPackageMarketBacktest(
  input: readonly SettledMegaCandidateRow[],
): MegaPackageMarketBacktestReport {
  const byDay = new Map<string, Candidate[]>();
  for (const row of input) {
    const candidate = candidateFromRow(row);
    if (!candidate) continue;
    const pool = byDay.get(candidate.day) ?? [];
    pool.push(candidate);
    byDay.set(candidate.day, pool);
  }

  const daySets: DayPackageSet[] = [];
  for (const [day, pool] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // MAIN is held constant across all arms: the top three unique fixtures by Moneyball P.
    const mainReserved = new Set(rankedUniqueFixtures(pool, "MODEL_PROBABILITY")
      .slice(0, 3).map(candidate => candidate.match_id));
    if (mainReserved.size < 3) continue;

    const strategies = {} as Record<MegaRankingStrategy, PackageObservation[]>;
    let complete = true;
    for (const strategy of STRATEGIES) {
      const eligible = rankedUniqueFixtures(pool, strategy)
        .filter(candidate => !mainReserved.has(candidate.match_id))
        .slice(0, 6);
      if (eligible.length !== 6) {
        complete = false;
        break;
      }
      const packages: PackageObservation[] = [];
      for (let offset = 0; offset < eligible.length; offset += 3) {
        const legs = eligible.slice(offset, offset + 3);
        const modelProbability = legs.reduce((product, leg) => product * leg.model_probability / 100, 1);
        const marketProbability = legs.reduce((product, leg) => product * leg.market_probability / 100, 1);
        packages.push({
          model_probability: modelProbability,
          market_probability: marketProbability,
          hit: legs.every(leg => leg.hit),
        });
      }
      strategies[strategy] = packages;
    }
    if (complete) daySets.push({ day, strategies });
  }

  const developmentEnd = Math.floor(daySets.length * 0.6);
  const validationEnd = developmentEnd + Math.floor(daySets.length * 0.2);
  const developmentDays = daySets.slice(0, developmentEnd);
  const validationDays = daySets.slice(developmentEnd, validationEnd);
  const holdoutDays = daySets.slice(validationEnd);
  const reports = STRATEGIES.map(strategy => ({
    strategy,
    development: splitMetrics(developmentDays.map(day => ({
      ...day, strategies: { ...day.strategies, MODEL_PROBABILITY: day.strategies[strategy] },
    }))),
    validation: splitMetrics(validationDays.map(day => ({
      ...day, strategies: { ...day.strategies, MODEL_PROBABILITY: day.strategies[strategy] },
    }))),
    holdout: splitMetrics(holdoutDays.map(day => ({
      ...day, strategies: { ...day.strategies, MODEL_PROBABILITY: day.strategies[strategy] },
    }))),
  }));
  const baseline = reports.find(row => row.strategy === "MODEL_PROBABILITY");
  const devWinner = [...reports].sort((a, b) =>
    (b.development.mega_packages.hit_rate_percent ?? -1) -
      (a.development.mega_packages.hit_rate_percent ?? -1) ||
    (a.development.mega_packages.model_brier_score ?? Number.POSITIVE_INFINITY) -
      (b.development.mega_packages.model_brier_score ?? Number.POSITIVE_INFINITY) ||
    (a.strategy === "MODEL_PROBABILITY" ? -1 : b.strategy === "MODEL_PROBABILITY" ? 1 : a.strategy.localeCompare(b.strategy))
  )[0]?.strategy ?? null;
  const eligibleValidationPackages = baseline?.validation.mega_packages.packages ?? 0;
  const eligibleHoldoutPackages = baseline?.holdout.mega_packages.packages ?? 0;
  const reviewable = eligibleValidationPackages >= 30 && eligibleHoldoutPackages >= 30;

  return {
    status: reviewable ? "reviewable" : "insufficient_sample",
    eligible_days: daySets.length,
    paired_days: daySets.length,
    packages_per_day: 2,
    legs_per_package: 3,
    minimum_validation_holdout_packages: 30,
    development_winner: devWinner,
    strategies: reports,
    live_promotion_allowed: false,
    note: reviewable
      ? "Porównanie odtwarza dwie paczki MEGA po trzy nogi, po zarezerwowaniu trzech najlepszych singli MAIN według P Moneyball. Wszystkie warianty korzystają z tych samych kompletnych, rozliczonych kandydatów; różni się wyłącznie ranking. Zwycięzca rozwojowy musi jeszcze potwierdzić przewagę w walidacji i nietkniętym holdoucie. To replay shadow, nie oficjalne kupony historyczne."
      : "Zbieramy kompletne, rozliczone pule kandydatów z zsynchronizowanym rynkiem. Do minimalnej oceny potrzebujemy co najmniej 30 paczek MEGA zarówno w walidacji, jak i w nietkniętym holdoucie. Żadna strategia nie jest automatycznie promowana.",
  };
}
