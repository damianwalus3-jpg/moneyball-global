export const GLOBAL_G3_FINAL_PREMATCH_WINDOW_MS = 6 * 60 * 60 * 1000;

export interface GlobalG3FinalSixHourSnapshotTimes {
  kickoff_at: string;
  price_timestamp: string;
  provider_polled_at: string;
  captured_at: string;
}

/**
 * G3 snapshot evidence is accepted only when the bookmaker's own source update
 * is inside the final six hours before kickoff and the provider poll/capture
 * also happened before kickoff. Early board observations are never allowed to
 * occupy the unique write-once evidence key.
 */
export function isGlobalG3FinalSixHourPrematchSnapshot(
  input: GlobalG3FinalSixHourSnapshotTimes,
): boolean {
  const kickoff = Date.parse(input.kickoff_at);
  const price = Date.parse(input.price_timestamp);
  const polled = Date.parse(input.provider_polled_at);
  const captured = Date.parse(input.captured_at);
  return Number.isFinite(kickoff) &&
    Number.isFinite(price) &&
    Number.isFinite(polled) &&
    Number.isFinite(captured) &&
    kickoff > captured &&
    price <= captured &&
    price <= kickoff &&
    kickoff - price >= 0 &&
    kickoff - price <= GLOBAL_G3_FINAL_PREMATCH_WINDOW_MS &&
    polled <= kickoff &&
    captured <= kickoff;
}
