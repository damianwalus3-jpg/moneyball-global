import { describe, expect, it } from "vitest";
import { buildEuropeanOutcomeCouponPlan } from "./european-outcome-coupon-plan";

function candidates(probabilities: number[]) {
  return probabilities.map((probability, index) => ({
    id: "prediction-" + index,
    match_id: "match-" + index,
    fixture_key: "EUROPE|match-" + index,
    probability,
  }));
}

describe("EUROPA native-type outcome-only coupon plan", () => {
  it("plans MAIN, JACKPOT, MEGA and TADZIA without requiring bookmaker quotes", () => {
    const plan = buildEuropeanOutcomeCouponPlan({
      candidates: candidates([95, 92, 90, 88, 85, 84, 82, 79, 77, 75, 73, 72, 70, 69, 68]),
      targets: { main: 3, jackpot: 1, mega: 2, tadzia: 1 },
    });

    expect(plan.map((group) => group.type)).toEqual(["MAIN", "JACKPOT", "MEGA", "TADZIA"]);
    expect(plan.find((group) => group.type === "MAIN")?.batches).toHaveLength(3);
    expect(plan.find((group) => group.type === "JACKPOT")?.batches[0]).toHaveLength(3);
    expect(plan.find((group) => group.type === "MEGA")?.batches).toHaveLength(2);
    expect(plan.find((group) => group.type === "TADZIA")?.batches[0]).toHaveLength(3);

    const allLegs = plan.flatMap((group) => group.batches.flat());
    expect(new Set(allLegs.map((candidate) => candidate.fixture_key)).size).toBe(allLegs.length);
  });

  it("keeps the JACKPOT calibrated probability gate and lets other types proceed", () => {
    const plan = buildEuropeanOutcomeCouponPlan({
      candidates: candidates([79, 78, 77, 76, 75, 74, 73, 72, 71]),
      targets: { main: 2, jackpot: 1, mega: 1, tadzia: 0 },
    });

    expect(plan.map((group) => group.type)).toEqual(["MAIN", "MEGA"]);
    expect(plan.find((group) => group.type === "MAIN")?.batches).toHaveLength(2);
    expect(plan.find((group) => group.type === "MEGA")?.batches).toHaveLength(1);
  });

  it("does not output incomplete MEGA, JACKPOT or TADZIA batches", () => {
    const plan = buildEuropeanOutcomeCouponPlan({
      candidates: candidates([95, 79, 78, 77, 76]),
      targets: { main: 1, jackpot: 1, mega: 1, tadzia: 1 },
    });

    expect(plan.map((group) => group.type)).toEqual(["MAIN", "MEGA"]);
  });

  it("honours already-reserved fixtures and removes duplicate fixture candidates", () => {
    const input = candidates([95, 94, 93, 92, 91, 90]).map((candidate, index) => ({
      ...candidate,
      fixture_key: index < 2 ? "EUROPE|shared" : candidate.fixture_key,
    }));
    const plan = buildEuropeanOutcomeCouponPlan({
      candidates: input,
      targets: { main: 2, jackpot: 0, mega: 0, tadzia: 0 },
      reservedFixtureKeys: new Set(["EUROPE|match-2"]),
    });

    const main = plan.find((group) => group.type === "MAIN");
    expect(main?.batches.flat().map((candidate) => candidate.id)).toEqual(["prediction-0", "prediction-3"]);
    expect(new Set(main?.batches.flat().map((candidate) => candidate.fixture_key)).size).toBe(2);
  });
});
