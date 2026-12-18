import { isD1PendingCouponLegStatus } from "./d1-results-settlement";

export type D1CouponStatus = "pending" | "won" | "lost" | "void";

export interface D1CouponLegForFinance {
  status: string;
  odds: number | null;
}

export interface D1CouponFinanceInput {
  stake: number | null;
  target_legs: number;
  coupon_type?: string;
  legs: D1CouponLegForFinance[];
}

export interface D1CouponFinanceResult {
  status: D1CouponStatus;
  legs: number;
  pending_legs: number;
  odds: number | null;
  potential_return: number | null;
  payout: number | null;
}

export function calculateD1CouponFinance(input: D1CouponFinanceInput): D1CouponFinanceResult {
  const count = input.legs.length;
  const couponType = String(input.coupon_type ?? "").trim().toUpperCase();
  const normalizedStatuses = input.legs.map((leg) => String(leg.status ?? "pending").trim().toLowerCase());
  const pending = input.legs.filter((leg) => isD1PendingCouponLegStatus(leg.status)).length;
  const lost = normalizedStatuses.filter((status) => status === "lost").length;
  const voidCount = normalizedStatuses.filter((status) => status === "void").length;
  const active = input.legs.filter((leg) => String(leg.status ?? "").trim().toLowerCase() !== "void");
  let status: D1CouponStatus;

  // Match the case-insensitive JACKPOT rule used by the automatic repair query.
  // Legacy target_legs is only a schema marker for JACKPOT, not its real leg count.
  const structureComplete = couponType === "JACKPOT"
    ? count >= 1 && count <= 20
    : count === input.target_legs;
  if (!structureComplete) status = "pending";
  else if (lost > 0) status = "lost";
  else if (pending > 0) status = "pending";
  else if (active.length === 0) status = "void";
  else status = "won";

  let odds: number | null = null;
  if (active.length > 0 && active.every((leg) => leg.odds != null && Number.isFinite(Number(leg.odds)) && Number(leg.odds) > 1)) {
    const raw = active.reduce((total, leg) => total * Number(leg.odds), 1);
    odds = Math.round(raw * 100) / 100;
  } else if (count > 0 && voidCount === count) {
    odds = 1;
  }

  const stake = input.stake == null ? null : Number(input.stake);
  const potentialReturn = stake != null && Number.isFinite(stake) && odds != null
    ? Math.round(stake * odds * 100) / 100
    : null;

  const payout = status === "void"
    ? (stake != null && Number.isFinite(stake) ? stake : null)
    : status === "won"
      ? potentialReturn
      : null;

  return {
    status,
    legs: count,
    pending_legs: pending,
    odds,
    potential_return: potentialReturn,
    payout,
  };
}
