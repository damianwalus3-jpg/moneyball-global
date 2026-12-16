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
