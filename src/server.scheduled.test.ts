import { describe, expect, it } from "vitest";
import { handleD1ScheduledResults } from "../server/utils/d1-scheduled-results-handler";
import scheduledPlugin from "../server/plugins/d1-results-scheduled";
import type { D1DatabaseBinding, D1Result, D1Statement, D1WorkerEnv } from "../server/utils/d1-auth";

interface RecordedQuery {
  sql: string;
  values: (string | number | null)[];
}

function makeDatabase(calls: RecordedQuery[], startChanges = 1): D1DatabaseBinding {
  return {
    prepare(sql: string): D1Statement {
      const statement = {
        bind(...values: (string | number | null)[]) {
          const bound = {
            async first<T>() {
              calls.push({ sql, values });
              if (sql.includes("SELECT COUNT(*) AS count FROM matches")) {
                return { count: 0 } as T;
              }
              return null;
            },
            async all<T>() {
              calls.push({ sql, values });
              return { results: [] as T[], success: true };
            },
            async run(): Promise<D1Result> {
              calls.push({ sql, values });
              return { success: true, meta: { changes: sql.includes("INSERT INTO moneyball_result_sync_runs") ? startChanges : 1 } } as D1Result;
            },
            batch: async () => [],
          };
          return bound as unknown as D1Statement;
        },
        async first<T>() {
          return null;
        },
        async all<T>() {
          calls.push({ sql, values: [] });
          return { results: [] as T[], success: true };
        },
        async run(): Promise<D1Result> {
          calls.push({ sql, values: [] });
          return { success: true, meta: {} } as D1Result;
        },
      };
      return statement as unknown as D1Statement;
    },
    async batch() {
      return [];
    },
  };
}

describe("Cloudflare scheduled D1 result sync", () => {
  it("persists a running record before starting result synchronization and completes it", async () => {
    const calls: RecordedQuery[] = [];
    const env = { DB: makeDatabase(calls) } as D1WorkerEnv;

    await handleD1ScheduledResults(
      { scheduledTime: Date.parse("2026-12-17T16:30:00.000Z"), cron: "*/30 * * * *" },
      env,
    );

    const startIndex = calls.findIndex((call) => call.sql.includes("INSERT INTO moneyball_result_sync_runs"));
    const countIndex = calls.findIndex((call) => call.sql.includes("FROM matches"));
    const updateIndex = calls.findIndex((call) => call.sql.includes("UPDATE moneyball_result_sync_runs SET completed_at"));
    const cleanupIndex = calls.findIndex((call) => call.sql.includes("DELETE FROM moneyball_result_sync_runs"));

    expect(startIndex).toBe(0);
    expect(countIndex).toBeGreaterThan(startIndex);
    expect(updateIndex).toBeGreaterThan(countIndex);
    expect(cleanupIndex).toBeGreaterThan(updateIndex);
    expect(JSON.parse(String(calls[startIndex]?.values[2]))).toMatchObject({
      phase: "started",
      cron: "*/30 * * * *",
    });
    expect(Number.isFinite(Date.parse(String(calls[startIndex]?.values[3])))).toBe(true);
    expect(calls[updateIndex]?.values[1]).toBe("success");
    expect(Number(calls[updateIndex]?.values[2])).toBe(0);
    expect(JSON.parse(String(calls[updateIndex]?.values[9]))).toMatchObject({
      ok: true,
      reason: "NO_DUE_API_FOOTBALL_MATCHES",
      due_matches: 0,
    });
  });
});


describe("Nitro Cloudflare scheduled hook registration", () => {
  it("starts the recent GLOBAL API-Football G3 odds backfill only after result synchronization finishes", async () => {
    const registrations: Array<{ name: string; handler: (payload: unknown) => Promise<void> }> = [];
    const fakeNitroApp = {
      hooks: {
        hook(name: string, handler: (payload: unknown) => Promise<void>) {
          registrations.push({ name, handler });
          return () => undefined;
        },
      },
    };
    (scheduledPlugin as unknown as (app: unknown) => void)(fakeNitroApp);
    let backgroundTask: Promise<unknown> | null = null;
    const calls: RecordedQuery[] = [];
    const payload = {
      controller: {
        cron: "*/30 * * * *",
        scheduledTime: Date.parse("2026-12-27T18:15:00.000Z"),
      },
      env: { DB: makeDatabase(calls), ODDS: makeDatabase([]) } as D1WorkerEnv,
      context: {
        waitUntil(task: Promise<unknown>) {
          calls.push({ sql: "WAIT_UNTIL_G3_APIFOOTBALL", values: [] });
          backgroundTask = task;
        },
      },
    };
    await registrations[0]!.handler(payload);
    expect(backgroundTask).toBeInstanceOf(Promise);
    const resultSyncCompleteIndex = calls.findIndex(call =>
      call.sql.includes("UPDATE moneyball_result_sync_runs SET completed_at")
    );
    const g3BackgroundIndex = calls.findIndex(call => call.sql === "WAIT_UNTIL_G3_APIFOOTBALL");
    expect(resultSyncCompleteIndex).toBeGreaterThanOrEqual(0);
    expect(g3BackgroundIndex).toBeGreaterThan(resultSyncCompleteIndex);
    await backgroundTask;
  });

  it("still schedules the GLOBAL G3 importer when the result-sync job throws", async () => {
    const registrations: Array<{ name: string; handler: (payload: unknown) => Promise<void> }> = [];
    const fakeNitroApp = {
      hooks: {
        hook(name: string, handler: (payload: unknown) => Promise<void>) {
          registrations.push({ name, handler });
          return () => undefined;
        },
      },
    };
    (scheduledPlugin as unknown as (app: unknown) => void)(fakeNitroApp);
    const calls: RecordedQuery[] = [];
    const baseDb = makeDatabase(calls);
    const failingDb = {
      ...baseDb,
      prepare(sql: string) {
        if (sql.includes("INSERT INTO moneyball_result_sync_runs")) {
          throw new Error("simulated result-sync failure");
        }
        return baseDb.prepare(sql);
      },
    } as D1DatabaseBinding;
    let backgroundTask: Promise<unknown> | null = null;
    const payload = {
      controller: {
        cron: "*/30 * * * *",
        scheduledTime: Date.parse("2026-12-27T18:45:00.000Z"),
      },
      env: {
        DB: failingDb,
        ODDS: makeDatabase([]),
        API_FOOTBALL_KEY: "configured-for-scheduler-test",
      } as D1WorkerEnv,
      context: {
        waitUntil(task: Promise<unknown>) {
          calls.push({ sql: "WAIT_UNTIL_G3_APIFOOTBALL", values: [] });
          backgroundTask = task;
        },
      },
    };

    await expect(registrations[0]!.handler(payload)).rejects.toThrow("simulated result-sync failure");
    expect(backgroundTask).toBeInstanceOf(Promise);
    expect(calls.some(call => call.sql === "WAIT_UNTIL_G3_APIFOOTBALL")).toBe(true);
    await backgroundTask;
  });

  it("registers the D1 results handler on cloudflare:scheduled", () => {
    const registrations: Array<{ name: string; handler: (payload: unknown) => Promise<void> }> = [];
    const fakeNitroApp = {
      hooks: {
        hook(name: string, handler: (payload: unknown) => Promise<void>) {
          registrations.push({ name, handler });
          return () => undefined;
        },
      },
    };

    (scheduledPlugin as unknown as (app: unknown) => void)(fakeNitroApp);

    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.name).toBe("cloudflare:scheduled");
    expect(typeof registrations[0]?.handler).toBe("function");
  });
});


describe("Cloudflare scheduled D1 result-sync lease", () => {
  it("skips a scheduled invocation when another run already owns the shared slot", async () => {
    const calls: RecordedQuery[] = [];
    const env = { DB: makeDatabase(calls, 0) } as D1WorkerEnv;

    await handleD1ScheduledResults(
      { scheduledTime: Date.parse("2026-12-17T16:30:00.000Z"), cron: "*/30 * * * *" },
      env,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).toContain("WHERE NOT EXISTS");
    expect(calls.some((call) => call.sql.includes("SELECT COUNT(*) AS count FROM matches"))).toBe(false);
  });
});
