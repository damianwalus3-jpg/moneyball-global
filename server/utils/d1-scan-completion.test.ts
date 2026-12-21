import { describe, expect, it } from "vitest";
import { readD1ScanCompletion } from "./d1-scan-completion";

describe("readD1ScanCompletion", () => {
  it("blocks coupon generation while bookmaker odds pagination is partial", () => {
    const result = readD1ScanCompletion(
      "Mecze: 9; prognozy: 93; kursy strony: 5/9 (częściowo); history_complete=true",
      "completed",
    );
    expect(result.oddsComplete).toBe(false);
    expect(result.historyComplete).toBe(true);
    expect(result.oddsPagesFetched).toBe(5);
    expect(result.oddsPagesTotal).toBe(9);
    expect(result.automaticCouponGenerationReady).toBe(false);
  });

  it("allows coupon generation only when every odds page and history batch is complete", () => {
    const result = readD1ScanCompletion(
      "Mecze: 9; prognozy: 93; kursy strony: 9/9 (pełne); history_complete=true",
      "completed",
    );
    expect(result.oddsComplete).toBe(true);
    expect(result.historyComplete).toBe(true);
    expect(result.automaticCouponGenerationReady).toBe(true);
  });

  it("blocks when the requested team-history batch remains incomplete", () => {
    const result = readD1ScanCompletion(
      "kursy strony: 9/9 (pełne); teams_pending=4; history_complete=false",
      "completed",
    );
    expect(result.oddsComplete).toBe(true);
    expect(result.historyComplete).toBe(false);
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
    const result = readD1ScanCompletion("kursy strony: 5/9 (pełne)", "completed");
    expect(result.oddsComplete).toBe(false);
    expect(result.automaticCouponGenerationReady).toBe(false);
  });
});
