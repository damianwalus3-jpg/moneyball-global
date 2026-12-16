import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  randomSalt,
  randomToken,
} from "../../server/utils/d1-auth";

describe("Cloudflare D1 owner security helpers", () => {
  it("compares setup tokens without treating different values as equal", () => {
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

  it("generates distinct cryptographic password salts", () => {
    const first = randomSalt();
    const second = randomSalt();
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThan(16);
  });
});
