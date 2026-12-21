import { describe, expect, it } from "vitest";
import {
  buildMegaPackageMarketBacktest,
  type SettledMegaCandidateRow,
} from "./d1-mega-package-market-backtest";

function settledCandidate(
  dayIndex: number,
  fixtureIndex: number,
  overrides: Record<string, unknown> = {},
): SettledMegaCandidateRow {
  const kickoff = new Date(Date.parse("2026-01-01T12:00:00.000Z") + dayIndex * 86_400_000);
  const kickoffAt = kickoff.toISOString();
  const createdAt = new Date(kickoff.getTime() - 45 * 60_000).toISOString();
  const capturedAt = new Date(kickoff.getTime() - 50 * 60_000).toISOString();
  const modelProbability = fixtureIndex <= 3 ? 96 - fixtureIndex : 90 - fixtureIndex;
  const marketProbability = fixtureIndex <= 3 ? 95 - fixtureIndex : 78 + fixtureIndex;
  return {
    id: "p-" + dayIndex + "-" + fixtureIndex,
    match_id: "m-" + dayIndex + "-" + fixtureIndex,
    kickoff_at: kickoffAt,
    market: "1X2",
    selection: "1",
    probability: modelProbability,
    odds: 1.8,
    verdict: "WYBRANY",
    settlement_status: fixtureIndex % 3 === 0 ? "won" : "lost",
    verified: 1,
    created_at: createdAt,
    data_coverage: {
      ev_percent: 5,
      odds_locked: true,
      odds_status: "CONFIRMED",
      odds_phase: "prematch",
      odds_suspended: false,
      market_consensus_snapshot: {
        market: "1X2",
        selection: "1",
        probability_percent: marketProbability,
        bookmakers: 2,
        captured_at: capturedAt,
        snapshot_spread_ms: 60_000,
        kickoff_at: kickoffAt,
        method: "PROPORTIONAL_NO_VIG_MEDIAN",
      },
    },
    ...overrides,
  } as SettledMegaCandidateRow;
}

describe("settled MEGA package market-ranking backtest", () => {
  it("compares four ranking strategies on the same fixtures and keeps promotion disabled", () => {
    const rows = Array.from({ length: 100 }, (_, day) =>
      Array.from({ length: 12 }, (_, index) => settledCandidate(day, index + 1)),
    ).flat();

    const report = buildMegaPackageMarketBacktest(rows);
    expect(report.status).toBe("reviewable");
    expect(report.eligible_days).toBe(100);
    expect(report.paired_days).toBe(100);
    expect(report.packages_per_day).toBe(2);
    expect(report.legs_per_package).toBe(3);
    expect(report.minimum_validation_holdout_packages).toBe(30);
    expect(report.strategies.map(item => item.strategy)).toEqual([
      "MODEL_PROBABILITY",
      "MARKET_FAIR_PROBABILITY",
      "BLENDED_50_50",
      "CONSERVATIVE_MIN",
    ]);
    for (const strategy of report.strategies) {
      expect(strategy.development.mega_packages.packages).toBe(120);
      expect(strategy.validation.mega_packages.packages).toBe(40);
      expect(strategy.holdout.mega_packages.packages).toBe(40);
    }
    expect(report.development_winner).not.toBeNull();
    expect(report.live_promotion_allowed).toBe(false);
  });

  it("uses the current decision odds, EV and consensus snapshot instead of the immutable historic lock", () => {
    const rows = Array.from({ length: 12 }, (_, index) => {
      const row = settledCandidate(0, index + 1);
      const coverage = row.data_coverage as Record<string, unknown>;
      const historicSnapshot = coverage["market_consensus_snapshot"] as Record<string, unknown>;
      const createdAt = Date.parse(String(row.created_at));
      const capturedAt = new Date(createdAt - 5 * 60_000).toISOString();
      return {
        ...row,
        odds: 1.2,
        data_coverage: {
          ...coverage,
          ev_percent: -5,
          decision_quote_status: "FRESH_CONFIRMED",
          decision_quote_odds: 1.8,
          decision_quote_ev_percent: 5,
          decision_quote_source: "API-Football",
          decision_quote_bookmaker: "Bwin",
          decision_quote_captured_at: capturedAt,
          decision_quote_provider_polled_at: capturedAt,
          decision_quote_price_timestamp: capturedAt,
          decision_quote_phase: "prematch",
          decision_quote_suspended: false,
          decision_market_consensus_status: "FRESH_COMPLETE",
          market_consensus_snapshot: {
            ...historicSnapshot,
            captured_at: new Date(createdAt + 60_000).toISOString(),
          },
          decision_market_consensus_snapshot: {
            ...historicSnapshot,
            captured_at: capturedAt,
          },
        },
      };
    });
    const report = buildMegaPackageMarketBacktest(rows);
    expect(report.eligible_days).toBe(1);
    expect(report.status).toBe("insufficient_sample");
  });

  it("validates a refreshed decision against its own timestamp, not the original prediction creation time", () => {
    const rows = Array.from({ length: 12 }, (_, index) => {
      const row = settledCandidate(0, index + 1);
      const kickoff = Date.parse(row.kickoff_at);
      const originalCreatedAt = kickoff - 8 * 60 * 60 * 1000;
      const decisionAt = kickoff - 45 * 60 * 1000;
      const quoteCapturedAt = new Date(kickoff - 50 * 60 * 1000).toISOString();
      const quoteSnapshot = {
        market: "1X2",
        selection: "1",
        probability_percent: 67,
        bookmakers: 2,
        captured_at: new Date(kickoff - 55 * 60 * 1000).toISOString(),
        snapshot_spread_ms: 60_000,
        kickoff_at: row.kickoff_at,
        method: "PROPORTIONAL_NO_VIG_MEDIAN",
      };
      return {
        ...row,
        created_at: new Date(originalCreatedAt).toISOString(),
        odds: 1.2,
        data_coverage: {
          decision_quote_status: "FRESH_CONFIRMED",
          decision_quote_decided_at: new Date(decisionAt).toISOString(),
          decision_quote_odds: 1.8,
          decision_quote_ev_percent: 5,
          decision_quote_source: "API-Football",
          decision_quote_bookmaker: "Bwin",
          decision_quote_captured_at: quoteCapturedAt,
          decision_quote_provider_polled_at: quoteCapturedAt,
          decision_quote_price_timestamp: quoteCapturedAt,
          decision_quote_phase: "prematch",
          decision_quote_suspended: false,
          decision_market_consensus_status: "FRESH_COMPLETE",
          decision_market_consensus_snapshot: quoteSnapshot,
          // No confirmed original quote lock: the latest decision quote itself
          // is the valid evidence used by this backtest row.
          odds_locked: false,
          odds_status: "MISSING",
        },
      };
    });
    const report = buildMegaPackageMarketBacktest(rows);
    expect(report.eligible_days).toBe(1);

    const quoteAfterDecision = rows.map(row => {
      const coverage = row.data_coverage as Record<string, unknown>;
      return {
        ...row,
        data_coverage: {
          ...coverage,
          decision_quote_captured_at: new Date(Date.parse(String(coverage["decision_quote_decided_at"])) + 60_000).toISOString(),
        },
      };
    });
    expect(buildMegaPackageMarketBacktest(quoteAfterDecision).eligible_days).toBe(0);
  });

  it("does not fall back to an old consensus snapshot when the current decision lacks a complete one", () => {
    const rows = Array.from({ length: 12 }, (_, index) => {
      const row = settledCandidate(0, index + 1);
      const coverage = row.data_coverage as Record<string, unknown>;
      const createdAt = Date.parse(String(row.created_at));
      const capturedAt = new Date(createdAt - 5 * 60_000).toISOString();
      return {
        ...row,
        odds: 1.2,
        data_coverage: {
          ...coverage,
          ev_percent: -5,
          decision_quote_status: "FRESH_CONFIRMED",
          decision_quote_odds: 1.8,
          decision_quote_ev_percent: 5,
          decision_quote_source: "API-Football",
          decision_quote_bookmaker: "Bwin",
          decision_quote_captured_at: capturedAt,
          decision_quote_provider_polled_at: capturedAt,
          decision_quote_price_timestamp: capturedAt,
          decision_quote_phase: "prematch",
          decision_quote_suspended: false,
          decision_market_consensus_status: "UNAVAILABLE",
          decision_market_consensus_snapshot: null,
        },
      };
    });
    const report = buildMegaPackageMarketBacktest(rows);
    expect(report.eligible_days).toBe(0);
    expect(report.status).toBe("insufficient_sample");
  });

  it("excludes candidates without complete, synchronized pre-match odds and EV evidence", () => {
    const rows = Array.from({ length: 12 }, (_, index) => settledCandidate(0, index + 1));
    const invalid = [
      settledCandidate(0, 1, { data_coverage: { ev_percent: 5, odds_locked: true, odds_status: "CONFIRMED", odds_phase: "prematch" } }),
      settledCandidate(0, 2, { data_coverage: { ev_percent: 2, odds_locked: true, odds_status: "CONFIRMED", odds_phase: "prematch" } }),
      settledCandidate(0, 3, { data_coverage: { ev_percent: 5, odds_locked: true, odds_status: "CONFIRMED", odds_phase: "prematch", market_consensus_snapshot: {
        market: "1X2", selection: "1", probability_percent: 70, bookmakers: 1,
        captured_at: "2026-01-01T11:10:00.000Z", snapshot_spread_ms: 0,
        kickoff_at: "2026-01-01T12:00:00.000Z", method: "PROPORTIONAL_NO_VIG_MEDIAN",
      } } }),
    ];
    const report = buildMegaPackageMarketBacktest([...rows.slice(0, 8), ...invalid]);
    expect(report.status).toBe("insufficient_sample");
    expect(report.eligible_days).toBe(0);
    expect(report.live_promotion_allowed).toBe(false);
  });

  it("rejects a snapshot captured after kickoff or with a synchronization spread over 15 minutes", () => {
    const rows = Array.from({ length: 12 }, (_, index) => settledCandidate(0, index + 1));
    const late = settledCandidate(0, 12, {
      data_coverage: {
        ev_percent: 5, odds_locked: true, odds_status: "CONFIRMED", odds_phase: "prematch",
        market_consensus_snapshot: {
          market: "1X2", selection: "1", probability_percent: 80, bookmakers: 2,
          captured_at: "2026-01-01T12:01:00.000Z", snapshot_spread_ms: 60_000,
          kickoff_at: "2026-01-01T12:00:00.000Z", method: "PROPORTIONAL_NO_VIG_MEDIAN",
        },
      },
    });
    const spread = settledCandidate(0, 11, {
      data_coverage: {
        ev_percent: 5, odds_locked: true, odds_status: "CONFIRMED", odds_phase: "prematch",
        market_consensus_snapshot: {
          market: "1X2", selection: "1", probability_percent: 80, bookmakers: 2,
          captured_at: "2026-01-01T11:10:00.000Z", snapshot_spread_ms: 16 * 60_000,
          kickoff_at: "2026-01-01T12:00:00.000Z", method: "PROPORTIONAL_NO_VIG_MEDIAN",
        },
      },
    });
    const report = buildMegaPackageMarketBacktest([...rows.slice(0, 8), spread, late, settledCandidate(0, 9, { data_coverage: { ev_percent: 1 } }), settledCandidate(0, 10, { data_coverage: { odds_locked: false } })]);
    expect(report.status).toBe("insufficient_sample");
    expect(report.eligible_days).toBe(0);
  });
});
