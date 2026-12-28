import { afterEach, describe, expect, it, vi } from "vitest";
import { importD1PropLineOdds } from "./d1-propline-import";
import type { D1DatabaseBinding } from "./d1-auth";

describe("PropLine live catalog discovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not spend a request for an empty target list unless catalog discovery is explicitly requested", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await importD1PropLineOdds(
      "test-key",
      [],
      {} as D1DatabaseBinding,
    );

    expect(result.status).toBe("no_quotes");
    expect(result.requests).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses exactly one /sports request to discover the real live soccer catalogue without fetching odds", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.prop-line.com/v1/sports");
      expect(new Headers(init?.headers).get("X-API-Key")).toBe("test-key");
      return new Response(JSON.stringify([
        { key: "soccer_brazil_serie_a", title: "Brazil Serie A", active: true },
        { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX", active: true },
        { key: "soccer_egypt_premier_league", title: "Egypt Premier League", active: true },
        { key: "soccer_england_premier_league", title: "England Premier League", active: true },
        { key: "soccer_japan_j1", title: "Japan J1 League", active: false },
        { key: "basketball_nba", title: "NBA", active: true },
      ]), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await importD1PropLineOdds(
      "test-key",
      [],
      {} as D1DatabaseBinding,
      true,
    );

    expect(result.status).toBe("no_supported_scope");
    expect(result.requests).toBe(1);
    expect(result.quotes_saved).toBe(0);
    expect(result.available_soccer_sport_catalog).toEqual([
      { key: "soccer_brazil_serie_a", title: "Brazil Serie A" },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League" },
      { key: "soccer_england_premier_league", title: "England Premier League" },
      { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("writes a write-once source-timestamped GLOBAL G3 snapshot beside the refreshable live quote cache", async () => {
    const kickoff = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const seenAt = new Date(Date.now() - 60 * 1000).toISOString();
    const event = {
      id: "propline-event-archive-1",
      sport_key: "soccer_mls",
      home_team: "Inter Miami CF",
      away_team: "Orlando City SC",
      commence_time: kickoff,
      live: false,
      bookmakers: [{
        key: "pinnacle",
        title: "Pinnacle",
        markets: [{
          key: "h2h",
          last_update: seenAt,
          suspended_at: null,
          outcomes: [
            { name: "Inter Miami", side: "home", price: -150, last_seen_at: seenAt, last_change_at: seenAt },
            { name: "Orlando City", side: "away", price: 250, last_seen_at: seenAt, last_change_at: seenAt },
            { name: "Draw", side: "draw", price: 300, last_seen_at: seenAt, last_change_at: seenAt },
          ],
        }],
      }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://api.prop-line.com/v1/sports") {
        return new Response(JSON.stringify([{ key: "soccer_mls", title: "MLS", active: true }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      expect(url).toBe("https://api.prop-line.com/v1/sports/soccer_mls/odds?markets=h2h,double_chance,totals,both_teams_to_score&max_age=1800");
      return new Response(JSON.stringify([event]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const written: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return { sql, values };
          },
        };
      },
      async batch(statements: Array<{ sql: string; values: unknown[] }>) {
        written.push(...statements);
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    } as unknown as D1DatabaseBinding;
    const target = {
      id: "global-match-1",
      owner_id: "owner-1",
      country: "United States",
      competition: "MLS",
      home_team: "Inter Miami",
      away_team: "Orlando City",
      kickoff_at: kickoff,
      status: "scheduled",
    };

    const result = await importD1PropLineOdds("test-key", [target], db);

    expect(result.status).toBe("imported");
    expect(result.quotes_saved).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const cached = written.filter(row => row.sql.includes("INSERT INTO provider_odds"));
    const snapshots = written.filter(row => row.sql.includes("global_prematch_quote_snapshots_v2"));
    expect(cached).toHaveLength(3);
    expect(snapshots).toHaveLength(3);
    expect(snapshots.every(row => row.sql.includes("INSERT OR IGNORE"))).toBe(true);
    expect(snapshots.every(row => !row.sql.includes("DO UPDATE"))).toBe(true);
    expect(new Set(snapshots.map(row => row.values[0])).size).toBe(3);
    expect(snapshots.every(row => row.values[1] === "owner-1")).toBe(true);
    expect(snapshots.every(row => row.values[2] === "global-match-1")).toBe(true);
    expect(snapshots.every(row => row.values[3] === "PropLine")).toBe(true);
    expect(snapshots.every(row => row.values[9] === seenAt)).toBe(true);
    expect(snapshots.every(row => row.values[13] === "1X2")).toBe(true);
    expect(snapshots.map(row => row.values[14]).sort()).toEqual(["1", "2", "X"]);
    expect(String(snapshots[0]?.values[12])).toContain("FIRST_CONFIRMED_PREMATCH_SNAPSHOT");
    expect(String(snapshots[0]?.values[12])).toContain('"fixture_scope":"global"');
    expect(String(snapshots[0]?.values[12])).toContain('"evidence_window":"last_6h_before_kickoff"');
    expect(snapshots.every(row => row.values[15] === "FINAL_6H_PREMATCH")).toBe(true);
  });

  it("does not reserve the immutable G3 key for an early quote outside the final six-hour window", async () => {
    const kickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const seenAt = new Date(Date.now() - 60 * 1000).toISOString();
    const event = {
      id: "propline-event-too-early",
      sport_key: "soccer_mls",
      home_team: "Inter Miami CF",
      away_team: "Orlando City SC",
      commence_time: kickoff,
      live: false,
      bookmakers: [{
        key: "pinnacle",
        title: "Pinnacle",
        markets: [{
          key: "h2h",
          last_update: seenAt,
          suspended_at: null,
          outcomes: [
            { name: "Inter Miami", side: "home", price: -150, last_seen_at: seenAt, last_change_at: seenAt },
            { name: "Orlando City", side: "away", price: 250, last_seen_at: seenAt, last_change_at: seenAt },
            { name: "Draw", side: "draw", price: 300, last_seen_at: seenAt, last_change_at: seenAt },
          ],
        }],
      }],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://api.prop-line.com/v1/sports") {
        return new Response(JSON.stringify([{ key: "soccer_mls", title: "MLS", active: true }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([event]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const written: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return { bind(...values: unknown[]) { return { sql, values }; } };
      },
      async batch(statements: Array<{ sql: string; values: unknown[] }>) {
        written.push(...statements);
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    } as unknown as D1DatabaseBinding;
    const target = {
      id: "global-match-early",
      owner_id: "owner-1",
      country: "United States",
      competition: "MLS",
      home_team: "Inter Miami",
      away_team: "Orlando City",
      kickoff_at: kickoff,
      status: "scheduled",
    };
    const result = await importD1PropLineOdds("test-key", [target], db);
    expect(result.quotes_saved).toBe(3);
    expect(written.filter(row => row.sql.includes("INSERT INTO provider_odds"))).toHaveLength(3);
    expect(written.filter(row => row.sql.includes("global_prematch_quote_snapshots_v2"))).toHaveLength(0);
  });
});
