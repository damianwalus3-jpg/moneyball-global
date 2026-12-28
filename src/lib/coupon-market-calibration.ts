export interface CouponMarketCalibrationRow {
  id?: string;
  match_id: string;
  market: string;
  selection: string;
  probability: number | string | null;
  settlement_status: string;
  verified: boolean | number;
  created_at: string | null;
  source_class?: string | null;
  data_coverage?: Record<string, unknown> | string | null;
}

export interface CouponMarketCalibrationProfile {
  market: string;
  selection: string;
  sample: number;
  mean_predicted_probability_percent: number;
  observed_hit_rate_percent: number;
  overconfidence_gap_percentage_points: number;
  /** Full-precision value used for decisions; the adjacent field is display-rounded. */
  overconfidence_gap_raw_percentage_points?: number;
}

export interface CouponProbabilityDecision {
  model_probability: number;
  effective_probability: number;
  haircut_percentage_points: number;
  calibration_sample: number;
  mean_predicted_probability_percent: number | null;
  observed_hit_rate_percent: number | null;
  overconfidence_gap_percentage_points: number | null;
}

export const COUPON_MARKET_CALIBRATION_POLICY = {
  minimum_sample_size: 30,
  prior_strength: 30,
  maximum_haircut_percentage_points: 20,
  lookback_days: 365,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function finiteProbability(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isFinite(parsed) || parsed <= 65 || parsed > 100
    ? null
    : parsed;
}

function isVerified(value: unknown): boolean {
  return value === true || Number(value) === 1;
}

function readCalibrationCoverage(value: CouponMarketCalibrationRow["data_coverage"]): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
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
 * Calibration must describe the same forecast population that the current
 * EUROPA coupon gate accepts. Old 4-9 match forecasts, low-coverage forecasts,
 * GLOBAL research rows and legacy rows without auditable coverage are excluded.
 */
export function hasCouponEligibleEuropeanCalibrationEvidence(
  value: CouponMarketCalibrationRow["data_coverage"],
): boolean {
  const coverage = readCalibrationCoverage(value);
  if (!coverage) return false;
  const homeMatches = Number(coverage["home_history_matches"]);
  const awayMatches = Number(coverage["away_history_matches"]);
  const modelCoverage = Number(coverage["model_coverage"]);
  const scope = String(coverage["fixture_scope"] ?? "").trim().toLowerCase();
  const globalOnly = coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").trim().toLowerCase() === "true";
  if (globalOnly || scope === "global" || (scope && scope !== "europe")) return false;
  return Number.isSafeInteger(homeMatches) && homeMatches >= 10 &&
    Number.isSafeInteger(awayMatches) && awayMatches >= 10 &&
    Number.isFinite(modelCoverage) && modelCoverage >= 55;
}

function normalizedKey(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function roundOne(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

/**
 * Builds an owner-scoped, time-bounded calibration profile from prior,
 * verified, settled D1 Poisson forecasts. Both previously approved and
 * rejected forecasts are included: model calibration must not depend on
 * whether a bookmaker happened to offer a usable price at scan time.
 *
 * Repeated scans of the same fixture/market/selection count once; the latest
 * pre-existing forecast is retained. The result is a conservative haircut,
 * never an uplift: a market cannot gain probability from a lucky small sample.
 */
export function buildCouponMarketCalibrationProfiles(
  rows: readonly CouponMarketCalibrationRow[],
  nowMs = Date.now(),
): CouponMarketCalibrationProfile[] {
  const cutoff = nowMs - COUPON_MARKET_CALIBRATION_POLICY.lookback_days * DAY_MS;
  const latest = new Map<string, {
    market: string;
    selection: string;
    probability: number;
    actual: 0 | 1;
    createdAt: number;
  }>();

  for (const row of rows) {
    const probability = finiteProbability(row.probability);
    const status = normalizedKey(row.settlement_status).toLowerCase();
    const createdAt = Date.parse(String(row.created_at ?? ""));
    const market = normalizedKey(row.market);
    const selection = normalizedKey(row.selection);
    const sourceClass = normalizedKey(row.source_class || "MODEL");

    if (!row.match_id || !market || !selection || probability == null ||
        !isVerified(row.verified) || (status !== "won" && status !== "lost") ||
        sourceClass !== "MODEL" ||
        !hasCouponEligibleEuropeanCalibrationEvidence(row.data_coverage) ||
        !Number.isFinite(createdAt) || createdAt >= nowMs || createdAt < cutoff) continue;

    const key = [row.match_id, market, selection].join("|");
    const current = latest.get(key);
    if (!current || createdAt > current.createdAt) {
      latest.set(key, {
        market,
        selection,
        probability,
        actual: status === "won" ? 1 : 0,
        createdAt,
      });
    }
  }

  const grouped = new Map<string, Array<{ probability: number; actual: 0 | 1 }>>();
  for (const row of latest.values()) {
    const key = row.market + "|" + row.selection;
    const values = grouped.get(key) ?? [];
    values.push({ probability: row.probability, actual: row.actual });
    grouped.set(key, values);
  }

  const profiles: CouponMarketCalibrationProfile[] = [];
  for (const [key, observations] of grouped) {
    if (!observations.length) continue;
    const [market = "", selection = ""] = key.split("|");
    const meanProbability = observations.reduce((sum, row) => sum + row.probability, 0) /
      observations.length;
    const wins = observations.reduce((sum, row) => sum + row.actual, 0);
    const hitRate = wins / observations.length * 100;
    profiles.push({
      market,
      selection,
      sample: observations.length,
      mean_predicted_probability_percent: roundOne(meanProbability),
      observed_hit_rate_percent: roundOne(hitRate),
      overconfidence_gap_percentage_points: roundOne(meanProbability - hitRate),
      overconfidence_gap_raw_percentage_points: meanProbability - hitRate,
    });
  }

  return profiles.sort((left, right) =>
    left.market.localeCompare(right.market) || left.selection.localeCompare(right.selection)
  );
}

/**
 * Applies a one-sided empirical reliability haircut to a future coupon leg.
 * At least 30 prior outcomes are required. A 30-observation prior reduces
 * noise; a maximum 20 pp cap prevents a small account history from overwhelming
 * the Poisson estimate. The adjusted probability is used for coupon EV,
 * JACKPOT P>=75, and the saved coupon-level probability.
 */
export function calibrateCouponLegProbability(
  modelProbability: number,
  market: string,
  selection: string,
  profiles: readonly CouponMarketCalibrationProfile[],
): CouponProbabilityDecision {
  const safeModelProbability = Number.isFinite(modelProbability)
    ? Math.max(0, Math.min(100, modelProbability))
    : 0;
  const normalizedMarket = normalizedKey(market);
  const normalizedSelection = normalizedKey(selection);
  const profile = profiles.find((item) =>
    item.market === normalizedMarket && item.selection === normalizedSelection
  );

  if (!profile || profile.sample < COUPON_MARKET_CALIBRATION_POLICY.minimum_sample_size) {
    return {
      // Keep the full model precision for EV/P gates. Presentation rounds separately.
      model_probability: safeModelProbability,
      effective_probability: safeModelProbability,
      haircut_percentage_points: 0,
      calibration_sample: profile?.sample ?? 0,
      mean_predicted_probability_percent: profile?.mean_predicted_probability_percent ?? null,
      observed_hit_rate_percent: profile?.observed_hit_rate_percent ?? null,
      overconfidence_gap_percentage_points: profile?.overconfidence_gap_percentage_points ?? null,
    };
  }

  const rawGap = profile.overconfidence_gap_raw_percentage_points ??
    profile.overconfidence_gap_percentage_points;
  const overconfidenceGap = Math.max(0, rawGap);
  const shrinkageWeight = profile.sample /
    (profile.sample + COUPON_MARKET_CALIBRATION_POLICY.prior_strength);
  const haircut = Math.min(
    COUPON_MARKET_CALIBRATION_POLICY.maximum_haircut_percentage_points,
    overconfidenceGap * shrinkageWeight,
  );

  return {
    model_probability: safeModelProbability,
    effective_probability: Math.max(0, safeModelProbability - haircut),
    haircut_percentage_points: haircut,
    calibration_sample: profile.sample,
    mean_predicted_probability_percent: profile.mean_predicted_probability_percent,
    observed_hit_rate_percent: profile.observed_hit_rate_percent,
    overconfidence_gap_percentage_points: profile.overconfidence_gap_percentage_points,
  };
}

/**
 * Return the probability already stored on a ranked coupon candidate.
 * Candidate construction applies the market haircut once and stores its
 * CouponProbabilityDecision. Re-running calibrateCouponLegProbability on
 * that effective probability would apply the same haircut a second time.
 */
export function getCouponCandidateDecisionProbability(
  candidateProbability: number | string | null,
  calibration: CouponProbabilityDecision | null | undefined,
): number {
  if (calibration && Number.isFinite(calibration.effective_probability)) {
    return Math.max(0, Math.min(100, calibration.effective_probability));
  }
  const parsed = Number(candidateProbability);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
}

