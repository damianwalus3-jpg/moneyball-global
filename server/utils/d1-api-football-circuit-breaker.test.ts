import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import {
  buildD1ApiFootballCircuitBreakerQuery,
  classifyD1ApiFootballCooldownReadError,
  getSafeD1ApiFootballCooldownErrorDetail,
  D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS,
  D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS,
  getD1ApiFootballResultCooldownMs,
  D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS,
  readD1ApiFootballCircuitBreaker,
  readD1BrowserApiFootballCooldown,
  recordD1ApiFootballRateLimitDuringRun,
  shouldPauseD1ApiFootballAfterError,
  shouldSkipD1ApiFootballRequest,
} from "./d1-api-football-circuit-breaker";

function mockDatabase(
  row: Record<string, unknown> | null = null,
  error?: Error,
): { db: D1DatabaseBinding; query: () => string; bindings: () => unknown[] } {
  let sql = "";
  let values: unknown[] = [];
  const statement = {
    bind(...args: unknown[]) {
      values = args;
      return this;
    },
    async first<T>() {
      if (error) throw error;
      return row as T | null;
    },
    async all<T>() {
      return { results: row ? [row as T] : [], success: true };
    },
    async run() {
      return { success: true };
    },
  };
  return {
    db: {
      prepare(query: string) {
        sql = query;
        return statement as unknown as D1Statement;
      },
      async batch() {
        return [];
      },
    },
    query: () => sql,
    bindings: () => values,
  };
}

describe("shared API-Football rate-limit circuit breaker", () => {
  const now = new Date("2026-12-20T10:00:00.000Z");

  it("checks all existing durable result and archive cooldown sources in one read-only query", () => {
    const sql = buildD1ApiFootballCircuitBreakerQuery();
    expect(sql).toContain("moneyball_result_sync_runs");
    expect(sql).toContain("mb_european_archive_catalog");
    expect(sql).toContain("mb_european_archive_seasons");
    expect(sql).toContain("mb_european_archive_fixture_stats");
    expect(sql).toContain("moneyball_import_state");
    expect(sql).toContain("api_football_global_g3_recent_odds_v1:%");
    expect(sql).toContain("json_extract(last_id, '$.provider_cooldown_until')");
    expect(sql).toContain("standings_last_error_code = 'RATE_LIMIT'");
    expect(sql).toContain("last_error_code = 'RATE_LIMIT'");
    expect(sql).toContain("json_valid(summary)");
    expect(sql).toContain("CASE WHEN json_valid(summary) THEN summary ELSE '{}' END");
    expect(sql).toContain("results_sync_invalid_summary");
    expect(sql).toContain("json_valid(summary) = 0");
    expect(sql).toContain("COOLDOWN_STATE_INVALID");
    expect(sql).toContain("json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_source')");
    expect(sql).toContain("'current_results_sync_rate_limit'");
    expect(sql).toContain("status = 'running'");
    expect(sql).toContain("results_sync_in_progress");
    expect(sql).toContain("json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_until')");
    expect(sql).not.toContain("instr(COALESCE(provider_errors");
    expect(sql).toContain("ORDER BY blocked_until_ms DESC, scheduled_at DESC, id DESC LIMIT 1");
    expect((sql.match(/scheduled_at DESC, id DESC LIMIT 1/g) ?? [])).toHaveLength(3);
    expect(sql).toContain("WITH cooldown_candidates(blocked_until_ms, source, failure_code) AS (VALUES");
    expect(sql).not.toMatch(/\bUNION(?:\s+ALL)?\b/i);
    expect(sql).not.toContain("INSERT");
    expect(sql).not.toContain("UPDATE");
    expect(sql).not.toContain("DELETE");
  });

  it("persists an immediate active-run marker so concurrent archive batches can see a 429", async () => {
    const { db, query, bindings } = mockDatabase();
    const recorded = await recordD1ApiFootballRateLimitDuringRun(db, now);
    expect(recorded).toBe(true);
    expect(query()).toContain("UPDATE moneyball_result_sync_runs SET summary = json_set");
    expect(query()).toContain("WHERE status = 'running'");
    expect(bindings()).toEqual([
      new Date(now.getTime() + D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS).toISOString(),
    ]);
  });

  it("uses a six-hour backoff for shared direct egress and keeps the normal interval for a dedicated relay", () => {
    expect(D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS).toBe(6 * 60 * 60 * 1000);
    expect(getD1ApiFootballResultCooldownMs("direct")).toBe(6 * 60 * 60 * 1000);
    expect(getD1ApiFootballResultCooldownMs("dedicated_egress")).toBe(D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS);
    expect(getD1ApiFootballResultCooldownMs("not_configured")).toBe(D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS);
  });

  it("persists the selected direct-egress backoff in the active result-sync row", async () => {
    const { db, bindings } = mockDatabase();
    const recorded = await recordD1ApiFootballRateLimitDuringRun(
      db,
      now,
      D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS,
    );
    expect(recorded).toBe(true);
    expect(bindings()).toEqual([
      new Date(now.getTime() + D1_API_FOOTBALL_DIRECT_EGRESS_COOLDOWN_MS).toISOString(),
    ]);
  });

  it("uses the last completed result-sync RATE_LIMIT for one scheduled interval", () => {
    const { db, query, bindings } = mockDatabase({
      blocked_until_ms: now.getTime() + D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS,
      source: "results_sync",
      failure_code: "RATE_LIMIT",
    });
    const promise = readD1ApiFootballCircuitBreaker(db, now);
    return promise.then((state) => {
      expect(state).toEqual({
        blocked: true,
        blocked_until: "2026-12-20T10:30:00.000Z",
        source: "results_sync",
        failure_code: "RATE_LIMIT",
      });
      expect(query()).toContain("json_extract(CASE WHEN json_valid(summary) THEN summary ELSE '{}' END, '$.api_football_cooldown_until')");
      expect(bindings()).toEqual([now.getTime()]);
    });
  });


  it("fails closed for a recent malformed result-sync summary instead of ignoring it", async () => {
    const { db } = mockDatabase({
      blocked_until_ms: now.getTime() + D1_API_FOOTBALL_RESULT_SYNC_COOLDOWN_MS,
      source: "results_sync_invalid_summary",
      failure_code: "COOLDOWN_STATE_INVALID",
    });
    await expect(readD1ApiFootballCircuitBreaker(db, now)).resolves.toMatchObject({
      blocked: true,
      source: "results_sync_invalid_summary",
      failure_code: "COOLDOWN_STATE_INVALID",
    });
  });

  it("honours a longer archive retry window across catalog, fixture, standings and xG jobs", async () => {
    const blockedUntil = "2026-12-20T22:00:00.000Z";
    const { db } = mockDatabase({
      blocked_until_ms: Date.parse(blockedUntil),
      source: "archive_xg_statistics",
      failure_code: "RATE_LIMIT",
    });
    const state = await readD1ApiFootballCircuitBreaker(db, now);
    expect(state).toMatchObject({
      blocked: true,
      blocked_until: blockedUntil,
      source: "archive_xg_statistics",
      failure_code: "RATE_LIMIT",
    });
  });

  it("allows requests when no unexpired provider limit exists", async () => {
    const { db } = mockDatabase(null);
    await expect(readD1ApiFootballCircuitBreaker(db, now)).resolves.toEqual({
      blocked: false,
      blocked_until: null,
      source: null,
      failure_code: null,
    });
  });

  it("fails closed briefly when the D1 cooldown state cannot be read", async () => {
    const { db } = mockDatabase(null, new Error("D1 unavailable"));
    await expect(readD1ApiFootballCircuitBreaker(db, now)).resolves.toEqual({
      blocked: true,
      blocked_until: new Date(now.getTime() + D1_API_FOOTBALL_COOLDOWN_STATE_FAIL_CLOSED_MS).toISOString(),
      source: "cooldown_state_unavailable",
      failure_code: "COOLDOWN_STATE_UNAVAILABLE",
      diagnostic_code: "D1_READ_ERROR",
      diagnostic_detail: "Error | D1 unavailable",
    });
  });

  it("classifies D1 errors without returning raw exception text", () => {
    expect(classifyD1ApiFootballCooldownReadError(new Error("malformed JSON"))).toBe("D1_MALFORMED_JSON");
    expect(classifyD1ApiFootballCooldownReadError(new Error("D1_ERROR 7429 DB overloaded"))).toBe("D1_OVERLOADED");
    expect(classifyD1ApiFootballCooldownReadError(new Error("no such column: summary"))).toBe("D1_SQL_SCHEMA_ERROR");
    expect(classifyD1ApiFootballCooldownReadError(new Error("D1_ERROR: too many terms in compound SELECT: SQLITE_ERROR"))).toBe("D1_COMPOUND_SELECT_LIMIT");
    expect(classifyD1ApiFootballCooldownReadError(new Error("D1 unavailable"))).toBe("D1_READ_ERROR");
  });

  it("extracts structured nested D1 causes and redacts secret-like fields", () => {
    const detail = getSafeD1ApiFootballCooldownErrorDetail({
      code: "D1_ERROR",
      cause: {
        code: "SQLITE_ERROR",
        message: "no such column: cooldown_until; API_FOOTBALL_KEY=provider-secret Authorization: Bearer abc123",
      },
    });
    expect(detail).toContain("D1_ERROR");
    expect(detail).toContain("SQLITE_ERROR");
    expect(detail).toContain("no such column: cooldown_until");
    expect(detail).not.toContain("provider-secret");
    expect(detail).not.toContain("abc123");
  });

  it("classifies nested D1 SQL errors rather than collapsing them to a generic read error", () => {
    expect(classifyD1ApiFootballCooldownReadError({
      cause: { code: "SQLITE_ERROR", message: "no such column: cooldown_until" },
    })).toBe("D1_SQL_SCHEMA_ERROR");
  });
  it("retries D1 overloaded read failures and then returns the durable cooldown", async () => {
    let attempts = 0;
    const statement = {
      bind() { return this; },
      async first<T>() {
        attempts += 1;
        if (attempts < 3) throw new Error("D1_ERROR 7429: DB overloaded");
        return {
          blocked_until_ms: now.getTime() + 60_000,
          source: "results_sync",
          failure_code: "RATE_LIMIT",
        } as T;
      },
    };
    const db = {
      prepare() { return statement; },
      async batch() { return []; },
    } as unknown as D1DatabaseBinding;
    const state = await readD1ApiFootballCircuitBreaker(db, now);
    expect(attempts).toBe(3);
    expect(state).toMatchObject({
      blocked: true,
      source: "results_sync",
      failure_code: "RATE_LIMIT",
    });
    expect(state.diagnostic_code).toBeUndefined();
  });

  it("tracks browser API keys only against the authenticated owner's scan history", async () => {
    const { db, query, bindings } = mockDatabase({
      blocked_until_ms: Date.parse("2026-12-20T10:30:00.000Z"),
    });
    const result = await readD1BrowserApiFootballCooldown(db, "owner-123", now);
    expect(result).toMatchObject({
      blocked: true,
      blocked_until: "2026-12-20T10:30:00.000Z",
      source: "browser_scan",
      failure_code: "RATE_LIMIT",
    });
    expect(query()).toContain("FROM scan_runs WHERE owner_id = ?");
    expect(query()).toContain("diagnoza: RATE_LIMIT");
    expect(bindings()).toEqual(["owner-123"]);
  });

  it("releases the browser-key cooldown after its expiry", async () => {
    const { db } = mockDatabase({ blocked_until_ms: now.getTime() - 1 });
    await expect(readD1BrowserApiFootballCooldown(db, "owner-123", now)).resolves.toEqual({
      blocked: false,
      blocked_until: null,
      source: null,
      failure_code: null,
    });
  });

  it("stops requests after a provider rate limit but does not stop public feeds", () => {
    expect(shouldPauseD1ApiFootballAfterError("RATE_LIMIT")).toBe(true);
    expect(shouldPauseD1ApiFootballAfterError("PROVIDER_UNAVAILABLE")).toBe(false);
    expect(shouldPauseD1ApiFootballAfterError(null)).toBe(false);
    expect(shouldSkipD1ApiFootballRequest(true, false)).toBe(true);
    expect(shouldSkipD1ApiFootballRequest(false, true)).toBe(true);
    expect(shouldSkipD1ApiFootballRequest(false, false)).toBe(false);
  });
});
