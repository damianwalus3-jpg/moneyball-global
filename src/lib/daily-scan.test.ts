import { describe, expect, it } from "vitest";
import { EUROPE_DAILY_SCAN_SOURCE, shouldRunEuropeDailyScan } from "./daily-scan";

describe("daily European scan version gate", () => {
  it("runs if there is no scan for today", () => {
    expect(shouldRunEuropeDailyScan(null, "2026-12-16")).toBe(true);
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-15", source: EUROPE_DAILY_SCAN_SOURCE }, "2026-12-16")).toBe(true);
  });

  it("replaces a same-day legacy FootyNomad scan with the full API-Football scan", () => {
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-16", source: "FootyNomad + D1 Poisson" }, "2026-12-16")).toBe(true);
  });

  it("does not automatically repeat today's full European scan", () => {
    expect(shouldRunEuropeDailyScan({ scan_date: "2026-12-16", source: EUROPE_DAILY_SCAN_SOURCE }, "2026-12-16")).toBe(false);
  });
});
