import {
  classifyD1ApiFootballCooldownReadError,
  getSafeD1ApiFootballCooldownErrorDetail,
} from "./d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "./d1-preflight-read-retry";
import type { D1DatabaseBinding } from "./d1-auth";

export interface D1ScanShardProbe {
  binding_present: boolean;
  query_ok: boolean;
  error_code?: string;
  detail?: string;
}

/**
 * Read-only connectivity probe for one production D1 shard.
 * Performs exactly one SELECT (plus bounded retries for D1 overload 7429).
 * Never reads provider quotas and never writes to the database.
 */
export async function probeD1ScanShard(
  database: D1DatabaseBinding | undefined,
): Promise<D1ScanShardProbe> {
  if (!database) {
    return {
      binding_present: false,
      query_ok: false,
      error_code: "D1_BINDING_MISSING",
    };
  }

  try {
    const row = await withD1PreflightReadRetry(() =>
      database.prepare("SELECT 1 AS ready").first<{ ready: number }>(),
    );
    if (Number(row?.ready) !== 1) {
      return {
        binding_present: true,
        query_ok: false,
        error_code: "D1_PING_EMPTY_RESPONSE",
      };
    }
    return { binding_present: true, query_ok: true };
  } catch (error) {
    return {
      binding_present: true,
      query_ok: false,
      error_code: classifyD1ApiFootballCooldownReadError(error),
      detail: getSafeD1ApiFootballCooldownErrorDetail(error) || "no_safe_error_detail",
    };
  }
}
