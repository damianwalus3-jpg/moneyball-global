import { describe, expect, it } from "vitest";
import { assessCouponDecisionCandidateForScope, assessFreshCouponDecisionCandidate } from "./coupon-decision-odds";

const now = Date.parse("2026-12-22T10:00:00.000Z");

function quote(id: string, odds: number) {
  return {
    id,
    odds,
    provider: "API-Football",
    bookmaker: id.includes("pinnacle") ? "Pinnacle" : "Unibet",
    phase: "prematch",
    suspended: false,
    mapped_market: "1X2",
    mapped_selection: "1",
    captured_at: "2026-12-22T09:55:00.000Z",
    provider_polled_at: "2026-12-22T09:55:00.000Z",
    price_timestamp: "2026-12-22T09:54:00.000Z",
  };
}

function prediction(primaryOdds: number, options = [quote("primary", primaryOdds)]) {
  return {
    market: "1X2",
    selection: "1",
    data_coverage: {
      decision_quote_status: "FRESH_CONFIRMED",
      decision_quote_market: "1X2",
      decision_quote_selection: "1",
      decision_quote_id: "primary",
      decision_quote_odds: primaryOdds,
      decision_quote_source: "API-Football",
      decision_quote_bookmaker: "Unibet",
      decision_quote_captured_at: "2026-12-22T09:55:00.000Z",
      decision_quote_decided_at: "2026-12-22T09:55:01.000Z",
      decision_quote_provider_polled_at: "2026-12-22T09:55:00.000Z",
      decision_quote_price_timestamp: "2026-12-22T09:54:00.000Z",
      decision_quote_phase: "prematch",
      decision_quote_suspended: false,
      decision_quote_options: options,
    },
  };
}

describe("calibrated coupon EV preflight", () => {
  it("uses the same-scan alternative that clears standard MEGA EV after calibration", () => {
    const candidate = prediction(1.45, [
      quote("primary", 1.45),
      quote("pinnacle-qualified", 1.52),
    ]);
    const result = assessFreshCouponDecisionCandidate(candidate, 70, "MEGA", now);
    expect(result.eligible).toBe(true);
    expect(result.quote?.id).toBe("pinnacle-qualified");
    expect(result.ev_percent).toBeCloseTo(6.4, 8);
    expect(result.minimum_expected_value).toBe(0.03);
  });

  it("rejects a fresh price when calibrated probability leaves EV below +3%", () => {
    const result = assessFreshCouponDecisionCandidate(prediction(1.45), 70, "MEGA", now);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("EXPECTED_VALUE_TOO_LOW");
    expect(result.ev_percent).toBeCloseTo(1.5, 8);
  });

  it("applies the +5% gate to TADZIA using effective probability and the current quote", () => {
    expect(assessFreshCouponDecisionCandidate(prediction(1.51), 70, "TADZIA", now).eligible).toBe(true);
    const rejected = assessFreshCouponDecisionCandidate(prediction(1.48), 70, "TADZIA", now);
    expect(rejected.eligible).toBe(false);
    expect(rejected.reason).toBe("EXPECTED_VALUE_TOO_LOW");
  });

  it("applies MAIN's independent 1.40 floor without weakening its +3% EV gate", () => {
    const belowFloor = assessFreshCouponDecisionCandidate(prediction(1.39), 80, "MAIN", now);
    expect(belowFloor.eligible).toBe(false);
    expect(belowFloor.reason).toBe("MAIN_ODDS_BELOW_MINIMUM");
    const floorButLowEv = assessFreshCouponDecisionCandidate(prediction(1.4), 70, "MAIN", now);
    expect(floorButLowEv.eligible).toBe(false);
    expect(floorButLowEv.reason).toBe("EXPECTED_VALUE_TOO_LOW");
  });

  it("requires calibrated JACKPOT PRIME probability of at least 80% before checking its +5% EV quote", () => {
    const below = assessFreshCouponDecisionCandidate(prediction(1.8), 79.99, "JACKPOT", now);
    expect(below.eligible).toBe(false);
    expect(below.reason).toBe("JACKPOT_PROBABILITY_TOO_LOW");
    const atFloor = assessFreshCouponDecisionCandidate(prediction(1.32), 80, "JACKPOT", now);
    expect(atFloor.eligible).toBe(true);
    expect(atFloor.ev_percent).toBeCloseTo(5.6, 8);
  });

  it("uses the latest immutable historical bookmaker observation from retry evidence even when older than six hours", () => {
    const candidate = scopeHistoricalPrediction(1.75);
    const olderBwin = {
      ...quote("retry-bwin-old", 1.75),
      bookmaker: "Bwin Belgium",
      source_quote_id: "bwin-source-quote",
      record_kind: "LIVE_OBSERVATION" as const,
      captured_at: "2026-12-29T02:55:00.000Z",
      provider_polled_at: "2026-12-29T02:54:00.000Z",
      price_timestamp: "2026-12-29T02:53:00.000Z",
    };
    const latestUnibet = {
      ...quote("retry-unibet-latest", 1.52),
      bookmaker: "Unibet Belgium",
      source_quote_id: "unibet-source-quote",
      record_kind: "LIVE_OBSERVATION" as const,
      captured_at: "2026-12-29T03:55:00.000Z",
      provider_polled_at: "2026-12-29T03:54:00.000Z",
      price_timestamp: "2026-12-29T03:53:00.000Z",
    };
    Object.assign(candidate.data_coverage, {
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_id: null,
      coupon_retry_quote_status: "CONFIRMED_PREMATCH",
      coupon_retry_quote_market: "1X2",
      coupon_retry_quote_selection: "1",
      coupon_retry_quote_checked_at: "2026-12-29T03:56:00.000Z",
      coupon_retry_quote_id: latestUnibet.id,
      coupon_retry_quote_odds: latestUnibet.odds,
      coupon_retry_quote_source: "D1_PROVIDER_ODDS_REFRESH_V1",
      coupon_retry_quote_provider: "API-Football",
      coupon_retry_quote_bookmaker: latestUnibet.bookmaker,
      coupon_retry_quote_captured_at: latestUnibet.captured_at,
      coupon_retry_quote_provider_polled_at: latestUnibet.provider_polled_at,
      coupon_retry_quote_price_timestamp: latestUnibet.price_timestamp,
      coupon_retry_quote_phase: "prematch",
      coupon_retry_quote_suspended: false,
      coupon_retry_quote_options: [olderBwin, latestUnibet],
    });

    const result = assessCouponDecisionCandidateForScope(
      candidate, 70, "MEGA", Date.parse("2026-12-29T10:00:00.000Z"), "europe",
    );
    expect(result.eligible).toBe(true);
    expect(result.quote).toMatchObject({
      id: "retry-unibet-latest",
      sourceQuoteId: "unibet-source-quote",
      recordKind: "LIVE_OBSERVATION",
      bookmaker: "Unibet Belgium",
      odds: 1.52,
    });
  });

  it("uses a fresh incremental EUROPA D1 quote when the original scan had no quote", () => {
    const candidate = prediction(1.2);
    Object.assign(candidate.data_coverage, {
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_id: null,
      coupon_retry_quote_status: "FRESH_CONFIRMED",
      coupon_retry_quote_market: "1X2",
      coupon_retry_quote_selection: "1",
      coupon_retry_quote_checked_at: "2026-12-22T09:59:00.000Z",
      coupon_retry_quote_id: "retry-unibet",
      coupon_retry_quote_odds: 1.52,
      coupon_retry_quote_source: "D1_PROVIDER_ODDS_REFRESH_V1",
      coupon_retry_quote_provider: "API-Football",
      coupon_retry_quote_bookmaker: "Unibet",
      coupon_retry_quote_captured_at: "2026-12-22T09:55:00.000Z",
      coupon_retry_quote_provider_polled_at: "2026-12-22T09:55:00.000Z",
      coupon_retry_quote_price_timestamp: "2026-12-22T09:54:00.000Z",
      coupon_retry_quote_phase: "prematch",
      coupon_retry_quote_suspended: false,
      coupon_retry_quote_options: [quote("retry-unibet", 1.52)],
    });

    const result = assessFreshCouponDecisionCandidate(candidate, 70, "MEGA", now);
    expect(result.eligible).toBe(true);
    expect(result.quote?.id).toBe("retry-unibet");
    expect(result.ev_percent).toBeCloseTo(6.4, 8);
  });

  it("never lets an incremental EUROPA quote reprice a GLOBAL locked forecast", () => {
    const candidate = prediction(2.1, [quote("primary", 2.1)]);
    Object.assign(candidate.data_coverage, {
      global_analysis_only: true,
      decision_quote_id: "primary",
      decision_quote_odds: 2.1,
      coupon_retry_quote_status: "FRESH_CONFIRMED",
      coupon_retry_quote_market: "1X2",
      coupon_retry_quote_selection: "1",
      coupon_retry_quote_checked_at: "2026-12-22T09:59:00.000Z",
      coupon_retry_quote_id: "retry-unibet",
      coupon_retry_quote_odds: 3.4,
      coupon_retry_quote_source: "D1_PROVIDER_ODDS_REFRESH_V1",
      coupon_retry_quote_provider: "API-Football",
      coupon_retry_quote_bookmaker: "Unibet",
      coupon_retry_quote_captured_at: "2026-12-22T09:55:00.000Z",
      coupon_retry_quote_provider_polled_at: "2026-12-22T09:55:00.000Z",
      coupon_retry_quote_price_timestamp: "2026-12-22T09:54:00.000Z",
      coupon_retry_quote_phase: "prematch",
      coupon_retry_quote_suspended: false,
      coupon_retry_quote_options: [quote("retry-unibet", 3.4)],
    });

    const result = assessFreshCouponDecisionCandidate(candidate, 80, "MEGA", now);
    expect(result.eligible).toBe(true);
    expect(result.quote?.id).toBe("primary");
    expect(result.quote?.odds).toBe(2.1);
  });

  it("reuses a GLOBAL locked prematch snapshot after six hours while EUROPA keeps the freshness limit", () => {
    const global=prediction(2.1);
    Object.assign(global.data_coverage,{
      global_analysis_only:true,
      decision_quote_captured_at:"2026-12-22T02:55:00.000Z",
      decision_quote_decided_at:"2026-12-22T02:55:01.000Z",
      decision_quote_provider_polled_at:"2026-12-22T02:55:00.000Z",
      decision_quote_price_timestamp:"2026-12-22T02:54:00.000Z",
    });
    expect(assessFreshCouponDecisionCandidate(global,80,"MEGA",now).eligible).toBe(true);
    const europe=prediction(2.1);
    europe.data_coverage.decision_quote_decided_at="2026-12-22T02:55:01.000Z";
    expect(assessFreshCouponDecisionCandidate(europe,80,"MEGA",now).reason).toBe("NO_FRESH_DECISION_QUOTE");
  });

  it("never reprices a GLOBAL pick from later-scan alternatives after its first quote is locked", () => {
    const global = prediction(2.1, [
      quote("primary", 2.1),
      quote("pinnacle-later-scan", 3.4),
    ]);
    Object.assign(global.data_coverage, {
      global_analysis_only: true,
      decision_quote_id: "primary",
      decision_quote_odds: 2.1,
      decision_quote_bookmaker: "Unibet",
      decision_quote_source: "API-Football",
    });
    const result = assessFreshCouponDecisionCandidate(global, 80, "MEGA", now);
    expect(result.eligible).toBe(true);
    expect(result.quote?.id).toBe("primary");
    expect(result.quote?.odds).toBe(2.1);
    expect(result.ev_percent).toBeCloseTo(68, 8);
  });

  it("fails closed when the original GLOBAL locked price is invalid instead of switching to a later quote", () => {
    const global = prediction(2.1, [
      quote("primary", 2.1),
      quote("pinnacle-later-scan", 3.4),
    ]);
    Object.assign(global.data_coverage, {
      global_analysis_only: true,
      decision_quote_id: "primary",
      decision_quote_provider_polled_at: "invalid-timestamp",
    });
    const result = assessFreshCouponDecisionCandidate(global, 80, "MEGA", now);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("NO_FRESH_DECISION_QUOTE");
  });

  it("rejects stale scan snapshots instead of switching to arbitrary stored prices", () => {
    const stale = prediction(2.1);
    stale.data_coverage.decision_quote_decided_at = "2026-12-22T03:59:00.000Z";
    const result = assessFreshCouponDecisionCandidate(stale, 80, "MEGA", now);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("NO_FRESH_DECISION_QUOTE");
  });

  it("never permits a prediction with no current scan decision quote", () => {
    const missing = prediction(2.1);
    missing.data_coverage.decision_quote_status = "NO_FRESH_QUOTE";
    const result = assessFreshCouponDecisionCandidate(missing, 80, "MEGA", now);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("NO_FRESH_DECISION_QUOTE");
  });
});


describe("EUROPA confirmed historical pre-match decision snapshots", () => {
  const historicalNow = Date.parse("2026-12-29T10:00:00.000Z");

  function scopeHistoricalPrediction(odds: number) {
    const historical = {
      ...quote("history-observation-1", odds),
      source_quote_id: "provider-source-quote-1",
      record_kind: "LIVE_OBSERVATION" as const,
      captured_at: "2026-12-29T03:55:00.000Z",
      provider_polled_at: "2026-12-29T03:54:00.000Z",
      price_timestamp: "2026-12-29T03:53:00.000Z",
    };
    const candidate = prediction(odds, [historical]);
    Object.assign(candidate.data_coverage, {
      decision_quote_status: "CONFIRMED_PREMATCH",
      decision_quote_record_kind: "LIVE_OBSERVATION",
      decision_quote_source_quote_id: "provider-source-quote-1",
      decision_quote_id: "history-observation-1",
      decision_quote_captured_at: historical.captured_at,
      decision_quote_provider_polled_at: historical.provider_polled_at,
      decision_quote_price_timestamp: historical.price_timestamp,
      decision_quote_decided_at: "2026-12-29T03:56:00.000Z",
    });
    return { ...candidate, kickoff_at: "2026-12-29T12:00:00.000Z" };
  }

  it("accepts a saved pre-match quote older than six hours when EUROPA historical mode is enabled", () => {
    const candidate = scopeHistoricalPrediction(1.60);
    const result = assessFreshCouponDecisionCandidate(candidate, 70, "MEGA", historicalNow, true);
    expect(result.eligible).toBe(true);
    expect(result.reason).toBe("ELIGIBLE");
    expect(result.quote).toMatchObject({
      id: "history-observation-1",
      sourceQuoteId: "provider-source-quote-1",
      recordKind: "LIVE_OBSERVATION",
      odds: 1.60,
    });
    expect(result.ev_percent).toBeCloseTo(12, 8);
  });

  it("does not enable historical quotes by default or for the unchanged fresh-only caller", () => {
    const candidate = scopeHistoricalPrediction(1.60);
    expect(assessFreshCouponDecisionCandidate(candidate, 70, "MEGA", historicalNow).reason)
      .toBe("NO_FRESH_DECISION_QUOTE");
  });

  it("keeps the existing MAIN minimum odds and EV thresholds on an old price", () => {
    const belowOddsFloor = assessFreshCouponDecisionCandidate(
      scopeHistoricalPrediction(1.39), 80, "MAIN", historicalNow, true,
    );
    expect(belowOddsFloor.eligible).toBe(false);
    expect(belowOddsFloor.reason).toBe("MAIN_ODDS_BELOW_MINIMUM");

    const belowEv = assessFreshCouponDecisionCandidate(
      scopeHistoricalPrediction(1.40), 70, "MAIN", historicalNow, true,
    );
    expect(belowEv.eligible).toBe(false);
    expect(belowEv.reason).toBe("EXPECTED_VALUE_TOO_LOW");
  });

  it("uses the newest bookmaker in incremental EUROPA refresh options, not the older Bwin price", () => {
    const candidate = scopeHistoricalPrediction(1.75);
    const olderBwin = {
      ...quote("retry-bwin-old", 1.75),
      bookmaker: "Bwin Belgium",
      captured_at: "2026-12-29T09:50:00.000Z",
      provider_polled_at: "2026-12-29T09:49:00.000Z",
      price_timestamp: "2026-12-29T09:48:00.000Z",
    };
    const newerUnibet = {
      ...quote("retry-unibet-new", 1.30),
      bookmaker: "Unibet",
      captured_at: "2026-12-29T09:55:00.000Z",
      provider_polled_at: "2026-12-29T09:54:00.000Z",
      price_timestamp: "2026-12-29T09:53:00.000Z",
    };
    Object.assign(candidate.data_coverage, {
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_id: null,
      coupon_retry_quote_status: "FRESH_CONFIRMED",
      coupon_retry_quote_market: "1X2",
      coupon_retry_quote_selection: "1",
      coupon_retry_quote_checked_at: "2026-12-29T09:59:00.000Z",
      coupon_retry_quote_id: olderBwin.id,
      coupon_retry_quote_odds: olderBwin.odds,
      coupon_retry_quote_source: "D1_PROVIDER_ODDS_REFRESH_V1",
      coupon_retry_quote_provider: "API-Football",
      coupon_retry_quote_bookmaker: olderBwin.bookmaker,
      coupon_retry_quote_captured_at: olderBwin.captured_at,
      coupon_retry_quote_provider_polled_at: olderBwin.provider_polled_at,
      coupon_retry_quote_price_timestamp: olderBwin.price_timestamp,
      coupon_retry_quote_phase: "prematch",
      coupon_retry_quote_suspended: false,
      coupon_retry_quote_options: [olderBwin, newerUnibet],
    });
    const result = assessCouponDecisionCandidateForScope(
      candidate, 70, "MEGA", historicalNow, "europe",
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("EXPECTED_VALUE_TOO_LOW");
    expect(result.quote).toMatchObject({
      id: "retry-unibet-new",
      bookmaker: "Unibet",
      odds: 1.30,
    });
    expect(result.ev_percent).toBeCloseTo(-9, 8);
  });

  it("uses the newest EUROPA bookmaker quote even when an older Bwin price has higher EV", () => {
    const olderBwin = {
      ...quote("history-bwin-old", 1.75),
      bookmaker: "Bwin Belgium",
      source_quote_id: "bwin-source-quote",
      record_kind: "LIVE_OBSERVATION" as const,
      captured_at: "2026-12-29T04:55:00.000Z",
      provider_polled_at: "2026-12-29T04:54:00.000Z",
      price_timestamp: "2026-12-29T04:53:00.000Z",
    };
    const newerUnibet = {
      ...quote("history-unibet-new", 1.30),
      bookmaker: "Unibet",
      source_quote_id: "unibet-source-quote",
      record_kind: "LIVE_OBSERVATION" as const,
      captured_at: "2026-12-29T09:55:00.000Z",
      provider_polled_at: "2026-12-29T09:54:00.000Z",
      price_timestamp: "2026-12-29T09:53:00.000Z",
    };
    const base = scopeHistoricalPrediction(1.75);
    Object.assign(base.data_coverage, {
      decision_quote_status: "CONFIRMED_PREMATCH",
      decision_quote_record_kind: "LIVE_OBSERVATION",
      decision_quote_source_quote_id: olderBwin.source_quote_id,
      decision_quote_id: olderBwin.id,
      decision_quote_odds: olderBwin.odds,
      decision_quote_bookmaker: olderBwin.bookmaker,
      decision_quote_captured_at: olderBwin.captured_at,
      decision_quote_provider_polled_at: olderBwin.provider_polled_at,
      decision_quote_price_timestamp: olderBwin.price_timestamp,
      decision_quote_decided_at: "2026-12-29T04:56:00.000Z",
      decision_quote_options: [olderBwin, newerUnibet],
    });

    const result = assessCouponDecisionCandidateForScope(
      base, 70, "MEGA", historicalNow, "europe",
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("EXPECTED_VALUE_TOO_LOW");
    expect(result.quote).toMatchObject({
      id: "history-unibet-new",
      bookmaker: "Unibet",
      odds: 1.30,
    });
    expect(result.ev_percent).toBeCloseTo(-9, 8);
  });

  it("keeps GLOBAL locked snapshots on their separate existing path", () => {
    const candidate = scopeHistoricalPrediction(1.60);
    Object.assign(candidate.data_coverage, { global_analysis_only: true });
    const result = assessFreshCouponDecisionCandidate(candidate, 70, "MEGA", historicalNow, true);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("NO_FRESH_DECISION_QUOTE");
  });
});


function scopeHistoricalPrediction(odds: number) {
  const historical = {
    ...quote("history-observation-1", odds),
    source_quote_id: "provider-source-quote-1",
    record_kind: "LIVE_OBSERVATION" as const,
    captured_at: "2026-12-29T03:55:00.000Z",
    provider_polled_at: "2026-12-29T03:54:00.000Z",
    price_timestamp: "2026-12-29T03:53:00.000Z",
  };
  const candidate = prediction(odds, [historical]);
  Object.assign(candidate.data_coverage, {
    decision_quote_status: "CONFIRMED_PREMATCH",
    decision_quote_record_kind: "LIVE_OBSERVATION",
    decision_quote_source_quote_id: "provider-source-quote-1",
    decision_quote_id: "history-observation-1",
    decision_quote_captured_at: historical.captured_at,
    decision_quote_provider_polled_at: historical.provider_polled_at,
    decision_quote_price_timestamp: historical.price_timestamp,
    decision_quote_decided_at: "2026-12-29T03:56:00.000Z",
  });
  return { ...candidate, kickoff_at: "2026-12-29T12:00:00.000Z" };
}

describe("scope-aware coupon decision quote preflight", () => {
  const historicalNow = Date.parse("2026-12-29T10:00:00.000Z");

  it("uses the same confirmed historical pre-match observation in EUROPA diagnostics and selection", () => {
    const candidate = scopeHistoricalPrediction(1.60);
    const result = assessCouponDecisionCandidateForScope(
      candidate, 70, "MEGA", historicalNow, "europe",
    );
    expect(result.eligible).toBe(true);
    expect(result.reason).toBe("ELIGIBLE");
    expect(result.quote).toMatchObject({
      id: "history-observation-1",
      sourceQuoteId: "provider-source-quote-1",
      recordKind: "LIVE_OBSERVATION",
      odds: 1.60,
    });
    expect(result.ev_percent).toBeCloseTo(12, 8);
  });

  it("does not enable historical pre-match pricing for GLOBAL", () => {
    const candidate = scopeHistoricalPrediction(1.60);
    const result = assessCouponDecisionCandidateForScope(
      candidate, 70, "MEGA", historicalNow, "global",
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("NO_FRESH_DECISION_QUOTE");
    expect(result.quote).toBeNull();
  });

  it("keeps the MAIN 1.40 floor and +3% EV gate for an old EUROPA price", () => {
    const belowFloor = assessCouponDecisionCandidateForScope(
      scopeHistoricalPrediction(1.39), 80, "MAIN", historicalNow, "europe",
    );
    expect(belowFloor.reason).toBe("MAIN_ODDS_BELOW_MINIMUM");
    const belowEv = assessCouponDecisionCandidateForScope(
      scopeHistoricalPrediction(1.40), 70, "MAIN", historicalNow, "europe",
    );
    expect(belowEv.reason).toBe("EXPECTED_VALUE_TOO_LOW");
  });
});
