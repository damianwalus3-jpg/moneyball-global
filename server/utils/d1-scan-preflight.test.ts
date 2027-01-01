import { describe, expect, it, vi } from "vitest";
import { probeD1ScanShard } from "./d1-scan-preflight";

describe("D1 scan read-only preflight", () => {
  it("reports a missing shard binding without issuing a query", async () => {
    await expect(probeD1ScanShard(undefined)).resolves.toEqual({
      binding_present: false,
      query_ok: false,
      error_code: "D1_BINDING_MISSING",
    });
  });

  it("uses only a read-only SELECT when the shard is available", async () => {
    const first = vi.fn().mockResolvedValue({ ready: 1 });
    const prepare = vi.fn().mockReturnValue({ first });
    const database = { prepare } as unknown as Parameters<typeof probeD1ScanShard>[0];

    await expect(probeD1ScanShard(database)).resolves.toEqual({
      binding_present: true,
      query_ok: true,
    });
    expect(prepare).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledWith("SELECT 1 AS ready");
    expect(first).toHaveBeenCalledOnce();
  });

  it("returns a safe diagnostic when D1 rejects the read", async () => {
    const first = vi.fn().mockRejectedValue(new Error("D1 DB is overloaded (7429)"));
    const prepare = vi.fn().mockReturnValue({ first });
    const database = { prepare } as unknown as Parameters<typeof probeD1ScanShard>[0];

    const result = await probeD1ScanShard(database);
    expect(result.binding_present).toBe(true);
    expect(result.query_ok).toBe(false);
    expect(result.error_code).toBe("D1_OVERLOADED");
    expect(result.detail).toContain("7429");
    expect(prepare).toHaveBeenCalledTimes(5);
  });
});
