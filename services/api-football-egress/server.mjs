import http from "node:http";
import { pathToFileURL } from "node:url";

const API_ORIGIN = "https://v3.football.api-sports.io";
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 240;

function constantTimeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

function allowedTarget(url) {
  if (url.pathname === "/v1/status") return url.search === "" ? "/status" : null;

  if (url.pathname === "/v1/leagues") {
    const allowed = new Set(["season", "page"]);
    for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
    const season = Number(url.searchParams.get("season") || "");
    const page = Number(url.searchParams.get("page") || "1");
    const currentYear = new Date().getUTCFullYear();
    if (!Number.isInteger(season) || season < 2024 || season > currentYear + 1) return null;
    if (!Number.isInteger(page) || page < 1 || page > 100) return null;
    return "/leagues" + url.search;
  }

  if (url.pathname === "/v1/standings") {
    const allowed = new Set(["league", "season"]);
    for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
    const league = Number(url.searchParams.get("league") || "");
    const season = Number(url.searchParams.get("season") || "");
    const currentYear = new Date().getUTCFullYear();
    if (!Number.isSafeInteger(league) || league < 1) return null;
    if (!Number.isInteger(season) || season < 2024 || season > currentYear + 1) return null;
    return "/standings" + url.search;
  }

  if (url.pathname === "/v1/fixtures/statistics") {
    const allowed = new Set(["fixture"]);
    for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
    const fixture = Number(url.searchParams.get("fixture") || "");
    if (!Number.isSafeInteger(fixture) || fixture < 1) return null;
    return "/fixtures/statistics" + url.search;
  }

  if (url.pathname === "/v1/fixtures") {
    const timezone = url.searchParams.get("timezone") || "";
    if (timezone !== "Europe/Brussels") return null;
    if (url.searchParams.has("date")) {
      const allowed = new Set(["date", "timezone"]);
      for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
      const date = url.searchParams.get("date") || "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
      return "/fixtures" + url.search;
    }
    const allowed = new Set(["league", "season", "page", "timezone"]);
    for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
    const league = Number(url.searchParams.get("league") || "");
    const season = Number(url.searchParams.get("season") || "");
    const page = Number(url.searchParams.get("page") || "1");
    const currentYear = new Date().getUTCFullYear();
    if (!Number.isSafeInteger(league) || league < 1) return null;
    if (!Number.isInteger(season) || season < 2024 || season > currentYear + 1) return null;
    if (!Number.isInteger(page) || page < 1 || page > 100) return null;
    return "/fixtures" + url.search;
  }

  if (url.pathname !== "/v1/odds") return null;
  const allowed = new Set(["date", "timezone", "page"]);
  for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
  const date = url.searchParams.get("date") || "";
  const timezone = url.searchParams.get("timezone") || "";
  const page = Number(url.searchParams.get("page") || "1");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (timezone !== "Europe/Brussels") return null;
  if (!Number.isInteger(page) || page < 1 || page > 10) return null;
  return "/odds" + url.search;
}
function json(status, value, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}

export function createHandler({ env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  const requestTimes = [];
  return async function handle(request) {
    const url = new URL(request.url);
    const apiKey = env.API_FOOTBALL_KEY || "";
    const token = env.MONEYBALL_EGRESS_TOKEN || "";

    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/healthz")) {
      return json(200, { ok: true, service: "moneyball-api-football-egress", api_key_configured: Boolean(apiKey) });
    }
    if (!apiKey || token.length < 32) return json(503, { error: "RELAY_NOT_CONFIGURED" });
    if (request.method !== "GET") return json(405, { error: "METHOD_NOT_ALLOWED" });

    const authorization = request.headers.get("authorization") || "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!supplied || !constantTimeEqual(supplied, token)) return json(401, { error: "UNAUTHORIZED" });

    const target = allowedTarget(url);
    if (!target) return json(400, { error: "UNSUPPORTED_API_FOOTBALL_REQUEST" });

    const timestamp = now();
    while (requestTimes.length && timestamp - requestTimes[0] >= WINDOW_MS) requestTimes.shift();
    if (requestTimes.length >= MAX_REQUESTS_PER_WINDOW) {
      return json(429, { error: "EGRESS_RATE_LIMIT" }, { "retry-after": "60" });
    }
    requestTimes.push(timestamp);

    let upstream;
    try {
      upstream = await fetchImpl(API_ORIGIN + target, {
        method: "GET",
        headers: { "x-apisports-key": apiKey },
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      return json(502, { error: "UPSTREAM_NETWORK_ERROR" });
    }

    const headers = new Headers({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    for (const name of ["x-ratelimit-requests-limit", "x-ratelimit-requests-remaining", "x-ratelimit-limit", "x-ratelimit-remaining"]) {
      const value = upstream.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers });
  };
}

function startServer() {
  const handle = createHandler({ env: process.env });
  const port = Number(process.env.PORT || 8080);
  const server = http.createServer(async (req, res) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) headers.set(name, value.join(", "));
      else if (value !== undefined) headers.set(name, value);
    }
    const request = new Request("http://127.0.0.1" + (req.url || "/"), { method: req.method, headers });
    try {
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: "INTERNAL_ERROR" }));
    }
  });
  server.listen(port, process.env.HOST || "0.0.0.0");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) startServer();
