/**
 * Daily request IDs end with scope + two-digit batch + coupon type.
 * Scope 1/2 is EUROPA/GLOBAL; type 3 is JACKPOT. Batches 00-98 only.
 */
export const JACKPOT_DAILY_REQUEST_ID_GLOB =
  "00000000-0000-4000-8000-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][12][0-9][0-9]3";

export function isJackpotDailyRequestId(value: unknown): boolean {
  return typeof value === "string" &&
    /^00000000-0000-4000-8000-\d{8}[12](?:0\d|[1-8]\d|9[0-8])3$/.test(value);
}
