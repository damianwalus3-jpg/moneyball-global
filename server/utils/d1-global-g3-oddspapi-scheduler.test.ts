import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement, D1WorkerEnv } from "./d1-auth";
import {
  getGlobalG3SchedulerStateDataset,
  getNextGlobalG3FreeQuotaResetAt,
  isGlobalG3ImportCronSlot,
  isGlobalG3OddsPapiHistoryCronSlot,
  runD1ScheduledGlobalG3OddsPapiStep,
  shouldDeferGlobalG3UntilQuotaReset,
  shouldDeferGlobalG3ScheduledRetry,
  getGlobalG3ScheduledRetryAt,
  getGlobalG3MarketCatalogueRetryAt,
  saveGlobalG3SchedulerState,
  resolveGlobalG3ScheduledFailureReason,
  isGlobalG3OddsPapiQuotaExhausted,
  selectGlobalG3ScheduledImportAction,
} from "./d1-global-g3-oddspapi-scheduler";

describe("scheduled GLOBAL G3 OddsPapi import progression", () => {
  it.each([
    ["2026-12-25T12:00:00.000Z", true],
    ["2026-12-25T12:30:00.000Z", true],
    ["2026-12-25T12:15:00.000Z", false],
    ["2026-12-25T12:45:00.000Z", false],
  ] as const)("identifies G3 cron slots from scheduledTime %s", (timestamp, expected) => {
    expect(isGlobalG3ImportCronSlot(Date.parse(timestamp))).toBe(expected);
  });

  it.each([
    ["2026-12-25T12:02:00.000Z", true],
    ["2026-12-25T12:07:00.000Z", true],
    ["2026-12-25T12:12:00.000Z", true],
    ["2026-12-25T12:17:00.000Z", true],
    ["2026-12-25T12:22:00.000Z", true],
    ["2026-12-25T12:10:00.000Z", false],
    ["2026-12-25T12:25:00.000Z", false],
    ["2026-12-25T12:00:00.000Z", false],
    ["2026-12-25T12:30:00.000Z", false],
  ] as const)("runs the historical OddsPapi importer on a non-overlapping five-minute slot %s", (timestamp, expected) => {
    expect(isGlobalG3OddsPapiHistoryCronSlot(Date.parse(timestamp))).toBe(expected);
  });

  it("rejects invalid timestamps for the five-minute OddsPapi history slot", () => {
    expect(isGlobalG3OddsPapiHistoryCronSlot(0)).toBe(false);
    expect(isGlobalG3OddsPapiHistoryCronSlot(Number.NaN)).toBe(false);
  });

  it("computes the first UTC monthly quota reset without local-time ambiguity", () => {
    expect(getNextGlobalG3FreeQuotaResetAt(Date.parse("2026-12-25T13:00:00.000Z")))
      .toBe("2027-01-01T00:00:00.000Z");
    expect(getNextGlobalG3FreeQuotaResetAt(Date.parse("2027-01-15T00:00:00.000Z")))
      .toBe("2027-02-01T00:00:00.000Z");
  });

  it("defers repeated G3 attempts only while the recorded free quota reset is still in the future", () => {
    const state = {
      status: "deferred",
      reason: "ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET",
      resume_at: "2027-01-01T00:00:00.000Z",
    };
    expect(shouldDeferGlobalG3UntilQuotaReset(state, Date.parse("2026-12-31T23:59:59.000Z"))).toBe(true);
    expect(shouldDeferGlobalG3UntilQuotaReset(state, Date.parse("2027-01-01T00:00:00.000Z"))).toBe(false);
    expect(shouldDeferGlobalG3UntilQuotaReset({
      ...state,
      reason: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
    }, Date.parse("2026-12-31T00:00:00.000Z"))).toBe(false);
  });

  it("backs off transient historical rate limits using the provider retry delay", () => {
    const now = Date.parse("2026-12-31T12:00:00.000Z");
    expect(getGlobalG3ScheduledRetryAt(
      "ODDSPAPI_HISTORICAL_RATE_LIMITED_RETRY_MS_7000",
      now,
    )).toBe("2026-12-31T12:00:08.000Z");
    expect(getGlobalG3ScheduledRetryAt("ODDSPAPI_HISTORICAL_HTTP_503: unavailable", now))
      .toBe("2026-12-31T12:05:00.000Z");
    expect(getGlobalG3ScheduledRetryAt("ODDSPAPI_PAID_PLAN_NOT_ALLOWED", now)).toBeNull();
    expect(getGlobalG3ScheduledRetryAt("TypeError: fetch failed", now))
      .toBe("2026-12-31T12:05:00.000Z");
  });

  it("retries a stable missing full-time 1X2 catalogue no more than once per day after the new selector has been tried", () => {
    const previousVersionState = {
      status: "blocked",
      reason: "ODDSPAPI_FULL_TIME_1X2_MARKET_UNAVAILABLE",
      updated_at: "2027-01-01T01:00:00.000Z",
    };
    // A block written by the old selector must not suppress the first attempt after deployment.
    expect(getGlobalG3MarketCatalogueRetryAt(
      previousVersionState,
      Date.parse("2027-01-01T01:05:00.000Z"),
    )).toBeNull();

    const state = {
      ...previousVersionState,
      market_catalogue_version: "zero-handicap-fulltime-1x2-v1",
    };
    expect(getGlobalG3MarketCatalogueRetryAt(state, Date.parse("2027-01-02T00:59:59.999Z")))
      .toBe("2027-01-02T01:00:00.000Z");
    expect(getGlobalG3MarketCatalogueRetryAt(state, Date.parse("2027-01-02T01:00:00.000Z")))
      .toBeNull();
    expect(getGlobalG3MarketCatalogueRetryAt({
      ...state,
      market_catalogue_version: "older-selector",
    }, Date.parse("2027-01-01T01:05:00.000Z"))).toBeNull();
    expect(getGlobalG3MarketCatalogueRetryAt({
      ...state,
      reason: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
    }, Date.parse("2027-01-01T01:05:00.000Z"))).toBeNull();
  });

  it("defers transient retries only until their persisted resume time", () => {
    const state = {
      status: "retry_wait",
      reason: "ODDSPAPI_TRANSIENT_PROVIDER_ERROR",
      resume_at: "2026-12-31T12:05:00.000Z",
    };
    expect(shouldDeferGlobalG3ScheduledRetry(state, Date.parse("2026-12-31T12:04:59.999Z"))).toBe(true);
    expect(shouldDeferGlobalG3ScheduledRetry(state, Date.parse("2026-12-31T12:05:00.000Z"))).toBe(false);
    expect(shouldDeferGlobalG3ScheduledRetry({
      ...state,
      reason: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
    }, Date.parse("2026-12-31T12:04:00.000Z"))).toBe(false);
  });

  it("fails closed for missing or invalid scheduled timestamps", () => {
    expect(isGlobalG3ImportCronSlot(0)).toBe(false);
    expect(isGlobalG3ImportCronSlot(Number.NaN)).toBe(false);
  });

  it.each([
    [{ ok: true, key_configured: true, status: "not_started", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "invalid_state", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "failed", phase: "import" }, "initialize"],
    [{ ok: true, key_configured: true, status: "active", phase: "discover" }, "step"],
    [{ ok: true, key_configured: true, status: "active", phase: "import" }, "step"],
    [{ ok: true, key_configured: true, status: "complete", phase: "complete" }, null],
    [{ ok: true, key_configured: false, status: "key_not_configured", phase: "not_started" }, null],
    [{ ok: false, key_configured: true, status: "failed", phase: "discover" }, null],
  ] as const)("selects only the next bounded action for progress %j", (progress, expected) => {
    expect(selectGlobalG3ScheduledImportAction(progress)).toBe(expected);
  });


  it("persists only sanitized scheduler progress under the owner-scoped state key", async () => {
    let sql = "";
    let bindings: (string | number | null)[] = [];
    const db = {
      prepare(query: string) {
        sql = query;
        const statement = {
          bind(...values: (string | number | null)[]) {
            bindings = values;
            return statement;
          },
          async run() {
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
    } as unknown as D1DatabaseBinding;

    const ownerId = "owner-private-test";
    await saveGlobalG3SchedulerState(db, ownerId, {
      status: "blocked",
      phase: "discover",
      reason: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
      targets: 1207,
      quotes_saved: 0,
      historical_odds_requests: 37,
      discovery_windows_queried: 2,
      discovery_windows_total: 5,
      resume_at: "2027-01-01T00:00:00.000Z",
      market_catalogue_version: "zero-handicap-fulltime-1x2-v1",
    });
    expect(getGlobalG3SchedulerStateDataset(ownerId)).toBe("oddspapi_g3_scheduler_v1:owner-private-test");
    expect(sql).toContain("INSERT INTO moneyball_import_state");
    expect(bindings[0]).toBe("oddspapi_g3_scheduler_v1:owner-private-test");
    expect(JSON.parse(String(bindings[1]))).toMatchObject({
      status: "blocked",
      phase: "discover",
      reason: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
      targets: 1207,
      quotes_saved: 0,
      historical_odds_requests: 37,
      discovery_windows_queried: 2,
      discovery_windows_total: 5,
      resume_at: "2027-01-01T00:00:00.000Z",
      market_catalogue_version: "zero-handicap-fulltime-1x2-v1",
    });
    expect(JSON.stringify(bindings)).not.toContain("ODDSPAPI_API_KEY");
    expect(bindings[4]).toBe("blocked");
  });

  it("prefers the redacted importer message over a generic wrapper error code", () => {
    expect(resolveGlobalG3ScheduledFailureReason({
      error: "ODDSPAPI_G3_IMPORT_FAILED",
      message: "ODDSPAPI_ACTIVE_SUBSCRIPTION_OR_SOCCER_ACCESS_UNVERIFIED",
    })).toBe("ODDSPAPI_ACTIVE_SUBSCRIPTION_OR_SOCCER_ACCESS_UNVERIFIED");
    expect(resolveGlobalG3ScheduledFailureReason({
      error: "ODDSPAPI_PAID_PLAN_NOT_ALLOWED",
      message: "secondary detail",
    })).toBe("ODDSPAPI_PAID_PLAN_NOT_ALLOWED");
    expect(resolveGlobalG3ScheduledFailureReason({})).toBe("ODDSPAPI_G3_STEP_FAILED");
    expect(resolveGlobalG3ScheduledFailureReason({
      error: "ODDSPAPI_G3_IMPORT_FAILED",
      message: "x".repeat(200),
    })).toHaveLength(120);
  });

  it("normalizes the provider quota response and defers all recognized quota-exhaustion codes", () => {
    const reason = resolveGlobalG3ScheduledFailureReason({
      error: "ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT",
      message: "ODDSPAPI_HTTP_429:REQUEST_LIMIT_EXCEEDED: Request quota exhausted.",
    });
    expect(reason).toBe("ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT");
    expect(isGlobalG3OddsPapiQuotaExhausted(reason)).toBe(true);
    expect(isGlobalG3OddsPapiQuotaExhausted("REQUEST_LIMIT_EXCEEDED")).toBe(true);
    expect(isGlobalG3OddsPapiQuotaExhausted("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED")).toBe(true);
    expect(isGlobalG3OddsPapiQuotaExhausted("ODDSPAPI_PROVIDER_UNAVAILABLE")).toBe(false);
  });

  it("does not touch D1 or make provider calls when the API key is absent", async () => {
    const neverPrepare = () => {
      throw new Error("D1 must not be queried when the provider key is absent.");
    };
    const env = {
      DB: { prepare: neverPrepare } as unknown as D1DatabaseBinding,
      ODDS: { prepare: neverPrepare } as unknown as D1DatabaseBinding,
      ODDSPAPI_API_KEY: "",
    } satisfies D1WorkerEnv;
    const result = await runD1ScheduledGlobalG3OddsPapiStep(env);
    expect(result).toEqual({ status: "skipped", reason: "ODDSPAPI_API_KEY_NOT_CONFIGURED" });
  });

  it("fails closed when the owner database has zero or multiple enabled users", async () => {
    const makeDb = (rows: Array<{ id: string }>) => ({
      prepare(_sql: string) {
        const statement = {
          bind() { return statement; },
          async all() { return { results: rows, success: true }; },
          async first() { return rows[0] ?? null; },
        };
        return statement as unknown as D1Statement;
      },
      async batch() { return []; },
    }) as unknown as D1DatabaseBinding;
    const odds = makeDb([]);
    const noOwners = await runD1ScheduledGlobalG3OddsPapiStep({
      DB: makeDb([]),
      ODDS: odds,
      ODDSPAPI_API_KEY: "configured-test-key",
    });
    const multipleOwners = await runD1ScheduledGlobalG3OddsPapiStep({
      DB: makeDb([{ id: "owner-a" }, { id: "owner-b" }]),
      ODDS: odds,
      ODDSPAPI_API_KEY: "configured-test-key",
    });
    expect(noOwners).toMatchObject({ status: "skipped", reason: "NO_ACTIVE_OWNER", active_owners_seen: 0 });
    expect(multipleOwners).toMatchObject({ status: "skipped", reason: "SINGLE_OWNER_SAFETY_GUARD", active_owners_seen: 2 });
  });
});
