// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  hashPassword,
  randomSalt,
  randomToken,
  sha256,
  validOrigin,
} from "../../server/utils/d1-auth";

describe("Cloudflare D1 owner security helpers", () => {
  it("compares setup tokens without treating different lengths as equal", () => {
    expect(constantTimeEqual("secret-value", "secret-value")).toBe(true);
    expect(constantTimeEqual("secret-value", "secret-value-x")).toBe(false);
    expect(constantTimeEqual("secret-value", "different")).toBe(false);
  });

  it("generates unique URL-safe session tokens", () => {
    const first = randomToken();
    const second = randomToken();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first.length).toBeGreaterThan(30);
  });

  it("stores password material as a salted PBKDF2 digest", async () => {
    const salt = randomSalt();
    const first = await hashPassword("long-safe-password-123", salt);
    const same = await hashPassword("long-safe-password-123", salt);
    const different = await hashPassword("another-long-password-456", salt);
    expect(first).toBe(same);
    expect(first).not.toBe(different);
    expect(first.length).toBeGreaterThan(20);
  });

  it("hashes session tokens deterministically", async () => {
    expect(await sha256("session-token")).toBe(await sha256("session-token"));
    expect(await sha256("session-token")).not.toBe(await sha256("other-token"));
  });

  it("rejects cross-origin browser mutation requests", () => {
    const sameOrigin = new Request("https://moneyball.example/api/d1/auth/login", {
      method: "POST",
      headers: { Origin: "https://moneyball.example" },
    });
    const foreignOrigin = new Request("https://moneyball.example/api/d1/auth/login", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(validOrigin(sameOrigin)).toBe(true);
    expect(validOrigin(foreignOrigin)).toBe(false);
  });
});
