import { describe, expect, it } from "vitest";
import { EUROPE_DAILY_SCAN_SOURCE, canGenerateAutomaticCouponsAfterScan, shouldRunEuropeDailyScan } from "./daily-scan";

describe("daily European scan version gate", () => {
  it("runs if there is no scan for today", () => {
    expect(shouldRunEuropeDailyScan(null, "2026-12-16")).toBe(true);
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-15", source: EUROPE_DAILY_SCAN_SOURCE }, "2026-12-16")).toBe(true);
  });

  it("replaces a same-day legacy FootyNomad scan with the full API-Football scan", () => {
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-16", source: "FootyNomad + D1 Poisson" }, "2026-12-16")).toBe(true);
  });

  it("still schedules Europe after a same-day Global Beta analysis-only run", () => {
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: "API-Football Global Beta · analysis only",
    }, "2026-12-16")).toBe(true);
  });

  it("does not rerun Europe after Global Beta when a Europe scan already completed today", () => {
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: "API-Football Global Beta · analysis only",
      europe_scan_completed_today: true,
    }, "2026-12-16")).toBe(false);
  });

  it("still runs Europe after Global Beta if no Europe scan has completed today", () => {
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: "API-Football Global Beta · analysis only",
      europe_scan_completed_today: false,
    }, "2026-12-16")).toBe(true);
  });

  it("does not automatically repeat today's full European scan", () => {
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-16", source: EUROPE_DAILY_SCAN_SOURCE }, "2026-12-16")).toBe(false);
  });
});


describe("automatic coupon generation readiness", () => {
  it("waits until all bookmaker odds pages have been fetched", () => {
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: false })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true })).toBe(true);
  });

  it("waits when an explicitly requested team-history batch is incomplete", () => {
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true, historyComplete: false })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true, historyComplete: true })).toBe(true);
  });

  it("keeps compatible behavior for scan sources without pagination/history fields", () => {
    expect(canGenerateAutomaticCouponsAfterScan({})).toBe(true);
  });
});
