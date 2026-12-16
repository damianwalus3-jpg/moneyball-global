import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { constantTimeEqual, randomToken, sha256 } from "../../server/utils/d1-auth";

describe("D1 access-key authentication primitives", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares access keys without early length or character exits", () => {
    expect(constantTimeEqual("a-long-secret-access-key", "a-long-secret-access-key")).toBe(true);
    expect(constantTimeEqual("a-long-secret-access-key", "a-long-secret-access-kex")).toBe(false);
    expect(constantTimeEqual("short", "a-long-secret-access-key")).toBe(false);
  });

  it("creates stable SHA-256 digests and random session tokens", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    const first = await sha256("moneyball-auth-test");
    const second = await sha256("moneyball-auth-test");
    expect(first).toBe(second);
    expect(atob(first)).toHaveLength(32);
    expect(randomToken()).toHaveLength(43);
  });
});
