export const COUPON_HISTORY_START_UTC = "2026-12-16T23:00:00.000Z";
export const COUPON_HISTORY_START_LABEL = "17.12.2026";

export const ACTIVE_COUPON_HISTORY_TYPES = ["MAIN", "MEGA", "JACKPOT", "TADZIA", "TEST"] as const;
export type ActiveCouponHistoryType = (typeof ACTIVE_COUPON_HISTORY_TYPES)[number];

export interface CouponHistoryPolicyRecord {
  created_at: string | null;
  coupon_type: string | null;
}

export function isCouponInCleanHistory(record: CouponHistoryPolicyRecord): boolean {
  const createdAt = Date.parse(String(record.created_at ?? ""));
  if (!Number.isFinite(createdAt) || createdAt < Date.parse(COUPON_HISTORY_START_UTC)) return false;
  const type = String(record.coupon_type ?? "").trim().toUpperCase();
  return ACTIVE_COUPON_HISTORY_TYPES.includes(type as ActiveCouponHistoryType);
}

export interface CouponHistoryCleanupPreview {
  total: number;
  beforeStart: number;
  extra: number;
  other: number;
  tadzia: number;
}

export function getCouponHistoryCleanupPreview(
  records: readonly CouponHistoryPolicyRecord[],
): CouponHistoryCleanupPreview {
  const beforeStart = records.filter((record) => {
    const createdAt = Date.parse(String(record.created_at ?? ""));
    return Number.isFinite(createdAt) && createdAt < Date.parse(COUPON_HISTORY_START_UTC);
  }).length;
  const extra = records.filter((record) => String(record.coupon_type ?? "").trim().toUpperCase() === "EXTRA").length;
  const tadzia = records.filter((record) => String(record.coupon_type ?? "").trim().toUpperCase() === "TADZIA").length;
  const other = records.filter((record) => {
    const type = String(record.coupon_type ?? "").trim().toUpperCase();
    return !ACTIVE_COUPON_HISTORY_TYPES.includes(type as ActiveCouponHistoryType) && type !== "EXTRA";
  }).length;
  const total = records.filter((record) => !isCouponInCleanHistory(record)).length;
  return { total, beforeStart, extra, other, tadzia };
}
