import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import {
  D1_MARKET_ODDS_AUDIT_MAX_MATCH_IDS_PER_QUERY,
  readD1MarketOddsAudit,
} from "./d1-market-odds-audit";

function mockDatabase(rows: Record<string, unknown>[][]) {
  const calls: Array<{ sql: string; bindings: unknown[] }> = [];
  let index = 0;
  const db = {
    prepare(sql: string) {
      return {
        bind(...bindings: unknown[]) {
          calls.push({ sql, bindings });
          const current = rows[index++] ?? [];
          return {
            async all() {
              return { results: current, success: true };
            },
          } as unknown as D1Statement;
        },
      } as unknown as D1Statement;
    },
  } as unknown as D1DatabaseBinding;
  return { db, calls };
}

function match(id: string) {
  return {
    id,
    kickoff_at: "2027-01-01T20:00:00.000Z",
    home_team: "Home " + id,
    away_team: "Away " + id,
    competition: "Premier League",
  };
}

function observation(id: string, matchId: string, capturedAt: string) {
  return {
    observation_id: id,
    source_quote_id: "source-" + id,
    match_id: matchId,
    provider: "api-football",
    bookmaker: "Bwin",
    odds: 1.8,
    phase: "prematch",
    suspended: 0,
    mapped_market: "1X2",
    mapped_selection: "HOME",
    price_timestamp: capturedAt,
    provider_polled_at: capturedAt,
    captured_at: capturedAt,
    record_kind: "LIVE_OBSERVATION",
  };
}

describe("D1 EUROPA market odds audit across separate databases", () => {
  it("loads match metadata from operational D1 and observations from the ODDS D1 binding", async () => {
    const operational = mockDatabase([[match("match-1")]]);
    const odds = mockDatabase([[observation("obs-1", "match-1", "2027-01-01T16:00:00.000Z")]]);
    const result = await readD1MarketOddsAudit(
      operational.db, odds.db, "owner-1", "2027-01-01", 3000,
    );

    expect(operational.calls).toHaveLength(1);
    expect(operational.calls[0]?.sql).toContain("FROM matches");
    expect(operational.calls[0]?.sql).not.toContain("provider_odds_observations");
    expect(odds.calls).toHaveLength(1);
    expect(odds.calls[0]?.sql).toContain("FROM provider_odds_observations");
    expect(odds.calls[0]?.sql).not.toContain("JOIN matches");
    expect(odds.calls[0]?.bindings).toEqual(["owner-1", "match-1"]);
    expect(result).toMatchObject([{
      observation_id: "obs-1",
      match_id: "match-1",
      kickoff_at: "2027-01-01T20:00:00.000Z",
      home_team: "Home match-1",
      away_team: "Away match-1",
      competition: "Premier League",
    }]);
  });

  it("returns an empty audit without querying the ODDS database when no fixtures exist", async () => {
    const operational = mockDatabase([[]]);
    const odds = mockDatabase([]);
    const result = await readD1MarketOddsAudit(
      operational.db, odds.db, "owner-1", "2027-01-01", 3000,
    );
    expect(result).toEqual([]);
    expect(operational.calls).toHaveLength(1);
    expect(odds.calls).toHaveLength(0);
  });

  it("chunks fixture IDs within D1's 100-bound-parameter ceiling", async () => {
    const matches = Array.from(
      { length: D1_MARKET_ODDS_AUDIT_MAX_MATCH_IDS_PER_QUERY + 1 },
      (_, index) => match("match-" + index),
    );
    const operational = mockDatabase([matches]);
    const odds = mockDatabase([[], []]);
    const result = await readD1MarketOddsAudit(
      operational.db, odds.db, "owner-1", "2027-01-01", 3000,
    );

    expect(result).toEqual([]);
    expect(odds.calls).toHaveLength(2);
    expect(odds.calls.map(call => call.bindings.length)).toEqual([100, 2]);
    expect(odds.calls.every(call => call.bindings[0] === "owner-1")).toBe(true);
    expect(odds.calls.every(call => call.sql.includes("record_kind='LIVE_OBSERVATION'"))).toBe(true);
  });

  it("sorts observations across chunks and applies the overall result limit", async () => {
    const manyMatches = Array.from({ length: D1_MARKET_ODDS_AUDIT_MAX_MATCH_IDS_PER_QUERY + 1 }, (_, index) =>
      match("match-" + (index + 1)),
    );
    const operational = mockDatabase([manyMatches]);
    const odds = mockDatabase([
      [observation("older", "match-1", "2027-01-01T14:00:00.000Z")],
      [observation("newer", "match-100", "2027-01-01T17:00:00.000Z")],
    ]);
    const result = await readD1MarketOddsAudit(
      operational.db, odds.db, "owner-1", "2027-01-01", 50,
    );
    expect(result.map(row => row.observation_id)).toEqual(["newer", "older"]);
  });
});
