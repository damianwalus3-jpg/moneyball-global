import type { D1DatabaseBinding } from "./d1-auth";

/**
 * A result-sync limit is held for one complete scheduled results-sync interval.
 * Archive import failures already persist a 12-hour retry window per API job;
 * the shared breaker extends that window to every API-Football consumer.
 */
export const D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS = 30 * 60 * 1000;
// Direct Cloudflare egress can be rate-limited by a shared provider-facing IP.
// Avoid retrying that same shared route every 30 minutes until a static relay is configured.
export const D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export function getD1ApiFootballResultCooldownMs(transport: "direct" | "dedicated_egress" | "not_configured" | "misconfigured"): number {
  return transport === "direct"
    ? D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS
    : D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS;
}
export const D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS = 5 * 60 * 1000;

export interface D1ApiFootballCircuitBreakerState {
  blocked: boolean;
  blocked_until: string | null;
  source: string | null;
  failure_code: string | null;
  diagnostic_code?: string;
  diagnostic_detail?: string;
}

/**
 * Read the latest active API-Football backoff from existing durable D1 records.
 * No extra table/migration is needed: the result-sync run stores its exact
 * cooldown marker in summary, while each archive queue stores next_attempt_at.
 */
export function buildD1ApiFootballCircuitBreakerQuery(): string {
  // D1 permits at most five SELECT terms in a compound statement. Use one
  // VALUES CTE row per durable source instead of UNION ALL, and let each
  // scalar subquery return only that source's latest active cooldown.
  const resultSyncWhere =
    "(status = 'running' OR completed_at IS NOT NULL) AND (" +
      "(summary IS NOT NULL AND json_valid(summary) = 0) OR " +
      "json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, " +
        "'$.api_football_cooldown_source') = 'current_results_sync_rate_limit')";
  const resultSyncBlockedUntil =
    "CASE WHEN summary IS NOT NULL AND json_valid(summary) = 0 THEN " +
      "CAST(strftime('%s', CASE WHEN status = 'running' THEN scheduled_at ELSE completed_at END) AS INTEGER) * 1000 + " +
        D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS +
      " ELSE CAST(strftime('%s', json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, " +
        "'$.api_football_cooldown_until')) AS INTEGER) * 1000 END";

  return (
    "WITH cooldown_candidates(blocked_until_ms, source, failure_code) AS (VALUES " +
      "((" +
        "SELECT " + resultSyncBlockedUntil + " AS blocked_until_ms " +
        "FROM moneyball_result_sync_runs WHERE " + resultSyncWhere +
        " ORDER BY blocked_until_ms DESC, scheduled_at DESC, id DESC LIMIT 1" +
      "), (" +
        "SELECT CASE WHEN summary IS NOT NULL AND json_valid(summary) = 0 " +
          "THEN 'results_sync_invalid_summary' " +
          "WHEN status = 'running' THEN 'results_sync_in_progress' ELSE 'results_sync' END " +
        "FROM moneyball_result_sync_runs WHERE " + resultSyncWhere +
        " ORDER BY " + resultSyncBlockedUntil + " DESC, scheduled_at DESC, id DESC LIMIT 1" +
      "), (" +
        "SELECT CASE WHEN summary IS NOT NULL AND json_valid(summary) = 0 " +
          "THEN 'COOLDOWN_STATE_INVALID' ELSE 'RATE_LIMIT' END " +
        "FROM moneyball_result_sync_runs WHERE " + resultSyncWhere +
        " ORDER BY " + resultSyncBlockedUntil + " DESC, scheduled_at DESC, id DESC LIMIT 1" +
      ")), " +
      "((SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 " +
        "FROM mb_european_archive_catalog " +
        "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL " +
        "ORDER BY next_attempt_at DESC LIMIT 1), 'archive_catalog', 'RATE_LIMIT'), " +
      "((SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 " +
        "FROM mb_european_archive_seasons " +
        "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL " +
        "ORDER BY next_attempt_at DESC LIMIT 1), 'archive_fixtures', 'RATE_LIMIT'), " +
      "((SELECT CAST(strftime('%s', standings_next_attempt_at) AS INTEGER) * 1000 " +
        "FROM mb_european_archive_seasons " +
        "WHERE standings_last_error_code = 'RATE_LIMIT' AND standings_next_attempt_at IS NOT NULL " +
        "ORDER BY standings_next_attempt_at DESC LIMIT 1), 'archive_standings', 'RATE_LIMIT'), " +
      "((SELECT CAST(strftime('%s', next_attempt_at) AS INTEGER) * 1000 " +
        "FROM mb_european_archive_fixture_stats " +
        "WHERE last_error_code = 'RATE_LIMIT' AND next_attempt_at IS NOT NULL " +
        "ORDER BY next_attempt_at DESC LIMIT 1), 'archive_xg_statistics', 'RATE_LIMIT'), " +
      "((SELECT CAST(strftime('%s', json_extract(last_id, '$.provider_cooldown_until')) AS INTEGER) * 1000 " +
        "FROM moneyball_import_state " +
        "WHERE dataset LIKE 'api_football_global_g3_recent_odds_v1:%' " +
        "AND json_valid(last_id)=1 " +
        "AND json_extract(last_id, '$.provider_cooldown_until') IS NOT NULL " +
        "ORDER BY updated_at DESC LIMIT 1), 'global_g3_apifootball_history', 'RATE_LIMIT')" +
    ") " +
    "SELECT blocked_until_ms, source, failure_code FROM cooldown_candidates " +
    "WHERE blocked_until_ms > ? ORDER BY blocked_until_ms DESC LIMIT 1"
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

function collectD1CooldownErrorFields(error: unknown, depth = 0, seen = new Set<object>()): string[] {
  if (error == null || depth > 3) return [];
  if (typeof error === 'string' || typeof error === 'number') return [String(error)];
  if (typeof error !== 'object') return [];
  if (seen.has(error)) return [];
  seen.add(error);
  const record = error as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ['name', 'code', 'errno', 'message', 'status', 'cause', 'error', 'detail']) {
    const value = record[key];
    if (typeof value === 'string' || typeof value === 'number') {
      parts.push(String(value));
    } else if (value && typeof value === 'object') {
      parts.push(...collectD1CooldownErrorFields(value, depth + 1, seen));
    }
  }
  if (parts.length === 0 && error instanceof Error) parts.push(error.name, error.message);
  return parts.filter(Boolean).slice(0, 12);
}

/** Keep only short, redacted diagnostic text; never return SQL, headers or credentials. */
export function getSafeD1ApiFootballCooldownErrorDetail(error: unknown): string {
  return collectD1CooldownErrorFields(error).join(' | ')
    .replace(/bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/((?:api[-_ ][a-z0-9_-]*key|key|token|authorization|secret|password)\s*[:=]\s*)[^;, ]+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s]+/gi, '[url]')
    .replace(/\b[a-f0-9]{32,}\b/gi, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function classifyD1ApiFootballCooldownReadError(error: unknown): string {
  const message = getSafeD1ApiFootballCooldownErrorDetail(error).toLowerCase();
  if (/malformed json|invalid json/.test(message)) return 'D1_MALFORMED_JSON';
  if (/\b7429\b|overloaded/.test(message)) return 'D1_OVERLOADED';
  if (/too many terms in compound select/.test(message)) return 'D1_COMPOUND_SELECT_LIMIT';
  if (/no such table|no such column|syntax error|sqlite_error|sql logic error|database schema/.test(message)) return 'D1_SQL_SCHEMA_ERROR';
  if (/timeout|timed out|temporarily unavailable|database unavailable/.test(message)) return 'D1_TRANSIENT';
  return 'D1_READ_ERROR';
}

function isD1OverloadedError(error: unknown): boolean {
  const message = getSafeD1ApiFootballCooldownErrorDetail(error).toLowerCase();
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
    // Never fail open. Return only redacted error metadata so the next run can
    // distinguish a D1 SQL/schema fault from an overload or a generic failure.
    const diagnosticCode = classifyD1ApiFootballCooldownReadError(error);
    const diagnosticDetail = getSafeD1ApiFootballCooldownErrorDetail(error) || "no_safe_error_detail";
    console.warn("[moneyball-d1-api-football-cooldown]", JSON.stringify({
      diagnostic_code: diagnosticCode,
      diagnostic_detail: diagnosticDetail,
    }));
    return {
      blocked: true,
      blocked_until: new Date(nowMs + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
      source: "cooldown_state_unavailable",
      failure_code: "COOLDOWN_STATE_UNAVAILABLE",
      diagnostic_code: diagnosticCode,
      diagnostic_detail: diagnosticDetail,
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
  cooldownMs = D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS,
): Promise<boolean> {
  const safeCooldownMs = Number.isFinite(cooldownMs)
    ? Math.max(30_000, Math.min(24 * 60 * 60 * 1000, Math.trunc(cooldownMs)))
    : D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS;
  const blockedUntil = new Date(now.getTime() + safeCooldownMs).toISOString();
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
