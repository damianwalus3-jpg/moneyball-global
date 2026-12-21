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
}

export interface CouponMarketCalibrationProfile {
  market: string;
  selection: string;
  sample: number;
  mean_predicted_probability_percent: number;
  observed_hit_rate_percent: number;
  overconfidence_gap_percentage_points: number;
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
  tolerated_overconfidence_gap_percentage_points: 8,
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
        sourceClass === "PAPER" ||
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
    });
  }

  return profiles.sort((left, right) =>
    left.market.localeCompare(right.market) || left.selection.localeCompare(right.selection)
  );
}

/**
 * Applies a one-sided empirical reliability haircut to a future coupon leg.
 * At least 30 prior outcomes are required. An 8 pp deadband and 30-observation
 * prior reduce noise; a maximum 20 pp cap prevents a small account history from
 * overwhelming the Poisson estimate. The adjusted probability is the value
 * used for coupon EV, JACKPOT P>=75, and saved coupon-level probability.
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
      model_probability: roundOne(safeModelProbability),
      effective_probability: roundOne(safeModelProbability),
      haircut_percentage_points: 0,
      calibration_sample: profile?.sample ?? 0,
      mean_predicted_probability_percent: profile?.mean_predicted_probability_percent ?? null,
      observed_hit_rate_percent: profile?.observed_hit_rate_percent ?? null,
      overconfidence_gap_percentage_points: profile?.overconfidence_gap_percentage_points ?? null,
    };
  }

  const excessGap = Math.max(
    0,
    profile.overconfidence_gap_percentage_points -
      COUPON_MARKET_CALIBRATION_POLICY.tolerated_overconfidence_gap_percentage_points,
  );
  const shrinkageWeight = profile.sample /
    (profile.sample + COUPON_MARKET_CALIBRATION_POLICY.prior_strength);
  const haircut = Math.min(
    COUPON_MARKET_CALIBRATION_POLICY.maximum_haircut_percentage_points,
    excessGap * shrinkageWeight,
  );

  return {
    model_probability: roundOne(safeModelProbability),
    effective_probability: roundOne(Math.max(0, safeModelProbability - haircut)),
    haircut_percentage_points: roundOne(haircut),
    calibration_sample: profile.sample,
    mean_predicted_probability_percent: profile.mean_predicted_probability_percent,
    observed_hit_rate_percent: profile.observed_hit_rate_percent,
    overconfidence_gap_percentage_points: profile.overconfidence_gap_percentage_points,
  };
}
