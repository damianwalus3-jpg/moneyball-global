import { isEligibleEuropeanMatch, isValidPick } from "../../src/lib/domain";
import type {
  Coupon,
  CouponLeg,
  Match,
  MatchResult,
  Prediction,
} from "../../src/lib/types";
import type { CouponProposal, CouponProposalLeg } from "../../src/lib/db";

export interface D1CouponPageData {
  matches: Match[];
  predictions: Prediction[];
  coupons: Coupon[];
  legs: CouponLeg[];
  results: MatchResult[];
  proposals?: CouponProposal[];
  proposal_legs?: CouponProposalLeg[];
  history_truncated?: boolean;
}

export interface D1CouponLedgerAggregate {
  coupon_id: string;
  recorded_return: number | null;
  return_transaction_count: number;
  recorded_stake: number | null;
  stake_transaction_count: number;
}

/** Attach owner-scoped, signed ledger totals to coupon rows before UI normalization. */
export function attachD1CouponLedgerAggregates(
  coupons: readonly Record<string, unknown>[],
  ledgerRows: readonly D1CouponLedgerAggregate[],
): Record<string, unknown>[] {
  const ledgerByCoupon = new Map(ledgerRows.map((row) => [row.coupon_id, row]));
  return coupons.map((coupon) => {
    const ledger = ledgerByCoupon.get(String(coupon["id"] ?? ""));
    return {
      ...coupon,
      recorded_return: ledger?.recorded_return == null ? 0 : Number(ledger.recorded_return),
      return_transaction_count: Number(ledger?.return_transaction_count ?? 0),
      recorded_stake: ledger?.recorded_stake == null ? 0 : Number(ledger.recorded_stake),
      stake_transaction_count: Number(ledger?.stake_transaction_count ?? 0),
    };
  });
}

function parseCoverage(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function normalizeD1Match(value: Record<string, unknown>): Match {
  const competition = typeof value["competition"] === "string"
    ? value["competition"]
    : typeof value["league"] === "string" ? value["league"] : null;
  return {
    ...value,
    competition,
    league: typeof value["league"] === "string" ? value["league"] : competition,
    kickoff_date: typeof value["kickoff_date"] === "string" ? value["kickoff_date"] : null,
  } as unknown as Match;
}

export function normalizeD1Prediction(value: Record<string, unknown>): Prediction {
  const market = String(value["market"] ?? "1X2");
  const selection = typeof value["selection"] === "string" ? value["selection"] : "—";
  const verdict = String(value["verdict"] ?? "ODRZUCONY");
  return {
    ...value,
    data_coverage: parseCoverage(value["data_coverage"]),
    verified: value["verified"] === true || Number(value["verified"]) === 1,
    prediction_type: market === "DOUBLE_CHANCE" ? "DC" : market === "GOALS" ? "GOALS" : "1X2",
    pick: selection,
    selection_status: verdict,
    result_status: String(value["settlement_status"] ?? value["result_status"] ?? "pending"),
    rejection_reason: typeof value["rejection_reason"] === "string"
      ? value["rejection_reason"]
      : typeof value["rationale"] === "string" ? value["rationale"] : null,
    notes: typeof value["notes"] === "string"
      ? value["notes"]
      : typeof value["note"] === "string" ? value["note"] : null,
    scan_run_id: typeof value["scan_run_id"] === "string" ? value["scan_run_id"] : null,
    settled_at: typeof value["settled_at"] === "string" ? value["settled_at"] : null,
  } as unknown as Prediction;
}

export function normalizeD1Coupon(value: Record<string, unknown>): Coupon {
  const combinedOdds = value["combined_odds"] ?? value["total_odds"] ?? null;
  return {
    ...value,
    combined_odds: combinedOdds == null ? null : Number(combinedOdds),
    total_odds: value["total_odds"] == null
      ? (combinedOdds == null ? null : Number(combinedOdds))
      : Number(value["total_odds"]),
    combined_probability: value["combined_probability"] == null
      ? null
      : Number(value["combined_probability"]),
    stake: value["stake"] == null ? null : Number(value["stake"]),
    potential_return: value["potential_return"] == null ? null : Number(value["potential_return"]),
  } as unknown as Coupon;
}

export function normalizeD1CouponLeg(
  value: Record<string, unknown>,
  prediction?: Prediction,
): CouponLeg {
  const storedMarket = String(value["prediction_type"] ?? "").trim().toUpperCase();
  const normalizedStoredMarket = storedMarket === "DC" || storedMarket === "DOUBLE_CHANCE"
    ? "DOUBLE_CHANCE"
    : storedMarket === "GOALS" || storedMarket === "1X2" ? storedMarket : null;
  const storedPick = typeof value["pick"] === "string" && value["pick"].trim() && value["pick"].trim() !== "—"
    ? value["pick"]
    : null;
  const storedPairValid = Boolean(
    normalizedStoredMarket && storedPick &&
    isValidPick(normalizedStoredMarket as "1X2" | "DOUBLE_CHANCE" | "GOALS", storedPick)
  );
  const storedMatchId = typeof value["match_id"] === "string" && value["match_id"].trim()
    ? value["match_id"]
    : null;

  return {
    ...value,
    // Market, selection, probability and odds are immutable coupon-decision
    // fields. A linked prediction may locate the fixture, but must never
    // backfill a missing historical decision from its current mutable values.
    odds: value["odds"] == null ? null : Number(value["odds"]),
    match_id: prediction?.match_id ?? storedMatchId,
    prediction_type: storedPairValid
      ? normalizedStoredMarket === "DOUBLE_CHANCE" ? "DC" : normalizedStoredMarket
      : null,
    pick: storedPairValid ? storedPick : "—",
    probability: value["probability"] == null ? null : Number(value["probability"]),
    result_status: String(value["result_status"] ?? value["status"] ?? "pending"),
  } as unknown as CouponLeg;
}

export function normalizeD1MatchResult(value: Record<string, unknown>): MatchResult {
  return {
    ...value,
    home_goals: value["home_goals"] == null
      ? (value["home_score"] == null ? null : Number(value["home_score"]))
      : Number(value["home_goals"]),
    away_goals: value["away_goals"] == null
      ? (value["away_score"] == null ? null : Number(value["away_score"]))
      : Number(value["away_goals"]),
    settled_at: typeof value["settled_at"] === "string"
      ? value["settled_at"]
      : typeof value["finished_at"] === "string" ? value["finished_at"] : null,
    verified: value["verified"] === true || Number(value["verified"]) === 1,
  } as unknown as MatchResult;
}

export function buildD1CouponPageData(input: {
  todayMatches: Record<string, unknown>[];
  historicalMatches: Record<string, unknown>[];
  linkedPredictions: Record<string, unknown>[];
  todayPredictions: Record<string, unknown>[];
  coupons: Record<string, unknown>[];
  legs: Record<string, unknown>[];
  results: Record<string, unknown>[];
}): D1CouponPageData {
  const matchesById = new Map<string, Match>();
  for (const row of [...input.todayMatches, ...input.historicalMatches]) {
    const match = normalizeD1Match(row);
    matchesById.set(match.id, match);
  }

  const eligibleMatches = [...matchesById.values()].filter(isEligibleEuropeanMatch);
  const eligibleMatchIds = new Set(eligibleMatches.map((match) => match.id));

  const predictionsById = new Map<string, Prediction>();
  for (const row of [...input.linkedPredictions, ...input.todayPredictions]) {
    const prediction = normalizeD1Prediction(row);
    predictionsById.set(prediction.id, prediction);
  }
  const eligiblePredictions = [...predictionsById.values()]
    .filter((prediction) => eligibleMatchIds.has(prediction.match_id));
  const normalizedLegs = input.legs.map((row) => {
    const predictionId = String(row["prediction_id"] ?? "");
    return normalizeD1CouponLeg(row, predictionsById.get(predictionId));
  });

  const legsByCoupon = new Map<string, CouponLeg[]>();
  for (const leg of normalizedLegs) {
    const current = legsByCoupon.get(leg.coupon_id) ?? [];
    current.push(leg);
    legsByCoupon.set(leg.coupon_id, current);
  }

  const eligibleCoupons: Coupon[] = [];
  for (const rawCoupon of input.coupons) {
    const coupon = normalizeD1Coupon(rawCoupon);
    const couponLegs = legsByCoupon.get(coupon.id) ?? [];
    if (!couponLegs.length || !couponLegs.every((leg) =>
      Boolean(leg.match_id && eligibleMatchIds.has(leg.match_id))
    )) {
      continue;
    }

    // Coupon legs snapshot the calibrated probability actually used by the
    // authoritative writer. Prefer that immutable decision value over the
    // raw model probability on the linked prediction row.
    const probabilities = couponLegs.map((leg) => leg.probability ?? null);
    const prices = couponLegs.map((leg) => leg.odds ?? null);
    const structureComplete = coupon.coupon_type === "JACKPOT"
      ? couponLegs.length >= 3 && couponLegs.length <= 20
      : couponLegs.length === coupon.target_legs;
    const validProbability = structureComplete &&
      probabilities.length > 0 && probabilities.every((value) => value != null);
    const validOdds = structureComplete &&
      prices.length > 0 && prices.every((value) => value != null && Number(value) > 1);
    const combinedProbability = validProbability
      ? Math.round(probabilities.reduce<number>((total, value) => total * (Number(value) / 100), 1) * 10_000) / 100
      : null;
    const combinedOdds = !structureComplete
      ? null
      : validOdds
        ? Math.round(prices.reduce<number>((total, value) => total * Number(value), 1) * 100) / 100
        : coupon.combined_odds;

    eligibleCoupons.push({
      ...coupon,
      combined_probability: combinedProbability,
      combined_odds: combinedOdds,
      total_odds: combinedOdds,
    });
  }

  const eligibleCouponIds = new Set(eligibleCoupons.map((coupon) => coupon.id));
  const eligibleLegs = normalizedLegs.filter((leg) => eligibleCouponIds.has(leg.coupon_id));
  const eligibleResults = input.results
    .map(normalizeD1MatchResult)
    .filter((result) => eligibleMatchIds.has(result.match_id));

  return {
    matches: eligibleMatches,
    predictions: eligiblePredictions,
    coupons: eligibleCoupons,
    legs: eligibleLegs,
    results: eligibleResults,
  };
}
