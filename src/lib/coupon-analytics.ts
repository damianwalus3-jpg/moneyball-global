export interface CouponAnalyticsRecord {
  id: string;
  coupon_type: string | null;
  status: string;
  stake: number | null;
  potential_return: number | null;
  created_at?: string | null;
  settled_at?: string | null;
}

export type CouponAnalyticsType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA" | "OTHER";
export type CouponAnalyticsFilter = "ALL" | CouponAnalyticsType;

export type CouponAnalyticsGroup = "MAIN" | "MEGA" | "EXTRA" | "JACKPOT" | "TADZIA" | "TEST" | "OTHER";

/** Exact raw coupon type grouping for the dedicated per-type statistics panels. */
export function couponMatchesExactGroup(value: unknown, group: CouponAnalyticsGroup): boolean {
  const type = String(value ?? "").trim().toUpperCase();
  if (group === "OTHER") return !["MAIN", "MEGA", "EXTRA", "JACKPOT", "TADZIA", "TEST"].includes(type);
  return type === group;
}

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
  /** Gross payouts from winning coupons; includes returned stake. */
  totalReturned: number | null;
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
  if (type === "TADZIA") return "TADZIA";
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
  let totalReturned = 0;
  let netProfit = 0;
  let financialRecordsMissing = 0;

  for (const coupon of decisive) {
    const status = String(coupon.status ?? "").trim().toLowerCase();
    const stake = coupon.stake == null ? null : Number(coupon.stake);
    const payout = coupon.potential_return == null ? null : Number(coupon.potential_return);
    const validStake = stake !== null && Number.isFinite(stake) && stake >= 0;
    const validPayout = payout !== null && Number.isFinite(payout) && payout >= 0;

    if (!validStake || (status === "won" && !validPayout)) {
      financialRecordsMissing += 1;
      continue;
    }

    totalStaked += stake!;
    if (status === "won") {
      // potential_return is the gross payout (stake included), not pure profit.
      totalReturned += payout!;
      netProfit += payout! - stake!;
    } else {
      netProfit -= stake!;
    }
  }

  const financeComplete = settled > 0 && financialRecordsMissing === 0;
  const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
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
    totalReturned: financeComplete ? money(totalReturned) : null,
    netProfit: financeComplete ? money(netProfit) : null,
    totalStaked: financeComplete ? money(totalStaked) : null,
    roi: financeComplete && totalStaked > 0 ? (netProfit / totalStaked) * 100 : null,
    financialRecordsMissing,
  };
}

export interface MonthlyCouponTrend {
  key: string;
  label: string;
  won: number;
  lost: number;
  settled: number;
  winRate: number;
}

/** Monthly results use the settlement timestamp and Brussels calendar. */
export function buildMonthlyCouponTrend(
  records: readonly CouponAnalyticsRecord[],
  limit = 6,
): MonthlyCouponTrend[] {
  const unique = new Map<string, CouponAnalyticsRecord>();
  for (const record of records) {
    const id = String(record.id ?? "").trim();
    if (id && !unique.has(id)) unique.set(id, record);
  }

  const buckets = new Map<string, { date: Date; won: number; lost: number }>();
  const monthFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
  });
  const labelFormatter = new Intl.DateTimeFormat("pl-BE", {
    timeZone: "Europe/Brussels",
    month: "short",
    year: "2-digit",
  });

  for (const coupon of unique.values()) {
    const status = String(coupon.status ?? "").trim().toLowerCase();
    if (status !== "won" && status !== "lost") continue;
    const dateValue = coupon.settled_at || coupon.created_at;
    if (!dateValue) continue;
    const date = new Date(dateValue);
    if (!Number.isFinite(date.getTime())) continue;
    const parts = monthFormatter.formatToParts(date);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    if (!year || !month) continue;
    const key = year + "-" + month;
    const bucket = buckets.get(key) ?? {
      date: new Date(Date.UTC(Number(year), Number(month) - 1, 15, 12)),
      won: 0,
      lost: 0,
    };
    if (status === "won") bucket.won += 1;
    else bucket.lost += 1;
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-Math.max(1, limit))
    .map(([key, bucket]) => {
      const settled = bucket.won + bucket.lost;
      return {
        key,
        label: labelFormatter.format(bucket.date),
        won: bucket.won,
        lost: bucket.lost,
        settled,
        winRate: settled > 0 ? (bucket.won / settled) * 100 : 0,
      };
    });
}
