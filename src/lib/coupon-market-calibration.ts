export interface CouponMarketCalibrationRow {
  id?: string;
  match_id: string;
  market: string;
  selection: string;
  probability: number | string | null;
  settlement_status: string;
  verified: boolean | number;
  created_at: string | null;
  settled_at?: string | null;
  source_class?: string | null;
  competition?: string | null;
  country?: string | null;
  data_coverage?: Record<string, unknown> | string | null;
}

export type CouponCalibrationLevel =
  | "MARKET_SELECTION"
  | "MARKET_SELECTION_BAND"
  | "COMPETITION_MARKET"
  | "COMPETITION_MARKET_BAND";

export interface CouponMarketCalibrationProfile {
  market: string;
  selection: string;
  sample: number;
  mean_predicted_probability_percent: number;
  observed_hit_rate_percent: number;
  overconfidence_gap_percentage_points: number;
  /** Full-precision value used for decisions; the adjacent field is display-rounded. */
  overconfidence_gap_raw_percentage_points?: number;
  level?: CouponCalibrationLevel;
  competition?: string | null;
  probability_band?: string | null;
  probability_band_min?: number | null;
  probability_band_max?: number | null;
}

export interface CouponProbabilityDecision {
  model_probability: number;
  effective_probability: number;
  haircut_percentage_points: number;
  calibration_sample: number;
  mean_predicted_probability_percent: number | null;
  observed_hit_rate_percent: number | null;
  overconfidence_gap_percentage_points: number | null;
  calibration_level?: CouponCalibrationLevel | null;
  probability_band?: string | null;
  calibration_competition?: string | null;
}

export const COUPON_MARKET_CALIBRATION_POLICY = {
  minimum_sample_size: 30,
  minimum_band_sample_size: 50,
  minimum_competition_sample_size: 50,
  prior_strength: 30,
  maximum_haircut_percentage_points: 20,
  lookback_days: 365,
  probability_band_width: 5,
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

function normalizedCompetition(value: unknown): string | null {
  const key = normalizedKey(value).replace(/\s+/g, " ");
  return key || null;
}

function probabilityBand(probability: number): { key: string; min: number; max: number } {
  const width = COUPON_MARKET_CALIBRATION_POLICY.probability_band_width;
  const min = probability < 70 ? 65 : Math.floor(probability / width) * width;
  const max = Math.min(100, min + width);
  return { key: min + "-" + max, min, max };
}

function roundOne(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

interface CalibrationObservation {
  market: string;
  selection: string;
  competition: string | null;
  probability: number;
  actual: 0 | 1;
  createdAt: number;
}

function profileFromObservations(
  key: { market: string; selection: string; level: CouponCalibrationLevel; competition?: string | null; band?: { key: string; min: number; max: number } },
  observations: Array<{ probability: number; actual: 0 | 1 }>,
): CouponMarketCalibrationProfile {
  const meanProbability = observations.reduce((sum, row) => sum + row.probability, 0) / observations.length;
  const wins = observations.reduce((sum, row) => sum + row.actual, 0);
  const hitRate = wins / observations.length * 100;
  return {
    market: key.market,
    selection: key.selection,
    sample: observations.length,
    mean_predicted_probability_percent: roundOne(meanProbability),
    observed_hit_rate_percent: roundOne(hitRate),
    overconfidence_gap_percentage_points: roundOne(meanProbability - hitRate),
    overconfidence_gap_raw_percentage_points: meanProbability - hitRate,
    level: key.level,
    competition: key.competition ?? null,
    probability_band: key.band?.key ?? null,
    probability_band_min: key.band?.min ?? null,
    probability_band_max: key.band?.max ?? null,
  };
}

/**
 * Creates four levels of prior-only profiles:
 * 1. competition + market + selection + 5pp probability band (N>=50),
 * 2. market + selection + 5pp probability band (N>=50),
 * 3. competition + market + selection (N>=50),
 * 4. market + selection fallback (N>=30).
 *
 * A narrower profile is used only when its minimum sample is met. Repeated
 * scans of one fixture/market/selection count once, using the latest settled
 * forecast created before now. Calibration is a one-sided haircut, never uplift.
 */
export function buildCouponMarketCalibrationProfiles(
  rows: readonly CouponMarketCalibrationRow[],
  nowMs = Date.now(),
): CouponMarketCalibrationProfile[] {
  const cutoff = nowMs - COUPON_MARKET_CALIBRATION_POLICY.lookback_days * DAY_MS;
  const latest = new Map<string, CalibrationObservation>();

  for (const row of rows) {
    const probability = finiteProbability(row.probability);
    const status = normalizedKey(row.settlement_status).toLowerCase();
    const createdAt = Date.parse(String(row.created_at ?? ""));
    const settledAt = Date.parse(String(row.settled_at ?? row.created_at ?? ""));
    const market = normalizedKey(row.market);
    const selection = normalizedKey(row.selection);
    const competition = normalizedCompetition(row.competition);
    const sourceClass = normalizedKey(row.source_class || "MODEL");

    if (!row.match_id || !market || !selection || probability == null ||
        !isVerified(row.verified) || (status !== "won" && status !== "lost") ||
        sourceClass !== "MODEL" ||
        !hasCouponEligibleEuropeanCalibrationEvidence(row.data_coverage) ||
        !Number.isFinite(createdAt) || createdAt >= nowMs ||
        !Number.isFinite(settledAt) || settledAt >= nowMs || settledAt < cutoff) continue;

    const key = [row.match_id, market, selection].join("|");
    const current = latest.get(key);
    if (!current || createdAt > current.createdAt) {
      latest.set(key, {
        market,
        selection,
        competition,
        probability,
        actual: status === "won" ? 1 : 0,
        createdAt,
      });
    }
  }

  const observations = [...latest.values()];
  const groups = new Map<string, {
    key: { market: string; selection: string; level: CouponCalibrationLevel; competition?: string | null; band?: { key: string; min: number; max: number } };
    values: Array<{ probability: number; actual: 0 | 1 }>;
  }>();
  const add = (
    id: string,
    key: { market: string; selection: string; level: CouponCalibrationLevel; competition?: string | null; band?: { key: string; min: number; max: number } },
    row: CalibrationObservation,
  ) => {
    const current = groups.get(id) ?? { key, values: [] };
    current.values.push({ probability: row.probability, actual: row.actual });
    groups.set(id, current);
  };

  for (const row of observations) {
    const base = row.market + "|" + row.selection;
    const band = probabilityBand(row.probability);
    add("MS|" + base, { market: row.market, selection: row.selection, level: "MARKET_SELECTION" }, row);
    add("MSB|" + base + "|" + band.key, { market: row.market, selection: row.selection, level: "MARKET_SELECTION_BAND", band }, row);
    if (row.competition) {
      const comp = row.competition;
      add("CM|" + comp + "|" + base, { market: row.market, selection: row.selection, level: "COMPETITION_MARKET", competition: comp }, row);
      add("CMB|" + comp + "|" + base + "|" + band.key, { market: row.market, selection: row.selection, level: "COMPETITION_MARKET_BAND", competition: comp, band }, row);
    }
  }

  const result = [...groups.values()].map(group => profileFromObservations(group.key, group.values));
  const order: Record<CouponCalibrationLevel, number> = {
    MARKET_SELECTION: 0,
    MARKET_SELECTION_BAND: 1,
    COMPETITION_MARKET: 2,
    COMPETITION_MARKET_BAND: 3,
  };
  return result.sort((left, right) =>
    (order[left.level ?? "MARKET_SELECTION"] - order[right.level ?? "MARKET_SELECTION"]) ||
    String(left.competition ?? "").localeCompare(String(right.competition ?? "")) ||
    left.market.localeCompare(right.market) ||
    left.selection.localeCompare(right.selection) ||
    String(left.probability_band ?? "").localeCompare(String(right.probability_band ?? ""))
  );
}

function chooseCalibrationProfile(
  profiles: readonly CouponMarketCalibrationProfile[],
  market: string,
  selection: string,
  probability: number,
  competition: string | null,
): CouponMarketCalibrationProfile | null {
  const matching = profiles.filter(profile =>
    profile.market === market && profile.selection === selection
  );
  const band = probabilityBand(probability);
  const comp = competition?.toUpperCase() ?? null;
  const competitionBand = matching.find(profile =>
    profile.level === "COMPETITION_MARKET_BAND" &&
    profile.competition === comp &&
    profile.probability_band === band.key &&
    profile.sample >= COUPON_MARKET_CALIBRATION_POLICY.minimum_competition_sample_size
  );
  if (competitionBand) return competitionBand;
  const marketBand = matching.find(profile =>
    profile.level === "MARKET_SELECTION_BAND" &&
    profile.probability_band === band.key &&
    profile.sample >= COUPON_MARKET_CALIBRATION_POLICY.minimum_band_sample_size
  );
  if (marketBand) return marketBand;
  const competitionOverall = matching.find(profile =>
    profile.level === "COMPETITION_MARKET" &&
    profile.competition === comp &&
    profile.sample >= COUPON_MARKET_CALIBRATION_POLICY.minimum_competition_sample_size
  );
  if (competitionOverall) return competitionOverall;
  const marketOverall = matching.find(profile =>
    profile.level === "MARKET_SELECTION" &&
    profile.sample >= COUPON_MARKET_CALIBRATION_POLICY.minimum_sample_size
  );
  return marketOverall ?? matching.find(profile => profile.level === "MARKET_SELECTION") ?? null;
}

/**
 * Applies a one-sided reliability haircut selected from the most specific
 * adequately sampled prior profile. A narrow league/band profile never
 * displaces a broader fallback until its predeclared minimum sample is met.
 */
export function calibrateCouponLegProbability(
  modelProbability: number,
  market: string,
  selection: string,
  profiles: readonly CouponMarketCalibrationProfile[],
  competition?: string | null,
  selectionMode: "EUROPA" | "LEGACY" = "EUROPA",
): CouponProbabilityDecision {
  const safeModelProbability = Number.isFinite(modelProbability)
    ? Math.max(0, Math.min(100, modelProbability))
    : 0;
  const normalizedMarket = normalizedKey(market);
  const normalizedSelection = normalizedKey(selection);
  const normalizedComp = normalizedCompetition(competition);
  const profile = selectionMode === "LEGACY"
    ? profiles.find(item => item.market === normalizedMarket &&
        item.selection === normalizedSelection && item.level === "MARKET_SELECTION") ?? null
    : chooseCalibrationProfile(
        profiles, normalizedMarket, normalizedSelection, safeModelProbability, normalizedComp,
      );

  if (!profile || profile.sample < COUPON_MARKET_CALIBRATION_POLICY.minimum_sample_size) {
    return {
      model_probability: safeModelProbability,
      effective_probability: safeModelProbability,
      haircut_percentage_points: 0,
      calibration_sample: profile?.sample ?? 0,
      mean_predicted_probability_percent: profile?.mean_predicted_probability_percent ?? null,
      observed_hit_rate_percent: profile?.observed_hit_rate_percent ?? null,
      overconfidence_gap_percentage_points: profile?.overconfidence_gap_percentage_points ?? null,
      calibration_level: profile?.level ?? null,
      probability_band: profile?.probability_band ?? null,
      calibration_competition: profile?.competition ?? null,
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
    calibration_level: profile.level ?? null,
    probability_band: profile.probability_band ?? null,
    calibration_competition: profile.competition ?? null,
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
