import { FIXED_STAKE_EUR, potentialReturnFromOdds } from "./moneyball-stake.ts";

Deno.test("new Moneyball selections and coupon returns use exactly EUR 5", () => {
  if (FIXED_STAKE_EUR !== 5) throw new Error("The new Moneyball stake must be EUR 5.");
  if (potentialReturnFromOdds(2.1) !== 10.5) throw new Error("Potential gross return at odds 2.10 must be EUR 10.50.");
  if (potentialReturnFromOdds(1.75) !== 8.75) throw new Error("Potential gross return at odds 1.75 must be EUR 8.75.");
  if (potentialReturnFromOdds(1) !== null) throw new Error("Odds <= 1 are not a valid payout price.");
  if (potentialReturnFromOdds(Number.NaN) !== null) throw new Error("Invalid odds must not create a payout estimate.");
});
