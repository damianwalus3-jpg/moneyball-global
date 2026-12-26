import { describe, expect, it } from "vitest";
import type { D1WorkerEnv } from "./d1-auth";
import {
  getGlobalG3OddsApiIoSchedulerStateDataset,
  runD1ScheduledGlobalG3OddsApiIoStep,
  selectGlobalG3OddsApiIoScheduledImportAction,
} from "./d1-global-g3-oddsapiio-scheduler";

describe("scheduled free Odds-API.io G3 import", () => {
  it.each([
    [{ ok: true, status: "not_started", phase: "not_started" }],
    [{ ok: true, status: "active", phase: "import" }],
    [{ ok: true, status: "complete", phase: "complete" }],
    [{ ok: false, status: "failed", phase: "import" }],
  ] as const)("never schedules an England-only source for non-European GLOBAL targets: %j", (progress) => {
    expect(selectGlobalG3OddsApiIoScheduledImportAction(progress)).toBeNull();
  });

  it("uses an owner-specific scheduler state key", () => {
    expect(getGlobalG3OddsApiIoSchedulerStateDataset("owner-a"))
      .toBe("global_g3_oddsapiio_scheduler_v1:owner-a");
  });

  it("returns a zero-request disabled status without touching D1", async () => {
    const env: D1WorkerEnv = {};
    expect(await runD1ScheduledGlobalG3OddsApiIoStep(env)).toEqual({
      status: "disabled_by_policy",
      reason: "SOURCE_SCOPE_INCOMPATIBLE_EUROPEAN_SAMPLE",
      source_country: "England",
      source_competition: "Premier League",
      global_scope_excludes_europe: true,
      requests: 0,
      d1_writes: 0,
    });
  });
});
