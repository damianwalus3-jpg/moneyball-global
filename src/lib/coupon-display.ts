import type { Coupon, CouponLeg } from "./types";

export interface CouponDisplayLegPrice extends Pick<CouponLeg, "odds"> {
  prediction_odds?: number | null;
}

export interface CouponDisplayTotals {
  stake: number | null;
  combinedOdds: number | null;
  grossReturn: number | null;
  netProfit: number | null;
}

/** Format the persisted coupon leg market and pick for a compact, unambiguous card label. */
export function formatCouponSelection(market: unknown, selection: unknown): string {
  const marketKey = String(market ?? "").trim().toUpperCase();
  const pick = String(selection ?? "—").trim() || "—";
  if (marketKey === "DOUBLE_CHANCE" || marketKey === "DC") return pick + " · podwójna szansa";
  if (marketKey === "1X2") return pick + " · wynik 1X2";
  if (marketKey === "GOALS") {
    return pick
      .replace("OVER_", "Over ")
      .replace("UNDER_", "Under ")
      .replace("BTTS_YES", "Obie strzelą: TAK")
      .replace("BTTS_NO", "Obie strzelą: NIE");
  }
  return pick;
}

function validOdds(value: unknown): number | null {
  const numeric = Number(value);
  return value == null || value === "" || !Number.isFinite(numeric) || numeric <= 1
    ? null
    : numeric;
}

function validMoney(value: unknown): number | null {
  const numeric = Number(value);
  return value == null || value === "" || !Number.isFinite(numeric) || numeric < 0
    ? null
    : numeric;
}

/**
 * Derive a coupon summary only from real stored prices.
 * Missing leg prices must stay unavailable; never render them as 0.00.
 */
export function getCouponDisplayTotals(
  coupon: Pick<Coupon, "combined_odds" | "total_odds" | "stake" | "potential_return" | "target_legs"> & Partial<Pick<Coupon, "coupon_type">>,
  legs: CouponDisplayLegPrice[],
): CouponDisplayTotals {
  const stake = validMoney(coupon.stake);
  const storedCombined = validOdds(coupon.combined_odds) ?? validOdds(coupon.total_odds);
  const legPrices = legs.map((leg) => validOdds(leg.odds) ?? validOdds(leg.prediction_odds));
  const expectedLegCount = coupon.coupon_type === "JACKPOT" ? legs.length : coupon.target_legs;
  const completeLegPrices = legs.length === expectedLegCount && legPrices.every((price) => price != null);
  const rawCalculatedCombined = completeLegPrices
    ? (legPrices as number[]).reduce((total, price) => total * price, 1)
    : null;
  const calculatedCombined = rawCalculatedCombined == null
    ? null
    : Math.round(rawCalculatedCombined * 1000) / 1000;
  // JACKPOT can contain a variable number of legs. Its displayed AKO must be
  // recalculated from every frozen leg price, rather than trusting a stale or
  // legacy parent-row total. Other coupon types keep the immutable stored total.
  const combinedOdds = coupon.coupon_type === "JACKPOT"
    ? (calculatedCombined != null && calculatedCombined > 1 ? calculatedCombined : storedCombined)
    : storedCombined ?? (
      calculatedCombined != null && calculatedCombined > 1 ? calculatedCombined : null
    );
  const storedReturn = validMoney(coupon.potential_return);
  // A JACKPOT's stored return may have been calculated from an obsolete AKO.
  // Keep the summary internally consistent by deriving its gross return from
  // the displayed combined odds and stake every time.
  const grossReturn = combinedOdds != null
    ? (coupon.coupon_type !== "JACKPOT" && storedReturn != null && storedReturn > 0
      ? storedReturn
      : stake == null ? null : Math.round(stake * combinedOdds * 100) / 100)
    : null;
  const netProfit = grossReturn == null || stake == null
    ? null
    : Math.round((grossReturn - stake) * 100) / 100;

  return { stake, combinedOdds, grossReturn, netProfit };
}
