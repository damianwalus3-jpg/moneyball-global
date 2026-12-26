import { describe, expect, it } from "vitest";
import { getFiveDollarSchedulerStateDataset, runD1ScheduledGlobalG3FiveDollarStep, saveFiveDollarSchedulerDiagnostic, selectFiveDollarScheduledImportAction } from "./d1-global-g3-fivedollar-scheduler";

describe("scheduled GLOBAL G3 FiveDollar import", () => {
  it.each([
    [{ ok: true, key_configured: true, status: "not_started", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "invalid_state", phase: "not_started" }, "initialize"],
    [{ ok: true, key_configured: true, status: "active", phase: "discover" }, "step"],
    [{ ok: true, key_configured: true, status: "active", phase: "import" }, "step"],
    [{ ok: true, key_configured: true, status: "complete", phase: "complete" }, null],
    [{ ok: true, key_configured: false, status: "not_started", phase: "not_started" }, null],
    [{ ok: false, key_configured: true, status: "failed", phase: "discover" }, null],
    [{ ok: true, key_configured: true, status: "failed", phase: "import" }, null],
    [{ ok: true, key_configured: true, status: "unknown", phase: "unknown" }, null],
  ] as const)("selects only the safe next persisted action for progress %j", (progress, expected) => {
    expect(selectFiveDollarScheduledImportAction(progress)).toBe(expected);
  });

  it("never invokes the Egypt Community provider after Egypt is excluded from GLOBAL", async () => {
    const env = {
      get DB() { throw new Error("D1 must not be accessed for the disabled country source"); },
      get ODDS() { throw new Error("ODDS must not be accessed for the disabled country source"); },
      get FIVEDOLLARFOOTBALL_API_KEY() { throw new Error("Provider key must not be read"); },
    } as never;
    await expect(runD1ScheduledGlobalG3FiveDollarStep(env)).resolves.toEqual({
      status: "disabled",
      reason: "GLOBAL_COUNTRY_EXCLUDED_BY_POLICY",
      country: "Egypt",
    });
  });

  it("does not start an unconfigured importer or restart a completed one", () => {
    expect(selectFiveDollarScheduledImportAction({
      ok: true,
      key_configured: false,
      status: "not_started",
      phase: "not_started",
    })).toBeNull();
    expect(selectFiveDollarScheduledImportAction({
      ok: true,
      key_configured: true,
      status: "complete",
      phase: "complete",
    })).toBeNull();
  });

  it("persists only sanitized aggregate progress and a stable owner-scoped diagnostic key", async () => {
    let sql = "";
    let bindings: Array<string | number | null> = [];
    const db = {
      prepare(query: string) {
        sql = query;
        const statement = {
          bind(...values: Array<string | number | null>) {
            bindings = values;
            return statement;
          },
          async run() {
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
    } as never;

    await saveFiveDollarSchedulerDiagnostic(db, "owner-private", {
      status: "blocked",
      action: "initialize",
      phase: "not_started",
      reason: "FIVEDOLLAR_EGYPT_COUNTRY_PACK_NOT_AVAILABLE",
      targets: 102,
      pages_queried: 0,
      quotes_saved: 0,
    });

    expect(getFiveDollarSchedulerStateDataset("owner-private"))
      .toBe("fivedollar_community_g3_scheduler_v1:owner-private");
    expect(sql).toContain("INSERT INTO moneyball_import_state");
    expect(bindings[0]).toBe("fivedollar_community_g3_scheduler_v1:owner-private");
    const persisted = JSON.parse(String(bindings[1]));
    expect(persisted).toMatchObject({
      status: "blocked",
      action: "initialize",
      phase: "not_started",
      reason: "FIVEDOLLAR_EGYPT_COUNTRY_PACK_NOT_AVAILABLE",
      targets: 102,
      quotes_saved: 0,
    });
    expect(String(bindings[1])).not.toContain("owner-private");
    expect(JSON.stringify(bindings)).not.toContain("apiKey");
    expect(JSON.stringify(bindings)).not.toContain("Bearer");
    expect(bindings[4]).toBe("blocked");
  });

  it("drops non-code error text from scheduler diagnostics", async () => {
    let bindings: Array<string | number | null> = [];
    const db = {
      prepare(_query: string) {
        const statement = {
          bind(...values: Array<string | number | null>) {
            bindings = values;
            return statement;
          },
          async run() {
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
    } as never;
    await saveFiveDollarSchedulerDiagnostic(db, "owner-a", {
      status: "blocked",
      reason: "A private provider response with a token",
    });
    const persisted = JSON.parse(String(bindings[1]));
    expect(persisted.reason).toBeUndefined();
    expect(JSON.stringify(persisted)).not.toContain("token");
  });
});
