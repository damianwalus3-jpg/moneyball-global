import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement, D1WorkerEnv } from "./d1-auth";
import {
  getGlobalG3OddsApiIoSchedulerStateDataset,
  runD1ScheduledGlobalG3OddsApiIoStep,
  selectGlobalG3OddsApiIoScheduledImportAction,
} from "./d1-global-g3-oddsapiio-scheduler";

describe("scheduled free Odds-API.io G3 import", () => {
  it.each([
    [{ ok: true, status: "not_started", phase: "not_started" }, "initialize"],
    [{ ok: true, status: "invalid_state", phase: "not_started" }, "initialize"],
    [{ ok: true, status: "active", phase: "import" }, "step"],
    [{ ok: true, status: "progress", phase: "import" }, "step"],
    [{ ok: true, status: "complete", phase: "complete" }, null],
    [{ ok: false, status: "failed", phase: "import" }, null],
    [{ ok: true, status: "unknown", phase: "unknown" }, null],
  ] as const)("selects only the next bounded action from progress %j", (progress, expected) => {
    expect(selectGlobalG3OddsApiIoScheduledImportAction(progress)).toBe(expected);
  });

  it("uses an owner-specific scheduler state key", () => {
    expect(getGlobalG3OddsApiIoSchedulerStateDataset("owner-a"))
      .toBe("global_g3_oddsapiio_scheduler_v1:owner-a");
  });

  it("does not query D1 if either required binding is missing", async () => {
    const env: D1WorkerEnv = { DB: undefined, ODDS: undefined };
    expect(await runD1ScheduledGlobalG3OddsApiIoStep(env))
      .toEqual({ status: "skipped", reason: "D1_BINDING_UNAVAILABLE" });
  });

  it("fails closed when no enabled owner or multiple enabled owners exist", async () => {
    const makeDb = (rows: Array<{ id: string }>) => ({
      prepare(_sql: string) {
        const statement = {
          bind() { return statement; },
          async all() { return { results: rows, success: true }; },
          async first() { return rows[0] ?? null; },
          async run() { return { success: true, meta: { changes: 1 } }; },
        };
        return statement as unknown as D1Statement;
      },
      async batch() { return []; },
    }) as unknown as D1DatabaseBinding;

    const noOwner = await runD1ScheduledGlobalG3OddsApiIoStep({
      DB: makeDb([]),
      ODDS: makeDb([]),
    });
    const multipleOwners = await runD1ScheduledGlobalG3OddsApiIoStep({
      DB: makeDb([{ id: "owner-a" }, { id: "owner-b" }]),
      ODDS: makeDb([]),
    });
    expect(noOwner).toMatchObject({
      status: "skipped",
      reason: "NO_ACTIVE_OWNER",
      active_owners_seen: 0,
    });
    expect(multipleOwners).toMatchObject({
      status: "skipped",
      reason: "SINGLE_OWNER_SAFETY_GUARD",
      active_owners_seen: 2,
    });
  });
});
