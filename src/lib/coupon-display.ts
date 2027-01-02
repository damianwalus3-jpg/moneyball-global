import type { Coupon, CouponLeg } from "./types";

export interface CouponDisplayLegPrice extends Pick<CouponLeg, "odds"> {
  /** Exact quote snapshot copied into the coupon notes at creation time. */
  saved_quote_odds?: number | null;
}

export interface CouponDisplayTotals {
  stake: number | null;
  combinedOdds: number | null;
  grossReturn: number | null;
  netProfit: number | null;
}

export interface CouponCurrentOddsEvidence {
  match_id: string;
  odds: number;
  provider: string;
  bookmaker: string;
  captured_at: string;
  source_quote_id?: string | null;
  observation_id?: string | null;
  record_kind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" | null;
  quote_policy?: string | null;
}

/** PAPER coupons are outcome-only tracking records, never financial bets. */
export function isPaperCouponSource(sourceClass: unknown): boolean {
  return String(sourceClass ?? "UNCLASSIFIED").trim().toUpperCase() === "PAPER";
}

/** Never promise a stake refund for an outcome-only PAPER coupon. */
export function getCouponCancellationActionLabel(sourceClass: unknown): string {
  return isPaperCouponSource(sourceClass) ? "Zakończ śledzenie" : "Anuluj i zwróć stawkę";
}

/** Read the explicit quote snapshot saved with a coupon, not the prediction's historical quote. */
export function parseCouponCurrentOddsEvidence(notes: unknown): CouponCurrentOddsEvidence[] {
  if (typeof notes !== "string") return [];
  const marker = "CURRENT_ODDS_SNAPSHOT_V1:";
  const markerIndex = notes.lastIndexOf(marker);
  if (markerIndex < 0) return [];
  try {
    const value: unknown = JSON.parse(notes.slice(markerIndex + marker.length).trim());
    if (!Array.isArray(value)) return [];
    return value.flatMap((item): CouponCurrentOddsEvidence[] => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const row = item as Record<string, unknown>;
      const matchId = String(row["match_id"] ?? "").trim();
      const odds = Number(row["odds"]);
      const provider = String(row["provider"] ?? "").trim();
      const bookmaker = String(row["bookmaker"] ?? "").trim();
      const capturedAt = String(row["captured_at"] ?? "").trim();
      if (!matchId || !Number.isFinite(odds) || odds <= 1 || !provider || !bookmaker ||
          !Number.isFinite(Date.parse(capturedAt))) return [];
      return [{
        match_id: matchId,
        odds,
        provider,
        bookmaker,
        captured_at: capturedAt,
        ...(typeof row["source_quote_id"] === "string" ? { source_quote_id: row["source_quote_id"] } : {}),
        ...(typeof row["observation_id"] === "string" ? { observation_id: row["observation_id"] } : {}),
        ...(row["record_kind"] === "BASELINE_CACHE" || row["record_kind"] === "LIVE_OBSERVATION"
          ? { record_kind: row["record_kind"] }
          : {}),
        ...(typeof row["quote_policy"] === "string" ? { quote_policy: row["quote_policy"] } : {}),
      }];
    });
  } catch {
    return [];
  }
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


export interface CouponOddsIntegrity {
  storedCombinedOdds: number | null;
  calculatedCombinedOdds: number | null;
  hasMismatch: boolean;
  verificationUnavailable: boolean;
}

/** Compare the saved AKO against the product of the actual persisted coupon-leg prices. */
export function getCouponOddsIntegrity(
  coupon: Pick<Coupon, "combined_odds" | "total_odds" | "target_legs"> &
    Partial<Pick<Coupon, "coupon_type">>,
  legs: CouponDisplayLegPrice[],
  expectedLegCount?: number,
): CouponOddsIntegrity {
  const combinedColumn = validOdds(coupon.combined_odds);
  const legacyTotalColumn = validOdds(coupon.total_odds);
  const storedCombinedOdds = combinedColumn ?? legacyTotalColumn;
  const legPrices = legs.map((leg) => validOdds(leg.odds) ?? validOdds(leg.saved_quote_odds));
  const requiredLegCount = coupon.coupon_type === "JACKPOT"
    ? Math.max(3, expectedLegCount ?? legs.length)
    : expectedLegCount ?? coupon.target_legs;
  const completeLegPrices = legs.length > 0 &&
    legs.length === requiredLegCount &&
    legPrices.every((price) => price != null);
  const legSnapshotMismatch = legs.some((leg) => {
    const storedPrice = validOdds(leg.odds);
    const savedQuotePrice = validOdds(leg.saved_quote_odds);
    return storedPrice != null && savedQuotePrice != null &&
      Math.abs(storedPrice - savedQuotePrice) > 0.015;
  });
  const calculatedCombinedOdds = completeLegPrices
    ? Math.round((legPrices as number[]).reduce((total, price) => total * price, 1) * 1000) / 1000
    : null;
  const storedColumnsMismatch = combinedColumn != null &&
    legacyTotalColumn != null &&
    Math.abs(combinedColumn - legacyTotalColumn) > 0.015;
  const legProductMismatch = storedCombinedOdds != null &&
    calculatedCombinedOdds != null &&
    Math.abs(storedCombinedOdds - calculatedCombinedOdds) > 0.015;

  return {
    storedCombinedOdds,
    calculatedCombinedOdds,
    hasMismatch: storedColumnsMismatch || legProductMismatch || legSnapshotMismatch,
    verificationUnavailable: !completeLegPrices,
  };
}

/** Calculate EV (%) from the model probability and the saved coupon-leg price. */
export function couponLegExpectedValuePercent(
  probabilityValue: unknown,
  oddsValue: unknown,
): number | null {
  if (probabilityValue == null || oddsValue == null) return null;
  const probability = Number(probabilityValue);
  const odds = validOdds(oddsValue);
  if (!Number.isFinite(probability) || probability <= 0 || probability > 100 || odds == null) {
    return null;
  }
  return Math.round(((probability / 100) * odds - 1) * 1000) / 10;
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
  expectedLegCount?: number,
): CouponDisplayTotals {
  const stake = validMoney(coupon.stake);
  const storedCombined = validOdds(coupon.combined_odds) ?? validOdds(coupon.total_odds);
  const legPrices = legs.map((leg) => validOdds(leg.odds) ?? validOdds(leg.saved_quote_odds));
  const requiredLegCount = coupon.coupon_type === "JACKPOT"
    ? Math.max(3, expectedLegCount ?? legs.length)
    : expectedLegCount ?? coupon.target_legs;
  const structureComplete = legs.length === requiredLegCount;
  const completeLegPrices = structureComplete && legPrices.every((price) => price != null);
  const rawCalculatedCombined = completeLegPrices
    ? (legPrices as number[]).reduce((total, price) => total * price, 1)
    : null;
  const calculatedCombined = rawCalculatedCombined == null
    ? null
    : Math.round(rawCalculatedCombined * 1000) / 1000;
  const combinedOdds = !structureComplete
    ? null
    : storedCombined ?? (
      calculatedCombined != null && calculatedCombined > 1 ? calculatedCombined : null
    );
  const storedReturn = validMoney(coupon.potential_return);
  const grossReturn = combinedOdds != null
    ? (storedReturn != null && storedReturn > 0
      ? storedReturn
      : stake == null ? null : Math.round(stake * combinedOdds * 100) / 100)
    : null;
  const netProfit = grossReturn == null || stake == null
    ? null
    : Math.round((grossReturn - stake) * 100) / 100;

  return { stake, combinedOdds, grossReturn, netProfit };
}
