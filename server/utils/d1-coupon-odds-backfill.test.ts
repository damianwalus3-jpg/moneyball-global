import { describe, expect, it } from "vitest";
import type { HistoricalPrematchQuoteRow } from "./d1-historical-coupon-odds";
import {
  normalizeCouponOddsBackfillMarket,
  selectHistoricalCouponOddsBackfillQuote,
} from "./d1-coupon-odds-backfill";

const createdAt = "2027-01-02T09:00:00.000Z";
const kickoffAt = "2027-01-02T12:00:00.000Z";

function quote(
  id: string,
  bookmaker: string,
  odds: number,
  capturedAt: string,
  overrides: Partial<HistoricalPrematchQuoteRow> = {},
): HistoricalPrematchQuoteRow {
  const capturedMs = Date.parse(capturedAt);
  return {
    id,
    source_quote_id: "source-" + id,
    match_id: "match-1",
    provider: "API-Football",
    bookmaker,
    odds,
    suspended: 0,
    phase: "prematch",
    price_timestamp: new Date(capturedMs - 20_000).toISOString(),
    provider_polled_at: new Date(capturedMs - 10_000).toISOString(),
    captured_at: capturedAt,
    mapped_market: "1X2",
    mapped_selection: "1",
    raw_quote: null,
    record_kind: "LIVE_OBSERVATION",
    ...overrides,
  };
}

describe("legacy EUROPA coupon odds backfill", () => {
  it("normalizes the legacy DC market alias without changing other markets", () => {
    expect(normalizeCouponOddsBackfillMarket(" DC ")).toBe("DOUBLE_CHANCE");
    expect(normalizeCouponOddsBackfillMarket("1X2")).toBe("1X2");
    expect(normalizeCouponOddsBackfillMarket("unsupported")).toBe("");
  });

  it("uses the latest quote across bookmakers that already existed when the coupon was created", () => {
    const olderBwin = quote("bwin-old", "Bwin Belgium", 1.82, "2027-01-02T08:54:00.000Z");
    const newerUnibet = quote("unibet-new", "Unibet Belgium", 1.31, "2027-01-02T08:59:00.000Z");
    const afterCoupon = quote("pinnacle-after", "Pinnacle", 2.4, "2027-01-02T09:01:00.000Z");

    const chosen = selectHistoricalCouponOddsBackfillQuote(
      [olderBwin, afterCoupon, newerUnibet],
      { market: "1X2", selection: "1", kickoff_at: kickoffAt, coupon_created_at: createdAt },
    );

    expect(chosen?.id).toBe("unibet-new");
    expect(chosen?.bookmaker).toBe("Unibet Belgium");
    expect(chosen?.odds).toBe(1.31);
  });

  it("does not import a price captured after the coupon creation time", () => {
    const afterCoupon = quote("after", "Unibet", 1.55, "2027-01-02T09:00:01.000Z");
    expect(selectHistoricalCouponOddsBackfillQuote(
      [afterCoupon],
      { market: "1X2", selection: "1", kickoff_at: kickoffAt, coupon_created_at: createdAt },
    )).toBeNull();
  });

  it("matches the exact market and selection and rejects suspended prices", () => {
    const wrongSelection = quote("wrong-selection", "Bwin", 1.8, "2027-01-02T08:58:00.000Z", {
      mapped_selection: "2",
    });
    const suspended = quote("suspended", "Unibet", 1.6, "2027-01-02T08:59:00.000Z", {
      suspended: 1,
    });
    expect(selectHistoricalCouponOddsBackfillQuote(
      [wrongSelection, suspended],
      { market: "1X2", selection: "1", kickoff_at: kickoffAt, coupon_created_at: createdAt },
    )).toBeNull();
  });

  it("does not assign a quote when coupon creation was at or after kickoff", () => {
    expect(selectHistoricalCouponOddsBackfillQuote(
      [quote("before", "Bwin", 1.8, "2027-01-02T08:59:00.000Z")],
      {
        market: "1X2",
        selection: "1",
        kickoff_at: "2027-01-02T08:59:00.000Z",
        coupon_created_at: createdAt,
      },
    )).toBeNull();
  });
});
