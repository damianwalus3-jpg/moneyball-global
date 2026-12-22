import { describe, expect, it } from "vitest";
import { parseMoneyballCouponCreateRequest } from "./d1-coupons";

const request = (
  couponType: "MAIN" | "MEGA" | "JACKPOT" | "TADZIA",
  targetLegs: 1 | 3,
  notes: string | null,
  coupons: string[][] = [["00000000-0000-4000-8000-000000000001"]],
) => ({
  request_id: "00000000-0000-4000-8000-202612220001",
  coupons,
  options: {
    namePrefix: "MONEYBALL AUTO " + couponType,
    nameStartNumber: 1,
    couponType,
    scanRunId: null,
    stake: 5,
    notes,
    targetLegs,
  },
});

describe("D1 coupon structure guards", () => {
  it("allows an explicitly marked one-leg MEGA fallback using the existing D1 single-leg schema", () => {
    const parsed = parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "MEGA_PARTIAL_SINGLE_V1 · P>65%, EV>=+3%, fresh quote",
    ));
    expect(parsed.options.couponType).toBe("MEGA");
    expect(parsed.options.targetLegs).toBe(1);
    expect(parsed.coupons).toHaveLength(1);
    expect(parsed.coupons[0]).toHaveLength(1);
  });

  it("rejects a one-leg MEGA request without the explicit partial-fallback marker", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "ordinary MEGA notes",
    ))).toThrow("Kupon jednokrotny wymaga MAIN albo jawnie oznaczonego MEGA częściowego.");
  });

  it("preserves MAIN as the normal one-leg coupon type", () => {
    const parsed = parseMoneyballCouponCreateRequest(request("MAIN", 1, "MAIN_SINGLE_1_40_V1"));
    expect(parsed.options.couponType).toBe("MAIN");
    expect(parsed.options.targetLegs).toBe(1);
  });

  it("preserves the full three-leg MEGA contract", () => {
    const parsed = parseMoneyballCouponCreateRequest(request("MEGA", 3, "full MEGA", [[
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ]]));
    expect(parsed.coupons[0]).toHaveLength(3);
    expect(parsed.options.targetLegs).toBe(3);
  });

  it("does not allow a one-leg JACKPOT or TADZIA fallback", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "JACKPOT",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
    ))).toThrow("Kupon jednokrotny wymaga MAIN albo jawnie oznaczonego MEGA częściowego.");
    expect(() => parseMoneyballCouponCreateRequest(request(
      "TADZIA",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
    ))).toThrow("Kupon jednokrotny wymaga MAIN albo jawnie oznaczonego MEGA częściowego.");
  });

  it("rejects repeated prediction IDs across separate partial tickets", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
      [
        ["00000000-0000-4000-8000-000000000001"],
        ["00000000-0000-4000-8000-000000000001"],
      ],
    ))).toThrow("Ten sam mecz nie może wystąpić więcej niż raz w zapisywanym zestawie kuponów.");
  });
});
