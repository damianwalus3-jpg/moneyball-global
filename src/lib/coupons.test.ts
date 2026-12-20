import { describe, expect, it } from "vitest";
import { FIXED_STAKE_EUR } from "./domain";
import { getCouponSourceClass, isFixedCouponStake, saveCouponBatch, shouldRecordCouponStake, validateNewCouponType } from "./coupons";

describe("coupon finance source classification", () => {
  it("classifies TEST coupons as PAPER and model coupon sections as MODEL", () => {
    expect(getCouponSourceClass("TEST")).toBe("PAPER");
    expect(getCouponSourceClass("MAIN")).toBe("MODEL");
    expect(getCouponSourceClass("MEGA")).toBe("MODEL");
    expect(getCouponSourceClass("EXTRA")).toBe("MODEL");
  });

  it("never records PAPER stakes in the official bankroll ledger", () => {
    expect(shouldRecordCouponStake("TEST", true)).toBe(false);
    expect(shouldRecordCouponStake("TEST", false)).toBe(false);
    expect(shouldRecordCouponStake("MAIN", true)).toBe(true);
    expect(shouldRecordCouponStake("MEGA", true)).toBe(true);
    expect(shouldRecordCouponStake("EXTRA", true)).toBe(true);
    expect(shouldRecordCouponStake("MAIN", false)).toBe(false);
  });
});

describe("new coupon type and leg-count guard", () => {
  it("allows MAIN singles and MEGA AKO coupons but blocks new EXTRA coupons", () => {
    expect(() => validateNewCouponType("MAIN", 1)).not.toThrow();
    expect(() => validateNewCouponType("MEGA", 3)).not.toThrow();
    expect(() => validateNewCouponType("JACKPOT", 3)).not.toThrow();
    expect(() => validateNewCouponType("TADZIA", 3)).not.toThrow();
    expect(() => validateNewCouponType("EXTRA", 3)).toThrow(/MEGA, JACKPOT or TADZIA/);
    expect(() => validateNewCouponType("MAIN", 3)).toThrow();
    expect(() => validateNewCouponType("MEGA", 1)).toThrow();
    expect(() => validateNewCouponType("TADZIA", 1)).toThrow();
  });

  it("rejects every new TEST coupon while historical TEST classification remains readable", () => {
    expect(() => validateNewCouponType("TEST", 1)).toThrow(/TEST coupons are disabled/);
    expect(() => validateNewCouponType("TEST", 3)).toThrow(/TEST coupons are disabled/);
    expect(getCouponSourceClass("TEST")).toBe("PAPER");
  });
});


describe("fixed EUR stake for new coupons", () => {
  it("keeps TADZIA writes on the EV-guarded D1 endpoint, not the legacy Supabase writer", async () => {
    await expect(saveCouponBatch([[{} as never]], {
      namePrefix: "MONEYBALL AUTO TADZIA", couponType: "TADZIA", stake: 5, targetLegs: 3,
    })).rejects.toThrow(/D1 endpoint/);
  });

  it("uses exactly five euros and rejects the previous four-euro default", () => {
    expect(FIXED_STAKE_EUR).toBe(5);
    expect(isFixedCouponStake(5)).toBe(true);
    expect(isFixedCouponStake(4)).toBe(false);
    expect(isFixedCouponStake(null)).toBe(false);
  });
});
