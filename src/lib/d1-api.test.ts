import { afterEach, describe, expect, it, vi } from "vitest";
import { brusselsDateKey } from "./api-football-browser";
import {
  createD1CouponBatch,
  fetchD1CouponPageData,
  fetchD1LatestScanRun,
  getD1Session,
  runD1DailyScan,
} from "./d1-api";
import type { Prediction } from "./types";

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("D1 read client", () => {
  it("requests coupon page data with same-origin credentials and returns the payload", async () => {
    const data = {
      matches: [{ id: "match-1" }],
      predictions: [{ id: "prediction-1" }],
      coupons: [],
      legs: [],
      results: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, day: "2026-12-16", data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponPageData()).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupon-page-data");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("returns null for an expired D1 session rather than treating it as a network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "UNAUTHENTICATED" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    ));

    await expect(getD1Session()).resolves.toBeNull();
  });

  it("reads the latest D1 scan and maps an empty scan history to null", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, scan: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1LatestScanRun()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/scan/latest",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });
});


describe("D1 coupon write idempotency", () => {

  it("reuses the same request ID when the same pending save is retried", async () => {
    const requestBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({
        ok: true,
        coupon_ids: ["33333333-3333-4333-8333-333333333333"],
        created: 1,
        idempotent_replay: false,
      }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const prediction = {
      id: "11111111-1111-4111-8111-111111111111",
    } as unknown as Prediction;
    const requestId = "22222222-2222-4222-8222-222222222222";
    const options = {
      requestId,
      namePrefix: "MONEYBALL",
      couponType: "MAIN" as const,
      scanRunId: null,
      stake: 5 as const,
      targetLegs: 1 as const,
    };

    await createD1CouponBatch([[prediction]], options);
    await createD1CouponBatch([[prediction]], options);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies.map((body) => body["request_id"])).toEqual([requestId, requestId]);
    expect(requestBodies.every((body) => (body["options"] as Record<string, unknown>)["stake"] === 5)).toBe(true);
    expect(requestBodies.every((body) => Array.isArray(body["coupons"]))).toBe(true);
  });
});

describe("browser-direct API-Football scan transport", () => {
  it("fetches fixtures and odds in the browser, then sends provider data without sending the saved key", async () => {
    const key = "test-api-football-key-123456789012345";
    window.localStorage.setItem("moneyball.apiFootball.browserKey.v1", key);
    const scanDate = brusselsDateKey();
    const scanSeason = Number(scanDate.slice(0, 4));
    const kickoff = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const update = new Date().toISOString();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        errors: [],
        response: [{
          fixture: { id: 7788, date: kickoff, status: { short: "NS" } },
          league: { id: 39, name: "Premier League", country: "England", season: scanSeason },
          teams: { home: { id: 1, name: "Arsenal" }, away: { id: 2, name: "Chelsea" } },
        }],
        paging: { current: 1, total: 1 },
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        errors: [],
        response: [{
          league: { id: 39, name: "Premier League", type: "League" },
          country: { name: "England" },
        }],
        paging: { current: 1, total: 1 },
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        errors: [],
        response: {
          account: { firstname: "Private", email: "private@example.test" },
          subscription: { plan: "Pro", active: true },
          requests: { current: 10, limit_day: 7500 },
        },
      }), { status: 200, headers: { "content-type": "application/json", "X-RateLimit-Remaining": "7" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [], response: [] }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [], response: [] }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        errors: [],
        response: [{
          fixture: { id: 7788, date: kickoff },
          teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } },
          update,
          bookmakers: [
            { id: 1, name: "Bwin", bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.10" }] }] },
            { id: 99, name: "Pinnacle", bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.12" }] }] },
          ],
        }],
        paging: { current: 1, total: 1 },
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true, scan_id: "scan-1", date: scanDate, matches_found: 1,
        predictions_created: 3, approved: 0, rejected: 3, fresh_belgian_quotes: 0,
        api_football_odds_imported: 0, api_football_status: "checked_no_quotes",
        api_football_transport: "browser", stake_per_coupon: 5,
      }), { status: 201, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runD1DailyScan();
    expect(result.scan_id).toBe("scan-1");
    expect(fetchMock).toHaveBeenCalledTimes(7);
    const [fixturesUrl, fixturesInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(fixturesUrl)).toContain("v3.football.api-sports.io/fixtures");
    expect(new Headers(fixturesInit.headers).get("x-apisports-key")).toBe(key);
    const [catalogUrl, catalogInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(String(catalogUrl)).toContain("v3.football.api-sports.io/leagues?season=" + scanSeason);
    expect(new Headers(catalogInit.headers).get("x-apisports-key")).toBe(key);
    const [accountUrl, accountInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(String(accountUrl)).toBe("https://v3.football.api-sports.io/status");
    expect(new Headers(accountInit.headers).get("x-apisports-key")).toBe(key);
    const [oddsUrl, oddsInit] = fetchMock.mock.calls[5] as [string, RequestInit];
    expect(String(oddsUrl)).toContain("v3.football.api-sports.io/odds");
    expect(String(oddsUrl)).not.toContain("bookmaker=");
    expect(new Headers(oddsInit.headers).get("x-apisports-key")).toBe(key);
    const [moneyballUrl, moneyballInit] = fetchMock.mock.calls[6] as [string, RequestInit];
    expect(moneyballUrl).toBe("/api/d1/scan/run");
    const body = String(moneyballInit.body);
    expect(body).toContain('"api_football_source":"browser"');
    expect(body).toContain('"api_football_fixture_source":"api-football"');
    expect(body).toContain('"api_football_odds"');
    expect(body).toContain('"api_football_history"');
    expect(body).toContain('"type":"league"');
    expect(body).toContain('"catalog_seasons":[' + scanSeason + ']');
    expect(body).toContain('"api_football_bookmakers_catalog"');
    expect(body).toContain('"name":"Bwin"');
    expect(body).toContain('"name":"Pinnacle"');
    expect(body).toContain('"api_football_bookmaker_queries"');
    expect(body).toContain('"api_football_account"');
    expect(body).toContain('"api_football_odds_coverage"');
    expect(body).not.toContain("private@example.test");
    expect(body).not.toContain(key);
  });
});
