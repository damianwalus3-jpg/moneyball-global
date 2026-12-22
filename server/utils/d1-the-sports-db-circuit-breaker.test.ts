import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import {
  D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED,
  D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS,
  D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS,
  D1_THESPORTSDB_RATE_LIMIT_MAX_COOLDOWN_MS,
  nextD1TheSportsDbCooldownMs,
  readD1TheSportsDbCircuitBreaker,
} from "./d1-the-sports-db-circuit-breaker";

function mockDatabase(
  row: { summary: string | null } | null,
  error?: Error,
): D1DatabaseBinding {
  const statement = {
    bind() { return this; },
    async first<T>() {
      if (error) throw error;
      return row as T | null;
    },
  };
  return {
    prepare() { return statement as unknown as D1Statement; },
    async batch() { return []; },
  };
}

describe("durable TheSportsDB rate-limit circuit breaker", () => {
  it("keeps the repeatedly rate-limited shared free key disabled on shared Worker egress", () => {
    expect(D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED).toBe(false);
  });

  const now = new Date("2026-12-22T16:00:00.000Z");

  it("uses a short exponential cooldown with a strict 15-minute ceiling", () => {
    expect(nextD1TheSportsDbCooldownMs(1)).toBe(D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS);
    expect(nextD1TheSportsDbCooldownMs(2)).toBe(2 * D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS);
    expect(nextD1TheSportsDbCooldownMs(3)).toBe(8 * 60 * 1000);
    expect(nextD1TheSportsDbCooldownMs(4)).toBe(D1_THESPORTSDB_RATE_LIMIT_MAX_COOLDOWN_MS);
    expect(nextD1TheSportsDbCooldownMs(99)).toBe(D1_THESPORTSDB_RATE_LIMIT_MAX_COOLDOWN_MS);
    expect(nextD1TheSportsDbCooldownMs(Number.NaN)).toBe(D1_THESPORTSDB_RATE_LIMIT_BASE_COOLDOWN_MS);
  });

  it("returns open when there is no previous completed run", async () => {
    await expect(readD1TheSportsDbCircuitBreaker(mockDatabase(null), now)).resolves.toEqual({
      blocked: false,
      blocked_until: null,
      failure_count: 0,
      source: null,
    });
  });

  it("blocks requests until the durable cooldown timestamp expires", async () => {
    const until = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
    const db = mockDatabase({
      summary: JSON.stringify({
        the_sports_db_cooldown_count: 2,
        the_sports_db_cooldown_until: until,
      }),
    });
    await expect(readD1TheSportsDbCircuitBreaker(db, now)).resolves.toEqual({
      blocked: true,
      blocked_until: until,
      failure_count: 2,
      source: "previous_result_sync",
    });
  });

  it("retains the failure count but releases an expired cooldown", async () => {
    const db = mockDatabase({
      summary: JSON.stringify({
        the_sports_db_cooldown_count: 3,
        the_sports_db_cooldown_until: new Date(now.getTime() - 1).toISOString(),
      }),
    });
    await expect(readD1TheSportsDbCircuitBreaker(db, now)).resolves.toEqual({
      blocked: false,
      blocked_until: null,
      failure_count: 3,
      source: null,
    });
  });

  it("fails closed briefly when the previous summary is malformed", async () => {
    const state = await readD1TheSportsDbCircuitBreaker(
      mockDatabase({ summary: "{malformed" }),
      now,
    );
    expect(state).toEqual({
      blocked: true,
      blocked_until: new Date(now.getTime() + D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS).toISOString(),
      failure_count: 0,
      source: "cooldown_state_unavailable",
    });
  });

  it("fails closed briefly when the D1 read fails", async () => {
    const state = await readD1TheSportsDbCircuitBreaker(
      mockDatabase(null, new Error("D1 unavailable")),
      now,
    );
    expect(state).toMatchObject({
      blocked: true,
      source: "cooldown_state_unavailable",
      failure_count: 0,
    });
    expect(state.blocked_until).toBe(
      new Date(now.getTime() + D1_THESPORTSDB_COOLDOWN_READ_FAIL_CLOSED_MS).toISOString(),
    );
  });
});
