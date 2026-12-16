import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchD1CouponPageData,
  fetchD1LatestScanRun,
  getD1Session,
} from "./d1-api";

afterEach(() => {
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


import { createD1CouponBatch } from "./d1-api";
import type { Prediction } from "./types";

describe("D1 coupon write idempotency", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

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
    expect(requestBodies.every((body) => body["stake"] === 5)).toBe(true);
    expect(requestBodies.every((body) => Array.isArray(body["coupons"]))).toBe(true);
  });
});
