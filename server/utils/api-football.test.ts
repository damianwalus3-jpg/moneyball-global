import { describe, expect, it } from "vitest";
import {
  classifyApiFootballFailure,
  classifyApiFootballNetworkFailure,
  readRateLimitRemaining,
  safeApiFootballErrorDetail,
  isSupportedApiFootballRequestPath,
} from "./api-football";

describe("API-Football safe diagnostics", () => {
  it("preserves existing API-Football paths while enforcing the xG statistics allowlist", () => {
    expect(isSupportedApiFootballRequestPath("/status")).toBe(true);
    expect(isSupportedApiFootballRequestPath("/odds?date=2026-12-20")).toBe(true);
    expect(isSupportedApiFootballRequestPath("/fixtures?date=2026-12-20&timezone=Europe%2FBrussels")).toBe(true);
    expect(isSupportedApiFootballRequestPath("/leagues?season=2026")).toBe(true);
    expect(isSupportedApiFootballRequestPath("/leagues?season=2026&page=1")).toBe(false);
    expect(isSupportedApiFootballRequestPath("/standings?league=39&season=2026")).toBe(true);
    expect(isSupportedApiFootballRequestPath("//fixtures/statistics?fixture=123")).toBe(false);
  });

  it("allows only the fixture-ID-scoped statistics endpoint for xG ingestion", () => {
    expect(isSupportedApiFootballRequestPath("/fixtures/statistics?fixture=12345")).toBe(true);
    expect(isSupportedApiFootballRequestPath("/fixtures/statistics?fixture=0")).toBe(false);
    expect(isSupportedApiFootballRequestPath("/fixtures/statistics?fixture=12345&league=39")).toBe(false);
    expect(isSupportedApiFootballRequestPath("/fixtures/lineups?fixture=12345")).toBe(false);
    expect(isSupportedApiFootballRequestPath("/fixtures/12345/statistics")).toBe(false);
  });

  it("reads the documented per-minute remaining response header", () => {
    expect(readRateLimitRemaining(new Headers({ "X-RateLimit-Remaining": "17" }))).toBe(17);
    expect(readRateLimitRemaining(new Headers({ "x-ratelimit-remaining": "0" }))).toBe(0);
    expect(readRateLimitRemaining(new Headers())).toBeNull();
    expect(readRateLimitRemaining(new Headers({ "X-RateLimit-Remaining": "unknown" }))).toBeNull();
  });

  it("recognizes invalid credentials without exposing provider payload", () => {
    const result = classifyApiFootballFailure(401, { token: "invalid" });
    expect(result.code).toBe("AUTHENTICATION_ERROR");
    expect(result.message).toContain("API_FOOTBALL_KEY");
    expect(result.message).not.toContain("invalid");
  });

  it("recognizes quota and request-rate failures", () => {
    expect(classifyApiFootballFailure(429).code).toBe("RATE_LIMIT");
    expect(classifyApiFootballFailure(200, { requests: "daily quota exceeded" }).code).toBe("RATE_LIMIT");
  });

  it("distinguishes serverless IP protection from an invalid key", () => {
    const result = classifyApiFootballFailure(403, { message: "Requests blocked by firewall due to abnormal traffic" });
    expect(result.code).toBe("RATE_LIMIT");
    expect(result.message).toContain("współdzielony adres IP");
  });

  it("recognizes plan or endpoint access failures", () => {
    expect(classifyApiFootballFailure(200, { endpoint: "not available on your plan" }).code).toBe("PLAN_ACCESS");
  });

  it("recognizes invalid query parameters", () => {
    expect(classifyApiFootballFailure(400, { date: "invalid date" }).code).toBe("INVALID_REQUEST");
  });

  it("does not mistake provider server errors for invalid keys", () => {
    const result = classifyApiFootballFailure(503, { message: "temporary outage" });
    expect(result.code).toBe("PROVIDER_UNAVAILABLE");
    expect(result.message).toContain("nie potwierdza błędu klucza");
  });

  it("extracts useful provider diagnostics while redacting secrets", () => {
    const detail = safeApiFootballErrorDetail({ league: "Invalid season parameter", token: "sensitive-token-value" }, 200);
    expect(detail).toContain("HTTP 200");
    expect(detail).toContain("Invalid season parameter");
    expect(detail).toContain("[redacted]");
    expect(detail).not.toContain("sensitive-token-value");
    expect(safeApiFootballErrorDetail({}, 200)).toContain("HTTP 200");
  });

  it("handles network failures safely", () => {
    expect(classifyApiFootballNetworkFailure().code).toBe("NETWORK_ERROR");
  });
});
