import { describe, expect, it } from "vitest";
import { buildCouponOddsMovementAudit, type CouponOddsObservation } from "./coupon-market-observation";

function observation(
  id: string,
  capturedAt: string,
  odds: number,
  extra: Partial<CouponOddsObservation> = {},
): CouponOddsObservation {
  return {
    observation_id: id,
    source_quote_id: "quote-1",
    match_id: "match-1",
    kickoff_at: "2026-12-29T20:00:00.000Z",
    home_team: "Team A",
    away_team: "Team B",
    competition: "Premier League",
    provider: "API-Football",
    bookmaker: "Bwin Belgium",
    odds,
    phase: "prematch",
    suspended: 0,
    mapped_market: "1X2",
    mapped_selection: "1",
    price_timestamp: capturedAt,
    provider_polled_at: capturedAt,
    captured_at: capturedAt,
    record_kind: "LIVE_OBSERVATION",
    ...extra,
  };
}

describe("append-only coupon odds movement audit", () => {
  it("calculates price movement and a qualified pre-match CLV from two live observations", () => {
    const result = buildCouponOddsMovementAudit([
      observation("open", "2026-12-29T10:00:00.000Z", 2.0),
      observation("close", "2026-12-29T19:00:00.000Z", 1.8),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.movement_percent).toBeCloseTo(-10, 8);
    expect(result[0]?.clv_percent).toBeCloseTo(11.111111, 5);
    expect(result[0]?.clv_status).toBe("QUALIFIED");
    expect(result[0]?.observations).toBe(2);
  });

  it("does not describe a legacy cache baseline as price movement", () => {
    const result = buildCouponOddsMovementAudit([
      observation("baseline", "2026-12-29T10:00:00.000Z", 2.0, { record_kind: "BASELINE_CACHE" }),
      observation("only-live", "2026-12-29T19:00:00.000Z", 1.8),
    ]);
    expect(result).toHaveLength(0);
  });

  it("does not compute a closing-line value from observations outside the final six-hour window", () => {
    const result = buildCouponOddsMovementAudit([
      observation("open", "2026-12-29T08:00:00.000Z", 2.0),
      observation("last", "2026-12-29T12:00:00.000Z", 1.9),
    ]);
    expect(result[0]?.clv_percent).toBeNull();
    expect(result[0]?.clv_status).toBe("NOT_NEAR_KICKOFF");
  });

  it("ignores suspended, in-play and post-kickoff observations", () => {
    const result = buildCouponOddsMovementAudit([
      observation("a", "2026-12-29T10:00:00.000Z", 2.0),
      observation("suspended", "2026-12-29T11:00:00.000Z", 1.9, { suspended: 1 }),
      observation("live", "2026-12-29T12:00:00.000Z", 1.8, { phase: "in_play" }),
      observation("after", "2026-12-29T20:30:00.000Z", 1.7),
    ]);
    expect(result).toHaveLength(0);
  });
});
