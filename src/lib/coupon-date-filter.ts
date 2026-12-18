import { brusselsDayKey } from "./time";

export type CouponDateFilter = "all" | "today" | "yesterday";

/** Previous calendar day in the app's Europe/Brussels timezone. */
export function getBrusselsYesterdayKey(now: Date = new Date()): string {
  const todayKey = brusselsDayKey(now);
  const previousDay = new Date(todayKey + "T12:00:00.000Z");
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  return previousDay.toISOString().slice(0, 10);
}

/** Filter saved coupons by creation day, always using Europe/Brussels dates. */
export function filterCouponsByBrusselsDay<T extends { created_at: string }>(
  coupons: T[],
  filter: CouponDateFilter,
  now: Date = new Date(),
): T[] {
  if (filter === "all") return coupons;
  const targetDay = filter === "today" ? brusselsDayKey(now) : getBrusselsYesterdayKey(now);
  return coupons.filter((coupon) => {
    const createdAt = new Date(coupon.created_at);
    return Number.isFinite(createdAt.getTime()) && brusselsDayKey(createdAt) === targetDay;
  });
}
