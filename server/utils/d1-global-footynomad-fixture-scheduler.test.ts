import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getGlobalFootyNomadFixtureStateDataset,
  isGlobalFootyNomadFixtureRefreshSlot,
  runD1ScheduledGlobalFootyNomadFixtureStep,
} from "./d1-global-footynomad-fixture-scheduler";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";

const NOW = Date.parse("2026-12-26T20:00:00.000Z");

function d1Statement(
  allResult: Record<string, unknown>[] = [],
  firstResult: Record<string, unknown> | null = null,
) {
  const statement = {
    bind() { return statement; },
    async all() { return { success: true, results: allResult }; },
    async first() { return firstResult; },
    async run() { return { success: true, meta: { changes: 1 } }; },
  };
  return statement as unknown as D1Statement;
}

describe("scheduled GLOBAL FootyNomad seven-day fixture persistence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ["2026-12-26T20:30:00.000Z", true],
    ["2026-12-26T22:30:00.000Z", true],
    ["2026-12-26T21:30:00.000Z", false],
    ["2026-12-26T20:00:00.000Z", false],
    ["2026-12-26T20:45:00.000Z", false],
  ] as const)("runs only at every second UTC half-hour: %s", (timestamp, expected) => {
    expect(isGlobalFootyNomadFixtureRefreshSlot(Date.parse(timestamp))).toBe(expected);
  });

  it("uses a private owner-scoped state key", () => {
    expect(getGlobalFootyNomadFixtureStateDataset("owner-a"))
      .toBe("global_footynomad_fixture_scheduler_v1:owner-a");
    expect(getGlobalFootyNomadFixtureStateDataset("owner-b"))
      .not.toBe(getGlobalFootyNomadFixtureStateDataset("owner-a"));
  });

  it("skips safely when either D1 binding is missing", async () => {
    expect(await runD1ScheduledGlobalFootyNomadFixtureStep({}, Date.parse("2026-12-26T20:30:00.000Z")))
      .toMatchObject({ status: "skipped", reason: "D1_DATABASE_BINDINGS_MISSING" });
  });

  it("refuses to schedule shared fixtures when more than one app owner exists", async () => {
    const db = {
      prepare() {
        return d1Statement([{ id: "owner-a" }, { id: "owner-b" }]);
      },
    } as unknown as D1DatabaseBinding;
    const result = await runD1ScheduledGlobalFootyNomadFixtureStep({
      DB: db,
      ODDS: {} as D1DatabaseBinding,
    }, Date.parse("2026-12-26T20:30:00.000Z"));
    expect(result).toMatchObject({
      status: "skipped",
      reason: "SINGLE_OWNER_SAFETY_GUARD",
      active_owners_seen: 2,
    });
  });

  it("persists upcoming world fixtures to main and mirrors their canonical IDs to ODDS", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));

    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      const day = url.split("/").pop() ?? "";
      const html = day === "2026-12-27"
        ? [
            '<h2 class="section-title">Indonesia 1</h2>',
            '<details class="league-group">',
            '<summary><a href="/league/indonesia-1">Liga 1</a></summary>',
            '<a class="ticket ticket-scheduled" href="/fixture/5555">',
            '<span class="ticket-home">Bali United</span>',
            '<span class="ticket-away">Persebaya Surabaya</span>',
            '<time datetime="2026-12-27T12:00:00Z"></time>',
            "</a></details>",
          ].join("")
        : "";
      return new Response(html, { status: 200 });
    }));

    const preparedSql: string[] = [];
    const mainDb = {
      prepare(sql: string) {
        preparedSql.push(sql);
        if (sql.includes("SELECT id FROM app_users")) {
          return d1Statement([{ id: "owner-a" }]);
        }
        if (sql.includes("SELECT last_id FROM moneyball_import_state")) {
          return d1Statement([], null);
        }
        if (sql.includes("FROM matches INDEXED BY matches_owner_kickoff_idx")) {
          return d1Statement([]);
        }
        return d1Statement();
      },
      async batch(statements: D1Statement[]) {
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    } as unknown as D1DatabaseBinding;
    const oddsSql: string[] = [];
    const oddsDb = {
      prepare(sql: string) {
        oddsSql.push(sql);
        if (sql.includes("SELECT id FROM app_users WHERE id=?")) {
          return d1Statement([], { id: "owner-a" });
        }
        return d1Statement();
      },
      async batch(statements: D1Statement[]) {
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1ScheduledGlobalFootyNomadFixtureStep({
      DB: mainDb,
      ODDS: oddsDb,
    }, Date.parse("2026-12-26T20:30:00.000Z"));

    expect(result, JSON.stringify(result)).toMatchObject({
      status: "complete",
      window_day_start: "2026-12-26",
      window_day_end_exclusive: "2027-01-02",
      pages_requested: 7,
      pages_succeeded: 7,
      pages_failed: 0,
      fixtures_seen: 1,
      fixtures_inserted: 1,
      fixtures_updated: 0,
      fixtures_reused: 0,
      odds_matches_mirrored: 1,
    });
    expect(requests).toHaveLength(7);
    expect(preparedSql.some(sql => sql.startsWith("INSERT INTO matches"))).toBe(true);
    expect(oddsSql.some(sql => sql.startsWith("INSERT INTO matches"))).toBe(true);
    expect(preparedSql.some(sql => sql.includes("global_footynomad_fixture_scheduler_v1:owner-a"))).toBe(false);
  });

  it("does not claim a slot twice after a saved scheduler state", async () => {
    const saved = JSON.stringify({ slot: Math.floor(Date.parse("2026-12-26T20:30:00.000Z") / (2 * 60 * 60 * 1000)), fixtures_inserted: 7 });
    const db = {
      prepare(sql: string) {
        if (sql.includes("SELECT id FROM app_users")) {
          return d1Statement([{ id: "owner-a" }]);
        }
        if (sql.includes("SELECT last_id FROM moneyball_import_state")) {
          return d1Statement([], { last_id: saved });
        }
        return d1Statement();
      },
    } as unknown as D1DatabaseBinding;
    const result = await runD1ScheduledGlobalFootyNomadFixtureStep({
      DB: db,
      ODDS: {} as D1DatabaseBinding,
    }, Date.parse("2026-12-26T20:30:00.000Z"));
    expect(result).toMatchObject({
      status: "skipped",
      reason: "SLOT_ALREADY_PROCESSED",
      fixtures_inserted: 7,
    });
  });
});
