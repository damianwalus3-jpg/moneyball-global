import http from "node:http";
import https from "node:https";
import { timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 8080);
const API_KEY = process.env.API_FOOTBALL_KEY || "";
const PROXY_TOKEN = process.env.API_FOOTBALL_PROXY_TOKEN || "";
const API_ORIGIN = "https://v3.football.api-sports.io";
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 240;
let requestTimes = [];

if (API_KEY.length < 20 || PROXY_TOKEN.length < 32) {
  throw new Error("API_FOOTBALL_KEY and a 32+ character API_FOOTBALL_PROXY_TOKEN are required.");
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function authorized(req) {
  const value = req.headers.authorization || "";
  const prefix = "Bearer ";
  return value.startsWith(prefix) && safeEqual(value.slice(prefix.length), PROXY_TOKEN);
}

function allowedTarget(url) {
  if (url.pathname === "/status") return url.search === "" ? url.pathname : null;
  if (url.pathname !== "/odds") return null;
  const allowed = new Set(["date", "timezone", "page"]);
  for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
  const date = url.searchParams.get("date") || "";
  const timezone = url.searchParams.get("timezone") || "";
  const page = Number(url.searchParams.get("page") || "1");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (timezone !== "Europe/Brussels") return null;
  if (!Number.isInteger(page) || page < 1 || page > 10) return null;
  return url.pathname + url.search;
}

function sendJson(res, status, value, headers = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
  res.end(JSON.stringify(value));
}

function upstreamGet(path) {
  return new Promise((resolve, reject) => {
    const target = new URL(path, API_ORIGIN);
    const req = https.request(target, {
      method: "GET",
      headers: { "x-apisports-key": API_KEY },
      timeout: 25_000,
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode || 502,
        body: Buffer.concat(chunks),
        headers: {
          "x-ratelimit-requests-limit": response.headers["x-ratelimit-requests-limit"],
          "x-ratelimit-requests-remaining": response.headers["x-ratelimit-requests-remaining"],
          "x-ratelimit-limit": response.headers["x-ratelimit-limit"],
          "x-ratelimit-remaining": response.headers["x-ratelimit-remaining"],
        },
      }));
    });
    req.on("timeout", () => req.destroy(new Error("upstream timeout")));
    req.on("error", reject);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  const incoming = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && incoming.pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, service: "moneyball-api-football-egress" });
  }
  if (req.method !== "GET") return sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
  if (!authorized(req)) return sendJson(res, 401, { error: "UNAUTHORIZED" });

  const path = allowedTarget(incoming);
  if (!path) return sendJson(res, 400, { error: "UNSUPPORTED_API_FOOTBALL_REQUEST" });

  const now = Date.now();
  requestTimes = requestTimes.filter((time) => now - time < WINDOW_MS);
  if (requestTimes.length >= MAX_REQUESTS_PER_WINDOW) {
    return sendJson(res, 429, { error: "EGRESS_RATE_LIMIT" }, { "retry-after": "60" });
  }
  requestTimes.push(now);

  try {
    const result = await upstreamGet(path);
    res.writeHead(result.status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...Object.fromEntries(Object.entries(result.headers).filter(([, value]) => value != null)),
    });
    res.end(result.body);
  } catch {
    sendJson(res, 502, { error: "UPSTREAM_NETWORK_ERROR" });
  }
});

server.listen(PORT, "0.0.0.0");
