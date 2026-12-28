import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { constantTimeEqual, hashDevicePairingCode, hashPassword, PASSWORD_HASH_ITERATIONS, randomDevicePairingCode, randomToken, sha256, verifyPassword } from "../../server/utils/d1-auth";

describe("D1 access-key authentication primitives", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares access keys without early length or character exits", () => {
    expect(constantTimeEqual("a-long-secret-access-key", "a-long-secret-access-key")).toBe(true);
    expect(constantTimeEqual("a-long-secret-access-key", "a-long-secret-access-kex")).toBe(false);
    expect(constantTimeEqual("short", "a-long-secret-access-key")).toBe(false);
  });

  it("generates eight-digit pairing codes, preserving leading zeroes", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: (array: Uint32Array) => {
        array[0] = 42;
        return array;
      },
    } as unknown as Crypto);

    expect(randomDevicePairingCode()).toBe("00000042");
  });

  it("generates numeric pairing codes with exactly eight digits", () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);
    for (let index = 0; index < 100; index += 1) {
      expect(randomDevicePairingCode()).toMatch(/^\d{8}$/);
    }
  });

  it("binds pairing-code digests to one owner and accepts only eight digits", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    const ownerCode = await hashDevicePairingCode("owner-a", "00001234");
    const sameOwnerCode = await hashDevicePairingCode("owner-a", "00001234");
    const otherOwnerCode = await hashDevicePairingCode("owner-b", "00001234");
    expect(ownerCode).toBe(sameOwnerCode);
    expect(ownerCode).not.toBe(otherOwnerCode);
    await expect(hashDevicePairingCode("owner-a", "1234")).rejects.toThrow("Invalid device pairing");
    await expect(hashDevicePairingCode("", "00001234")).rejects.toThrow("Invalid device pairing");
  });

  it("creates stable SHA-256 digests and random session tokens", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    const first = await sha256("moneyball-auth-test");
    const second = await sha256("moneyball-auth-test");
    expect(first).toBe(second);
    expect(atob(first)).toHaveLength(32);
    expect(randomToken()).toHaveLength(43);
  });
  
  it("uses the supported Cloudflare Workers PBKDF2 ceiling", () => {
    expect(PASSWORD_HASH_ITERATIONS).toBe(100_000);
    expect(PASSWORD_HASH_ITERATIONS).toBeLessThanOrEqual(100_000);
  });

  it("hashes and verifies owner passwords with PBKDF2-SHA256", async () => {
    vi.stubGlobal("crypto", webcrypto as unknown as Crypto);

    const salt = "00112233445566778899aabbccddeeff";
    const credentials = await hashPassword("MONEYBALL-strong-pass", salt);
    expect(credentials.password_salt).toBe(salt);
    expect(credentials.password_hash).not.toBe("MONEYBALL-strong-pass");
    await expect(verifyPassword("MONEYBALL-strong-pass", credentials.password_hash, credentials.password_salt))
      .resolves.toBe(true);
    await expect(verifyPassword("wrong-password-value", credentials.password_hash, credentials.password_salt))
      .resolves.toBe(false);
    await expect(verifyPassword("MONEYBALL-strong-pass", "MONEYBALL_OWNER_KEY_AUTH_V1", "MONEYBALL_OWNER_KEY_AUTH_V1"))
      .resolves.toBe(false);
    await expect(hashPassword("too-short", salt)).rejects.toThrow("12–128");
  });
});
