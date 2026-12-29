import { describe, expect, it, vi } from "vitest";
import { withD1OverloadReadRetry } from "./d1-safe-read";

describe("withD1OverloadReadRetry", () => {
  it("retries a transient overloaded read and returns its successful result", async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(new Error("D1_ERROR: SQLITE_BUSY: resource limit exceeded"))
      .mockResolvedValueOnce({ rows: [1, 2, 3] });
    await expect(withD1OverloadReadRetry(operation, { baseDelayMs: 25 })).resolves.toEqual({ rows: [1, 2, 3] });
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-resource errors", async () => {
    const error = new Error("UNAUTHENTICATED");
    const operation = vi.fn().mockRejectedValue(error);
    await expect(withD1OverloadReadRetry(operation, { baseDelayMs: 25 })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("stops after the configured bounded number of attempts", async () => {
    const error = new Error("D1_ERROR: resource limit exceeded");
    const operation = vi.fn().mockRejectedValue(error);
    await expect(withD1OverloadReadRetry(operation, { retries: 1, baseDelayMs: 25 })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
