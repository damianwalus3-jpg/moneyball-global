import { describe, expect, it } from "vitest";
import {
  apiFootballTransportMode,
  buildApiFootballRequest,
  isApiFootballConfigured,
} from "./api-football-transport";

describe("API-Football transport", () => {
  it("uses the current direct key transport when no relay is configured", () => {
    const env = { API_FOOTBALL_KEY: "direct-secret" };
    expect(apiFootballTransportMode(env)).toBe("direct");
    expect(isApiFootballConfigured(env)).toBe(true);
    expect(buildApiFootballRequest(env, "/status")).toEqual({
      url: "https://v3.football.api-sports.io/status",
      headers: { "x-apisports-key": "direct-secret" },
    });
  });

  it("routes through the dedicated egress relay without exposing the API key", () => {
    const env = {
      API_FOOTBALL_KEY: "key-stays-in-worker-until-relay-is-configured",
      API_FOOTBALL_EGRESS_URL: "https://egress.example.net",
      API_FOOTBALL_EGRESS_TOKEN: "a-long-relay-token",
    };
    expect(apiFootballTransportMode(env)).toBe("dedicated_egress");
    expect(buildApiFootballRequest(env, "/status")).toEqual({
      url: "https://egress.example.net/v1/status",
      headers: { authorization: "Bearer a-long-relay-token" },
    });
    expect(buildApiFootballRequest(env, "/odds?date=2026-12-16&page=1")?.url)
      .toBe("https://egress.example.net/v1/odds?date=2026-12-16&page=1");
    expect(JSON.stringify(buildApiFootballRequest(env, "/status"))).not.toContain("key-stays");
  });

  it("does not silently fall back to shared egress when relay configuration is partial", () => {
    const env = { API_FOOTBALL_KEY: "direct-secret", API_FOOTBALL_EGRESS_URL: "https://egress.example.net" };
    expect(apiFootballTransportMode(env)).toBe("misconfigured");
    expect(isApiFootballConfigured(env)).toBe(false);
    expect(buildApiFootballRequest(env, "/status")).toBeNull();
  });

  it("marks malformed relay configuration as unavailable", () => {
    expect(apiFootballTransportMode({ API_FOOTBALL_EGRESS_URL: "not-a-url", API_FOOTBALL_EGRESS_TOKEN: "token" })).toBe("misconfigured");
    expect(apiFootballTransportMode({ API_FOOTBALL_EGRESS_URL: "http://egress.example.net", API_FOOTBALL_EGRESS_TOKEN: "token" })).toBe("misconfigured");
  });

  it("rejects non-HTTPS relay URLs and unsupported paths", () => {
    expect(buildApiFootballRequest({
      API_FOOTBALL_EGRESS_URL: "http://egress.example.net",
      API_FOOTBALL_EGRESS_TOKEN: "token",
    }, "/status")).toBeNull();
    expect(buildApiFootballRequest({
      API_FOOTBALL_EGRESS_URL: "https://egress.example.net",
      API_FOOTBALL_EGRESS_TOKEN: "token",
    }, "/anything")).toBeNull();
    expect(buildApiFootballRequest({
      API_FOOTBALL_EGRESS_URL: "https://egress.example.net",
      API_FOOTBALL_EGRESS_TOKEN: "token",
    }, "//evil.example/path")).toBeNull();
  });
});
