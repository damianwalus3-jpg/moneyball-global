import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";

describe("paced D1 write batches", () => {
  it("sends a large statement list in bounded batches", async () => {
    const db = {
      batch: vi.fn(async (statements: D1Statement[]) =>
        statements.map(() => ({ success: true })),
      ),
    } as unknown as D1DatabaseBinding;
    const statements = Array.from({ length: 5 }, () => ({}) as D1Statement);

    await runD1StatementBatches(db, statements, { batchSize: 2, pauseMs: 0 });

    expect(db.batch).toHaveBeenCalledTimes(3);
    expect(vi.mocked(db.batch).mock.calls.map(([batch]) => batch.length)).toEqual([2, 2, 1]);
  });

  it("does nothing when there are no writes", async () => {
    const db = { batch: vi.fn() } as unknown as D1DatabaseBinding;

    await runD1StatementBatches(db, []);

    expect(db.batch).not.toHaveBeenCalled();
  });

  it("fails closed when D1 reports a partial or failed batch", async () => {
    const db = {
      batch: vi.fn(async () => [{ success: true }, { success: false }]),
    } as unknown as D1DatabaseBinding;
    const statements = Array.from({ length: 2 }, () => ({}) as D1Statement);

    await expect(runD1StatementBatches(db, statements, { batchSize: 2, pauseMs: 0 }))
      .rejects.toThrow("D1_BATCH_FAILED");
  });

  it("does not hide an underlying D1 overload error", async () => {
    const db = {
      batch: vi.fn(async () => {
        throw new Error("D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window");
      }),
    } as unknown as D1DatabaseBinding;

    await expect(runD1StatementBatches(db, [{} as D1Statement], { pauseMs: 0 }))
      .rejects.toThrow("Too many resources consumed within a 10 second window");
  });
});
