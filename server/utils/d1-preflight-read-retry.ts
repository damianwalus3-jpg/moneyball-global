import { classifyD1ApiFootballCooldownReadError } from "./d1-api-football-circuit-breaker";

/**
 * Retry only idempotent D1 reads rejected by the documented 7429 overload.
 * Never replay writes or reinterpret authentication failures as transient.
 */
export async function withD1PreflightReadRetry<T>(
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (
        classifyD1ApiFootballCooldownReadError(error) !== "D1_OVERLOADED" ||
        attempt === 2
      ) {
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw new Error("D1_PREFLIGHT_RETRY_EXHAUSTED");
}
