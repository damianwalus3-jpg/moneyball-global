import { describe, expect, it } from "vitest";
import { hasCompleteOddsPagination, readD1ScanCompletion } from "./d1-scan-completion";

describe("readD1ScanCompletion", () => {
  it("allows EUROPA to evaluate stored prematch observations when new odds pagination is partial", () => {
    const result = readD1ScanCompletion(
      "Mecze: 9; prognozy: 93; kursy strony: 5/9 (częściowo); history_complete=true",
      "completed",
      "europe",
    );
    expect(result.oddsComplete).toBe(false);
    expect(result.historyComplete).toBe(true);
    expect(result.oddsPagesFetched).toBe(5);
    expect(result.oddsPagesTotal).toBe(9);
    expect(result.automaticCouponGenerationReady).toBe(true);
  });

  it("keeps GLOBAL's previous partial-pagination readiness gate unchanged", () => {
    const result = readD1ScanCompletion(
      "Mecze: 9; prognozy: 93; kursy strony: 5/9 (częściowo); history_complete=true",
      "completed",
      "global",
    );
    expect(result.oddsComplete).toBe(false);
    expect(result.automaticCouponGenerationReady).toBe(false);
  });

  it("allows recovery generation when odds are complete even if optional history is partial", () => {
    const result = readD1ScanCompletion(
      "Mecze: 50; prognozy: 24; kursy strony: 9/9 (pełne); teams_pending=12; history_complete=false",
      "completed",
    );
    expect(result.oddsComplete).toBe(true);
    expect(result.historyComplete).toBe(false);
    expect(result.automaticCouponGenerationReady).toBe(true);
  });

  it("allows coupon generation when every odds page and history batch is complete", () => {
    const result = readD1ScanCompletion(
      "Mecze: 9; prognozy: 93; kursy strony: 9/9 (pełne); history_complete=true",
      "completed",
    );
    expect(result.oddsComplete).toBe(true);
    expect(result.historyComplete).toBe(true);
    expect(result.automaticCouponGenerationReady).toBe(true);
  });

  it("never enables coupon generation for Global Beta analysis-only scans", () => {
    const result = readD1ScanCompletion(
      "SCAN_MODE=GLOBAL_BETA_ANALYSIS_ONLY; Mecze: 18; prognozy: 30; kursy strony: 0/0 (częściowo); history_complete=true",
      "completed",
    );
    expect(result.analysisOnly).toBe(true);
    expect(result.oddsComplete).toBe(false);
    expect(result.automaticCouponGenerationReady).toBe(false);
  });

  it("blocks a scan whose persisted status is partial even without pagination notes", () => {
    const result = readD1ScanCompletion("Mecze: 9", "partial");
    expect(result.automaticCouponGenerationReady).toBe(false);
  });

  it("keeps backward compatibility for older complete scan notes without pagination fields", () => {
    const result = readD1ScanCompletion("Mecze: 9; zatwierdzone: 3", "completed");
    expect(result.oddsComplete).toBe(true);
    expect(result.historyComplete).toBe(true);
    expect(result.automaticCouponGenerationReady).toBe(true);
  });

  it("fails closed when the page marker says full but page counts disagree", () => {
    const result = readD1ScanCompletion("kursy strony: 5/9 (pełne)", "completed", "global");
    expect(result.oddsComplete).toBe(false);
    expect(result.automaticCouponGenerationReady).toBe(false);
    const europe = readD1ScanCompletion("kursy strony: 5/9 (pełne)", "completed", "europe");
    expect(europe.oddsComplete).toBe(false);
    expect(europe.automaticCouponGenerationReady).toBe(true);
  });
});


describe("hasCompleteOddsPagination", () => {
  it("accepts only an explicit completion flag and exact page counts", () => {
    expect(hasCompleteOddsPagination({
      complete: true, pagesFetched: 9, pagesTotal: 9, eligibleFixtures: 9,
    })).toBe(true);
    expect(hasCompleteOddsPagination({
      complete: true, pagesFetched: 0, pagesTotal: 0, eligibleFixtures: 0,
    })).toBe(true);
  });

  it("fails closed when the completion flag is missing or false", () => {
    expect(hasCompleteOddsPagination({
      complete: undefined, pagesFetched: 9, pagesTotal: 9, eligibleFixtures: 9,
    })).toBe(false);
    expect(hasCompleteOddsPagination({
      complete: false, pagesFetched: 9, pagesTotal: 9, eligibleFixtures: 9,
    })).toBe(false);
  });

  it("fails closed for missing pages, inconsistent counters or non-empty slates without a page", () => {
    expect(hasCompleteOddsPagination({
      complete: true, pagesFetched: 6, pagesTotal: 9, eligibleFixtures: 9,
    })).toBe(false);
    expect(hasCompleteOddsPagination({
      complete: true, pagesFetched: 9, pagesTotal: 8, eligibleFixtures: 9,
    })).toBe(false);
    expect(hasCompleteOddsPagination({
      complete: true, pagesFetched: 0, pagesTotal: 0, eligibleFixtures: 9,
    })).toBe(false);
  });

  it("rejects malformed, negative and fractional page counters", () => {
    for (const [pagesFetched, pagesTotal] of [
      [-1, 0], [1.5, 1.5], ["9", 9], [9, Number.NaN],
    ] as const) {
      expect(hasCompleteOddsPagination({
        complete: true, pagesFetched, pagesTotal, eligibleFixtures: 1,
      })).toBe(false);
    }
  });
});
