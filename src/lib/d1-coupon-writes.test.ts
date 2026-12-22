import { describe, expect, it } from "vitest";
import {
  calculateCouponOdds,
  calculateCouponPotentialReturn,
  parseMoneyballCouponCreateRequest,
  D1_COUPON_MATCH_VALIDATION_COLUMNS,
} from "../../server/utils/d1-coupons";
import { calculateD1CouponFinance } from "../../server/utils/d1-coupon-finance";

const id = (hex: string) => hex.repeat(8).slice(0, 8) + "-0000-4000-8000-000000000001";
const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const predictionA = "10000000-0000-4000-8000-000000000001";
const predictionB = "20000000-0000-4000-8000-000000000002";
const predictionC = "30000000-0000-4000-8000-000000000003";

describe("D1 transactional coupon request validation", () => {
  it("keeps provider metadata in the authoritative match lookup projection", () => {
    expect(D1_COUPON_MATCH_VALIDATION_COLUMNS).toContain("source");
    expect(D1_COUPON_MATCH_VALIDATION_COLUMNS).toContain("external_id");
  });

  it("accepts a single MAIN coupon with the fixed EUR 5 stake", () => {
    const parsed = parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA]],
      options: { namePrefix: "MAIN", couponType: "MAIN", targetLegs: 1, stake: 5 },
    });
    expect(parsed.coupons).toEqual([[predictionA]]);
    expect(parsed.options.stake).toBe(5);
  });
  it("supports sequential numbering for partial daily batches and validates the offset", () => {
    const parsed = parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA]],
      options: {
        namePrefix: "MONEYBALL AUTO MAIN",
        nameStartNumber: 2,
        couponType: "MAIN",
        targetLegs: 1,
        stake: 5,
      },
    });
    expect(parsed.options.nameStartNumber).toBe(2);

    const legacy = parseMoneyballCouponCreateRequest({
      request_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      coupons: [[predictionA]],
      options: { namePrefix: "MAIN", couponType: "MAIN", targetLegs: 1, stake: 5 },
    });
    expect(legacy.options.nameStartNumber).toBe(1);

    expect(() => parseMoneyballCouponCreateRequest({
      request_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      coupons: [[predictionA]],
      options: { namePrefix: "MAIN", nameStartNumber: 0, couponType: "MAIN", targetLegs: 1, stake: 5 },
    })).toThrow("numer początkowy");
  });

  it("accepts three-leg MEGA coupons and rejects new EXTRA coupons", () => {
    const parsed = parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA, predictionB, predictionC]],
      options: { namePrefix: "MEGA", couponType: "MEGA", targetLegs: 3, stake: 5 },
    });
    expect(parsed.coupons[0]).toHaveLength(3);

    expect(() => parseMoneyballCouponCreateRequest({
      request_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      coupons: [[predictionA, predictionB, predictionC]],
      options: { namePrefix: "EXTRA", couponType: "EXTRA", targetLegs: 3, stake: 5 },
    })).toThrow("Typ kuponu");
  });

  it("accepts Kupony Tadzia only as an exact three-leg coupon", () => {
    const parsed = parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA, predictionB, predictionC]],
      options: { namePrefix: "MONEYBALL AUTO TADZIA", couponType: "TADZIA", targetLegs: 3, stake: 5 },
    });
    expect(parsed.options.couponType).toBe("TADZIA");
    expect(parsed.coupons[0]).toHaveLength(3);
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      coupons: [[predictionA]],
      options: { namePrefix: "TADZIA", couponType: "TADZIA", targetLegs: 1, stake: 5 },
    })).toThrow("Typ kuponu");
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      coupons: [[predictionA, predictionB, predictionC], [
        "40000000-0000-4000-8000-000000000004",
        "50000000-0000-4000-8000-000000000005",
        "60000000-0000-4000-8000-000000000006",
      ]],
      options: { namePrefix: "TADZIA", couponType: "TADZIA", targetLegs: 3, stake: 5 },
    })).toThrow(/maksymalnie jeden kupon dziennie/);
  });

  it("accepts a JACKPOT coupon with a variable number of legs and AKO near 3.00", () => {
    const parsed = parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA, predictionB, predictionC, "40000000-0000-4000-8000-000000000004"]],
      options: { namePrefix: "JACKPOT", couponType: "JACKPOT", targetLegs: 3, stake: 5, notes: "AKO 3.00" },
    });
    expect(parsed.coupons[0]).toHaveLength(4);
    expect(parsed.options.couponType).toBe("JACKPOT");
  });

  it("rejects JACKPOT coupons with fewer than three legs", () => {
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA, predictionB]],
      options: { namePrefix: "JACKPOT", couponType: "JACKPOT", targetLegs: 3, stake: 5 },
    })).toThrow("od 3 do 20");
  });

  it("rejects JACKPOT coupons with more than 20 legs", () => {
    const ids = Array.from({ length: 21 }, (_, index) =>
      (index + 1).toString(16).padStart(8, "0") + "-0000-4000-8000-000000000001"
    );
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [ids],
      options: { namePrefix: "JACKPOT", couponType: "JACKPOT", targetLegs: 3, stake: 5 },
    })).toThrow("od 3 do 20");
  });

  it("rejects TEST coupons and mismatched coupon types", () => {
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA]],
      options: { namePrefix: "TEST", couponType: "TEST", targetLegs: 1, stake: 5 },
    })).toThrow("Typ kuponu");
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA]],
      options: { namePrefix: "MEGA", couponType: "MEGA", targetLegs: 1, stake: 5 },
    })).toThrow("Kupon MEGA z jednym zdarzeniem wymaga jawnego znacznika częściowego.");
  });

  it("rejects any stake other than exactly EUR 5", () => {
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA]],
      options: { namePrefix: "MAIN", couponType: "MAIN", targetLegs: 1, stake: 4 },
    })).toThrow("5,00 €");
  });

  it("rejects duplicate predictions across a batch and malformed request IDs", () => {
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: requestId,
      coupons: [[predictionA], [predictionA]],
      options: { namePrefix: "MAIN", couponType: "MAIN", targetLegs: 1, stake: 5 },
    })).toThrow("Ten sam mecz");
    expect(() => parseMoneyballCouponCreateRequest({
      request_id: "bad",
      coupons: [[predictionA]],
      options: { namePrefix: "MAIN", couponType: "MAIN", targetLegs: 1, stake: 5 },
    })).toThrow("identyfikator żądania");
  });

  it("rounds combined odds and potential return to cents", () => {
    expect(calculateCouponOdds([1.51, 1.63, 1.42])).toBe(3.50);
    expect(calculateCouponPotentialReturn(5, 3.5)).toBe(17.5);
    expect(() => calculateCouponOdds([1.8, 1, 1.5])).toThrow("potwierdzonego kursu");
  });
});

describe("D1 coupon finance reconciliation", () => {
  it("keeps a coupon pending while any leg is pending", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [
        { status: "won", odds: 1.5 },
        { status: "pending", odds: 1.8 },
        { status: "won", odds: 1.6 },
      ],
    })).toMatchObject({ status: "pending", payout: null, pending_legs: 1 });
  });

  it("keeps legacy open and in-play legs pending until a confirmed result settles them", () => {
    expect(calculateD1CouponFinance({
      stake: 5,
      target_legs: 3,
      legs: [
        { status: "won", odds: 1.5 },
        { status: "open", odds: 1.8 },
        { status: "in_play", odds: 1.6 },
      ],
    })).toMatchObject({ status: "pending", pending_legs: 2, payout: null });
  });

  it("keeps unknown legacy coupon-leg labels pending instead of treating them as wins", () => {
    expect(calculateD1CouponFinance({
      stake: 5,
      target_legs: 1,
      legs: [{ status: "awaiting_result", odds: 1.8 }],
    })).toMatchObject({ status: "pending", pending_legs: 1, payout: null });
  });

  it("marks the coupon lost as soon as any leg is lost", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [
        { status: "won", odds: 1.5 },
        { status: "lost", odds: 1.8 },
        { status: "pending", odds: 1.6 },
      ],
    })).toMatchObject({ status: "lost", payout: null });
  });

  it("calculates the confirmed €5 single Under 3.5 win at odds 1.48", () => {
    expect(calculateD1CouponFinance({
      stake: 5,
      target_legs: 1,
      legs: [{ status: "won", odds: 1.48 }],
    })).toMatchObject({
      status: "won",
      odds: 1.48,
      potential_return: 7.4,
      payout: 7.4,
    });
  });

  it("calculates a won three-leg payout from active frozen leg odds", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [
        { status: "won", odds: 1.5 },
        { status: "won", odds: 1.8 },
        { status: "won", odds: 1.6 },
      ],
    })).toMatchObject({ status: "won", odds: 4.32, potential_return: 17.28, payout: 17.28 });
  });

  it("removes void legs from the odds and returns the original stake if all legs are void", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [
        { status: "won", odds: 1.5 },
        { status: "void", odds: 1.8 },
        { status: "won", odds: 1.6 },
      ],
    })).toMatchObject({ status: "won", odds: 2.4, potential_return: 9.6, payout: 9.6 });
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [
        { status: "void", odds: 1.5 },
        { status: "void", odds: 1.8 },
        { status: "void", odds: 1.6 },
      ],
    })).toMatchObject({ status: "void", odds: 1, potential_return: 4, payout: 4 });
  });

  it("settles a variable-leg JACKPOT coupon using its actual legs, not the legacy target_legs marker", () => {
    expect(calculateD1CouponFinance({
      stake: 5,
      target_legs: 3,
      coupon_type: "JACKPOT",
      legs: [
        { status: "won", odds: 1.2 },
        { status: "won", odds: 1.25 },
        { status: "won", odds: 1.25 },
        { status: "won", odds: 1.6 },
      ],
    })).toMatchObject({ status: "won", legs: 4, odds: 3, potential_return: 15, payout: 15 });
  });

  it.each(["JACKPOT", "jackpot", "JackPot", " JACKPOT "])(
    "settles variable-leg JACKPOT coupons regardless of stored type casing (%s)",
    (couponType) => {
      expect(calculateD1CouponFinance({
        stake: 5,
        target_legs: 3,
        coupon_type: couponType,
        legs: [
          { status: "WON", odds: 1.2 },
          { status: "won", odds: 1.25 },
          { status: "won", odds: 1.25 },
          { status: "won", odds: 1.6 },
        ],
      })).toMatchObject({ status: "won", legs: 4, odds: 3, potential_return: 15, payout: 15 });
    },
  );

  it("keeps a variable-leg JACKPOT pending while any of its actual legs is unresolved", () => {
    expect(calculateD1CouponFinance({
      stake: 5,
      target_legs: 3,
      coupon_type: "jackpot",
      legs: [
        { status: "won", odds: 1.2 },
        { status: "pending", odds: 1.25 },
        { status: "won", odds: 1.25 },
        { status: "won", odds: 1.6 },
      ],
    })).toMatchObject({ status: "pending", legs: 4, pending_legs: 1, payout: null });
  });

  it("does not fabricate a payout when an active leg lacks a valid stored price", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 1,
      legs: [{ status: "won", odds: null }],
    })).toMatchObject({ status: "won", odds: null, potential_return: null, payout: null });
  });

  it("keeps incomplete coupon structures pending", () => {
    expect(calculateD1CouponFinance({
      stake: 4,
      target_legs: 3,
      legs: [{ status: "won", odds: 1.5 }],
    })).toMatchObject({ status: "pending", payout: null });
  });
});
