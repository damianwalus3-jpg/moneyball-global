import type { D1DatabaseBinding } from "./d1-auth";

// The shared public v1 key continues returning HTTP 429 from Cloudflare's
// shared egress even after minute-scale cooldowns. Keep it paused until a
// provider-approved dedicated key or dedicated egress is configured.
export const D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED = false;

export const D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS = 2 * 60 * 1000;
export const D1_THESPORTSDB_RATE_LIMIT_MAX_COOLDOWN_MS = 15 * 60 * 1000;
export const D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS = 5 * 60 * 1000;

export interface D1TheSportsDbCircuitBreakerState {
  blocked: boolean;
  blocked_until: string | null;
  failure_count: number;
  source: "previous_result_sync" | "cooldown_state_unavailable" | null;
}

export function nextD1TheSportsDbCooldownMs(failureCount: number): number {
  const count = Number.isFinite(failureCount) ? Math.max(1, Math.trunc(failureCount)) : 1;
  return Math.min(
    D1_THESPORTSDB_RATE_LIMIT_MAX_COOLDOWN_MS,
    D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS * (2 ** Math.min(count - 1, 10)),
  );
}

export async function readD1TheSportsDbCircuitBreaker(
  db: D1DatabaseBinding,
  now = new Date(),
): Promise<D1TheSportsDbCircuitBreakerState> {
  try {
    const row = await db.prepare(
      "SELECT summary FROM moneyball_result_sync_runs " +
      "WHERE status <> 'running' AND completed_at IS NOT NULL " +
      "ORDER BY scheduled_at DESC, id DESC LIMIT 1",
    ).first<{ summary: string | null }>();
    if (!row?.summary) {
      return { blocked: false, blocked_until: null, failure_count: 0, source: null };
    }
    let summary: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(row.summary);
      summary = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {
        blocked: true,
        blocked_until: new Date(now.getTime() + D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS).toISOString(),
        failure_count: 0,
        source: "cooldown_state_unavailable",
      };
    }
    const rawCount = Number(summary["the_sports_db_cooldown_count"] ?? 0);
    const failureCount = Number.isFinite(rawCount) ? Math.max(0, Math.trunc(rawCount)) : 0;
    const rawUntil = summary["the_sports_db_cooldown_until"];
    const blockedUntilMs = typeof rawUntil === "string" ? Date.parse(rawUntil) : Number.NaN;
    if (!Number.isFinite(blockedUntilMs) || blockedUntilMs <= now.getTime()) {
      return { blocked: false, blocked_until: null, failure_count: failureCount, source: null };
    }
    return {
      blocked: true,
      blocked_until: new Date(blockedUntilMs).toISOString(),
      failure_count: failureCount,
      source: "previous_result_sync",
    };
  } catch {
    return {
      blocked: true,
      blocked_until: new Date(now.getTime() + D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS).toISOString(),
      failure_count: 0,
      source: "cooldown_state_unavailable",
    };
  }
}
