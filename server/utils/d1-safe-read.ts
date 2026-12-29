import { classifyD1ApiFootballCooldownReadError } from "./d1-api-football-circuit-breaker";

/**
 * Retry only idempotent D1 reads after transient rolling resource pressure.
 * Never pass a write or batch operation here: an ambiguous write may already
 * have committed and must not be replayed.
 */
export async function withD1OverloadReadRetry<T>(
  operation: () => Promise<T>,
  options: { retries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const retries = Math.max(0, Math.min(3, Math.trunc(options.retries ?? 2)));
  const baseDelayMs = Math.max(25, Math.min(1000, Math.trunc(options.baseDelayMs ?? 150)));
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (classifyD1ApiFootballCooldownReadError(error) !== "D1_OVERLOADED" || attempt >= retries) {
        throw error;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
    }
  }
  throw new Error("D1_READ_RETRY_EXHAUSTED");
}
