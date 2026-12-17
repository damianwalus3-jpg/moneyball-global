export const API_FOOTBALL_ODDS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export type ApiFootballOddsUpdateStatus = "fresh" | "stale" | "missing" | "future";

/**
 * API-Football odds are refreshed periodically, but a quote must still be
 * rejected when its provider update timestamp is older than our hard limit.
 * The check is deliberately independent from the local capture timestamp.
 */
export function classifyApiFootballOddsUpdate(
  value: unknown,
  nowMs = Date.now(),
): ApiFootballOddsUpdateStatus {
  const updateMs = Date.parse(String(value ?? ""));
  if (!Number.isFinite(updateMs)) return "missing";
  if (updateMs > nowMs) return "future";
  if (nowMs - updateMs > API_FOOTBALL_ODDS_MAX_AGE_MS) return "stale";
  return "fresh";
}
