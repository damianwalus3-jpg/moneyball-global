import { COUPON_HISTORY_START_UTC } from "../../src/lib/coupon-history-policy";

export interface SettledCouponPackageRow {
  id: string;
  coupon_type: string;
  status: string;
  target_legs: number | string | null;
  leg_count: number | string | null;
  won_legs: number | string | null;
  lost_legs: number | string | null;
  void_legs: number | string | null;
  pending_legs: number | string | null;
  combined_probability: number | string | null;
  source_class?: string | null;
  created_at: string | null;
}

export type CouponPackageQualityType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface CouponPackageQualityGroup {
  coupon_type: CouponPackageQualityType;
  leg_count: number;
  sample: number;
  wins: number;
  losses: number;
  hit_rate_percent: number;
  mean_predicted_probability_percent: number;
  calibration_gap_percentage_points: number;
  brier_score: number;
  log_loss: number;
  sample_warning: boolean;
}

export interface CouponPackageQualityReport {
  status: "insufficient_sample" | "reviewable";
  history_start_utc: string;
  eligible_coupons: number;
  excluded_coupons: number;
  minimum_sample_size: number;
  groups: CouponPackageQualityGroup[];
  note: string;
}

const MINIMUM_SAMPLE_SIZE = 30;
const LOG_EPSILON = 1e-6;
const ALLOWED_TYPES = new Set<CouponPackageQualityType>(["MAIN", "MEGA", "JACKPOT", "TADZIA"]);

function finiteNumber(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isFinite(parsed) ? null : parsed;
}

function normalizedType(value: unknown): CouponPackageQualityType | null {
  const type = String(value ?? "").trim().toUpperCase();
  return ALLOWED_TYPES.has(type as CouponPackageQualityType)
    ? type as CouponPackageQualityType
    : null;
}

function hasValidStructure(type: CouponPackageQualityType, targetLegs: number | null, actualLegs: number): boolean {
  if (!Number.isSafeInteger(actualLegs) || actualLegs < 1) return false;
  switch (type) {
    case "MAIN":
      return actualLegs === 1 && (targetLegs == null || targetLegs === 1);
    case "MEGA":
    case "TADZIA":
      return actualLegs === 3 && (targetLegs == null || targetLegs === 3);
    case "JACKPOT":
      // Variable-leg JACKPOT uses the actual coupon_legs count as the source of truth.
      return actualLegs >= 3 && actualLegs <= 20 && (targetLegs == null || targetLegs === 3);
  }
}

function round(value: number, digits = 4): number {
  const scale = 10 ** digits;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

/**
 * Measures the calibration of the stored combined coupon probability against
 * actual verified full-coupon outcomes. It deliberately excludes partial,
 * void, pending, paper, test, out-of-scope and structurally invalid coupons.
 * No live selection logic is changed.
 */
export function buildCouponPackageQualityReport(
  input: readonly SettledCouponPackageRow[],
): CouponPackageQualityReport {
  const unique = new Map<string, SettledCouponPackageRow>();
  for (const row of input) {
    const id = String(row.id ?? "").trim();
    if (id && !unique.has(id)) unique.set(id, row);
  }

  const grouped = new Map<string, {
    type: CouponPackageQualityType;
    legCount: number;
    observations: Array<{ probability: number; hit: boolean }>;
  }>();
  let excludedCoupons = 0;

  for (const row of unique.values()) {
    const type = normalizedType(row.coupon_type);
    const status = String(row.status ?? "").trim().toLowerCase();
    const createdAt = Date.parse(String(row.created_at ?? ""));
    const sourceClass = String(row.source_class ?? "MODEL").trim().toUpperCase();
    const probabilityPercent = finiteNumber(row.combined_probability);
    const targetLegs = finiteNumber(row.target_legs);
    const legCount = finiteNumber(row.leg_count);
    const wins = finiteNumber(row.won_legs);
    const losses = finiteNumber(row.lost_legs);
    const voids = finiteNumber(row.void_legs);
    const pending = finiteNumber(row.pending_legs);

    const countsAreValid = legCount != null && wins != null && losses != null &&
      voids != null && pending != null &&
      [legCount, wins, losses, voids, pending].every(Number.isSafeInteger) &&
      wins >= 0 && losses >= 0 && voids >= 0 && pending >= 0 &&
      wins + losses + voids + pending === legCount;

    const outcomeMatchesCouponStatus = legCount != null && wins != null &&
      losses != null && voids != null && pending != null &&
      (status === "won"
        ? wins === legCount && losses === 0 && voids === 0 && pending === 0
        : status === "lost"
          ? losses >= 1 && wins + losses === legCount && voids === 0 && pending === 0
          : false);

    if (!type || sourceClass === "PAPER" ||
        !Number.isFinite(createdAt) || createdAt < Date.parse(COUPON_HISTORY_START_UTC) ||
        (status !== "won" && status !== "lost") ||
        probabilityPercent == null || probabilityPercent <= 0 || probabilityPercent > 100 ||
        !countsAreValid || !outcomeMatchesCouponStatus ||
        !hasValidStructure(type, targetLegs, legCount!)) {
      excludedCoupons++;
      continue;
    }

    const key = type + "|" + legCount;
    const group = grouped.get(key) ?? { type, legCount, observations: [] };
    group.observations.push({
      probability: probabilityPercent / 100,
      hit: status === "won",
    });
    grouped.set(key, group);
  }

  const groups: CouponPackageQualityGroup[] = [...grouped.values()].map((group) => {
    const observations = group.observations;
    const wins = observations.filter((row) => row.hit).length;
    const meanProbability = observations.reduce((sum, row) => sum + row.probability, 0) / observations.length;
    const hitRate = wins / observations.length;
    const brier = observations.reduce((sum, row) =>
      sum + (row.probability - (row.hit ? 1 : 0)) ** 2, 0
    ) / observations.length;
    const logLoss = observations.reduce((sum, row) => {
      const probability = Math.min(1 - LOG_EPSILON, Math.max(LOG_EPSILON, row.probability));
      return sum - (row.hit ? Math.log(probability) : Math.log(1 - probability));
    }, 0) / observations.length;

    return {
      coupon_type: group.type,
      leg_count: group.legCount,
      sample: observations.length,
      wins,
      losses: observations.length - wins,
      hit_rate_percent: round(hitRate * 100, 1),
      mean_predicted_probability_percent: round(meanProbability * 100, 1),
      calibration_gap_percentage_points: round((hitRate - meanProbability) * 100, 1),
      brier_score: round(brier),
      log_loss: round(logLoss),
      sample_warning: observations.length < MINIMUM_SAMPLE_SIZE,
    };
  }).sort((a, b) =>
    a.coupon_type.localeCompare(b.coupon_type) || a.leg_count - b.leg_count
  );

  const eligibleCoupons = groups.reduce((sum, group) => sum + group.sample, 0);
  const reviewable = groups.some((group) => group.sample >= MINIMUM_SAMPLE_SIZE);
  return {
    status: reviewable ? "reviewable" : "insufficient_sample",
    history_start_utc: COUPON_HISTORY_START_UTC,
    eligible_coupons: eligibleCoupons,
    excluded_coupons: excludedCoupons,
    minimum_sample_size: MINIMUM_SAMPLE_SIZE,
    groups,
    note: "Porównujemy zapisane łączne P kuponu (iloczyn prawdopodobieństw nóg) z faktycznym wynikiem całego kuponu. Iloczyn zakłada niezależność zdarzeń; rzeczywista zależność między meczami może powodować nadmierną pewność. Wliczane są tylko kompletne, rozliczone, niepapierowe kupony z czystej historii od 17.12.2026. Raport jest diagnostyczny i nie zmienia generatora.",
  };
}
