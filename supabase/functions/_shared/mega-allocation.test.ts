import { describe, expect, it } from "vitest";
import { splitBalancedThreeLegCoupons } from "./mega-allocation";

describe("two three-leg MEGA allocation", () => {
  it("balances the product probability while retaining exactly the six highest-ranked picks", () => {
    const probabilities = [90, 88, 86, 80, 78, 76, 74, 72];
    const candidates = probabilities.map((probability, index) => ({
      id: "pick-" + index,
      probability,
    }));
    const groups = splitBalancedThreeLegCoupons(candidates);
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.map((pick) => pick.id))).toEqual([
      ["pick-0", "pick-3", "pick-4"],
      ["pick-1", "pick-2", "pick-5"],
    ]);
    const ids = groups.flat().map((pick) => pick.id);
    expect(new Set(ids).size).toBe(6);
    expect(ids).not.toContain("pick-6");
    expect(ids).not.toContain("pick-7");

    const products = groups.map((group) =>
      group.reduce((product, pick) => product * pick.probability / 100, 1)
    );
    expect(Math.abs(Math.log(products[0]!) - Math.log(products[1]!))).toBeLessThan(0.03);
  });

  it("returns no package when fewer than six legs or invalid probabilities are supplied", () => {
    expect(splitBalancedThreeLegCoupons([
      { probability: 90 }, { probability: 88 }, { probability: 86 },
    ])).toEqual([]);
    expect(splitBalancedThreeLegCoupons(
      [90, 88, 86, 80, 78, Number.NaN].map((probability) => ({ probability })),
    )).toEqual([]);
  });
});
