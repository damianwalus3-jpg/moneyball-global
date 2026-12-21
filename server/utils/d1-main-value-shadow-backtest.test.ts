import { describe, expect, it } from "vitest";
import { buildMainValueShadowBacktest, type MainValueHistoricalPick } from "./d1-main-value-shadow-backtest";

function dayPicks(day: number): MainValueHistoricalPick[] {
  const kickoff = new Date(Date.UTC(2026, 0, day, 18)).toISOString();
  const captured = new Date(Date.parse(kickoff) - 60 * 60 * 1000).toISOString();
  return [
    { fixture_key: "a-" + day, kickoff_at: kickoff, probability_percent: 90, odds: 1.2, hit: true,
      odds_captured_at: captured, odds_provider_polled_at: captured, odds_price_timestamp: captured, odds_source: "API-Football" },
    { fixture_key: "b-" + day, kickoff_at: kickoff, probability_percent: 82, odds: 1.4, hit: false,
      odds_captured_at: captured, odds_provider_polled_at: captured, odds_price_timestamp: captured },
    { fixture_key: "c-" + day, kickoff_at: kickoff, probability_percent: 76, odds: 1.6, hit: true,
      odds_captured_at: captured, odds_provider_polled_at: captured, odds_price_timestamp: captured },
    { fixture_key: "d-" + day, kickoff_at: kickoff, probability_percent: 70, odds: 1.8, hit: false,
      odds_captured_at: captured, odds_provider_polled_at: captured, odds_price_timestamp: captured },
  ];
}

describe("MAIN VALUE shadow backtest", () => {
  it("uses only fresh confirmed prematch snapshots and the existing P / EV gates", () => {
    const rows = dayPicks(1);
    rows.push({
      ...rows[0]!, fixture_key: "stale", odds: 2.5,
      odds_captured_at: "2025-01-01T00:00:00.000Z",
      odds_provider_polled_at: "2025-01-01T00:00:00.000Z",
      odds_price_timestamp: "2025-01-01T00:00:00.000Z",
    });
    const report = buildMainValueShadowBacktest(rows);
    expect(report.eligible_days).toBe(1);
    expect(report.status).toBe("insufficient_history");
    expect(report.promotion_gate_passed).toBe(false);
  });

  it("allows an older OddsPapi last-change timestamp only when capture and polling are fresh", () => {
    const rows = dayPicks(1).map((row) => {
      const kickoff = Date.parse(row.kickoff_at);
      return {
        ...row,
        odds_source: "OddsPapi",
        odds_captured_at: new Date(kickoff - 60 * 60 * 1000).toISOString(),
        odds_provider_polled_at: new Date(kickoff - 60 * 60 * 1000).toISOString(),
        odds_price_timestamp: new Date(kickoff - 36 * 60 * 60 * 1000).toISOString(),
      };
    });
    const accepted = buildMainValueShadowBacktest(rows);
    expect(accepted.eligible_days).toBe(1);

    const stalePoll = rows.map((row) => ({
      ...row,
      odds_provider_polled_at: new Date(Date.parse(row.kickoff_at) - 7 * 60 * 60 * 1000).toISOString(),
    }));
    expect(buildMainValueShadowBacktest(stalePoll).eligible_days).toBe(0);
  });

  it("still rejects a stale API-Football price timestamp", () => {
    const rows = dayPicks(1).map((row) => ({
      ...row,
      odds_source: "API-Football",
      odds_price_timestamp: new Date(Date.parse(row.kickoff_at) - 7 * 60 * 60 * 1000).toISOString(),
    }));
    expect(buildMainValueShadowBacktest(rows).eligible_days).toBe(0);
  });

  it("pairs baseline and VALUE on the same eligible days without creating live coupons", () => {
    const rows = Array.from({ length: 10 }, (_, index) => dayPicks(index + 1)).flat();
    const report = buildMainValueShadowBacktest(rows);
    expect(report.paired_days).toBe(10);
    expect(report.development.baseline.picks).toBe(18);
    expect(report.development.value.picks).toBe(18);
    expect(report.development.value.average_odds).toBeGreaterThan(report.development.baseline.average_odds!);
    expect(report.promotion_gate_passed).toBe(false);
    expect(report.policy.value).toContain("odds>=1.40");
  });

  it("can choose a higher-EV market on the same fixture without duplicating that fixture", () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      dayPicks(index + 1).slice(0, 3).flatMap((row) => [
        row,
        { ...row, probability_percent: 75, odds: 1.8, hit: false },
      ])
    ).flat();
    const report = buildMainValueShadowBacktest(rows);
    expect(report.eligible_days).toBe(10);
    expect(report.development.baseline.picks).toBe(18);
    expect(report.development.value.picks).toBe(18);
    expect(report.development.baseline.average_odds).toBe(1.4);
    expect(report.development.value.average_odds).toBe(1.8);
  });

  it("does not form a daily comparison when fewer than three VALUE candidates clear EV and odds", () => {
    const rows = dayPicks(1).map((row) => ({ ...row, odds: 1.2 }));
    const report = buildMainValueShadowBacktest(rows);
    expect(report.eligible_days).toBe(0);
    expect(report.development.baseline.picks).toBe(0);
    expect(report.development.value.picks).toBe(0);
  });
});
