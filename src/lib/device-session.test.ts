import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readRememberedEmail, rememberEmail } from "./device-session";

describe("device access recovery", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("starts without a remembered account", () => {
    expect(readRememberedEmail()).toBe("");
  });

  it("stores a normalized email for passwordless recovery", () => {
    rememberEmail("  User@Example.com ");
    expect(readRememberedEmail()).toBe("user@example.com");
  });

  it("does not store invalid values", () => {
    rememberEmail("not-an-email");
    expect(readRememberedEmail()).toBe("");
  });
});
