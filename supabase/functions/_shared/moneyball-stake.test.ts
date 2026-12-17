import { FIXED_STAKE_EUR, potentialReturnFromOdds, preserveExistingPendingPredictionStake } from "./moneyball-stake.ts";

Deno.test("new Moneyball selections and coupon returns use exactly EUR 5", () => {
  if (FIXED_STAKE_EUR !== 5) throw new Error("The new Moneyball stake must be EUR 5.");
  if (potentialReturnFromOdds(2.1) !== 10.5) throw new Error("Potential gross return at odds 2.10 must be EUR 10.50.");
  if (potentialReturnFromOdds(1.75) !== 8.75) throw new Error("Potential gross return at odds 1.75 must be EUR 8.75.");
  if (potentialReturnFromOdds(1) !== null) throw new Error("Odds <= 1 are not a valid payout price.");
  if (potentialReturnFromOdds(Number.NaN) !== null) throw new Error("Invalid odds must not create a payout estimate.");
});

Deno.test("preserves previously saved stake for pending model picks during refresh", () => {
  const next = { odds: 2.1, stake: FIXED_STAKE_EUR, potential_return: 10.5 };
  const existingFourEuro = preserveExistingPendingPredictionStake(next, {
    settlement_status: "pending", verified: false, stake: 4,
  });
  if (existingFourEuro.stake !== 4 || existingFourEuro.potential_return !== 8.4) {
    throw new Error("An existing EUR 4 pending pick must retain its stored stake and recalculated return.");
  }
  const existingFiveEuro = preserveExistingPendingPredictionStake(next, {
    settlement_status: "pending", verified: false, stake: 5,
  });
  if (existingFiveEuro.stake !== 5 || existingFiveEuro.potential_return !== 10.5) {
    throw new Error("An existing EUR 5 pending pick must retain its stored stake.");
  }
  const settled = preserveExistingPendingPredictionStake(next, {
    settlement_status: "won", verified: true, stake: 4,
  });
  if (settled.stake !== FIXED_STAKE_EUR) {
    throw new Error("The new-row stake should not be replaced from settled history.");
  }
});
