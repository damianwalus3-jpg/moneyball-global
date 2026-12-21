export interface SettledPredictionQualityRow {
  id: string;
  match_id: string;
  market: string;
  selection: string;
  probability: number | string | null;
  verdict: string;
  settlement_status: string;
  verified: number | boolean;
  created_at?: string | null;
  data_coverage?: Record<string, unknown> | string | null;
}

export interface CalibrationBin {
  label: string;
  lower_percent: number;
  upper_percent: number;
  sample: number;
  mean_probability_percent: number;
  observed_hit_rate_percent: number;
  calibration_gap_percentage_points: number;
}

export interface MarketSelectionCalibration {
  market: string;
  selection: string;
  sample: number;
  wins: number;
  losses: number;
  hit_rate_percent: number;
  mean_probability_percent: number;
  brier_score: number;
  log_loss: number;
  sample_warning: boolean;
  bins: CalibrationBin[];
}

export interface ProviderForecastInput {
  match_id: string;
  kickoff_at: string;
  captured_at: string;
  moneyball_captured_at: string;
  home_score: number | string | null;
  away_score: number | string | null;
  moneyball_home: number | string | null;
  moneyball_draw: number | string | null;
  moneyball_away: number | string | null;
  provider_home: number | string | null;
  provider_draw: number | string | null;
  provider_away: number | string | null;
}

export interface ForecastQualityMetrics {
  accuracy_percent: number;
  brier_score: number;
  log_loss: number;
  mean_top_probability_percent: number;
  top_probability_hit_rate_percent: number;
  top_probability_calibration_gap_percentage_points: number;
}

export interface ProviderForecastComparison {
  paired_fixtures: number;
  minimum_sample_size: number;
  status: "insufficient_sample" | "reviewable";
  moneyball: ForecastQualityMetrics | null;
  api_football: ForecastQualityMetrics | null;
  api_football_accuracy_delta_percentage_points: number | null;
  api_football_brier_delta: number | null;
  api_football_log_loss_delta: number | null;
  note: string;
}

const MINIMUM_REVIEW_SAMPLE = 30;
const LOG_EPSILON = 1e-6;
const CALIBRATION_BANDS = [65, 70, 75, 80, 85, 90, 95] as const;

function finitePercent(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || !Number.isFinite(parsed) || parsed < 0 || parsed > 100
    ? null
    : parsed;
}

function isVerified(value: unknown): boolean {
  return value === true || Number(value) === 1;
}

function round(value: number, digits = 4): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/**
 * Calibration monitor for approved production predictions only.
 * Each match/market/selection is counted once; unverified, pending, void,
 * rejected, invalid-probability and duplicate rows are excluded.
 * The report is diagnostic only and never modifies live probabilities.
 */
export function buildMarketSelectionCalibration(
  rows: readonly SettledPredictionQualityRow[],
): { sample: number; minimum_sample_size: number; groups: MarketSelectionCalibration[] } {
  const latest = new Map<string, SettledPredictionQualityRow>();

  for (const row of rows) {
    const probability = finitePercent(row.probability);
    const status = String(row.settlement_status ?? "").toLowerCase();
    if (!row.match_id || !row.market || !row.selection ||
        String(row.verdict).toUpperCase() !== "WYBRANY" ||
        !isVerified(row.verified) ||
        (status !== "won" && status !== "lost") ||
        probability == null || probability <= 65) continue;

    const key = row.match_id + "|" + row.market + "|" + row.selection;
    const existing = latest.get(key);
    const currentTime = Date.parse(String(row.created_at ?? ""));
    const existingTime = Date.parse(String(existing?.created_at ?? ""));
    if (!existing || (Number.isFinite(currentTime) &&
        (!Number.isFinite(existingTime) || currentTime > existingTime))) {
      latest.set(key, row);
    }
  }

  const grouped = new Map<string, SettledPredictionQualityRow[]>();
  for (const row of latest.values()) {
    const key = row.market + "|" + row.selection;
    const bucket = grouped.get(key) ?? [];
    bucket.push(row);
    grouped.set(key, bucket);
  }

  const groups: MarketSelectionCalibration[] = [];
  let totalSample = 0;
  for (const rowsForSelection of grouped.values()) {
    const first = rowsForSelection[0];
    if (!first) continue;
    const observations = rowsForSelection.flatMap((row) => {
      const probability = finitePercent(row.probability);
      if (probability == null) return [];
      return [{
        probability,
        actual: String(row.settlement_status).toLowerCase() === "won" ? 1 : 0,
      }];
    });
    if (!observations.length) continue;

    const wins = observations.reduce((sum, item) => sum + item.actual, 0);
    const probabilityMean = observations.reduce((sum, item) => sum + item.probability, 0) /
      observations.length;
    const brier = observations.reduce((sum, item) => {
      const p = item.probability / 100;
      return sum + (p - item.actual) ** 2;
    }, 0) / observations.length;
    const logLoss = observations.reduce((sum, item) => {
      const p = Math.min(1 - LOG_EPSILON, Math.max(LOG_EPSILON, item.probability / 100));
      return sum - (item.actual === 1 ? Math.log(p) : Math.log(1 - p));
    }, 0) / observations.length;

    const bins: CalibrationBin[] = [];
    for (const lower of CALIBRATION_BANDS) {
      const upper = lower + 5;
      const inBin = observations.filter((item) =>
        item.probability >= lower &&
        (upper === 100 ? item.probability <= upper : item.probability < upper)
      );
      if (!inBin.length) continue;
      const observedWins = inBin.reduce((sum, item) => sum + item.actual, 0);
      const meanProbability = inBin.reduce((sum, item) => sum + item.probability, 0) / inBin.length;
      const observedRate = observedWins / inBin.length * 100;
      bins.push({
        label: lower + "–" + upper + "%",
        lower_percent: lower,
        upper_percent: upper,
        sample: inBin.length,
        mean_probability_percent: round(meanProbability, 1),
        observed_hit_rate_percent: round(observedRate, 1),
        calibration_gap_percentage_points: round(observedRate - meanProbability, 1),
      });
    }

    groups.push({
      market: first.market,
      selection: first.selection,
      sample: observations.length,
      wins,
      losses: observations.length - wins,
      hit_rate_percent: round(wins / observations.length * 100, 1),
      mean_probability_percent: round(probabilityMean, 1),
      brier_score: round(brier),
      log_loss: round(logLoss),
      sample_warning: observations.length < MINIMUM_REVIEW_SAMPLE,
      bins,
    });
    totalSample += observations.length;
  }

  groups.sort((left, right) =>
    left.market.localeCompare(right.market) || left.selection.localeCompare(right.selection)
  );
  return { sample: totalSample, minimum_sample_size: MINIMUM_REVIEW_SAMPLE, groups };
}


export interface SettledMarketConsensusGroup {
  market: string;
  selection: string;
  sample: number;
  wins: number;
  hit_rate_percent: number;
  mean_model_probability_percent: number;
  mean_market_probability_percent: number;
  model_brier_score: number;
  market_brier_score: number;
  model_brier_improvement_vs_market: number;
  sample_warning: boolean;
}

export interface SettledMarketConsensusComparison {
  sample: number;
  minimum_sample_size: number;
  groups: SettledMarketConsensusGroup[];
}

function coverageRecord(value: SettledPredictionQualityRow["data_coverage"]): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/**
 * Scores settled approved Moneyball picks against the exact no-vig market
 * consensus captured with that prediction. Only immutable snapshots captured
 * no later than prediction creation and backed by >=2 bookmakers are included.
 * It is a forward-looking shadow diagnostic; it never changes live picks.
 */
export function buildSettledMarketConsensusComparison(
  rows: readonly SettledPredictionQualityRow[],
): SettledMarketConsensusComparison {
  const latest = new Map<string, SettledPredictionQualityRow>();
  for (const row of rows) {
    const modelProbability = finitePercent(row.probability);
    const status = String(row.settlement_status ?? "").toLowerCase();
    const createdAt = Date.parse(String(row.created_at ?? ""));
    const coverage = coverageRecord(row.data_coverage);
    const snapshot = coverage?.["market_consensus_snapshot"];
    if (!row.match_id || !row.market || !row.selection ||
        String(row.verdict).toUpperCase() !== "WYBRANY" ||
        !isVerified(row.verified) || (status !== "won" && status !== "lost") ||
        modelProbability == null || modelProbability <= 65 ||
        !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
        !Number.isFinite(createdAt)) continue;
    const value = snapshot as Record<string, unknown>;
    const marketProbability = finitePercent(value["probability_percent"]);
    const bookmakerCount = Number(value["bookmakers"]);
    const capturedAt = Date.parse(String(value["captured_at"] ?? ""));
    const kickoffAt = Date.parse(String(value["kickoff_at"] ?? ""));
    const snapshotSpreadMs = Number(value["snapshot_spread_ms"]);
    if (String(value["method"] ?? "") !== "PROPORTIONAL_NO_VIG_MEDIAN" ||
        String(value["market"] ?? "").toUpperCase() !== String(row.market).toUpperCase() ||
        String(value["selection"] ?? "").toUpperCase() !== String(row.selection).toUpperCase() ||
        marketProbability == null || !Number.isSafeInteger(bookmakerCount) || bookmakerCount < 2 ||
        !Number.isFinite(capturedAt) || capturedAt > createdAt ||
        !Number.isFinite(kickoffAt) || capturedAt >= kickoffAt || createdAt >= kickoffAt ||
        !Number.isFinite(snapshotSpreadMs) || snapshotSpreadMs < 0 || snapshotSpreadMs > 15 * 60 * 1000) continue;
    const key = row.match_id + "|" + row.market + "|" + row.selection;
    const current = latest.get(key);
    const currentTime = Date.parse(String(current?.created_at ?? ""));
    if (!current || createdAt > currentTime) latest.set(key, row);
  }

  const grouped = new Map<string, SettledPredictionQualityRow[]>();
  for (const row of latest.values()) {
    const key = row.market + "|" + row.selection;
    const values = grouped.get(key) ?? [];
    values.push(row);
    grouped.set(key, values);
  }
  const groups: SettledMarketConsensusGroup[] = [];
  let totalSample = 0;
  for (const rowsForSelection of grouped.values()) {
    const first = rowsForSelection[0];
    if (!first) continue;
    const observations = rowsForSelection.flatMap(row => {
      const model = finitePercent(row.probability);
      const snapshot = coverageRecord(row.data_coverage)?.["market_consensus_snapshot"];
      if (model == null || !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return [];
      const market = finitePercent((snapshot as Record<string, unknown>)["probability_percent"]);
      if (market == null) return [];
      return [{ model, market, actual: String(row.settlement_status).toLowerCase() === "won" ? 1 : 0 }];
    });
    if (!observations.length) continue;
    const wins = observations.reduce((sum, item) => sum + item.actual, 0);
    const meanModel = observations.reduce((sum, item) => sum + item.model, 0) / observations.length;
    const meanMarket = observations.reduce((sum, item) => sum + item.market, 0) / observations.length;
    const modelBrier = observations.reduce((sum, item) => sum + (item.model / 100 - item.actual) ** 2, 0) / observations.length;
    const marketBrier = observations.reduce((sum, item) => sum + (item.market / 100 - item.actual) ** 2, 0) / observations.length;
    groups.push({
      market: first.market,
      selection: first.selection,
      sample: observations.length,
      wins,
      hit_rate_percent: round(wins / observations.length * 100, 1),
      mean_model_probability_percent: round(meanModel, 1),
      mean_market_probability_percent: round(meanMarket, 1),
      model_brier_score: round(modelBrier),
      market_brier_score: round(marketBrier),
      model_brier_improvement_vs_market: round(marketBrier - modelBrier),
      sample_warning: observations.length < MINIMUM_REVIEW_SAMPLE,
    });
    totalSample += observations.length;
  }
  groups.sort((left, right) =>
    right.sample - left.sample || left.market.localeCompare(right.market) || left.selection.localeCompare(right.selection)
  );
  return { sample: totalSample, minimum_sample_size: MINIMUM_REVIEW_SAMPLE, groups };
}


export interface ChronologicalMarketConsensusRow extends SettledPredictionQualityRow {
  kickoff_at: string;
}

export interface ChronologicalMarketConsensusMetrics {
  sample: number;
  wins: number;
  losses: number;
  hit_rate_percent: number | null;
  mean_probability_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
}

export interface ChronologicalMarketConsensusBlock {
  fixtures: number;
  moneyball: ChronologicalMarketConsensusMetrics;
  bookmaker_market: ChronologicalMarketConsensusMetrics;
  market_minus_model_brier: number | null;
  market_minus_model_log_loss: number | null;
}

export interface ChronologicalMarketConsensusReport {
  status: "insufficient_sample" | "reviewable";
  fixtures: number;
  minimum_validation_holdout_fixtures: number;
  development: ChronologicalMarketConsensusBlock;
  validation: ChronologicalMarketConsensusBlock;
  holdout: ChronologicalMarketConsensusBlock;
  live_promotion_allowed: false;
  note: string;
}

/**
 * Paired forward validation for the exact "one best market pick per fixture"
 * policy used by the coupon candidate pool. Requires a verified settled result
 * and a complete no-vig market snapshot made before prediction creation and
 * kickoff. The snapshot must have at least two bookmakers synchronized within
 * 15 minutes. This measures single-leg forecast quality, not MEGA coupons.
 */
export function buildChronologicalMarketConsensusReport(
  input: readonly ChronologicalMarketConsensusRow[],
): ChronologicalMarketConsensusReport {
  const bestByFixture = new Map<string, {
    match_id: string;
    kickoff_at: string;
    created_at: string;
    tie_key: string;
    model: number;
    market: number;
    hit: boolean;
  }>();

  for (const row of input) {
    const status = String(row.settlement_status ?? "").trim().toLowerCase();
    const model = finitePercent(row.probability);
    const createdMs = Date.parse(String(row.created_at ?? ""));
    const kickoffMs = Date.parse(String(row.kickoff_at ?? ""));
    if (!row.match_id || String(row.verdict).toUpperCase() !== "WYBRANY" ||
        !isVerified(row.verified) || (status !== "won" && status !== "lost") ||
        model == null || model <= 65 || !Number.isFinite(createdMs) ||
        !Number.isFinite(kickoffMs) || createdMs >= kickoffMs) continue;

    const snapshot = coverageRecord(row.data_coverage)?.["market_consensus_snapshot"];
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) continue;
    const value = snapshot as Record<string, unknown>;
    const market = finitePercent(value["probability_percent"]);
    const bookmakerCount = Number(value["bookmakers"]);
    const capturedMs = Date.parse(String(value["captured_at"] ?? ""));
    const spread = Number(value["snapshot_spread_ms"]);
    if (String(value["method"] ?? "") !== "PROPORTIONAL_NO_VIG_MEDIAN" ||
        String(value["market"] ?? "").toUpperCase() !== String(row.market).toUpperCase() ||
        String(value["selection"] ?? "").toUpperCase() !== String(row.selection).toUpperCase() ||
        market == null || !Number.isSafeInteger(bookmakerCount) || bookmakerCount < 2 ||
        !Number.isFinite(capturedMs) || capturedMs > createdMs || capturedMs >= kickoffMs ||
        !Number.isFinite(spread) || spread < 0 || spread > 15 * 60 * 1000) continue;

    const candidate = {
      match_id: row.match_id,
      kickoff_at: row.kickoff_at,
      created_at: String(row.created_at ?? ""),
      tie_key: String(row.market) + "|" + String(row.selection),
      model,
      market,
      hit: status === "won",
    };
    const current = bestByFixture.get(row.match_id);
    if (!current || model > current.model ||
        (model === current.model && (
          candidate.created_at < current.created_at ||
          (candidate.created_at === current.created_at &&
            candidate.tie_key.localeCompare(current.tie_key) < 0)
        ))) {
      bestByFixture.set(row.match_id, candidate);
    }
  }

  const ordered = [...bestByFixture.values()].sort((a, b) =>
    a.kickoff_at.localeCompare(b.kickoff_at) || a.match_id.localeCompare(b.match_id)
  );
  const developmentEnd = Math.floor(ordered.length * 0.6);
  const validationEnd = developmentEnd + Math.floor(ordered.length * 0.2);

  const metrics = (
    rows: typeof ordered,
    source: "model" | "market",
  ): ChronologicalMarketConsensusMetrics => {
    if (!rows.length) return {
      sample: 0, wins: 0, losses: 0, hit_rate_percent: null,
      mean_probability_percent: null, brier_score: null, log_loss: null,
    };
    const outcomes = rows.map((row) => ({
      probability: (source === "model" ? row.model : row.market) / 100,
      hit: row.hit,
    }));
    const wins = outcomes.filter((row) => row.hit).length;
    const mean = outcomes.reduce((sum, row) => sum + row.probability, 0) / outcomes.length;
    const brier = outcomes.reduce((sum, row) =>
      sum + (row.probability - (row.hit ? 1 : 0)) ** 2, 0
    ) / outcomes.length;
    const epsilon = 1e-6;
    const logLoss = outcomes.reduce((sum, row) => {
      const p = Math.min(1 - epsilon, Math.max(epsilon, row.probability));
      return sum - (row.hit ? Math.log(p) : Math.log(1 - p));
    }, 0) / outcomes.length;
    return {
      sample: rows.length, wins, losses: rows.length - wins,
      hit_rate_percent: round(wins / rows.length * 100, 1),
      mean_probability_percent: round(mean * 100, 1),
      brier_score: round(brier), log_loss: round(logLoss),
    };
  };

  const block = (rows: typeof ordered): ChronologicalMarketConsensusBlock => {
    const moneyball = metrics(rows, "model");
    const market = metrics(rows, "market");
    return {
      fixtures: rows.length,
      moneyball,
      bookmaker_market: market,
      market_minus_model_brier: moneyball.brier_score == null || market.brier_score == null
        ? null : round(market.brier_score - moneyball.brier_score),
      market_minus_model_log_loss: moneyball.log_loss == null || market.log_loss == null
        ? null : round(market.log_loss - moneyball.log_loss),
    };
  };

  const development = block(ordered.slice(0, developmentEnd));
  const validation = block(ordered.slice(developmentEnd, validationEnd));
  const holdout = block(ordered.slice(validationEnd));
  const reviewable = validation.fixtures >= 30 && holdout.fixtures >= 30;
  return {
    status: reviewable ? "reviewable" : "insufficient_sample",
    fixtures: ordered.length,
    minimum_validation_holdout_fixtures: 30,
    development,
    validation,
    holdout,
    live_promotion_allowed: false,
    note: reviewable
      ? "Porównanie wykorzystuje po jednym najlepiej ocenionym typie na unikalny mecz i migawkę rynku zapisaną przed rozpoczęciem spotkania. Podział 60/20/20 jest chronologiczny. To walidacja jakości pojedynczych nóg, nie pełnych kuponów MEGA; żadna zmiana selekcji live nie jest automatycznie dozwolona."
      : "Zbieramy przedmeczowe migawki z co najmniej dwóch zsynchronizowanych bukmacherów. Do minimalnej oceny potrzebujemy co najmniej 30 unikalnych meczów w walidacji i 30 w nietkniętym holdoucie.",
  };
}

type Outcome = "1" | "X" | "2";

function normalizedVector(values: readonly unknown[]): [number, number, number] | null {
  if (values.length !== 3) return null;
  const [first, second, third] = values.map(finitePercent);
  if (first == null || second == null || third == null) return null;
  const sum = first + second + third;
  if (!Number.isFinite(sum) || Math.abs(sum - 100) > 1) return null;
  return [
    first / sum,
    second / sum,
    third / sum,
  ];
}

function uniqueTopOutcome(vector: readonly number[]): Outcome | null {
  const max = Math.max(...vector);
  const indices = vector.flatMap((value, index) => Math.abs(value - max) < 1e-10 ? [index] : []);
  if (indices.length !== 1) return null;
  return indices[0] === 0 ? "1" : indices[0] === 1 ? "X" : "2";
}

function scoreForecastVector(
  rows: Array<{ vector: [number, number, number]; actual: Outcome }>,
): ForecastQualityMetrics | null {
  if (!rows.length) return null;
  let correct = 0;
  let brier = 0;
  let logLoss = 0;
  let topProbability = 0;
  let topCorrect = 0;

  for (const row of rows) {
    const predicted = uniqueTopOutcome(row.vector);
    const actualIndex = row.actual === "1" ? 0 : row.actual === "X" ? 1 : 2;
    if (predicted === row.actual) correct += 1;
    brier += row.vector.reduce((sum, probability, index) =>
      sum + (probability - (index === actualIndex ? 1 : 0)) ** 2, 0) / 3;
    logLoss -= Math.log(Math.max(LOG_EPSILON, row.vector[actualIndex]));
    const bestProbability = Math.max(...row.vector);
    topProbability += bestProbability;
    if (predicted === row.actual) topCorrect += 1;
  }

  const count = rows.length;
  const accuracy = correct / count * 100;
  const meanTopProbability = topProbability / count * 100;
  const topHitRate = topCorrect / count * 100;
  return {
    accuracy_percent: round(accuracy, 1),
    brier_score: round(brier / count),
    log_loss: round(logLoss / count),
    mean_top_probability_percent: round(meanTopProbability, 1),
    top_probability_hit_rate_percent: round(topHitRate, 1),
    top_probability_calibration_gap_percentage_points: round(topHitRate - meanTopProbability, 1),
  };
}

/**
 * Compares Moneyball and API-Football Pro only on the exact same verified
 * fixtures, with a provider forecast captured strictly before kickoff.
 * Invalid/non-normalized vectors, ambiguous top probabilities, missing scores
 * and post-kickoff snapshots are excluded. This is shadow evaluation only.
 */
export function compareProviderForecasts(
  rows: readonly ProviderForecastInput[],
): ProviderForecastComparison {
  const unique = new Map<string, ProviderForecastInput>();
  for (const row of rows) {
    const kickoff = Date.parse(row.kickoff_at);
    const captured = Date.parse(row.captured_at);
    const moneyballCaptured = Date.parse(row.moneyball_captured_at);
    if (row.home_score == null || row.away_score == null) continue;
    const homeScore = Number(row.home_score);
    const awayScore = Number(row.away_score);
    if (!row.match_id || !Number.isFinite(kickoff) || !Number.isFinite(captured) ||
        !Number.isFinite(moneyballCaptured) || captured >= kickoff || moneyballCaptured >= kickoff || !Number.isSafeInteger(homeScore) || homeScore < 0 ||
        !Number.isSafeInteger(awayScore) || awayScore < 0) continue;
    const moneyball = normalizedVector([row.moneyball_home, row.moneyball_draw, row.moneyball_away]);
    const provider = normalizedVector([row.provider_home, row.provider_draw, row.provider_away]);
    if (!moneyball || !provider ||
        !uniqueTopOutcome(moneyball) || !uniqueTopOutcome(provider)) continue;
    const key = row.match_id;
    const existing = unique.get(key);
    if (!existing || captured > Date.parse(existing.captured_at)) unique.set(key, row);
  }

  const paired = [...unique.values()].map((row) => {
    const homeScore = Number(row.home_score);
    const awayScore = Number(row.away_score);
    const actual: Outcome = homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X";
    return {
      actual,
      moneyball: normalizedVector([row.moneyball_home, row.moneyball_draw, row.moneyball_away])!,
      provider: normalizedVector([row.provider_home, row.provider_draw, row.provider_away])!,
    };
  });

  const moneyballRows = paired.map((row) => ({ vector: row.moneyball, actual: row.actual }));
  const providerRows = paired.map((row) => ({ vector: row.provider, actual: row.actual }));
  const moneyball = scoreForecastVector(moneyballRows);
  const apiFootball = scoreForecastVector(providerRows);
  const sample = paired.length;

  return {
    paired_fixtures: sample,
    minimum_sample_size: MINIMUM_REVIEW_SAMPLE,
    status: sample >= MINIMUM_REVIEW_SAMPLE ? "reviewable" : "insufficient_sample",
    moneyball,
    api_football: apiFootball,
    api_football_accuracy_delta_percentage_points: moneyball && apiFootball
      ? round(apiFootball.accuracy_percent - moneyball.accuracy_percent, 1)
      : null,
    api_football_brier_delta: moneyball && apiFootball
      ? round(apiFootball.brier_score - moneyball.brier_score)
      : null,
    api_football_log_loss_delta: moneyball && apiFootball
      ? round(apiFootball.log_loss - moneyball.log_loss)
      : null,
    note: "Tylko prognozy API-Football Pro zapisane przed kickoffem i kompletne prognozy Moneyball dla tych samych zweryfikowanych meczów. Porównanie nie miesza modeli w skanerze produkcyjnym.",
  };
}
