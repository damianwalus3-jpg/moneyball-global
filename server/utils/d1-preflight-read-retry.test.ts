import { describe, expect, it } from "vitest";
import { withD1PreflightReadRetry } from "./d1-preflight-read-retry";

describe("D1 preflight read retry", () => {
  it("retries idempotent reads only for D1 overload 7429", async () => {
    let calls = 0;
    const result = await withD1PreflightReadRetry(async () => {
      calls++;
      if (calls < 3) throw new Error("D1_ERROR 7429: D1 DB is overloaded");
      return { user_id: "owner-1" };
    });
    expect(result).toEqual({ user_id: "owner-1" });
    expect(calls).toBe(3);
  });

  it("does not retry schema, authentication or other non-overload errors", async () => {
    let calls = 0;
    await expect(withD1PreflightReadRetry(async () => {
      calls++;
      throw new Error("no such table: app_sessions");
    })).rejects.toThrow("no such table");
    expect(calls).toBe(1);
  });

  it("stops after three failed overload reads", async () => {
    let calls = 0;
    await expect(withD1PreflightReadRetry(async () => {
      calls++;
      throw new Error("7429 overloaded");
    })).rejects.toThrow("7429 overloaded");
    expect(calls).toBe(3);
  });
});
