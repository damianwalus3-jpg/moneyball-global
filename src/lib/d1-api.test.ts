import { afterEach, describe, expect, it, vi } from "vitest";
import { brusselsDateKey, saveBrowserApiFootballKey } from "./api-football-browser";
import type { BrowserOddsInput } from "./api-football-browser";
import {
  loadPendingBrowserApiFootballScan,
  loadPendingBrowserApiFootballHistoryProgress,
  advancePendingBrowserApiFootballHistoryProgress,
  savePendingBrowserApiFootballScan,
} from "./api-football-scan-staging";
import {
  createD1CouponBatch,
  backfillD1EuropeanPaperCouponOdds,
  cleanD1JackpotHistory,
  fetchD1Bankroll,
  fetchD1MatchPage,
  saveD1BankrollTransaction,
  deleteD1BankrollTransaction,
  fetchD1CouponPageData,
  fetchD1CouponGeneratorContext,
  fetchD1CouponBatchVerification,
  fetchD1LatestScanRun,
  fetchD1ScanPreflight,
  fetchD1ResultsPage,
  importD1TableRows,
  importD1Scan,
  getD1Session,
  runD1ResultsSync,
  runD1DailyScan,
  refreshD1EuropeanCouponEvidence,
  canUseManualEuropeanHistoryFallback,
} from "./d1-api";
import type { Prediction } from "./types";

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createFakeIndexedDB(): IDBFactory {
  const records = new Map<string, unknown>();
  let storeCreated = false;
  const database = {
    objectStoreNames: { contains: (name: string) => storeCreated && name === "pending-scans" },
    createObjectStore: () => { storeCreated = true; return {}; },
    close: () => undefined,
    transaction: () => {
      const transaction: {
        oncomplete: (() => void) | null;
        onabort: (() => void) | null;
        onerror: (() => void) | null;
        objectStore: () => {
          put: (value: { id: string }) => void;
          get: (id: string) => { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null };
          delete: (id: string) => void;
        };
      } = {
        oncomplete: null,
        onabort: null,
        onerror: null,
        objectStore: () => ({
          put: value => {
            records.set(value.id, value);
            queueMicrotask(() => transaction.oncomplete?.());
          },
          get: id => {
            const request = { result: undefined as unknown, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
            queueMicrotask(() => {
              request.result = records.get(id);
              request.onsuccess?.();
              queueMicrotask(() => transaction.oncomplete?.());
            });
            return request;
          },
          delete: id => {
            records.delete(id);
            queueMicrotask(() => transaction.oncomplete?.());
          },
        }),
      };
      return transaction;
    },
  };
  return {
    open: () => {
      const request: {
        result: typeof database;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: database,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (!storeCreated) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  } as unknown as IDBFactory;
}

describe("EUROPA history import cursor", () => {
  it("persists a confirmed chunk cursor and aggregate counts in IndexedDB", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const date = brusselsDateKey();
    const payload = {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "europe",
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: {
        reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0,
        stale_catalog_seasons: [], catalog_pages_fetched: 0, catalog_pages_total: 0,
      },
      api_football_odds: [],
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: true,
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_history: [],
      api_football_history_stats: {
        teams_total: 1, teams_requested: 1, requests_made: 1, teams_pending: 0,
        fixtures_received: 40, cached_teams: 0, teams_with_minimum_history: 1,
        teams_with_short_history: 0, short_history_samples: [],
        history_ready: true, complete: true,
      },
    } as unknown as BrowserOddsInput;
    await savePendingBrowserApiFootballScan(payload);

    await advancePendingBrowserApiFootballHistoryProgress(date, "europe", {
      cursor: 250,
      fixtures_received: 250,
      eligible_fixtures: 244,
      results_saved: 244,
      fixtures_skipped: 0,
      persistence_warnings: [],
    });
    const first = await loadPendingBrowserApiFootballHistoryProgress(date, "europe");
    expect(first).toMatchObject({
      cursor: 250,
      fixtures_received: 250,
      eligible_fixtures: 244,
      results_saved: 244,
      fixtures_skipped: 0,
    });

    await advancePendingBrowserApiFootballHistoryProgress(date, "europe", {
      cursor: 400,
      fixtures_received: 150,
      eligible_fixtures: 140,
      results_saved: 139,
      fixtures_skipped: 1,
      persistence_warnings: [{
        external_fixture_id: "fixture-bad",
        stage: "RESULTS",
        code: "FOREIGN_KEY_CONSTRAINT",
      }],
    });
    const final = await loadPendingBrowserApiFootballHistoryProgress(date, "europe");
    expect(final).toMatchObject({
      cursor: 400,
      fixtures_received: 400,
      eligible_fixtures: 384,
      results_saved: 383,
      fixtures_skipped: 1,
    });
    expect(final.persistence_warnings).toHaveLength(1);
  });

  it("does not allow the history cursor to move backwards", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const date = brusselsDateKey();
    const payload = {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "europe",
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: {
        reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0,
        stale_catalog_seasons: [], catalog_pages_fetched: 0, catalog_pages_total: 0,
      },
      api_football_odds: [],
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: true,
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
    } as unknown as BrowserOddsInput;
    await savePendingBrowserApiFootballScan(payload);
    await advancePendingBrowserApiFootballHistoryProgress(date, "europe", {
      cursor: 50, fixtures_received: 50, eligible_fixtures: 50, results_saved: 50, fixtures_skipped: 0,
    });
    await expect(advancePendingBrowserApiFootballHistoryProgress(date, "europe", {
      cursor: 25, fixtures_received: 25, eligible_fixtures: 25, results_saved: 25, fixtures_skipped: 0,
    })).rejects.toThrow("HISTORY_IMPORT_CURSOR_INVALID");
  });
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

  it("loads the daily coupon page through the bounded, date-scoped endpoint", async () => {
    const data = {
      matches: [{ id: "match-1" }],
      predictions: [{ id: "prediction-1" }],
      coupons: [{ id: "coupon-1", recorded_stake: 5 }],
      legs: [{ id: "leg-1" }],
      results: [{ match_id: "match-1", home_score: 1, away_score: 0 }],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, day: "2027-01-02", view: "page", data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponPageData("2027-01-02", "2027-01-01")).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupon-generator-context?date=2027-01-02&view=page&history_date=2027-01-01");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("loads the bounded all-history coupon page from its cutoff date", async () => {
    const data = {
      matches: [{ id: "match-1" }],
      predictions: [{ id: "prediction-1" }],
      coupons: [{ id: "coupon-1" }],
      legs: [{ id: "leg-1" }],
      results: [{ match_id: "match-1" }],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, day: "2027-01-02", view: "page", data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponPageData("2027-01-02", undefined, "2026-12-17")).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupon-generator-context?date=2027-01-02&view=page&history_from=2026-12-17");
  });

  it("assembles the complete EUROPA generator context from sequential bounded pages", async () => {
    const firstPage = {
      matches: [{ id: "match-1" }, { id: "coupon-linked-match" }],
      predictions: [{ id: "prediction-1" }, { id: "linked-prediction" }],
      coupons: [{ id: "coupon-1" }],
      legs: [{ id: "leg-1" }],
      results: [],
    };
    const secondPage = {
      matches: [{ id: "match-2" }],
      predictions: [{ id: "prediction-2" }, { id: "linked-prediction" }],
      coupons: [],
      legs: [],
      results: [],
    };
    const response = (data: typeof firstPage, hasMore: boolean, nextOffset: number | null) =>
      new Response(JSON.stringify({
        ok: true, day: "2027-01-02", scope: "europe", data,
        has_more_matches: hasMore, next_match_offset: nextOffset,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(firstPage, true, 20))
      .mockResolvedValueOnce(response(secondPage, false, null));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponGeneratorContext("2027-01-02")).resolves.toEqual({
      matches: [{ id: "match-1" }, { id: "coupon-linked-match" }, { id: "match-2" }],
      predictions: [{ id: "prediction-1" }, { id: "linked-prediction" }, { id: "prediction-2" }],
      coupons: [{ id: "coupon-1" }],
      legs: [{ id: "leg-1" }],
      results: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstUrl, firstInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [secondUrl, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(firstUrl).toBe("/api/d1/coupon-generator-context?date=2027-01-02&match_offset=0");
    expect(secondUrl).toBe("/api/d1/coupon-generator-context?date=2027-01-02&match_offset=20");
    expect(firstInit.credentials).toBe("same-origin");
    expect(firstInit.cache).toBe("no-store");
    expect(secondInit.credentials).toBe("same-origin");
    expect(secondInit.cache).toBe("no-store");
  });

  it("verifies saved coupon IDs and exact legs without downloading coupon history", async () => {
    const data = {
      coupons: [{ id: "coupon-1", source_class: "MODEL", stake: 5 }],
      legs: [{ coupon_id: "coupon-1", prediction_id: "prediction-1", odds: 1.8 }],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ...data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponBatchVerification(["coupon-1", "coupon-1"])).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupon-batch-verification?ids=coupon-1");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("does not call the server to verify an empty coupon batch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchD1CouponBatchVerification([])).resolves.toEqual({ coupons: [], legs: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects oversized coupon verification batches before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ids = Array.from({ length: 21 }, (_, index) => "coupon-" + index);
    await expect(fetchD1CouponBatchVerification(ids)).rejects.toThrow("COUPON_BATCH_VERIFICATION_LIMIT_EXCEEDED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retries a transient browser fetch failure for an idempotent coupon-page GET", async () => {
    const data = { matches: [], predictions: [], coupons: [], legs: [], results: [] };
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, day: "2027-01-01", data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponPageData()).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [url, init] of fetchMock.mock.calls as Array<[string, RequestInit]>) {
      expect(url).toBe("/api/d1/coupon-page-data");
      expect(init.credentials).toBe("same-origin");
      expect(init.cache).toBe("no-store");
    }
  });

  it("never retries a POST after a browser network error because a write may already have committed", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(refreshD1EuropeanCouponEvidence("scan-123")).rejects.toThrow(
      "/api/d1/coupon-evidence/refresh; TypeError: Failed to fetch",
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it("preserves structured D1 503 diagnostics without replaying the complete overloaded endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      ok: false,
      error: "COUPON_PAGE_QUERY_FAILED",
      diagnostic_stage: "load_coupons",
      diagnostic_code: "D1_OVERLOADED",
    }), { status: 503, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1CouponPageData()).rejects.toThrow(
      "Etap diagnostyczny: load_coupons (D1_OVERLOADED)",
    );
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("clears only the authenticated owner's JACKPOT history and uses the dedicated endpoint", async () => {
    const payload = {
      ok: true,
      deleted_coupons: 2,
      deleted_coupon_legs: 6,
      jackpot_entries_deleted: 2,
      bankroll_transactions_detached: 4,
      idempotency_receipts_deleted: 1,
      previous_coupon_count: 2,
      previous_registry_entry_count: 2,
      previous_linked_ledger_rows: 4,
      previous_idempotency_receipts: 1,
      bankroll_amounts_changed: false,
      bankroll_balances_changed: false,
      predictions_and_match_results_deleted: false,
      other_coupon_types_deleted: false,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(cleanD1JackpotHistory()).resolves.toMatchObject(payload);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupons/jackpot-cleanup");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({
      confirmation: "DELETE_JACKPOT_HISTORY_AND_RESET_PRIME",
    });
  });

  it("clears only the authenticated owner's JACKPOT history through the dedicated endpoint", async () => {
    const payload = {
      ok: true,
      deleted_coupons: 2,
      deleted_coupon_legs: 6,
      jackpot_entries_deleted: 2,
      bankroll_transactions_detached: 4,
      idempotency_receipts_deleted: 1,
      previous_coupon_count: 2,
      previous_registry_entry_count: 2,
      previous_linked_ledger_rows: 4,
      previous_idempotency_receipts: 1,
      bankroll_amounts_changed: false,
      bankroll_balances_changed: false,
      predictions_and_match_results_deleted: false,
      other_coupon_types_deleted: false,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ));

    await expect(cleanD1JackpotHistory()).resolves.toMatchObject(payload);
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupons/jackpot-cleanup");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({
      confirmation: "DELETE_JACKPOT_HISTORY_AND_RESET_PRIME",
    });
  });

  it("runs a read-only authenticated D1 scan preflight without calling API-Football", async () => {
    const payload = {
      ok: true,
      ready: false,
      authenticated: true,
      session_status: "authenticated",
      databases: {
        main: { binding_present: true, query_ok: true },
        predictions_a: { binding_present: true, query_ok: true },
        predictions_b: { binding_present: true, query_ok: true },
        odds: { binding_present: true, query_ok: false, error_code: "D1_OVERLOADED", detail: "D1 DB is overloaded (7429)" },
      },
      diagnostic_stage: "database_ping",
      diagnostic_code: "D1_OVERLOADED",
      checked_at: "2027-01-01T09:30:00.000Z",
      no_provider_calls: true,
      no_writes: true,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1ScanPreflight()).resolves.toMatchObject({
      ready: false,
      authenticated: true,
      databases: { odds: { query_ok: false, error_code: "D1_OVERLOADED" } },
      no_provider_calls: true,
      no_writes: true,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/scan/preflight",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("shows which D1 endpoint had a browser-level network failure after bounded read retries", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1MatchPage()).rejects.toThrow(
      "/api/d1/matches; TypeError: Failed to fetch",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("surfaces Cloudflare request ID and JSON keys for an unclassified 503", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false }), {
        status: 503,
        statusText: "Service Unavailable",
        headers: {
          "Content-Type": "application/json",
          "cf-ray": "abc123-ZZZ",
        },
      }),
    ));

    await expect(fetchD1MatchPage("2026-12-29")).rejects.toThrow(
      "Operacja MONEYBALL D1 nie powiodła się (503) [endpoint=/api/d1/matches; http_status=503; status_text=Service Unavailable; content_type=application/json; cf_ray=abc123-ZZZ; json_keys=ok]",
    );
  });

  it("includes a bounded plain-text Cloudflare response excerpt for a non-JSON 503", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response("upstream connect error or disconnect/reset before headers", {
        status: 503,
        statusText: "Service Unavailable",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "cf-ray": "ray-503-01",
        },
      }),
    ));

    await expect(fetchD1MatchPage("2027-01-01")).rejects.toThrow(
      "content_type=text/plain; charset=utf-8; cf_ray=ray-503-01; upstream connect error or disconnect/reset before headers",
    );
  });

  it("surfaces structured Worker statusCode and statusMessage fields", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        ok: false,
        statusCode: 503,
        statusMessage: "D1 database overloaded",
      }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ));

    await expect(fetchD1MatchPage("2027-01-01")).rejects.toThrow(
      "statusCode=503; statusMessage=D1 database overloaded",
    );
  });

  it("surfaces the evidence-refresh stage and D1 error class in a failed response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        ok: false,
        error: "EUROPA_EVIDENCE_REFRESH_FAILED",
        diagnostic_stage: "EUROPEAN_ARCHIVE_HISTORY",
        diagnostic_code: "D1_OVERLOADED",
      }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ));

    await expect(refreshD1EuropeanCouponEvidence("scan-123")).rejects.toThrow(
      "Operacja MONEYBALL D1 nie powiodła się (EUROPA_EVIDENCE_REFRESH_FAILED) [endpoint=/api/d1/coupon-evidence/refresh]. [EUROPA_EVIDENCE_REFRESH_FAILED diagnostic_stage=EUROPEAN_ARCHIVE_HISTORY diagnostic_code=D1_OVERLOADED]",
    );
  });

  it("loads the requested calendar date from D1 matches without using today's cache key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, date: "2026-12-29", matches: [], predictions: [], latest_scan: null, api_football_configured: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1MatchPage("2026-12-29")).resolves.toMatchObject({ date: "2026-12-29", matches: [] });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/matches?date=2026-12-29",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("recovers the EUROPA match list from the lightweight core endpoint after a Worker 503", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false,
        error: "MATCHES_QUERY_FAILED",
        diagnostic_stage: "predictions_main",
      }), {
        status: 503,
        statusText: "Service Unavailable",
        headers: { "Content-Type": "application/json", "cf-ray": "matches-503-BRU" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        date: "2027-01-02",
        matches: [{ id: "fixture-1", country: "Belgium" }],
        predictions: [],
        api_football_forecasts: [],
        latest_scan: { id: "scan-1", status: "completed" },
        api_football_configured: true,
        core_fallback: true,
        note: "MATCHES_CORE_FALLBACK",
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1MatchPage("2027-01-02", "europe")).resolves.toMatchObject({
      date: "2027-01-02",
      matches: [{ id: "fixture-1" }],
      predictions: [],
      core_fallback: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/matches?date=2027-01-02&scope=europe");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/d1/matches-core?date=2027-01-02&scope=europe");
  });

  it("loads tomorrow matches with an explicitly isolated Europe scan scope", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, date: "2026-12-29", matches: [], predictions: [], latest_scan: null, api_football_configured: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1MatchPage("2026-12-29", "europe_tomorrow")).resolves.toMatchObject({ date: "2026-12-29" });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/matches?date=2026-12-29&scope=europe_tomorrow",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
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

  it("requests a latest scan for a selected Europe calendar day", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, scan: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1LatestScanRun("2026-12-29")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/scan/latest?date=2026-12-29",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("requests a latest scan for an exact date and EUROPA tomorrow scope", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, scan: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1LatestScanRun("2026-12-29", "europe_tomorrow")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/d1/scan/latest?date=2026-12-29&scope=europe_tomorrow",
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
      targetDate: "2026-12-29",
    };

    await createD1CouponBatch([[prediction]], options);
    await createD1CouponBatch([[prediction]], options);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies.map((body) => body["request_id"])).toEqual([requestId, requestId]);
    expect(requestBodies.every((body) => (body["options"] as Record<string, unknown>)["stake"] === 5)).toBe(true);
    expect(requestBodies.map((body) => (body["options"] as Record<string, unknown>)["targetDate"]))
      .toEqual(["2026-12-29", "2026-12-29"]);
    expect(requestBodies.every((body) => Array.isArray(body["coupons"]))).toBe(true);
  });
});

describe("manual EUROPA history fallback during shared egress cooldown", () => {
  it("allows only a user-initiated Europe history scan with a saved local key", () => {
    expect(canUseManualEuropeanHistoryFallback("europe", true, true)).toBe(true);
    expect(canUseManualEuropeanHistoryFallback("europe", false, true)).toBe(false);
    expect(canUseManualEuropeanHistoryFallback("europe", true, false)).toBe(false);
    expect(canUseManualEuropeanHistoryFallback("global", true, true)).toBe(false);
    expect(canUseManualEuropeanHistoryFallback("global", false, true)).toBe(false);
  });
});

describe("browser-direct API-Football scan transport", () => {
  it("does not call API-Football again while this user's browser key is rate-limited", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      blocked: true,
      blocked_until: "2026-12-20T10:30:00.000Z",
      source: "browser_scan",
      failure_code: "RATE_LIMIT",
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan()).rejects.toThrow("dostawca zwrócił limit 429");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/api-football/cooldown");
  });

  it("fetches fixtures and odds in the browser, then sends provider data without sending the saved key", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const key = "test-api-football-key-123456789012345";
    window.localStorage.setItem("moneyball.apiFootball.browserKey.v1", key);
    const scanDate = brusselsDateKey();
    const scanSeason = Number(scanDate.slice(0, 4));
    const kickoff = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const update = new Date().toISOString();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true, blocked: false, blocked_until: null, source: null, failure_code: null,
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true, scan: null,
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        ready: true,
        authenticated: true,
        session_status: "authenticated",
        databases: {
          main: { binding_present: true, query_ok: true },
          predictions_a: { binding_present: true, query_ok: true },
          predictions_b: { binding_present: true, query_ok: true },
          odds: { binding_present: true, query_ok: true },
        },
        diagnostic_stage: "ready",
        no_provider_calls: true,
        no_writes: true,
      }), { status: 200, headers: { "content-type": "application/json" } }))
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
      }), { status: 200, headers: { "content-type": "application/json", "X-RateLimit-Remaining": "2" } }))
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

    const result = await runD1DailyScan("europe", false);
    expect(result.scan_id).toBe("scan-1");
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/api-football/cooldown");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/d1/scan/latest?date=" + scanDate + "&scope=europe");
    expect(fetchMock.mock.calls[2]?.[0]).toBe("/api/d1/scan/preflight");
    const [fixturesUrl, fixturesInit] = fetchMock.mock.calls[3] as [string, RequestInit];
    expect(String(fixturesUrl)).toContain("v3.football.api-sports.io/fixtures?date=" + scanDate);
    expect(String(fixturesUrl)).not.toContain("from=");
    expect(String(fixturesUrl)).not.toContain("to=");
    expect(new Headers(fixturesInit.headers).get("x-apisports-key")).toBe(key);
    const [catalogUrl, catalogInit] = fetchMock.mock.calls[4] as [string, RequestInit];
    expect(String(catalogUrl)).toContain("v3.football.api-sports.io/leagues?season=" + scanSeason);
    expect(new Headers(catalogInit.headers).get("x-apisports-key")).toBe(key);
    const [accountUrl, accountInit] = fetchMock.mock.calls[5] as [string, RequestInit];
    expect(String(accountUrl)).toBe("https://v3.football.api-sports.io/status");
    expect(new Headers(accountInit.headers).get("x-apisports-key")).toBe(key);
    const [oddsUrl, oddsInit] = fetchMock.mock.calls[6] as [string, RequestInit];
    expect(String(oddsUrl)).toContain("v3.football.api-sports.io/odds");
    expect(String(oddsUrl)).not.toContain("bookmaker=");
    expect(new Headers(oddsInit.headers).get("x-apisports-key")).toBe(key);
    const [moneyballUrl, moneyballInit] = fetchMock.mock.calls[7] as [string, RequestInit];
    expect(moneyballUrl).toBe("/api/d1/scan/run");
    const body = String(moneyballInit.body);
    expect(body).toContain('"api_football_source":"browser"');
    expect(body).toContain('"api_football_fixture_source":"api-football"');
    expect(body).toContain('"api_football_odds"');
    expect(body).not.toContain('"api_football_history"');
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


describe("D1 results read and synchronization", () => {
  it("requests a D1 results page with stable keyset cursor parameters", async () => {
    const page = {
      rows: [{ match: { id: "match-1" }, result: null, picks: [{ id: "pick-1" }] }],
      has_more: true,
      next_cursor: { kickoff_at: "2026-12-17T10:00:00.000Z", id: "match-1" },
      matches_count: 2,
      picks_count: 3,
      selected_picks: 1,
      verified: 0,
      needs_result: 1,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ...page }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchD1ResultsPage({
      filter: "final",
      search: "Arsenal",
      cursor: { kickoff_at: "2026-12-17T11:00:00.000Z", id: "22222222-2222-4222-8222-222222222222" },
    })).resolves.toEqual(page);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(String(url), "https://moneyball.test");
    expect(parsed.pathname).toBe("/api/d1/results-page");
    expect(parsed.searchParams.get("filter")).toBe("final");
    expect(parsed.searchParams.get("search")).toBe("Arsenal");
    expect(parsed.searchParams.get("before_kickoff")).toBe("2026-12-17T11:00:00.000Z");
    expect(parsed.searchParams.get("before_id")).toBe("22222222-2222-4222-8222-222222222222");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
  });

  it("triggers the authenticated D1 result sync without calling a Supabase function", async () => {
    const payload = {
      ok: true,
      run_id: "run-1",
      status: "partial",
      summary: {
        ok: true,
        due_matches: 4,
        dual_source_confirmations: 2,
        verified_results_saved: 2,
        predictions_settled: 3,
        coupons_settled: 1,
        provider_errors: ["ESPN HTTP 403"],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1ResultsSync()).resolves.toEqual({
      run_id: "run-1",
      status: "partial",
      summary: payload.summary,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/results/sync");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({});
  });
});

describe("D1 bankroll read and mutation client", () => {
  const page = {
    transactions: [{ id: "tx-1", transaction_type: "deposit", amount: 100, balance_after: 100 }],
    coupons: [{ id: "coupon-1", name: "MAIN" }],
    balance: 100,
    currency: "EUR",
  };

  it("loads owner-scoped D1 bankroll records and coupon references", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ...page }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchD1Bankroll()).resolves.toEqual(page);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/bankroll");
  });

  it("saves a transaction through the authenticated D1 endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ...page }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(saveD1BankrollTransaction({
      transaction_type: "deposit",
      amount: 100,
      occurred_at: "2026-12-17T10:00:00.000Z",
      coupon_id: null,
      note: "test",
    })).resolves.toEqual(page);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/bankroll/transactions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      action: "save",
      transaction_type: "deposit",
      amount: 100,
      occurred_at: "2026-12-17T10:00:00.000Z",
      coupon_id: null,
      note: "test",
    });
  });

  it("deletes a transaction through the authenticated D1 endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ...page }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(deleteD1BankrollTransaction("tx-1")).resolves.toEqual(page);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/bankroll/transactions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ action: "delete", id: "tx-1" });
  });
});


describe("D1 table backup import client", () => {
  it("sends coupon-linked prediction IDs with only the matching prediction batch", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, inserted: 50, skipped: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = Array.from({ length: 60 }, (_, index) => ({
      id: "prediction-" + String(index + 1).padStart(3, "0"),
      match_id: "match-1",
    }));
    const linkedIds = [rows[0]!.id, rows[50]!.id];
    await expect(importD1TableRows("predictions", rows, linkedIds)).resolves.toBe(100);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies[0]?.["table"]).toBe("predictions");
    expect((bodies[0]?.["rows"] as Record<string, unknown>[])).toHaveLength(50);
    expect(bodies[0]?.["referenced_prediction_ids"]).toEqual([rows[0]!.id]);
    expect((bodies[1]?.["rows"] as Record<string, unknown>[])).toHaveLength(10);
    expect(bodies[1]?.["referenced_prediction_ids"]).toEqual([rows[50]!.id]);
  });

  it("does not send prediction references for unrelated table imports", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, inserted: 1, skipped: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await importD1TableRows("matches", [{ id: "match-1" }], ["prediction-1"]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body["referenced_prediction_ids"]).toBeUndefined();
  });
});


describe("D1 manual CSV scan import", () => {
  const parsed = {
    matches: [{
      key: "2026-12-17T19:00|arsenal|chelsea|premier league|men",
      kickoff_at: "2026-12-17T19:00:00.000Z",
      competition: "Premier League",
      country: "England",
      gender: "men" as const,
      home_team: "Arsenal",
      away_team: "Chelsea",
    }],
    predictions: [{
      matchKey: "2026-12-17T19:00|arsenal|chelsea|premier league|men",
      market: "1X2" as const,
      selection: "1" as const,
      probability: 70,
      odds: 1.8,
      confidence: "HIGH",
      verdict: "WYBRANY" as const,
      rationale: "Forma i przewaga własnego boiska",
      model_version: "MANUAL_IMPORT",
      group_name: "TEST",
    }],
    errors: [],
  };

  it("sends the canonical scan payload to authenticated D1 and maps the server result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        ok: true,
        scan_id: "scan-1",
        new_matches: 1,
        reused_matches: 0,
        new_predictions: 1,
        source: "Cloudflare D1",
      }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(importD1Scan(parsed, "  CSV import  ")).resolves.toEqual({
      newMatches: 1,
      reusedMatches: 0,
      predictions: 1,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/scan/import");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    expect(JSON.parse(String(init.body))).toEqual({
      source: "CSV import",
      matches: parsed.matches,
      predictions: parsed.predictions,
    });
  });

  it("refuses to submit parser errors before making a network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(importD1Scan({ ...parsed, errors: [{ row: 2, message: "bad row" }] }, "CSV import"))
      .rejects.toThrow("Popraw błędy");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires a non-empty source label before making a network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(importD1Scan(parsed, "   ")).rejects.toThrow("Podaj źródło skanu");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe("independent GLOBAL scan quota isolation", () => {
  const ok = (payload: Record<string, unknown>) => new Response(JSON.stringify({ ok: true, ...payload }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

  it("replays the saved Europe provider payload without requesting API-Football again", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const date = brusselsDateKey();
    const staged: BrowserOddsInput = {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "europe",
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: {
        reasons: {},
        samples: [],
        catalog_seasons: [],
        catalog_cache_hits: 0,
        stale_catalog_seasons: [],
        catalog_pages_fetched: 0,
        catalog_pages_total: 0,
      },
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: false,
    };
    await savePendingBrowserApiFootballScan(staged);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(ok({
        ready: true,
        authenticated: true,
        session_status: "authenticated",
        databases: {
          main: { binding_present: true, query_ok: true },
          predictions_a: { binding_present: true, query_ok: true },
          predictions_b: { binding_present: true, query_ok: true },
          odds: { binding_present: true, query_ok: true },
        },
        diagnostic_stage: "ready",
        no_provider_calls: true,
        no_writes: true,
      }))
      .mockResolvedValueOnce(ok({
        scan_id: "scan-replayed",
        date,
        matches_found: 0,
        predictions_created: 0,
        approved: 0,
        rejected: 0,
        fresh_bookmaker_quotes: 0,
        fresh_belgian_quotes: 0,
        api_football_odds_imported: 0,
        api_football_status: "empty",
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("europe")).resolves.toMatchObject({
      scan_id: "scan-replayed",
      staged_payload_reused: true,
    });
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls).toEqual([
      "/api/d1/api-football/cooldown",
      expect.stringContaining("/api/d1/scan/latest?"),
      "/api/d1/scan/preflight",
      "/api/d1/scan/run",
    ]);
    const scanInit = fetchMock.mock.calls[3]?.[1] as RequestInit;
    expect(JSON.parse(String(scanInit.body))).toEqual(staged);
    await expect(loadPendingBrowserApiFootballScan(date, "europe")).resolves.toBeNull();
  });

  it("imports EUROPA history in 250-row chunks and replays without repeating completed chunks", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const date = brusselsDateKey();
    const historyRows = Array.from({ length: 251 }, (_, index) => ({
      external_id: "history-fixture-" + index,
      team_id: "team-" + (index % 12),
      country: "England",
      competition: "Premier League",
      league_type: "League",
      home_team: "Home " + index,
      away_team: "Away " + index,
      kickoff_at: "2026-12-10T20:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }));
    const staged: BrowserOddsInput = {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "europe",
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: {
        reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0,
        stale_catalog_seasons: [], catalog_pages_fetched: 0, catalog_pages_total: 0,
      },
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_odds_pages_fetched: 1,
      api_football_odds_pages_total: 1,
      api_football_odds_complete: true,
      api_football_history: historyRows,
      api_football_history_stats: {
        teams_total: 12, teams_requested: 12, requests_made: 12, teams_pending: 0,
        fixtures_received: 251, cached_teams: 0, teams_with_minimum_history: 12,
        teams_with_short_history: 0, short_history_samples: [],
        history_ready: true, complete: true,
      },
    };
    await savePendingBrowserApiFootballScan(staged);

    const preflight = ok({
      ready: true,
      authenticated: true,
      session_status: "authenticated",
      databases: {
        main: { binding_present: true, query_ok: true },
        predictions_a: { binding_present: true, query_ok: true },
        predictions_b: { binding_present: true, query_ok: true },
        odds: { binding_present: true, query_ok: true },
      },
      diagnostic_stage: "ready",
      no_provider_calls: true,
      no_writes: true,
    });
    const successfulFetch = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(preflight)
      .mockResolvedValueOnce(ok({
        fixtures_received: 250, eligible_fixtures: 244, results_saved: 244,
        fixtures_skipped: 0, persistence_warnings: [],
      }))
      .mockResolvedValueOnce(ok({
        fixtures_received: 1, eligible_fixtures: 1, results_saved: 1,
        fixtures_skipped: 0, persistence_warnings: [],
      }))
      .mockResolvedValueOnce(ok({
        scan_id: "scan-chunked-history",
        date,
        matches_found: 0,
        predictions_created: 0,
        approved: 0,
        rejected: 0,
        fresh_bookmaker_quotes: 0,
        fresh_belgian_quotes: 0,
        api_football_odds_imported: 0,
      }));
    vi.stubGlobal("fetch", successfulFetch);

    await expect(runD1DailyScan("europe")).resolves.toMatchObject({
      scan_id: "scan-chunked-history",
      staged_payload_reused: true,
    });
    const historyCalls = successfulFetch.mock.calls.filter(call =>
      String(call[0]) === "/api/d1/scan/history/import",
    );
    expect(historyCalls).toHaveLength(2);
    expect((JSON.parse(String(historyCalls[0]?.[1] && (historyCalls[0]?.[1] as RequestInit).body)).items as unknown[])).toHaveLength(250);
    expect((JSON.parse(String(historyCalls[1]?.[1] && (historyCalls[1]?.[1] as RequestInit).body)).items as unknown[])).toHaveLength(1);
    const scanCall = successfulFetch.mock.calls.find(call => String(call[0]) === "/api/d1/scan/run");
    const workerPayload = JSON.parse(String((scanCall?.[1] as RequestInit).body));
    expect(workerPayload.api_football_history).toEqual([]);
    expect(workerPayload.api_football_history_stats).toMatchObject({
      server_imported_history: true,
      server_imported_fixtures_received: 251,
      server_imported_results_saved: 245,
    });
    expect(successfulFetch.mock.calls.some(call => String(call[0]).includes("api-sports.io"))).toBe(false);
    await expect(loadPendingBrowserApiFootballScan(date, "europe")).resolves.toBeNull();
  });

  it("resumes a failed EUROPA scan from the saved history cursor without reposting completed history chunks", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const date = brusselsDateKey();
    const historyRows = Array.from({ length: 251 }, (_, index) => ({
      external_id: "history-fixture-" + index,
      team_id: "team-" + (index % 12),
      country: "England",
      competition: "Premier League",
      league_type: "League",
      home_team: "Home " + index,
      away_team: "Away " + index,
      kickoff_at: "2026-12-10T20:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }));
    const staged: BrowserOddsInput = {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "europe",
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: {
        reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0,
        stale_catalog_seasons: [], catalog_pages_fetched: 0, catalog_pages_total: 0,
      },
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_odds_pages_fetched: 1,
      api_football_odds_pages_total: 1,
      api_football_odds_complete: true,
      api_football_history: historyRows,
      api_football_history_stats: {
        teams_total: 12, teams_requested: 12, requests_made: 12, teams_pending: 0,
        fixtures_received: 251, cached_teams: 0, teams_with_minimum_history: 12,
        teams_with_short_history: 0, short_history_samples: [],
        history_ready: true, complete: true,
      },
    };
    await savePendingBrowserApiFootballScan(staged);
    const preflight = () => ok({
      ready: true,
      authenticated: true,
      session_status: "authenticated",
      databases: {
        main: { binding_present: true, query_ok: true },
        predictions_a: { binding_present: true, query_ok: true },
        predictions_b: { binding_present: true, query_ok: true },
        odds: { binding_present: true, query_ok: true },
      },
      diagnostic_stage: "ready",
      no_provider_calls: true,
      no_writes: true,
    });

    const firstAttempt = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(preflight())
      .mockResolvedValueOnce(ok({
        fixtures_received: 250, eligible_fixtures: 244, results_saved: 244,
        fixtures_skipped: 0, persistence_warnings: [],
      }))
      .mockResolvedValueOnce(ok({
        fixtures_received: 1, eligible_fixtures: 1, results_saved: 1,
        fixtures_skipped: 0, persistence_warnings: [],
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false, error: "SCAN_FAILED", message: "simulated worker 503",
      }), { status: 503, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", firstAttempt);
    await expect(runD1DailyScan("europe")).rejects.toThrow("SCAN_FAILED");
    const firstUrls = firstAttempt.mock.calls.map(call => String(call[0]));
    expect(firstUrls.filter(url => url === "/api/d1/scan/history/import")).toHaveLength(2);

    const secondAttempt = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(preflight())
      .mockResolvedValueOnce(ok({
        scan_id: "scan-replayed-after-503",
        date,
        matches_found: 0,
        predictions_created: 0,
        approved: 0,
        rejected: 0,
        fresh_bookmaker_quotes: 0,
        fresh_belgian_quotes: 0,
      }));
    vi.stubGlobal("fetch", secondAttempt);
    await expect(runD1DailyScan("europe")).resolves.toMatchObject({
      scan_id: "scan-replayed-after-503",
      staged_payload_reused: true,
    });
    expect(secondAttempt.mock.calls.map(call => String(call[0]))).toEqual([
      "/api/d1/api-football/cooldown",
      expect.stringContaining("/api/d1/scan/latest?"),
      "/api/d1/scan/preflight",
      "/api/d1/scan/run",
    ]);
    const scanCall = secondAttempt.mock.calls[3] as [string, RequestInit];
    const replayPayload = JSON.parse(String(scanCall[1].body));
    expect(replayPayload.api_football_history).toEqual([]);
    expect(replayPayload.api_football_history_stats.server_imported_history).toBe(true);
    expect(secondAttempt.mock.calls.some(call => String(call[0]).includes("api-sports.io"))).toBe(false);
    await expect(loadPendingBrowserApiFootballScan(date, "europe")).resolves.toBeNull();
  });

  it("uses only the independent server fallback when the local API quota guard is active", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan_id: "global-fallback-1", global_analysis_only: true, matches_found: 12 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", true, true)).resolves.toMatchObject({
      scan_id: "global-fallback-1",
      global_analysis_only: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [cooldownUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [scanUrl, scanInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(cooldownUrl).toBe("/api/d1/api-football/cooldown");
    expect(scanUrl).toBe("/api/d1/scan/run");
    const payload = JSON.parse(String(scanInit.body));
    expect(payload).toMatchObject({
      api_football_scan_scope: "global",
      api_football_fixture_error: { code: "PROVIDER_ERROR" },
      api_football_fixtures: [],
      api_football_odds: [],
      api_football_history: [],
    });
    expect(payload.api_football_history_stats.error.message).toContain("Lokalny limit");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("api-sports.io"))).toBe(false);
  });

  it("lets a saved GLOBAL browser key try its own network during a Worker shared-IP cooldown", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDB());
    const key = "test-api-football-key-123456789012345";
    saveBrowserApiFootballKey(key);
    const scanDate = brusselsDateKey();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({
        blocked: true,
        blocked_until: "2026-12-24T04:30:46.000Z",
        source: "results_sync",
        failure_code: "RATE_LIMIT",
      }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        errors: [],
        response: [],
        results: 0,
        paging: { current: 1, total: 1 },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }))
      .mockResolvedValueOnce(ok({
        scan_id: "global-local-browser-1",
        global_analysis_only: true,
        scan_scope: "global",
        matches_found: 0,
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", true, false)).resolves.toMatchObject({
      scan_id: "global-local-browser-1",
      global_analysis_only: true,
      scan_scope: "global",
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/api-football/cooldown");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/d1/scan/latest?date=" + scanDate + "&scope=global");
    const [fixtureUrl, fixtureInit] = fetchMock.mock.calls[2] as [string, RequestInit];
        expect(String(fixtureUrl)).toContain("v3.football.api-sports.io/fixtures?date=" + scanDate);
    expect(String(fixtureUrl)).not.toContain("from=");
    expect(String(fixtureUrl)).not.toContain("to=");
    expect(new Headers(fixtureInit.headers).get("x-apisports-key")).toBe(key);
    const [scanUrl, scanInit] = fetchMock.mock.calls[3] as [string, RequestInit];
    expect(scanUrl).toBe("/api/d1/scan/run");
    const payload = JSON.parse(String(scanInit.body));
    expect(payload).toMatchObject({
      api_football_source: "browser",
      api_football_date: scanDate,
      api_football_scan_scope: "global",
      api_football_fixtures: [],
      api_football_odds: [],
      api_football_odds_complete: true,
    });
    expect(payload.api_football_fixture_error).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain(key);
  });

  it("accepts an already-running result sync as a retryable in-progress response", async () => {
    const payload = {
      ok: true,
      run_id: "active-run-1",
      status: "running",
      retry_after_ms: 15000,
      scheduled_at: "2026-12-26T19:00:00.000Z",
      summary: { ok: true, reason: "RESULT_SYNC_ALREADY_RUNNING", phase: "running" },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(runD1ResultsSync()).resolves.toMatchObject({
      run_id: "active-run-1",
      status: "running",
      retry_after_ms: 15000,
    });
  });

  it("uses the configured Worker API-Football Pro key when no local browser key is saved", async () => {
    const scanDate = brusselsDateKey();
    window.localStorage.removeItem("moneyball.apiFootball.browserKey.v1");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ api_football_key_configured: true }))
      .mockResolvedValueOnce(ok({
        scan_id: "global-worker-pro-1",
        global_analysis_only: true,
        scan_scope: "global",
        matches_found: 102,
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", false, false)).resolves.toMatchObject({
      scan_id: "global-worker-pro-1",
      global_analysis_only: true,
      scan_scope: "global",
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/d1/api-football/cooldown");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/d1/health");
    const [scanUrl, scanInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(scanUrl).toBe("/api/d1/scan/run");
    const payload = JSON.parse(String(scanInit.body));
    expect(payload).toEqual({
      api_football_source: "worker",
      api_football_date: scanDate,
      api_football_scan_scope: "global",
    });
    expect(JSON.stringify(payload)).not.toContain("api-key");
  });

  it("uses PropLine fallback when Worker health confirms no server API-Football key", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ api_football_key_configured: false }))
      .mockResolvedValueOnce(ok({
        scan_id: "global-no-worker-key-1",
        global_analysis_only: true,
        scan_scope: "global",
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", false, false)).resolves.toMatchObject({
      scan_id: "global-no-worker-key-1",
      global_analysis_only: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [scanUrl, scanInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(scanUrl).toBe("/api/d1/scan/run");
    const payload = JSON.parse(String(scanInit.body));
    expect(payload.api_football_source).toBe("browser");
    expect(payload.api_football_fixture_error.code).toBe("PROVIDER_ERROR");
  });



  it("uses PropLine fallback when Worker health confirms no server API-Football key", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ api_football_key_configured: false }))
      .mockResolvedValueOnce(ok({
        scan_id: "global-no-worker-key-1",
        global_analysis_only: true,
        scan_scope: "global",
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", false, false)).resolves.toMatchObject({
      scan_id: "global-no-worker-key-1",
      global_analysis_only: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [scanUrl, scanInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(scanUrl).toBe("/api/d1/scan/run");
    const payload = JSON.parse(String(scanInit.body));
    expect(payload.api_football_source).toBe("browser");
    expect(payload.api_football_fixture_error.code).toBe("PROVIDER_ERROR");
  });

  it("uses the same independent fallback when the server reports a shared API-Football cooldown", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({
        blocked: true,
        blocked_until: "2026-12-23T10:30:00.000Z",
        source: "browser",
        failure_code: "RATE_LIMIT",
      }))
      .mockResolvedValueOnce(ok({ scan_id: "global-cooldown-1", global_analysis_only: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("global", false)).resolves.toMatchObject({
      scan_id: "global-cooldown-1",
      global_analysis_only: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, scanInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(scanInit.body)).api_football_fixture_error.code).toBe("RATE_LIMIT");
  });

  it("stops EUROPA before provider requests when D1 preflight reports resource pressure", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(ok({
        ready: false,
        authenticated: true,
        session_status: "authenticated",
        databases: {
          main: { binding_present: true, query_ok: true },
          predictions_a: { binding_present: true, query_ok: true },
          predictions_b: { binding_present: true, query_ok: true },
          odds: { binding_present: true, query_ok: false, error_code: "D1_OVERLOADED" },
        },
        diagnostic_stage: "database_ping",
        diagnostic_code: "D1_OVERLOADED",
        no_provider_calls: true,
        no_writes: true,
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("europe")).rejects.toThrow(
      "Nie wysłano żadnych zapytań API-Football",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
      "/api/d1/api-football/cooldown",
      expect.stringContaining("/api/d1/scan/latest?"),
      "/api/d1/scan/preflight",
    ]);
  });

  it("requires local scan staging before fetching API-Football pages", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ blocked: false, blocked_until: null, source: null, failure_code: null }))
      .mockResolvedValueOnce(ok({ scan: null }))
      .mockResolvedValueOnce(ok({
        ready: true,
        authenticated: true,
        session_status: "authenticated",
        databases: {
          main: { binding_present: true, query_ok: true },
          predictions_a: { binding_present: true, query_ok: true },
          predictions_b: { binding_present: true, query_ok: true },
          odds: { binding_present: true, query_ok: true },
        },
        diagnostic_stage: "ready",
        no_provider_calls: true,
        no_writes: true,
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("europe")).rejects.toThrow("IndexedDB");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(call => String(call[0]))).not.toContain(
      expect.stringContaining("api-sports.io"),
    );
  });

  it("runs the authenticated historical EUROPA coupon odds backfill endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok({
      ok: true,
      eligible_legs: 3,
      checked_legs: 3,
      updated_legs: 2,
      no_historical_quote: 1,
      invalid_market: 0,
      already_filled: 0,
      write_errors: 0,
      has_more: false,
      combined_odds_recalculated: false,
      bankroll_changed: false,
      settlement_status_changed: false,
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(backfillD1EuropeanPaperCouponOdds()).resolves.toMatchObject({
      updated_legs: 2,
      no_historical_quote: 1,
      bankroll_changed: false,
      settlement_status_changed: false,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/d1/coupons/odds-backfill");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(String(init.body))).toEqual({});
  });

  it("continues to stop EUROPA when the shared provider cooldown is active", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok({
      blocked: true,
      blocked_until: "2026-12-23T10:30:00.000Z",
      source: "browser",
      failure_code: "RATE_LIMIT",
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runD1DailyScan("europe")).rejects.toThrow("EUROPA pozostaje wstrzymana");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
