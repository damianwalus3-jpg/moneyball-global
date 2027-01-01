import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import { persistD1ApiFootballHistoryRows } from "./d1-api-football-history-persistence";

function fakeDatabase(options: {
  existingRows?: Record<string, unknown>[];
  foreignKeyMatchTeams?: string[];
  foreignKeyResultMatchIds?: string[];
} = {}) {
  const batches: string[][] = [];
  const binds: unknown[][][] = [];
  const persistedMatches = new Map<string, string>(
    (options.existingRows ?? []).map(row => [String(row["id"]), "owner-1"]),
  );
  const persistedResults = new Set<string>();
  const fkMatchTeams = new Set(options.foreignKeyMatchTeams ?? []);
  const fkResultMatchIds = new Set(options.foreignKeyResultMatchIds ?? []);
  const db = {
    prepare: vi.fn((query: string) => {
      let values: unknown[] = [];
      const statement = {
        query,
        bind(...input: unknown[]) { values = input; return this; },
        async first() {
          return query.includes("SELECT id FROM app_users") ? { id: "owner-1" } : null;
        },
        async all() {
          if (query.includes("SELECT id,external_id FROM matches")) {
            const requested = new Set(values.slice(2).map(String));
            return {
              success: true,
              results: (options.existingRows ?? []).filter(row => requested.has(String(row["external_id"]))),
            };
          }
          if (query.includes("SELECT id,owner_id FROM matches")) {
            return {
              success: true,
              results: values.flatMap(id => persistedMatches.has(String(id))
                ? [{ id: String(id), owner_id: persistedMatches.get(String(id)) }]
                : []),
            };
          }
          if (query.includes("SELECT match_id FROM match_results")) {
            return {
              success: true,
              results: values.slice(1).flatMap(match_id => persistedResults.has(String(match_id))
                ? [{ match_id: String(match_id) }]
                : []),
            };
          }
          return { success: true, results: [] };
        },
        async run() { return { success: true, meta: { changes: 1 } }; },
        get values() { return values; },
      };
      return statement as unknown as D1Statement;
    }),
    batch: vi.fn(async (statements: D1Statement[]) => {
      const statementsWithValues = statements.map(statement => statement as unknown as { query: string; values: unknown[] });
      batches.push(statementsWithValues.map(statement => statement.query));
      binds.push(statementsWithValues.map(statement => statement.values));
      const failedMatch = statementsWithValues.find(statement =>
        statement.query.includes("INSERT INTO matches") && fkMatchTeams.has(String(statement.values[6])),
      );
      const failedResult = statementsWithValues.find(statement =>
        statement.query.includes("INSERT INTO match_results") && fkResultMatchIds.has(String(statement.values[10])),
      );
      if (failedMatch || failedResult) throw new Error("D1_ERROR: batch transaction failed", { cause: new Error("FOREIGN KEY constraint failed") });

      for (const statement of statementsWithValues) {
        if (statement.query.includes("INSERT INTO matches")) {
          persistedMatches.set(String(statement.values[0]), "owner-1");
        } else if (statement.query.includes("INSERT INTO match_results")) {
          persistedResults.add(String(statement.values[10]));
        }
      }
      return statements.map(() => ({ success: true, meta: { changes: 1 } } as D1Result));
    }),
  } as unknown as D1DatabaseBinding;

  return { db, batches, binds, persistedMatches, persistedResults };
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

    expect(saved.results_saved).toBe(1);
    expect(saved.fixtures_skipped).toBe(0);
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
    const { db, batches, binds } = fakeDatabase({
      existingRows: [{ id: "stored-match-id", external_id: "fixture-100" }],
    });
    const saved = await persistD1ApiFootballHistoryRows(
      db, "owner-1", rows(), source, () => "new-id",
    );

    expect(saved.results_saved).toBe(1);
    expect(saved.fixtures_skipped).toBe(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.[0]).toContain("INSERT INTO match_results");
    expect(binds[0]?.[0]?.[10]).toBe("stored-match-id");
  });

  it("looks up only requested provider fixture IDs instead of scanning the entire owner history", async () => {
    const { db } = fakeDatabase({
      existingRows: [
        { id: "stored-match-id", external_id: "fixture-100" },
        { id: "unrelated-match-id", external_id: "fixture-unrelated" },
      ],
    });
    const saved = await persistD1ApiFootballHistoryRows(
      db,
      "owner-1",
      rows(),
      source,
      () => "new-id",
    );

    expect(saved.results_saved).toBe(1);
    const lookupCalls = (db.prepare as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map(call => String(call[0]))
      .filter(query => query.includes("SELECT id,external_id FROM matches"));
    expect(lookupCalls).toHaveLength(1);
    expect(lookupCalls[0]).toContain("external_id IN (?)");
  });

  it("does not issue writes for an empty history set", async () => {
    const { db, batches } = fakeDatabase();
    const saved = await persistD1ApiFootballHistoryRows(db, "owner-1", new Map(), source);
    expect(saved.results_saved).toBe(0);
    expect(saved.fixtures_skipped).toBe(0);
    expect(batches).toHaveLength(0);
  });

  it("skips only bad FK fixtures and persists every independent valid history row", async () => {
    const { db, persistedResults } = fakeDatabase({
      foreignKeyMatchTeams: ["Bad Match Team"],
      foreignKeyResultMatchIds: ["generated-3"],
    });
    const fixtures = new Map([
      ["fixture-good-1", { competition: "J1 League", country: "Japan", home_team: "Good One", away_team: "Away One", kickoff_at: "2026-10-10T10:00:00.000Z", home_score: 2, away_score: 1 }],
      ["fixture-bad-match", { competition: "J1 League", country: "Japan", home_team: "Bad Match Team", away_team: "Away Bad", kickoff_at: "2026-10-11T10:00:00.000Z", home_score: 1, away_score: 0 }],
      ["fixture-bad-result", { competition: "J1 League", country: "Japan", home_team: "Good Three", away_team: "Away Three", kickoff_at: "2026-10-12T10:00:00.000Z", home_score: 0, away_score: 0 }],
      ["fixture-good-2", { competition: "J1 League", country: "Japan", home_team: "Good Two", away_team: "Away Two", kickoff_at: "2026-10-13T10:00:00.000Z", home_score: 3, away_score: 1 }],
    ] as const);
    let nextId = 0;
    const saved = await persistD1ApiFootballHistoryRows(
      db, "owner-1", fixtures, source, () => "generated-" + (++nextId),
    );

    expect(saved.fixtures_requested).toBe(4);
    expect(saved.results_saved).toBe(2);
    expect(saved.fixtures_skipped).toBe(2);
    expect(persistedResults).toEqual(new Set(["generated-1", "generated-4"]));
    expect(saved.persistence_warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ external_fixture_id: "fixture-bad-match", stage: "MATCHES", code: "FOREIGN_KEY_CONSTRAINT" }),
      expect.objectContaining({ external_fixture_id: "fixture-bad-result", stage: "RESULTS", code: "FOREIGN_KEY_CONSTRAINT" }),
    ]));
  });
});
