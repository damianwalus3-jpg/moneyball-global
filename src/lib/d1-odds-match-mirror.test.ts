import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "../../server/utils/d1-auth";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "../../server/utils/d1-odds-match-mirror";

class CapturedStatement implements D1Statement {
  readonly values: (string | number | null)[];
  constructor(readonly query: string, values: (string | number | null)[]) {
    this.values = values;
  }
  bind(...values: (string | number | null)[]): D1Statement {
    return new CapturedStatement(this.query, values);
  }
  async first<T>(): Promise<T | null> { return null; }
  async all<T>(): Promise<{ results: T[]; success: boolean }> { return { results: [], success: true }; }
  async run(): Promise<D1Result> { return { success: true }; }
}

function match(index: number): D1OddsMirrorMatch {
  return {
    id: "match-" + index,
    owner_id: "owner-1",
    external_id: "fixture-" + index,
    source: "FootyNomad",
    competition: "Premier League",
    country: "England",
    gender: "men",
    home_team: "Home " + index,
    away_team: "Away " + index,
    kickoff_at: "2026-12-16T18:00:00.000Z",
    kickoff_date: "2026-12-16",
    status: "scheduled",
  };
}

describe("D1 odds shard match mirroring", () => {
  it("writes each fresh main-database fixture to ODDS before provider_odds inserts", async () => {
    const captured: CapturedStatement[][] = [];
    const oddsDb = {
      prepare: (query: string) => new CapturedStatement(query, []),
      batch: vi.fn(async (statements: D1Statement[]) => {
        captured.push(statements as CapturedStatement[]);
        return statements.map(() => ({ success: true }));
      }),
    } as unknown as D1DatabaseBinding;

    await expect(mirrorD1MatchesToOdds(oddsDb, [match(1)], "2026-12-16T17:00:00.000Z"))
      .resolves.toBe(1);

    expect(oddsDb.batch).toHaveBeenCalledOnce();
    const statement = captured[0]?.[0];
    if (!statement) throw new Error("Expected one ODDS mirror statement.");
    expect(statement.query).toContain("INSERT INTO matches");
    expect(statement.query).toContain("ON CONFLICT(id) DO UPDATE");
    expect(statement.query).toContain("WHERE matches.owner_id=excluded.owner_id");
    expect(statement.values).toEqual([
      "match-1", "owner-1", null, "fixture-1", "FootyNomad", "Premier League",
      "England", "men", "Home 1", "Away 1", "2026-12-16T18:00:00.000Z",
      "scheduled", "2026-12-16T17:00:00.000Z", "2026-12-16T17:00:00.000Z",
      "Premier League", "2026-12-16",
    ]);
  });

  it("uses bounded idempotent batches and does not issue writes for an empty scan", async () => {
    const captured: CapturedStatement[][] = [];
    const oddsDb = {
      prepare: (query: string) => new CapturedStatement(query, []),
      batch: vi.fn(async (statements: D1Statement[]) => {
        captured.push(statements as CapturedStatement[]);
        return statements.map(() => ({ success: true }));
      }),
    } as unknown as D1DatabaseBinding;

    await expect(mirrorD1MatchesToOdds(oddsDb, Array.from({ length: 42 }, (_, i) => match(i + 1))))
      .resolves.toBe(42);
    await expect(mirrorD1MatchesToOdds(oddsDb, [])).resolves.toBe(0);

    expect(captured.map((batch) => batch.length)).toEqual([40, 2]);
    expect(captured.flat().every((statement) => statement.query.includes("ON CONFLICT(id) DO UPDATE"))).toBe(true);
    expect(oddsDb.batch).toHaveBeenCalledTimes(2);
  });

  it("fails closed when the ODDS shard rejects any mirror write", async () => {
    const oddsDb = {
      prepare: (query: string) => new CapturedStatement(query, []),
      batch: vi.fn(async (statements: D1Statement[]) => [
        ...statements.slice(0, -1).map(() => ({ success: true })),
        { success: false },
      ]),
    } as unknown as D1DatabaseBinding;

    await expect(mirrorD1MatchesToOdds(oddsDb, [match(1), match(2)]))
      .rejects.toThrow("Nie udało się zsynchronizować meczów");
  });
});
