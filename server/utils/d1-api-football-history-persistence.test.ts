import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import { persistD1ApiFootballHistoryRows } from "./d1-api-football-history-persistence";

function fakeDatabase(existingRows: Record<string, unknown>[] = []) {
  const batches: string[][] = [];
  const binds: unknown[][][] = [];
  const db = {
    prepare: vi.fn((query: string) => {
      let values: unknown[] = [];
      const statement = {
        query,
        bind(...input: unknown[]) { values = input; return this; },
        async first() { return query.includes("SELECT id FROM app_users") ? { id: "owner-1" } : null; },
        async all() {
          if (query.includes("SELECT id,external_id FROM matches")) {
            return { success: true, results: existingRows };
          }
          if (query.includes("SELECT id,owner_id FROM matches")) {
            return { success: true, results: values.map(id => ({ id, owner_id: "owner-1" })) };
          }
          if (query.includes("SELECT match_id FROM match_results")) {
            return { success: true, results: values.slice(1).map(match_id => ({ match_id })) };
          }
          return { success: true, results: [] };
        },
        async run() { return { success: true, meta: { changes: 1 } }; },
        get values() { return values; },
      };
      return statement as unknown as D1Statement;
    }),
    batch: vi.fn(async (statements: D1Statement[]) => {
      batches.push(statements.map(statement => (statement as unknown as { query: string }).query));
      binds.push(statements.map(statement => (statement as unknown as { values: unknown[] }).values));
      return statements.map(() => ({ success: true, meta: { changes: 1 } } as D1Result));
    }),
  } as unknown as D1DatabaseBinding;

  return { db, batches, binds };
}

describe("D1 API-Football history persistence", () => {
  const source = "API-Football-Global-History" as const;
  const rows = () => new Map([
    ["fixture-100", {
      competition: "J1 League",
      country: "Japan",
      home_team: "Tokyo FC",
      away_team: "Osaka FC",
      kickoff_at: "2026-10-10T10:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }],
  ]);

  it("writes archive matches first without a daily scan foreign key, then writes results", async () => {
    const { db, batches, binds } = fakeDatabase();
    const stages: string[] = [];
    const saved = await persistD1ApiFootballHistoryRows(
      db, "owner-1", rows(), source, () => "generated-id", (stage) => stages.push(stage),
    );

    expect(saved).toBe(1);
    expect(stages).toEqual(["MATCHES", "RESULTS"]);
    expect(batches).toHaveLength(2);
    expect(batches[0]?.[0]).toContain("INSERT INTO matches");
    expect(batches[0]?.[0]).toContain("FROM app_users u WHERE u.id=?");
    expect(batches[1]?.[0]).toContain("INSERT INTO match_results");
    expect(batches[1]?.[0]).toContain("FROM matches m WHERE m.id=? AND m.owner_id=?");
    expect(batches[1]?.[0]).toContain("ON CONFLICT(owner_id,match_id) DO UPDATE");
    expect(binds[1]?.[0]?.[10]).toBe("generated-id");
  });

  it("reuses an existing owner-scoped provider fixture and only upserts its result", async () => {
    const { db, batches, binds } = fakeDatabase([{ id: "stored-match-id", external_id: "fixture-100" }]);
    const saved = await persistD1ApiFootballHistoryRows(
      db, "owner-1", rows(), source, () => "new-id",
    );

    expect(saved).toBe(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.[0]).toContain("INSERT INTO match_results");
    expect(binds[0]?.[0]?.[10]).toBe("stored-match-id");
  });

  it("does not issue writes for an empty history set", async () => {
    const { db, batches } = fakeDatabase();
    const saved = await persistD1ApiFootballHistoryRows(db, "owner-1", new Map(), source);
    expect(saved).toBe(0);
    expect(batches).toHaveLength(0);
  });
});
