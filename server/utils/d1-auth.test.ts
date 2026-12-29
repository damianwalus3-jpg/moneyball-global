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
  function rateLimitDatabase(attempts: number | null, writeSuccess = true, readSuccess = true) {
    const batches: Array<Array<{ sql: string; values: unknown[] }>> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return { sql, values };
          },
        };
      },
      async batch(statements: Array<{ sql: string; values: unknown[] }>) {
        batches.push(statements);
        return [
          { success: writeSuccess },
          { success: readSuccess, results: attempts === null ? [] : [{ attempts }] },
        ];
      },
    };
    return { db: db as never, batches };
  }

  it("uses one atomic D1 batch for the upsert + read and enforces the attempt cap", async () => {
    const allowed = rateLimitDatabase(8);
    const request = new Request("https://moneyball.test/api/d1/auth/login", {
      headers: { "cf-connecting-ip": "203.0.113.42" },
    });

    await expect(allowAuthAttempt(allowed.db, request, "test@example.invalid", 8))
      .resolves.toBe(true);
    expect(allowed.batches).toHaveLength(1);
    expect(allowed.batches[0]).toHaveLength(2);
    expect(allowed.batches[0]?.[0]?.sql).toContain("ON CONFLICT(bucket_hash) DO UPDATE");
    expect(allowed.batches[0]?.[1]?.sql).toContain("SELECT attempts FROM moneyball_auth_attempts");
    expect(allowed.batches[0]?.[0]?.sql).not.toContain("RETURNING");
    const parameters = JSON.stringify(allowed.batches[0]?.map(statement => statement.values));
    expect(parameters).not.toContain("203.0.113.42");
    expect(parameters).not.toContain("test@example.invalid");

    const blocked = rateLimitDatabase(9);
    await expect(allowAuthAttempt(blocked.db, request, "test@example.invalid", 8))
      .resolves.toBe(false);
    expect(blocked.batches).toHaveLength(1);
  });

  it("retries only a D1 7429 overload and counts the attempt once", async () => {
    let calls = 0;
    const statements: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) { return { sql, values }; },
        };
      },
      async batch(batchStatements: Array<{ sql: string; values: unknown[] }>) {
        calls++;
        statements.push(...batchStatements);
        if (calls === 1) throw new Error("D1_ERROR 7429: D1 DB is overloaded");
        return [
          { success: true },
          { success: true, results: [{ attempts: 1 }] },
        ];
      },
    };
    const request = new Request("https://moneyball.test/api/d1/auth/login", {
      headers: { "cf-connecting-ip": "203.0.113.42" },
    });

    await expect(allowAuthAttempt(db as never, request, "test@example.invalid", 8))
      .resolves.toBe(true);
    expect(calls).toBe(2);
    expect(statements).toHaveLength(4);
  });

  it("does not retry unknown or schema errors from the atomic batch", async () => {
    let calls = 0;
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) { return { sql, values }; },
        };
      },
      async batch() {
        calls++;
        throw new Error("no such table: moneyball_auth_attempts");
      },
    };
    const request = new Request("https://moneyball.test/api/d1/auth/login");

    await expect(allowAuthAttempt(db as never, request, "test@example.invalid", 8))
      .rejects.toThrow("no such table");
    expect(calls).toBe(1);
  });

  it("fails closed when the atomic batch reports a failed statement", async () => {
    const failed = rateLimitDatabase(1, false, true);
    const request = new Request("https://moneyball.test/api/d1/auth/login");
    await expect(allowAuthAttempt(failed.db, request, "test@example.invalid", 8))
      .rejects.toThrow("AUTH_RATE_LIMIT_BATCH_FAILED");
  });

  it("fails closed when the rate-limit batch returns no state row", async () => {
    const missing = rateLimitDatabase(null);
    const request = new Request("https://moneyball.test/api/d1/auth/login");
    await expect(allowAuthAttempt(missing.db, request, "test@example.invalid", 8))
      .rejects.toThrow("AUTH_RATE_LIMIT_STATE_UNAVAILABLE");
  });
});
