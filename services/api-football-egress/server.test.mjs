import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./server.mjs";

const env = { API_FOOTBALL_KEY: "provider-secret", MONEYBALL_EGRESS_TOKEN: "a".repeat(48) };
const request = (path, authorization = "Bearer " + env.MONEYBALL_EGRESS_TOKEN) =>
  new Request("https://relay.example" + path, { headers: { authorization } });

test("health exposes readiness only and does not expose secrets", async () => {
  const response = await createHandler({ env })(new Request("https://relay.example/health"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.api_key_configured, true);
  assert.equal(JSON.stringify(body).includes("provider-secret"), false);
  assert.equal(JSON.stringify(body).includes(env.MONEYBALL_EGRESS_TOKEN), false);
});

test("rejects unauthorized requests before contacting API-Football", async () => {
  let calls = 0;
  const handler = createHandler({ env, fetchImpl: async () => { calls++; return new Response("{}"); } });
  const response = await handler(request("/v1/status", "Bearer wrong-token"));
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test("only allows status and tightly validated odds requests", async () => {
  let calls = 0;
  const handler = createHandler({ env, fetchImpl: async () => { calls++; return new Response("{}"); } });
  assert.equal((await handler(request("/v1/anything"))).status, 400);
  assert.equal((await handler(request("/v1/odds?date=2026-12-16&page=1"))).status, 400);
  assert.equal((await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=11"))).status, 400);
  assert.equal((await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1&foo=bar"))).status, 400);
  assert.equal(calls, 0);
});

test("forwards the provider key only upstream and relays safe quota headers", async () => {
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
  assert.equal(response.status, 200);
  assert.equal(upstreamUrl, "https://v3.football.api-sports.io/status");
  assert.equal(upstreamKey, env.API_FOOTBALL_KEY);
  assert.equal(response.headers.get("X-RateLimit-Remaining"), "299");
  assert.equal(response.headers.get("x-secret-header"), null);
  assert.equal(body.includes(env.API_FOOTBALL_KEY), false);
  assert.equal(body.includes(env.MONEYBALL_EGRESS_TOKEN), false);
});

test("returns upstream provider errors unchanged for safe classification by Moneyball", async () => {
  const handler = createHandler({
    env,
    fetchImpl: async () => new Response(JSON.stringify({ errors: { message: "Too many requests" }, response: [] }), { status: 429 }),
  });
  const response = await handler(request("/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1"));
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { errors: { message: "Too many requests" }, response: [] });
});

test("does not start without both secrets", async () => {
  const handler = createHandler({ env: {} });
  const response = await handler(request("/v1/status"));
  assert.equal(response.status, 503);
});
