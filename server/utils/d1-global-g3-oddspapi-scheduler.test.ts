import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement, D1WorkerEnv } from "./d1-auth";
import {
  runD1ScheduledGlobalG3OddsPapiStep,
  selectGlobalG3ScheduledImportAction,
} from "./d1-global-g3-oddspapi-scheduler";

describe("scheduled GLOBAL G3 OddsPapi import progression", () => {
  it.each([
    [{ ok: true, key_configured: true, status: "not_started", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "invalid_state", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "failed", phase: "import" }, "initialize"],
    [{ ok: true, key_configured: true, status: "active", phase: "discover" }, "step"],
    [{ ok: true, key_configured: true, status: "active", phase: "import" }, "step"],
    [{ ok: true, key_configured: true, status: "complete", phase: "complete" }, null],
    [{ ok: true, key_configured: false, status: "key_not_configured", phase: "not_started" }, null],
    [{ ok: false, key_configured: true, status: "failed", phase: "discover" }, null],
  ] as const)("selects only the next bounded action for progress %j", (progress, expected) => {
    expect(selectGlobalG3ScheduledImportAction(progress)).toBe(expected);
  });

  it("does not touch D1 or make provider calls when the API key is absent", async () => {
    const neverPrepare = () => {
      throw new Error("D1 must not be queried when the provider key is absent.");
    };
    const env = {
      DB: { prepare: neverPrepare } as unknown as D1DatabaseBinding,
      ODDS: { prepare: neverPrepare } as unknown as D1DatabaseBinding,
      ODDSPAPI_API_KEY: "",
    } satisfies D1WorkerEnv;
    const result = await runD1ScheduledGlobalG3OddsPapiStep(env);
    expect(result).toEqual({ status: "skipped", reason: "ODDSPAPI_API_KEY_NOT_CONFIGURED" });
  });

  it("fails closed when the owner database has zero or multiple enabled users", async () => {
    const makeDb = (rows: Array<{ id: string }>) => ({
      prepare(_sql: string) {
        const statement = {
          bind() { return statement; },
          async all() { return { results: rows, success: true }; },
        };
        return statement as unknown as D1Statement;
      },
      async batch() { return []; },
    }) as unknown as D1DatabaseBinding;
    const odds = makeDb([]);
    const noOwners = await runD1ScheduledGlobalG3OddsPapiStep({
      DB: makeDb([]),
      ODDS: odds,
      ODDSPAPI_API_KEY: "configured-test-key",
    });
    const multipleOwners = await runD1ScheduledGlobalG3OddsPapiStep({
      DB: makeDb([{ id: "owner-a" }, { id: "owner-b" }]),
      ODDS: odds,
      ODDSPAPI_API_KEY: "configured-test-key",
    });
    expect(noOwners).toMatchObject({ status: "skipped", reason: "NO_ACTIVE_OWNER", active_owners_seen: 0 });
    expect(multipleOwners).toMatchObject({ status: "skipped", reason: "SINGLE_OWNER_SAFETY_GUARD", active_owners_seen: 2 });
  });
});
