import type { D1DatabaseBinding } from "./d1-auth";

/**
 * A result-sync limit is held for one complete scheduled results-sync interval.
 * Archive import failures already persist a 12-hour retry window per API job;
 * the shared breaker extends that window to every API-Football consumer.
 */
export const D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS = 30 * 60 * 1000;
export const D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS = 5 * 60 * 1000;

export interface D1ApiFootballCircuitBreakerState {
  blocked: boolean;
  blocked_until: string | null;
  source: string | null;
  failure_code: string | null;
  diagnostic_code?: string;
}

/**
 * Read the latest active API-Football backoff from existing durable D1 records.
 * No extra table/migration is needed: the result-sync run stores its exact
 * cooldown marker in summary, while each archive queue stores next_attempt_at.
 */
export function buildD1ApiFootballCircuitBreakerQuery(): string {
  return (
    "SELECT blocked_until_ms, source, failure_code FROM (" +
      "SELECT CAST(strftime('%s', json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_until')) AS INTEGER) * 1000 " +
        "AS blocked_until_ms, 'results_sync_in_progress' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM moneyball_result_sync_runs " +
      "WHERE status = 'running' " +
        "AND json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_source') = 'current_results_sync_rate_limit' " +
      "UNION ALL " +
      "SELECT CAST(strftime('%s', json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_until')) AS INTEGER) * 1000 " +
        "AS blocked_until_ms, 'results_sync' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM moneyball_result_sync_runs " +
      "WHERE status <> 'running' AND completed_at IS NOT NULL " +
        "AND json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_source') = 'current_results_sync_rate_limit' " +
      "UNION ALL " +
      // A malformed recent summary could hide an active cooldown. Do not ignore
      // it: conservatively retain the normal 30-minute result-sync pause window.
      "SELECT CAST(strftime('%s', CASE WHEN status = 'running' THEN scheduled_at ELSE completed_at END) AS INTEGER) * 1000 + " +
        D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS +
        " AS blocked_until_ms, 'results_sync_invalid_summary' AS source, 'COOLDOWN_STATE_INVALID' AS failure_code " +
      "FROM moneyball_result_sync_runs " +
      "WHERE summary IS NOT NULL AND json_valid(summary) = 0 " +
        "AND (status = 'running' OR completed_at IS NOT NULL) " +
      "UNION ALL " +
      "SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 AS blocked_until_ms, " +
        "'archive_catalog' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM mb_european_archive_catalog " +
      "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL " +
      "UNION ALL " +
      "SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 AS blocked_until_ms, " +
        "'archive_fixtures' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM mb_european_archive_seasons " +
      "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL " +
      "UNION ALL " +
      "SELECT CAST(strftime('%s', standings_next_attempt_at) AS INTEGER) * 1000 AS blocked_until_ms, " +
        "'archive_standings' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM mb_european_archive_seasons " +
      "WHERE standings_last_error_code = 'RATE_LIMIT' AND standings_next_attempt_at IS NOT NULL " +
      "UNION ALL " +
      "SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 AS blocked_until_ms, " +
        "'archive_xg_statistics' AS source, 'RATE_LIMIT' AS failure_code " +
      "FROM mb_european_archive_fixture_stats " +
      "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL" +
    ") WHERE blocked_until_ms > ? " +
    "ORDER BY blocked_until_ms DESC LIMIT 1"
  );
}

export function shouldSkipD1ApiFootballRequest(
  sharedCooldownActive: boolean,
  rateLimitSeenInCurrentRun: boolean,
): boolean {
  return sharedCooldownActive || rateLimitSeenInCurrentRun;
}

/** A 429/rate-limit response pauses further API-Football date calls in this run. */
export function shouldPauseD1ApiFootballAfterError(errorCode: string | null): boolean {
  return errorCode === "RATE_LIMIT";
}

export function classifyD1ApiFootballCooldownReadError(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  if (message.includes('malformed json')) return 'D1_MALFORMED_JSON';
  if (/\b7429\b|overloaded/.test(message)) return 'D1_OVERLOADED';
  if (/no such table|no such column|syntax error/.test(message)) return 'D1_SQL_SCHEMA_ERROR';
  if (/timeout|timed out|temporarily unavailable|database unavailable/.test(message)) return 'D1_TRANSIENT';
  return 'D1_READ_ERROR';
}

function isD1OverloadedError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return /\b7429\b|overloaded/.test(message);
}

export async function readD1ApiFootballCircuitBreaker(
  db: D1DatabaseBinding,
  now = new Date(),
): Promise<D1ApiFootballCircuitBreakerState> {
  const nowMs = now.getTime();
  try {
    let row: {
      blocked_until_ms: number | string | null;
      source: string | null;
      failure_code: string | null;
    } | null = null;
    // This read-only query is idempotent. Retry only documented D1 overloads.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        row = await db.prepare(buildD1ApiFootballCircuitBreakerQuery())
          .bind(nowMs)
          .first<{
            blocked_until_ms: number | string | null;
            source: string | null;
            failure_code: string | null;
          }>();
        break;
      } catch (error) {
        if (!isD1OverloadedError(error) || attempt === 2) throw error;
        const delayMs = (75 * (2 ** attempt)) + Math.floor(Math.random() * 50);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    if (!row) {
      return { blocked: false, blocked_until: null, source: null, failure_code: null };
    }
    const blockedUntilMs = Number(row.blocked_until_ms);
    if (!Number.isFinite(blockedUntilMs) || blockedUntilMs <= nowMs) {
      // An unreadable active cooldown row is treated as unknown, not as permission
      // to spend more provider requests.
      return {
        blocked: true,
        blocked_until: new Date(nowMs + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
        source: "cooldown_state_invalid",
        failure_code: "COOLDOWN_STATE_INVALID",
      };
    }
    return {
      blocked: true,
      blocked_until: new Date(blockedUntilMs).toISOString(),
      source: typeof row.source === "string" ? row.source : "unknown",
      failure_code: typeof row.failure_code === "string" ? row.failure_code : "RATE_LIMIT",
    };
  } catch (error) {
    // Never fail open. Expose a non-sensitive diagnostic class, not raw SQL or row data.
    return {
      blocked: true,
      blocked_until: new Date(nowMs + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
      source: "cooldown_state_unavailable",
      failure_code: "COOLDOWN_STATE_UNAVAILABLE",
      diagnostic_code: classifyD1ApiFootballCooldownReadError(error),
    };
  }
}

/**
 * Browser-key cooldown is isolated to the authenticated owner because the key
 * never leaves the device and may not be the same as the server worker secret.
 */
export async function readD1BrowserApiFootballCooldown(
  db: D1DatabaseBinding,
  ownerId: string,
  now = new Date(),
): Promise<D1ApiFootballCircuitBreakerState> {
  const nowMs = now.getTime();
  try {
    const row = await db.prepare(
      "SELECT CAST(strftime('%s', completed_at) AS INTEGER) * 1000 + " +
        D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS +
        " AS blocked_until_ms " +
      "FROM scan_runs WHERE owner_id = ? AND status = 'completed' " +
        "AND completed_at IS NOT NULL " +
        "AND instr(COALESCE(notes, ''), 'diagnoza: RATE_LIMIT') > 0 " +
      "ORDER BY completed_at DESC, id DESC LIMIT 1"
    ).bind(ownerId).first<{ blocked_until_ms: number | string | null }>();
    if (!row) {
      return { blocked: false, blocked_until: null, source: null, failure_code: null };
    }
    const blockedUntilMs = Number(row.blocked_until_ms);
    if (!Number.isFinite(blockedUntilMs)) {
      return {
        blocked: true,
        blocked_until: new Date(nowMs + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
        source: "browser_scan_state_invalid",
        failure_code: "COOLDOWN_STATE_INVALID",
      };
    }
    if (blockedUntilMs <= nowMs) {
      return { blocked: false, blocked_until: null, source: null, failure_code: null };
    }
    return {
      blocked: true,
      blocked_until: new Date(blockedUntilMs).toISOString(),
      source: "browser_scan",
      failure_code: "RATE_LIMIT",
    };
  } catch {
    return {
      blocked: true,
      blocked_until: new Date(nowMs + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
      source: "browser_scan_state_unavailable",
      failure_code: "COOLDOWN_STATE_UNAVAILABLE",
    };
  }
}

/** Persist a 429 marker immediately so the 15-minute archive cron sees it even
 * while the 30-minute results scheduler is still processing other date feeds. */
export async function recordD1ApiFootballRateLimitDuringRun(
  db: D1DatabaseBinding,
  now = new Date(),
): Promise<boolean> {
  const blockedUntil = new Date(now.getTime() + D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS).toISOString();
  try {
    const result = await db.prepare(
      "UPDATE moneyball_result_sync_runs SET summary = json_set(" +
        "COALESCE(summary, '{}'), " +
        "'$.api_football_cooldown_source', 'current_results_sync_rate_limit', " +
        "'$.api_football_cooldown_until', ?) " +
      "WHERE id = (SELECT id FROM moneyball_result_sync_runs " +
        "WHERE status = 'running' ORDER BY scheduled_at DESC, id DESC LIMIT 1)"
    ).bind(blockedUntil).run();
    return result.success;
  } catch {
    return false;
  }
}
