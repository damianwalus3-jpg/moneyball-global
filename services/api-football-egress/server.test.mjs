import { describe, expect, it } from "vitest";
import { createHandler } from "./server.mjs";

const env = { API_FOOTBALL_KEY: "provider-secret", MONEYBALL_EGRESS_TOKEN: "a".repeat(48) };
const request = (path, authorization = "Bearer " + env.MONEYBALL_EGRESS_TOKEN) =>
  new Request("https://relay.example" + path, { headers: { authorization } });

describe("dedicated API-Football egress relay", () => {
  it("health exposes readiness only and does not expose secrets", async () => {
    const response = await createHandler({ env })(new Request("https://relay.example/health"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.api_key_configured).toBe(true);
    expect(JSON.stringify(body)).not.toContain("provider-secret");
    expect(JSON.stringify(body)).not.toContain(env.MONEYBALL_EGRESS_TOKEN);
  });

  it("rejects unauthorized requests before contacting API-Football", async () => {
    let calls = 0;
    const handler = createHandler({ env, fetchImpl: async () => { calls++; return new Response("{}"); } });
    const response = await handler(request("/v1/status", "Bearer wrong-token"));
    expect(response.status).toBe(401);
    expect(calls).toBe(0);
  });

  it("rejects unknown endpoints and tightly validates odds and archive requests", async () => {
    let calls = 0;
    const handler = createHandler({ env, fetchImpl: async () => { calls++; return new Response("{}"); } });
    expect((await handler(request("/v1/anything"))).status).toBe(400);
    expect((await handler(request("/v1/odds?date=2026-12-16&page=1"))).status).toBe(400);
    expect((await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=11"))).status).toBe(400);
    expect((await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1&foo=bar"))).status).toBe(400);
    expect((await handler(request("/v1/leagues?season=2026&page=1"))).status).toBe(400);
    expect((await handler(request("/v1/leagues?season=2026&season=2026"))).status).toBe(400);
    expect((await handler(request("/v1/leagues?season=2026&page=1&foo=bar"))).status).toBe(400);
    expect((await handler(request("/v1/fixtures?league=39&season=2026&timezone=Europe%2FBrussels&page=101"))).status).toBe(400);
    expect((await handler(request("/v1/standings?league=39&season=2026&foo=bar"))).status).toBe(400);
    expect(calls).toBe(0);
  });

  it("allows only fixture-ID-scoped statistics requests for the xG archive", async () => {
    let upstreamUrl = "";
    let calls = 0;
    const handler = createHandler({
      env,
      fetchImpl: async (url) => {
        calls++;
        upstreamUrl = String(url);
        return new Response(JSON.stringify({ response: [] }), { status: 200 });
      },
    });
    expect((await handler(request("/v1/fixtures/statistics?fixture=12345"))).status).toBe(200);
    expect(upstreamUrl).toBe("https://v3.football.api-sports.io/fixtures/statistics?fixture=12345");
    expect((await handler(request("/v1/fixtures/statistics?fixture=0"))).status).toBe(400);
    expect((await handler(request("/v1/fixtures/statistics?fixture=12345&league=39"))).status).toBe(400);
    expect((await handler(request("/v1/fixtures/12345/statistics"))).status).toBe(400);
    expect(calls).toBe(1);
  });

  it("allows only date-scoped Brussels fixture result requests", async () => {
    let upstreamUrl = "";
    let upstreamKey = "";
    const handler = createHandler({
      env,
      fetchImpl: async (url, options) => {
        upstreamUrl = String(url);
        upstreamKey = options.headers["x-apisports-key"];
        return new Response(JSON.stringify({ response: [] }), { status: 200 });
      },
    });
    expect((await handler(request("/v1/fixtures?date=2026-12-17&timezone=Europe%2FBrussels"))).status).toBe(200);
    expect(upstreamUrl).toBe("https://v3.football.api-sports.io/fixtures?date=2026-12-17&timezone=Europe%2FBrussels");
    expect(upstreamKey).toBe(env.API_FOOTBALL_KEY);
    expect((await handler(request("/v1/fixtures?date=2026-12-17&timezone=UTC"))).status).toBe(400);
    expect((await handler(request("/v1/fixtures?date=2026-12-17&timezone=Europe%2FBrussels&league=39"))).status).toBe(400);
    expect((await handler(request("/v1/fixtures?league=39&season=2026&timezone=Europe%2FBrussels&page=101"))).status).toBe(400);
  });

  it("allows league-season catalogue and fixture archive requests without exposing the API key", async () => {
    const urls = [];
    const handler = createHandler({ env, fetchImpl: async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ response: [] }), { status: 200 }); } });
    expect((await handler(request("/v1/leagues?season=2026"))).status).toBe(200);
    expect((await handler(request("/v1/fixtures?league=39&season=2026&page=3&timezone=Europe%2FBrussels"))).status).toBe(200);
    expect(urls).toEqual([
      "https://v3.football.api-sports.io/leagues?season=2026",
      "https://v3.football.api-sports.io/fixtures?league=39&season=2026&page=3&timezone=Europe%2FBrussels",
    ]);
  });

  it("allows historical league standings lookups", async () => {
    let upstreamUrl = "";
    const handler = createHandler({
      env,
      fetchImpl: async (url) => {
        upstreamUrl = String(url);
        return new Response(JSON.stringify({ response: [] }), { status: 200 });
      },
    });
    expect((await handler(request("/v1/standings?league=39&season=2024"))).status).toBe(200);
    expect(upstreamUrl).toBe("https://v3.football.api-sports.io/standings?league=39&season=2024");
  });

  it("forwards the provider key only upstream and relays safe quota headers", async () => {
    let upstreamUrl = "";
    let upstreamKey = "";
    const handler = createHandler({
      env,
      fetchImpl: async (url, options) => {
        upstreamUrl = String(url);
        upstreamKey = options.headers["x-apisports-key"];
        return new Response(JSON.stringify({ response: { subscription: { plan: "Pro", active: true } } }), {
          status: 200,
          headers: { "content-type": "application/json", "X-RateLimit-Remaining": "299", "x-secret-header": "do-not-forward" },
        });
      },
    });
    const response = await handler(request("/v1/status"));
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(upstreamUrl).toBe("https://v3.football.api-sports.io/status");
    expect(upstreamKey).toBe(env.API_FOOTBALL_KEY);
    expect(response.headers.get("X-RateLimit-Remaining")).toBe("299");
    expect(response.headers.get("x-secret-header")).toBeNull();
    expect(body).not.toContain(env.API_FOOTBALL_KEY);
    expect(body).not.toContain(env.MONEYBALL_EGRESS_TOKEN);
  });

  it("returns provider errors unchanged for safe classification by Moneyball", async () => {
    const handler = createHandler({
      env,
      fetchImpl: async () => new Response(JSON.stringify({ errors: { message: "Too many requests" }, response: [] }), { status: 429 }),
    });
    const response = await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1"));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ errors: { message: "Too many requests" }, response: [] });
  });

  it("does not start without both secrets", async () => {
    const handler = createHandler({ env: {} });
    const response = await handler(request("/v1/status"));
    expect(response.status).toBe(503);
  });
});
