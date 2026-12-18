import { afterEach, describe, expect, it, vi } from "vitest";
import { verifySupabaseAccessToken } from "../../server/utils/supabase-auth-bridge";

describe("Supabase Auth bridge identity verification", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("verifies the bearer token against the fixed MONEYBALL Auth project", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "owner-uuid",
      email: "owner@example.com",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifySupabaseAccessToken("valid-access-token-value"))
      .resolves.toEqual({ id: "owner-uuid", email: "owner@example.com" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://gzklgeklcukrclgwbsmbsp.supabase.co/auth/v1/user");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer valid-access-token-value");
    expect(new Headers(options.headers).get("apikey")).toBe(
      "sb_publishable_YdT4Nm50NkbmjKnoQE8bNQ_aGeqzG3S",
    );
    expect(options.redirect).toBe("error");
  });

  it("rejects invalid tokens and malformed identity responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    await expect(verifySupabaseAccessToken("invalid-access-token"))
      .resolves.toBeNull();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "owner-uuid",
      email: "not-an-email",
    }), { status: 200 })));
    await expect(verifySupabaseAccessToken("malformed-identity-token"))
      .resolves.toBeNull();
  });

  it("does not make a network request for an empty or oversized token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifySupabaseAccessToken("")).resolves.toBeNull();
    await expect(verifySupabaseAccessToken("x".repeat(8193))).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
