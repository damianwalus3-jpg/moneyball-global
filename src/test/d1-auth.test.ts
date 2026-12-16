import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../../server/utils/d1-auth";

describe("D1 password hashing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("derives a stable 256-bit PBKDF2-SHA256 hash in the Workers-compatible Web Crypto API", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    const salt = "AAECAwQFBgcICQoLDA0ODw==";
    const first = await hashPassword("moneyball-test-password", salt);
    const second = await hashPassword("moneyball-test-password", salt);

    expect(first).toBe(second);
    expect(atob(first)).toHaveLength(32);
  });

  it("rejects salts shorter than 16 bytes", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    await expect(hashPassword("moneyball-test-password", "AAECAw=="))
      .rejects.toThrow("PASSWORD_HASH_INVALID_SALT");
  });
});
