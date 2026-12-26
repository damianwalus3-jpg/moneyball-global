import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import {
  GLOBAL_G6_BOOTSTRAP_LOCK_LEASE_MS,
  completeD1GlobalG6BootstrapLock,
  getD1GlobalG6BootstrapLockDataset,
  releaseD1GlobalG6BootstrapLock,
  reserveD1GlobalG6BootstrapLock,
} from "./d1-global-generator-readiness";

type MockStep = {
  first?: Record<string, unknown> | null;
  run?: D1Result;
};

function mockDatabase(steps: MockStep[]) {
  const calls: Array<{ sql: string; bindings: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const current = { sql, bindings: [] as unknown[] };
      calls.push(current);
      const statement: D1Statement = {
        bind(...values: (string | number | null)[]) {
          current.bindings = values;
          return statement;
        },
        async first<T>() {
          const step = steps.shift() ?? {};
          return (step.first ?? null) as T | null;
        },
        async all<T>() {
          return { results: [] as T[], success: true };
        },
        async run() {
          const step = steps.shift() ?? {};
          return step.run ?? { success: true, meta: { changes: 0 } };
        },
      };
      return statement;
    },
    async batch() {
      return [];
    },
  } satisfies D1DatabaseBinding;
  return { db, calls };
}

describe("single-use GLOBAL G6 bootstrap lock", () => {
  const ownerId = "owner-1";
  const requestId = "00000000-0000-4000-8000-202612260001";
  const dataset = getD1GlobalG6BootstrapLockDataset(ownerId);

  it("uses a separate, owner-scoped durable lock key", () => {
    expect(dataset).toBe("global_g6_bootstrap_v1:owner-1");
    expect(getD1GlobalG6BootstrapLockDataset("owner-2")).not.toBe(dataset);
  });

  it("reserves the one-time slot with a unique insert", async () => {
    const { db, calls } = mockDatabase([
      { run: { success: true, meta: { changes: 1 } } },
    ]);
    const reserved = await reserveD1GlobalG6BootstrapLock(
      db, ownerId, requestId, new Date("2026-12-26T12:00:00.000Z"),
    );
    expect(reserved).toBe(true);
    expect(calls[0]?.sql).toContain("INSERT OR IGNORE INTO moneyball_import_state");
    expect(calls[0]?.bindings.slice(0, 2)).toEqual([dataset, requestId]);
  });

  it("rejects a second concurrent request while the first lease is fresh", async () => {
    const { db, calls } = mockDatabase([
      { run: { success: true, meta: { changes: 0 } } },
      { run: { success: true, meta: { changes: 0 } } },
    ]);
    const reserved = await reserveD1GlobalG6BootstrapLock(
      db, ownerId, requestId, new Date("2026-12-26T12:00:00.000Z"),
    );
    expect(reserved).toBe(false);
    expect(calls[1]?.sql).toContain("status='reserved'");
    expect(calls[1]?.sql).toContain("updated_at<?");
  });

  it("reclaims only a failed or stale lease, not a recently reserved one", async () => {
    const { db } = mockDatabase([
      { run: { success: true, meta: { changes: 0 } } },
      { run: { success: true, meta: { changes: 1 } } },
    ]);
    expect(await reserveD1GlobalG6BootstrapLock(
      db, ownerId, requestId, new Date("2026-12-26T12:00:00.000Z"),
    )).toBe(true);
    expect(GLOBAL_G6_BOOTSTRAP_LOCK_LEASE_MS).toBe(15 * 60 * 1000);
  });

  it("permanently marks the single bootstrap slot consumed after the coupon is committed", async () => {
    const { db, calls } = mockDatabase([
      { run: { success: true, meta: { changes: 1 } } },
    ]);
    const completed = await completeD1GlobalG6BootstrapLock(
      db, ownerId, requestId, "coupon-1", new Date("2026-12-26T12:05:00.000Z"),
    );
    expect(completed).toBe(true);
    expect(calls[0]?.sql).toContain("status='complete'");
    expect(calls[0]?.sql).toContain("last_id=?");
    expect(calls[0]?.bindings[0]).toBe(requestId + "|coupon-1");
  });

  it("releases a reservation after an atomic coupon write fails", async () => {
    const { db, calls } = mockDatabase([
      { run: { success: true, meta: { changes: 1 } } },
    ]);
    await releaseD1GlobalG6BootstrapLock(db, ownerId, requestId, new Date("2026-12-26T12:05:00.000Z"));
    expect(calls[0]?.sql).toContain("status='failed'");
    expect(calls[0]?.sql).toContain("last_id=?");
    expect(calls[0]?.bindings).toEqual([
      "2026-12-26T12:05:00.000Z",
      dataset,
      requestId,
    ]);
  });
});
