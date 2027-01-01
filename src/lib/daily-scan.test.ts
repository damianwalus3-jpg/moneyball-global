import { describe, expect, it } from "vitest";
import { EUROPE_DAILY_SCAN_SOURCE, EUROPE_DAILY_SCAN_REFRESH_INTERVAL_MS, GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS, canGenerateAutomaticCouponsAfterScan, isMoneyballMatchInScope, shouldKeepDailyScanClockActive, shouldRefreshEuropeanCouponEvidence, shouldRunEuropeDailyScan, shouldRunGlobalDailyScan, shouldUseIndependentGlobalOdds } from "./daily-scan";

describe("Europe and Global Beta fixture scope", () => {
  it("keeps M49 European fixtures in Europe after their shared row was last touched by Global Beta", () => {
    expect(isMoneyballMatchInScope({
      country: "Belgium",
      competition: "First Division A",
      scanSource: "API-Football Global Beta · analysis only",
      hasGlobalAnalysisPrediction: true,
    }, "europe")).toBe(true);
  });

  it("keeps explicit UEFA competitions in Europe when the provider country is not a country alias", () => {
    expect(isMoneyballMatchInScope({
      country: "World",
      competition: "UEFA Champions League",
      scanSource: "API-Football Global Beta · analysis only",
    }, "europe")).toBe(true);
  });

  it("does not mistake UEFA membership for geographic Europe", () => {
    for (const country of ["Türkiye", "Cyprus", "Israel", "Armenia", "Azerbaijan", "Georgia", "Kazakhstan"]) {
      expect(isMoneyballMatchInScope({
        country,
        competition: "Premier League",
        scanSource: "API-Football Global Beta · analysis only",
      }, "europe")).toBe(false);
    }
  });

  it("shows worldwide matches only in Global Beta unless they are geographic-Europe or explicit UEFA fixtures", () => {
    expect(isMoneyballMatchInScope({
      country: "Jamaica",
      competition: "Premier League",
      scanSource: "API-Football Global Beta · analysis only",
    }, "global")).toBe(true);
    expect(isMoneyballMatchInScope({
      country: "Jamaica",
      competition: "Premier League",
      scanSource: "API-Football Global Beta · analysis only",
    }, "europe")).toBe(false);
  });
});

describe("active scan page clock", () => {
  it("does not run an idle clock on the EUROPA page today or tomorrow", () => {
    expect(shouldKeepDailyScanClockActive({
      scope: "europe",
      dayMode: "today",
      oddsContinuationPending: false,
    })).toBe(false);
    expect(shouldKeepDailyScanClockActive({
      scope: "europe",
      dayMode: "tomorrow",
      oddsContinuationPending: false,
    })).toBe(false);
  });

  it("keeps GLOBAL's active-page clock and any pending odds continuation", () => {
    expect(shouldKeepDailyScanClockActive({
      scope: "global",
      dayMode: "today",
      oddsContinuationPending: false,
    })).toBe(true);
    expect(shouldKeepDailyScanClockActive({
      scope: "europe",
      dayMode: "tomorrow",
      oddsContinuationPending: true,
    })).toBe(true);
  });


});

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

  it("does not repeat a completed EUROPA scan before the thirty-minute refresh interval", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
      europe_scan_today: {
        started_at: new Date(now - 20 * 60_000 - 30_000).toISOString(),
        completed_at: new Date(now - 20 * 60_000).toISOString(),
        status: "completed",
      },
    }, "2026-12-16", now)).toBe(false);
  });

  it("refreshes a completed EUROPA scan after thirty minutes", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
      europe_scan_today: {
        started_at: new Date(now - EUROPE_DAILY_SCAN_REFRESH_INTERVAL_MS - 30_000).toISOString(),
        completed_at: new Date(now - EUROPE_DAILY_SCAN_REFRESH_INTERVAL_MS).toISOString(),
        status: "completed",
      },
    }, "2026-12-16", now)).toBe(true);
  });

  it("uses the nested EUROPA timestamp even when GLOBAL is the latest overall scan", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: "API-Football Global Beta · analysis only",
      europe_scan_today: {
        started_at: new Date(now - 20 * 60_000).toISOString(),
        completed_at: new Date(now - 20 * 60_000).toISOString(),
        status: "completed",
      },
    }, "2026-12-16", now)).toBe(false);
  });

  it("does not duplicate a currently running EUROPA scan within its ten-minute lease", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
      europe_scan_today: {
        started_at: new Date(now - 5 * 60_000).toISOString(),
        status: "started",
      },
    }, "2026-12-16", now)).toBe(false);
  });

  it("does not automatically retry a stale started EUROPA scan after ten minutes", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
      europe_scan_today: {
        started_at: new Date(now - 11 * 60_000).toISOString(),
        status: "started",
      },
    }, "2026-12-16", now)).toBe(false);
  });

  it("requires a manual retry for failed or partial EUROPA runs", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    for (const status of ["failed", "partial"]) {
      expect(shouldRunEuropeDailyScan({
        scan_date: "2026-12-16",
        source: EUROPE_DAILY_SCAN_SOURCE,
        europe_scan_today: {
          started_at: new Date(now - 60 * 60_000).toISOString(),
          status,
        },
      }, "2026-12-16", now)).toBe(false);
    }
  });

  it("keeps the legacy once-per-day guard when older payloads omit nested scan timestamps", () => {
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
      europe_scan_completed_today: true,
    }, "2026-12-16")).toBe(false);
    expect(shouldRunEuropeDailyScan({
      scan_date: "2026-12-16",
      source: EUROPE_DAILY_SCAN_SOURCE,
    }, "2026-12-16")).toBe(false);
  });
});


describe("European coupon evidence refresh", () => {
  const base = {
    scope: "europe" as const,
    scanRunId: "scan-123",
    targetDate: "2026-12-28",
    today: "2026-12-28",
  };

  it("skips the redundant evidence rebuild immediately after a completed same-day scan", () => {
    expect(shouldRefreshEuropeanCouponEvidence({ ...base, refreshEnabled: false })).toBe(false);
  });

  it("fails closed unless later evidence refresh is explicitly enabled", () => {
    expect(shouldRefreshEuropeanCouponEvidence(base)).toBe(false);
    expect(shouldRefreshEuropeanCouponEvidence({ ...base, refreshEnabled: true })).toBe(true);
  });

  it("never runs the same-day evidence refresh for tomorrow or GLOBAL", () => {
    expect(shouldRefreshEuropeanCouponEvidence({
      ...base,
      targetDate: "2026-12-29",
    })).toBe(false);
    expect(shouldRefreshEuropeanCouponEvidence({
      ...base,
      scope: "global",
    })).toBe(false);
  });

  it("does not refresh evidence without a completed scan ID or during G6 bootstrap", () => {
    expect(shouldRefreshEuropeanCouponEvidence({ ...base, scanRunId: null })).toBe(false);
    expect(shouldRefreshEuropeanCouponEvidence({ ...base, bootstrapG6: true })).toBe(false);
  });
});

describe("automatic coupon generation readiness", () => {
  it("waits for more odds pages when no fresh stored quotes are available", () => {
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: false })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: false, freshBookmakerQuotes: 0 })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true })).toBe(true);
  });

  it("allows EUROPA outcome-only coupon tracking after a successful scan without waiting for any odds pages", () => {
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 0,
      historyComplete: false,
      historyRequired: false,
      allowStatisticalCouponsWithoutOdds: true,
    })).toBe(true);
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 0,
      historyComplete: false,
      historyRequired: true,
      allowStatisticalCouponsWithoutOdds: true,
    })).toBe(false);
  });

  it("allows a safe generator attempt from existing fresh quotes when new odds pagination fails", () => {
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 84,
      historyComplete: true,
    })).toBe(true);
  });

  it("still blocks when explicitly requested team history is incomplete", () => {
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 84,
      historyComplete: false,
    })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true, historyComplete: false })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: true, historyComplete: true })).toBe(true);
  });

  it("does not treat invalid or negative quote counts as fresh evidence", () => {
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: false, freshBookmakerQuotes: -1 })).toBe(false);
    expect(canGenerateAutomaticCouponsAfterScan({ oddsComplete: false, freshBookmakerQuotes: 1.5 })).toBe(false);
  });

  it("does not block GLOBAL quote preflight when optional browser history is incomplete", () => {
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: true,
      historyComplete: false,
      historyRequired: false,
    })).toBe(true);
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 84,
      historyComplete: false,
      historyRequired: false,
    })).toBe(true);
    expect(canGenerateAutomaticCouponsAfterScan({
      oddsComplete: false,
      freshBookmakerQuotes: 0,
      historyComplete: false,
      historyRequired: false,
    })).toBe(false);
  });

  it("keeps compatible behavior for scan sources without pagination/history fields", () => {
    expect(canGenerateAutomaticCouponsAfterScan({})).toBe(true);
  });
});


describe("GLOBAL independent odds fallback", () => {
  it("prefers the configured Worker API-Football key when no local browser key exists and cooldown is clear", () => {
    expect(shouldUseIndependentGlobalOdds({
      localApiKeySaved: false,
      apiFootballQuotaBlocked: false,
    })).toBe(false);
  });

  it("uses PropLine when no local browser key exists and the shared Worker cooldown is active", () => {
    expect(shouldUseIndependentGlobalOdds({
      localApiKeySaved: false,
      apiFootballQuotaBlocked: true,
    })).toBe(true);
  });

  it("keeps the browser-direct path when the Worker cooldown is active but a local key exists", () => {
    expect(shouldUseIndependentGlobalOdds({
      localApiKeySaved: true,
      apiFootballQuotaBlocked: true,
    })).toBe(false);
  });

  it("keeps the normal browser API-Football path when key and quota are available", () => {
    expect(shouldUseIndependentGlobalOdds({
      localApiKeySaved: true,
      apiFootballQuotaBlocked: false,
    })).toBe(false);
  });
});

describe("active GLOBAL odds refresh cadence", () => {
  const now = Date.parse("2026-12-25T15:00:00.000Z");

  it("starts a GLOBAL scan when none has completed for the current Brussels day", () => {
    expect(shouldRunGlobalDailyScan(null, now)).toBe(true);
    expect(shouldRunGlobalDailyScan({ global_scan_today: null }, now)).toBe(true);
  });

  it("does not repeat a completed GLOBAL scan before the three-hour provider refresh interval", () => {
    expect(shouldRunGlobalDailyScan({
      global_scan_today: {
        started_at: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        completed_at: new Date(now - 2 * 60 * 60 * 1000 + 30_000).toISOString(),
        status: "completed",
      },
    }, now)).toBe(false);
  });

  it("refreshes a completed GLOBAL scan after three hours", () => {
    expect(shouldRunGlobalDailyScan({
      global_scan_today: {
        started_at: new Date(now - GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS - 60_000).toISOString(),
        completed_at: new Date(now - GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS).toISOString(),
        status: "completed",
      },
    }, now)).toBe(true);
  });

  it("does not start a duplicate while an existing GLOBAL scan is still within its ten-minute lease", () => {
    expect(shouldRunGlobalDailyScan({
      global_scan_today: {
        started_at: new Date(now - 5 * 60_000).toISOString(),
        status: "started",
      },
    }, now)).toBe(false);
  });

  it("allows a stale in-progress GLOBAL scan to be resumed after ten minutes", () => {
    expect(shouldRunGlobalDailyScan({
      global_scan_today: {
        started_at: new Date(now - 11 * 60_000).toISOString(),
        status: "started",
      },
    }, now)).toBe(true);
  });

  it("uses the start timestamp if a terminal scan has no completion timestamp", () => {
    expect(shouldRunGlobalDailyScan({
      global_scan_today: {
        started_at: new Date(now - GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS).toISOString(),
        status: "failed",
      },
    }, now)).toBe(true);
  });
});
