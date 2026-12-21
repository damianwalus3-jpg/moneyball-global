import { describe, expect, it } from "vitest";
import { validateApiFootballPaginationPage } from "./api-football-pagination";

describe("API-Football odds pagination metadata", () => {
  it("accepts a valid first page and a consistent subsequent page", () => {
    expect(validateApiFootballPaginationPage({
      requestedPage: 1,
      reportedTotal: 4,
    })).toEqual({ ok: true, total: 4 });
    expect(validateApiFootballPaginationPage({
      requestedPage: 2,
      reportedTotal: 4,
      expectedTotal: 4,
    })).toEqual({ ok: true, total: 4 });
    expect(validateApiFootballPaginationPage({
      requestedPage: 4,
      reportedTotal: 4,
      expectedTotal: 4,
    })).toEqual({ ok: true, total: 4 });
  });

  it("does not mistake missing paging metadata for a one-page response", () => {
    expect(validateApiFootballPaginationPage({
      requestedPage: 1,
      reportedTotal: undefined,
    })).toEqual({ ok: false, reason: "MISSING_TOTAL" });
    expect(validateApiFootballPaginationPage({
      requestedPage: 1,
      reportedTotal: null,
    })).toEqual({ ok: false, reason: "MISSING_TOTAL" });
  });

  it("rejects malformed, fractional, zero, negative and string totals", () => {
    for (const reportedTotal of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", ""]) {
      expect(validateApiFootballPaginationPage({
        requestedPage: 1,
        reportedTotal,
      }).ok).toBe(false);
    }
  });

  it("rejects a page number above the provider's declared total", () => {
    expect(validateApiFootballPaginationPage({
      requestedPage: 3,
      reportedTotal: 2,
    })).toEqual({ ok: false, reason: "PAGE_EXCEEDS_TOTAL" });
  });

  it("rejects changing the total during pagination or across a resumed scan", () => {
    expect(validateApiFootballPaginationPage({
      requestedPage: 2,
      reportedTotal: 5,
      expectedTotal: 4,
    })).toEqual({ ok: false, reason: "TOTAL_CHANGED" });
  });

  it("rejects an invalid requested page", () => {
    for (const requestedPage of [0, -1, 1.2, Number.NaN, "1"]) {
      expect(validateApiFootballPaginationPage({
        requestedPage,
        reportedTotal: 1,
      })).toEqual({ ok: false, reason: "INVALID_REQUESTED_PAGE" });
    }
  });
});
