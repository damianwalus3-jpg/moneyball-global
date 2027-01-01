import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "../../server/utils/d1-auth";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "../../server/utils/d1-odds-match-mirror";

type QueryHandler = (query: string, values: (string | number | null)[]) => Promise<Record<string, unknown> | null>;
type RunHandler = (query: string, values: (string | number | null)[]) => Promise<D1Result>;
type BatchHandler = (statements: D1Statement[]) => Promise<D1Result[]>;

class CapturedStatement implements D1Statement {
  readonly values: (string | number | null)[];
  constructor(
    readonly query: string,
    values: (string | number | null)[],
    private readonly onFirst: QueryHandler,
    private readonly onRun: RunHandler,
  ) {
    this.values = values;
  }
  bind(...values: (string | number | null)[]): D1Statement {
    return new CapturedStatement(this.query, values, this.onFirst, this.onRun);
  }
  async first<T>(): Promise<T | null> {
    return await this.onFirst(this.query, this.values) as T | null;
  }
  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    return { results: [], success: true };
  }
  async run(): Promise<D1Result> {
    return this.onRun(this.query, this.values);
  }
}

function makeDb(options: {
  onFirst?: QueryHandler;
  onRun?: RunHandler;
  onBatch?: BatchHandler;
} = {}) {
  const events: string[] = [];
  const captured: CapturedStatement[][] = [];
  const onFirst: QueryHandler = async (query, values) => {
    events.push("first:" + query);
    return options.onFirst ? options.onFirst(query, values) : null;
  };
  const onRun: RunHandler = async (query, values) => {
    events.push("run:" + query);
    return options.onRun ? options.onRun(query, values) : { success: true };
  };
  const batch = vi.fn(async (statements: D1Statement[]) => {
    events.push("batch:" + statements.length);
    captured.push(statements as CapturedStatement[]);
    return options.onBatch
      ? options.onBatch(statements)
      : statements.map(() => ({ success: true }));
  });
  const db = {
    prepare: (query: string) => new CapturedStatement(query, [], onFirst, onRun),
    batch,
  } as unknown as D1DatabaseBinding;
  return { db, events, captured, batch };
}

const owner = {
  id: "owner-1",
  email: "owner@example.test",
  password_hash: "hash-placeholder",
  password_salt: "salt-placeholder",
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  disabled: 0,
};

function match(index: number): D1OddsMirrorMatch {
  return {
    id: "match-" + index,
    owner_id: owner.id,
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
  it("copies the authenticated owner to ODDS before inserting FK-dependent match rows", async () => {
    const mainDb = makeDb({
      onFirst: async (query, values) => {
        expect(query).toContain("FROM app_users");
        expect(values).toEqual([owner.id]);
        return owner;
      },
    });
    let oddsOwnerReads = 0;
    const oddsDb = makeDb({
      onFirst: async (query, values) => {
        expect(query).toContain("FROM app_users");
        expect(values).toEqual([owner.id]);
        oddsOwnerReads += 1;
        return oddsOwnerReads === 1 ? null : { id: owner.id };
      },
    });

    await expect(mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [match(1)], "2026-12-16T17:00:00.000Z"))
      .resolves.toBe(1);

    const ownerInsertEvent = oddsDb.events.findIndex(value => value.startsWith("run:INSERT OR IGNORE INTO app_users"));
    const matchBatchEvent = oddsDb.events.findIndex(value => value === "batch:1");
    expect(ownerInsertEvent).toBeGreaterThanOrEqual(0);
    expect(matchBatchEvent).toBeGreaterThan(ownerInsertEvent);
    const ownerInsert = oddsDb.events[ownerInsertEvent]!;
    expect(ownerInsert).toContain("INSERT OR IGNORE INTO app_users");
    const statement = oddsDb.captured[0]?.[0];
    if (!statement) throw new Error("Expected one ODDS mirror statement.");
    expect(statement.query).toContain("INSERT INTO matches");
    expect(statement.query).toContain("ON CONFLICT(id) DO UPDATE");
    expect(statement.query).toContain("WHERE matches.owner_id=excluded.owner_id");
    expect(statement.values).toEqual([
      "match-1", owner.id, null, "fixture-1", "FootyNomad", "Premier League",
      "England", "men", "Home 1", "Away 1", "2026-12-16T18:00:00.000Z",
      "scheduled", "2026-12-16T17:00:00.000Z", "2026-12-16T17:00:00.000Z",
      "Premier League", "2026-12-16",
    ]);
  });

  it("does not rewrite an owner that is already present in ODDS", async () => {
    const mainDb = makeDb({ onFirst: async () => owner });
    const oddsDb = makeDb({
      onFirst: async () => ({ id: owner.id }),
    });

    await expect(mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [match(1)]))
      .resolves.toBe(1);

    expect(oddsDb.events.some(value => value.startsWith("run:INSERT OR IGNORE INTO app_users"))).toBe(false);
    expect(mainDb.events).toEqual([]);
  });

  it("uses smaller idempotent batches and does not issue writes for an empty scan", async () => {
    const mainDb = makeDb({ onFirst: async () => owner });
    const oddsDb = makeDb({
      onFirst: async () => ({ id: owner.id }),
    });

    await expect(mirrorD1MatchesToOdds(
      mainDb.db,
      oddsDb.db,
      Array.from({ length: 42 }, (_, i) => match(i + 1)),
    )).resolves.toBe(42);
    await expect(mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [])).resolves.toBe(0);

    expect(oddsDb.captured.map(batch => batch.length)).toEqual([20, 20, 2]);
    expect(oddsDb.captured.flat().every(statement =>
      statement.query.includes("ON CONFLICT(id) DO UPDATE"),
    )).toBe(true);
    expect(oddsDb.batch).toHaveBeenCalledTimes(3);
  });

  it("retries an explicit D1 overload only for the idempotent match mirror", async () => {
    const mainDb = makeDb({ onFirst: async () => owner });
    const oddsDb = makeDb({
      onFirst: async () => ({ id: owner.id }),
      onBatch: vi.fn()
        .mockRejectedValueOnce(new Error("D1 DB is overloaded; error 7429"))
        .mockImplementation(async statements => statements.map(() => ({ success: true }))),
    });

    await expect(mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [match(1)]))
      .resolves.toBe(1);
    expect(oddsDb.batch).toHaveBeenCalledTimes(2);
  });

  it("reports the real D1 diagnostic when an ODDS match statement fails", async () => {
    const mainDb = makeDb({ onFirst: async () => owner });
    const oddsDb = makeDb({
      onFirst: async () => ({ id: owner.id }),
      onBatch: async statements => statements.map(() => ({
        success: false,
        error: "FOREIGN KEY constraint failed",
      })),
    });

    const failure = await mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [match(1)])
      .then(() => null, error => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("D1_ODDS_MATCH_MIRROR_FAILED");
    expect((failure as Error).message).toContain("FOREIGN KEY constraint failed");
    expect(oddsDb.batch).toHaveBeenCalledOnce();
  });

  it("fails closed when the owner cannot be found in the main database", async () => {
    const mainDb = makeDb({ onFirst: async () => null });
    const oddsDb = makeDb({ onFirst: async () => null });

    await expect(mirrorD1MatchesToOdds(mainDb.db, oddsDb.db, [match(1)]))
      .rejects.toThrow("OWNER_NOT_FOUND_IN_MAIN");
    expect(oddsDb.batch).not.toHaveBeenCalled();
  });

  it("rejects malformed match rows before D1 writes", async () => {
    const mainDb = makeDb({ onFirst: async () => owner });
    const oddsDb = makeDb({ onFirst: async () => ({ id: owner.id }) });

    await expect(mirrorD1MatchesToOdds(
      mainDb.db,
      oddsDb.db,
      [{ ...match(1), kickoff_date: "not-a-date" }],
    )).rejects.toThrow("invalid=kickoff_date");
    expect(oddsDb.batch).not.toHaveBeenCalled();
  });
});
