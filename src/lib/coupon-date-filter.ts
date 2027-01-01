import { brusselsDayKey } from "./time";

export type CouponDateFilter = "all" | "today" | "yesterday";

/** Previous calendar day in the app's Europe/Brussels timezone. */
export function getBrusselsYesterdayKey(now: Date = new Date()): string {
  const todayKey = brusselsDayKey(now);
  const previousDay = new Date(todayKey + "T12:00:00.000Z");
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  return previousDay.toISOString().slice(0, 10);
}

const COUPON_TARGET_DATE_PATTERN = /(?:^|\s)COUPON_TARGET_DATE_V1:(\d{4}-\d{2}-\d{2})(?:\s|$)/;

export function getCouponTargetDateFromNotes(notes: string | null | undefined): string | null {
  const match = COUPON_TARGET_DATE_PATTERN.exec(String(notes ?? ""));
  if (!match) return null;
  const day = match[1];
  if (!day) return null;
  const parsed = new Date(day + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

/** Target-day metadata takes precedence over creation time; this enables a tomorrow coupon to roll into today's view without rewriting its record. */
export function getCouponEffectiveBrusselsDay(coupon: { created_at: string; notes?: string | null }): string | null {
  const targetDay = getCouponTargetDateFromNotes(coupon.notes);
  if (targetDay) return targetDay;
  const createdAt = new Date(coupon.created_at);
  return Number.isFinite(createdAt.getTime()) ? brusselsDayKey(createdAt) : null;
}

/** Tomorrow in the app's Europe/Brussels calendar, independent of DST. */
export function getBrusselsTomorrowKey(now: Date = new Date()): string {
  const todayKey = brusselsDayKey(now);
  const nextDay = new Date(todayKey + "T12:00:00.000Z");
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay.toISOString().slice(0, 10);
}

/** Filter saved coupons by their effective target day, always using Europe/Brussels dates. */
export function filterCouponsByBrusselsDay<T extends { created_at: string; notes?: string | null }>(
  coupons: T[],
  filter: CouponDateFilter,
  now: Date = new Date(),
): T[] {
  if (filter === "all") return coupons;
  const targetDay = filter === "today" ? brusselsDayKey(now) : getBrusselsYesterdayKey(now);
  return coupons.filter((coupon) => getCouponEffectiveBrusselsDay(coupon) === targetDay);
}


export type CouponNavigationTypeFilter = "ALL" | "MAIN" | "MEGA" | "EXTRA" | "JACKPOT" | "TADZIA" | "TEST" | "OTHER";

export interface CouponNavigationSearch {
  couponType: CouponNavigationTypeFilter;
  couponDate: CouponDateFilter;
}

/** Validate deep links from statistics without changing the regular Kupony defaults. */
export function normalizeCouponNavigationSearch(value: Record<string, unknown>): CouponNavigationSearch {
  const allowedTypes: readonly CouponNavigationTypeFilter[] = [
    "ALL", "MAIN", "MEGA", "EXTRA", "JACKPOT", "TADZIA", "TEST", "OTHER",
  ];
  const requestedType = String(value["couponType"] ?? "").trim().toUpperCase();
  const requestedDate = value["couponDate"];
  return {
    couponType: allowedTypes.includes(requestedType as CouponNavigationTypeFilter)
      ? requestedType as CouponNavigationTypeFilter
      : "ALL",
    couponDate: requestedDate === "all" || requestedDate === "today" || requestedDate === "yesterday"
      ? requestedDate
      : "today",
  };
}


export interface AutomaticCouponCancellationCandidate {
  name?: string | null;
  status?: string | null;
  created_at: string;
  notes?: string | null;
  source_class?: string | null;
}

/**
 * Select only today's active automatic EUROPA coupons. Never include settled,
 * manual, future-dated, or explicitly GLOBAL coupons in the bulk cancel action.
 */
export function getTodayEuropeanAutomaticCoupons<T extends AutomaticCouponCancellationCandidate>(
  coupons: T[],
  now: Date = new Date(),
): T[] {
  const today = brusselsDayKey(now);
  return coupons.filter((coupon) => {
    const name = String(coupon.name ?? "").trim().toUpperCase();
    const status = String(coupon.status ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
    const notes = String(coupon.notes ?? "");
    return name.startsWith("MONEYBALL AUTO ") &&
      String(coupon.source_class ?? "").trim().toUpperCase() !== "PAPER" &&
      !name.includes("GLOBAL") &&
      !notes.includes("GLOBAL_COUPON_SCOPE_V1") &&
      ["pending", "open", "in_play"].includes(status) &&
      getCouponEffectiveBrusselsDay(coupon) === today;
  });
}

/** Hide cancelled automatic EUROPA coupons from the active history list.
 * Their financial ledger entries remain untouched; this only removes voided
 * auto-coupon cards from the user-facing coupon list.
 */
export function isHiddenCancelledEuropeanAutomaticCoupon(
  coupon: AutomaticCouponCancellationCandidate,
): boolean {
  const name = String(coupon.name ?? "").trim().toUpperCase();
  const status = String(coupon.status ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
  const notes = String(coupon.notes ?? "");
  return name.startsWith("MONEYBALL AUTO ") &&
    !name.includes("GLOBAL") &&
    !notes.includes("GLOBAL_COUPON_SCOPE_V1") &&
    ["cancelled", "canceled"].includes(status);
}
