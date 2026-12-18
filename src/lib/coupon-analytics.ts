export interface CouponAnalyticsRecord {
  id: string;
  coupon_type: string | null;
  status: string;
  stake: number | null;
  potential_return: number | null;
}

export type CouponAnalyticsType = "MAIN" | "MEGA" | "JACKPOT" | "OTHER";
export type CouponAnalyticsFilter = "ALL" | CouponAnalyticsType;

export interface CouponAnalyticsSummary {
  total: number;
  settled: number;
  won: number;
  lost: number;
  pending: number;
  void: number;
  cancelled: number;
  otherStatus: number;
  winRate: number | null;
  netProfit: number | null;
  totalStaked: number | null;
  roi: number | null;
  financialRecordsMissing: number;
}

/** Legacy EXTRA coupons are part of the MEGA family; TEST stays separate. */
export function getCouponAnalyticsType(value: unknown): CouponAnalyticsType {
  const type = String(value ?? "").trim().toUpperCase();
  if (type === "MAIN") return "MAIN";
  if (type === "MEGA" || type === "EXTRA") return "MEGA";
  if (type === "JACKPOT") return "JACKPOT";
  return "OTHER";
}

export function couponMatchesAnalyticsFilter(
  value: unknown,
  filter: CouponAnalyticsFilter,
): boolean {
  return filter === "ALL" || getCouponAnalyticsType(value) === filter;
}

/**
 * One database coupon ID is one statistical observation. Statuses without a
 * decisive football result (pending, void, cancelled) never enter the hit-rate
 * denominator. Financial figures are suppressed when stored amounts are
 * incomplete instead of filling missing historical values with assumptions.
 */
export function summarizeCoupons(
  records: readonly CouponAnalyticsRecord[],
): CouponAnalyticsSummary {
  const unique = new Map<string, CouponAnalyticsRecord>();
  for (const record of records) {
    const id = String(record.id ?? "").trim();
    if (id && !unique.has(id)) unique.set(id, record);
  }

  const coupons = [...unique.values()];
  let won = 0;
  let lost = 0;
  let pending = 0;
  let voided = 0;
  let cancelled = 0;
  let otherStatus = 0;

  for (const coupon of coupons) {
    const status = String(coupon.status ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
    if (status === "won") won += 1;
    else if (status === "lost") lost += 1;
    else if (status === "void") voided += 1;
    else if (status === "cancelled" || status === "canceled") cancelled += 1;
    else if (status === "pending" || status === "open" || status === "in_play") pending += 1;
    else otherStatus += 1;
  }

  const settled = won + lost;
  const decisive = coupons.filter((coupon) => {
    const status = String(coupon.status ?? "").trim().toLowerCase();
    return status === "won" || status === "lost";
  });

  let totalStaked = 0;
  let netProfit = 0;
  let financialRecordsMissing = 0;

  for (const coupon of decisive) {
    const stake = coupon.stake == null ? null : Number(coupon.stake);
    const payout = coupon.potential_return == null ? null : Number(coupon.potential_return);
    const validStake = stake !== null && Number.isFinite(stake) && stake >= 0;
    const validPayout = payout !== null && Number.isFinite(payout) && payout >= 0;

    if (!validStake || (coupon.status === "won" && !validPayout)) {
      financialRecordsMissing += 1;
      continue;
    }

    totalStaked += stake!;
    netProfit += coupon.status === "won" ? payout! - stake! : -stake!;
  }

  const financeComplete = settled > 0 && financialRecordsMissing === 0;
  return {
    total: coupons.length,
    settled,
    won,
    lost,
    pending,
    void: voided,
    cancelled,
    otherStatus,
    winRate: settled > 0 ? (won / settled) * 100 : null,
    netProfit: financeComplete ? netProfit : null,
    totalStaked: financeComplete ? totalStaked : null,
    roi: financeComplete && totalStaked > 0 ? (netProfit / totalStaked) * 100 : null,
    financialRecordsMissing,
  };
}
