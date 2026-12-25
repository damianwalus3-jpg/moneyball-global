import { describe, expect, it } from "vitest";
import { selectFiveDollarScheduledImportAction } from "./d1-global-g3-fivedollar-scheduler";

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
});
