import {
  selectLatestConfirmedPrematchQuoteForExpectedValue,
  type HistoricalPrematchQuoteRow,
} from "./d1-historical-coupon-odds";
import { isOddsPapiStoredQuoteMappingValid } from "./d1-oddspapi";

export interface HistoricalCouponOddsBackfillTarget {
  market: string;
  selection: string;
  kickoff_at: string;
  coupon_created_at: string;
}

export function normalizeCouponOddsBackfillMarket(value: unknown): string {
  const market = String(value ?? "").trim().toUpperCase();
  if (market === "DC") return "DOUBLE_CHANCE";
  if (market === "1X2" || market === "DOUBLE_CHANCE" || market === "GOALS") return market;
  return "";
}

/**
 * Recover only a price that was already present in immutable provider history
 * at the exact time the legacy EUROPA PAPER coupon was created.
 *
 * The selection is timestamp-first across all bookmakers. No EV-based fallback
 * is allowed: if the newest quote was not good enough, it is still the evidence
 * that existed at creation time. A quote captured later is never backfilled.
 */
export function selectHistoricalCouponOddsBackfillQuote(
  rows: readonly HistoricalPrematchQuoteRow[],
  target: HistoricalCouponOddsBackfillTarget,
): HistoricalPrematchQuoteRow | null {
  const market = normalizeCouponOddsBackfillMarket(target.market);
  const selection = String(target.selection ?? "").trim().toUpperCase();
  const createdAtMs = Date.parse(String(target.coupon_created_at ?? ""));
  const kickoffAt = String(target.kickoff_at ?? "").trim();
  const kickoffMs = Date.parse(kickoffAt);
  if (!market || !selection || !Number.isFinite(createdAtMs) ||
      !Number.isFinite(kickoffMs) || kickoffMs <= createdAtMs) return null;

  const exactMarketRows = rows.filter(row => {
    if (normalizeCouponOddsBackfillMarket(row.mapped_market) !== market ||
        String(row.mapped_selection ?? "").trim().toUpperCase() !== selection) return false;
    if (String(row.provider ?? "").trim().toLowerCase() === "oddspapi" &&
        !isOddsPapiStoredQuoteMappingValid(row.raw_quote, row.mapped_market, row.mapped_selection)) {
      return false;
    }
    return true;
  });

  return selectLatestConfirmedPrematchQuoteForExpectedValue(
    exactMarketRows,
    100,
    kickoffAt,
    0,
    1,
    createdAtMs,
  ) as HistoricalPrematchQuoteRow | null;
}
