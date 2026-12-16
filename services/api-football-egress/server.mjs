import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

const API_ORIGIN = "https://v3.football.api-sports.io";
const SAFE_RATE_HEADERS = [
  "x-ratelimit-requests-limit",
  "x-ratelimit-requests-remaining",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
];

function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}

function resolveUpstream(requestUrl) {
  const url = new URL(requestUrl);
  if (url.pathname === "/v1/status" && !url.search) return "/status";
  if (url.pathname !== "/v1/odds") return null;
  const date = url.searchParams.get("date") ?? "";
  const timezone = url.searchParams.get("timezone") ?? "";
  const page = url.searchParams.get("page") ?? "1";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || timezone !== "Europe/Brussels" || !/^(?:[1-9]|10)$/.test(page)) return null;
  if ([...url.searchParams.keys()].some((key) => !["date", "timezone", "page"].includes(key))) return null;
  return "/odds?date=" + encodeURIComponent(date) + "&timezone=Europe%2FBrussels&page=" + page;
}

export function createHandler({ env = process.env, fetchImpl = fetch } = {}) {
  return async function handle(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json(200, { ok: true, service: "moneyball-api-football-egress", api_key_configured: Boolean(env.API_FOOTBALL_KEY), auth_configured: Boolean(env.MONEYBALL_EGRESS_TOKEN) });
    }
    if (request.method !== "GET") return json(405, { error: "METHOD_NOT_ALLOWED" }, { allow: "GET" });
    if (!env.API_FOOTBALL_KEY || !env.MONEYBALL_EGRESS_TOKEN || env.MONEYBALL_EGRESS_TOKEN.length < 32) {
      return json(503, { error: "EGRESS_NOT_CONFIGURED" });
    }
    const expected = "Bearer " + env.MONEYBALL_EGRESS_TOKEN;
    if (!safeEqual(request.headers.get("authorization") ?? "", expected)) {
      return json(401, { error: "UNAUTHORIZED" });
    }
    const upstreamPath = resolveUpstream(request.url);
    if (!upstreamPath) return json(400, { error: "UNSUPPORTED_API_REQUEST" });
    let upstream;
    try {
      upstream = await fetchImpl(API_ORIGIN + upstreamPath, {
        method: "GET",
        headers: { "x-apisports-key": env.API_FOOTBALL_KEY },
        signal: AbortSignal.timeout(upstreamPath === "/status" ? 15000 : 25000),
      });
    } catch {
      return json(502, { errors: { relay: "UPSTREAM_NETWORK_ERROR" }, response: [] });
    }
    const headers = {};
    for (const name of SAFE_RATE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
    });
  };
}

export function start() {
  const handler = createHandler();
  const server = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) headers.set(name, value.join(", "));
        else if (value !== undefined) headers.set(name, value);
      }
      const request = new Request("http://127.0.0.1" + (incoming.url ?? "/"), { method: incoming.method ?? "GET", headers });
      const response = await handler(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500, { "content-type": "application/json", "cache-control": "no-store" });
      outgoing.end(JSON.stringify({ error: "INTERNAL_ERROR" }));
    }
  });
  const port = Number(process.env.PORT ?? 8080);
  server.listen(port, "0.0.0.0", () => process.stdout.write("API-Football egress relay listening on " + port + "\n"));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
