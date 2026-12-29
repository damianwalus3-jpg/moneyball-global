import { describe, expect, it } from "vitest";
import { allowAuthAttempt, readCookie } from "./d1-auth";

describe("D1 session cookie parsing", () => {
  it("reads and decodes the requested cookie", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "theme=dark; moneyball_d1_session=abc%2Fdef" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBe("abc/def");
  });

  it("returns null for malformed percent-encoding instead of throwing", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "moneyball_d1_session=%E0%A4%A" },
    });

    expect(() => readCookie(request, "moneyball_d1_session")).not.toThrow();
    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });

  it("returns null when the requested cookie is absent", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "theme=dark; another=value" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });

  it("does not mistake another cookie name for the session cookie", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "not_moneyball_d1_session=token" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });
});


describe("D1 authentication rate limiting", () => {
  function rateLimitDatabase(attempts: number | null) {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              async first() {
                calls.push({ sql, values });
                return attempts === null ? null : { attempts };
              },
            };
          },
        };
      },
    };
    return { db: db as never, calls };
  }

  it("uses one atomic INSERT RETURNING operation and enforces the attempt cap", async () => {
    const allowed = rateLimitDatabase(8);
    const request = new Request("https://moneyball.test/api/d1/auth/login", {
      headers: { "cf-connecting-ip": "203.0.113.42" },
    });

    await expect(allowAuthAttempt(allowed.db, request, "test@example.invalid", 8))
      .resolves.toBe(true);
    expect(allowed.calls).toHaveLength(1);
    expect(allowed.calls[0]?.sql).toContain("ON CONFLICT(bucket_hash) DO UPDATE");
    expect(allowed.calls[0]?.sql).toContain("RETURNING attempts");
    expect(JSON.stringify(allowed.calls[0]?.values)).not.toContain("203.0.113.42");
    expect(JSON.stringify(allowed.calls[0]?.values)).not.toContain("test@example.invalid");

    const blocked = rateLimitDatabase(9);
    await expect(allowAuthAttempt(blocked.db, request, "test@example.invalid", 8))
      .resolves.toBe(false);
    expect(blocked.calls).toHaveLength(1);
  });

  it("fails closed when the rate-limit upsert returns no state row", async () => {
    const missing = rateLimitDatabase(null);
    const request = new Request("https://moneyball.test/api/d1/auth/login");
    await expect(allowAuthAttempt(missing.db, request, "test@example.invalid", 8))
      .rejects.toThrow("AUTH_RATE_LIMIT_STATE_UNAVAILABLE");
  });
});
