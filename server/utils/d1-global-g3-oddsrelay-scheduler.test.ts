import { describe, expect, it } from "vitest";
import {
  isGlobalG3OddsRelayCronSlot,
  saveOddsRelayG3SchedulerTelemetry,
  summarizeOddsRelayG3SchedulerTelemetry,
} from "./d1-global-g3-oddsrelay-scheduler";

describe("GLOBAL OddsRelay scheduled import slots", () => {
  it.each([
    ["2026-12-29T17:00:00.000Z", true],
    ["2026-12-29T17:15:00.000Z", true],
    ["2026-12-29T17:30:00.000Z", true],
    ["2026-12-29T17:45:00.000Z", true],
    ["2026-12-29T17:05:00.000Z", false],
    ["2026-12-29T17:10:00.000Z", false],
    ["2026-12-29T17:20:00.000Z", false],
    ["2026-12-29T17:55:00.000Z", false],
  ] as const)("accepts %s => %s", (timestamp, expected) => {
    expect(isGlobalG3OddsRelayCronSlot(Date.parse(timestamp))).toBe(expected);
  });

  it("fails closed for missing or invalid timestamps", () => {
    expect(isGlobalG3OddsRelayCronSlot(0)).toBe(false);
    expect(isGlobalG3OddsRelayCronSlot(Number.NaN)).toBe(false);
    expect(isGlobalG3OddsRelayCronSlot(Number.POSITIVE_INFINITY)).toBe(false);
  });
});


describe("GLOBAL OddsRelay cron telemetry", () => {
  it("persists only sanitized aggregate progress and exposes a safe health summary", async () => {
    const statements: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              async run() {
                statements.push({ sql, values });
                return { success: true };
              },
            };
          },
        };
      },
    };

    await saveOddsRelayG3SchedulerTelemetry(db as never, "owner-1", {
      status: "progress",
      phase: "import",
      reason: "QUOTE_RATE_LIMITED_RETRY_NEXT_STEP",
      scheduled_at: "2026-12-29T22:30:00.000Z",
      jobs_total: 38,
      jobs_completed: 7,
      global_fallback_jobs_total: 38,
      global_fallback_jobs_completed: 7,
      targets_total: 525,
      targets_with_sport_keys: 209,
      global_fallback_targets_mapped: 209,
      quotes_saved_total: 1752,
      complete_bookmaker_triplets: 292,
      tokens_spent: 3750,
      tokens_remaining: 46250,
    });

    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain("INSERT INTO moneyball_import_state");
    expect(statements[0]?.sql).toContain("ON CONFLICT(dataset) DO UPDATE");
    const payload = JSON.parse(String(statements[0]?.values[1])) as Record<string, unknown>;
    expect(payload).toMatchObject({
      status: "PROGRESS",
      phase: "IMPORT",
      reason: "QUOTE_RATE_LIMITED_RETRY_NEXT_STEP",
      scheduled_at: "2026-12-29T22:30:00.000Z",
      jobs_total: 38,
      jobs_completed: 7,
      tokens_remaining: 46250,
    });
    expect(JSON.stringify(payload)).not.toContain("owner-1");

    const summary = summarizeOddsRelayG3SchedulerTelemetry({
      last_id: JSON.stringify(payload),
      updated_at: "2026-12-29T22:31:00.000Z",
    });
    expect(summary).toMatchObject({
      status: "progress",
      phase: "import",
      reason: "QUOTE_RATE_LIMITED_RETRY_NEXT_STEP",
      jobs_total: 38,
      jobs_completed: 7,
      tokens_spent: 3750,
      tokens_remaining: 46250,
    });
  });

  it("redacts unstructured scheduler error text and handles missing telemetry", async () => {
    const statements: Array<{ values: unknown[] }> = [];
    const db = {
      prepare() {
        return {
          bind(...values: unknown[]) {
            return {
              async run() {
                statements.push({ values });
                return { success: true };
              },
            };
          },
        };
      },
    };
    await saveOddsRelayG3SchedulerTelemetry(db as never, "owner-2", {
      status: "failed",
      reason: "provider key=secret-token or raw error text",
    });
    const payload = JSON.parse(String(statements[0]?.values[1])) as Record<string, unknown>;
    expect(payload["reason"]).toBe("ODDSRELAY_SCHEDULED_STEP_FAILED");
    expect(summarizeOddsRelayG3SchedulerTelemetry(null)).toEqual({
      status: "not_recorded",
      last_run_at: null,
    });
  });
});
