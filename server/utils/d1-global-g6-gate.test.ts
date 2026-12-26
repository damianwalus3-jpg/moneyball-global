import { describe, expect, it } from "vitest";
import { evaluateGlobalG6SettlementGate, type GlobalG6SettlementCounts } from "../../server/utils/d1-global-g6-gate";
import { canBootstrapGlobalG6 } from "../../server/utils/d1-global-g6-gate";

const valid: GlobalG6SettlementCounts = {
  global_official_coupons_total: 1,
  global_active_coupons: 0,
  global_terminal_coupons: 1,
  global_active_structurally_complete_coupons: 0,
  global_active_coupons_ready_for_reconciliation: 0,
  global_coupons_with_all_terminal_legs: 1,
  global_coupon_matches_with_verified_dual_source_result: 1,
  global_official_settlements_24h: 1,
  global_settlements_with_all_terminal_legs_24h: 1,
  global_won_coupons_with_one_correct_return_24h: 1,
  global_void_coupons_with_correct_refund_24h: 0,
  global_lost_coupons_without_return_24h: 0,
  global_duplicate_return_coupons_24h: 0,
  global_lost_coupons_with_return_24h: 0,
  global_return_finance_mismatches_24h: 0,
  global_stake_finance_mismatches_24h: 0,
  global_wallet_balance_mismatches_24h: 0,
  global_wallet_balance_missing_24h: 0,
};

describe("GLOBAL G6 live settlement gate", () => {
  it("passes only with an official Global coupon, dual-source result, complete terminal legs and correct exactly-once finance", () => {
    const result = evaluateGlobalG6SettlementGate(valid, "2026-12-25T12:00:00.000Z");
    expect(result).toMatchObject({
      status: "PASS",
      gate: "G6_PASS",
      reasons: [],
      generated_at: "2026-12-25T12:00:00.000Z",
    });
  });

  it("blocks when there is no real Global coupon to settle", () => {
    const result = evaluateGlobalG6SettlementGate({
      ...valid,
      global_official_coupons_total: 0,
      global_official_settlements_24h: 0,
      global_settlements_with_all_terminal_legs_24h: 0,
      global_coupon_matches_with_verified_dual_source_result: 0,
      global_coupons_with_all_terminal_legs: 0,
      global_won_coupons_with_one_correct_return_24h: 0,
    });
    expect(result.status).toBe("BLOCKED");
    expect(result.reasons).toContain("NO_GLOBAL_COUPON");
    expect(result.reasons).toContain("NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT");
    expect(result.reasons).toContain("NO_GLOBAL_SETTLEMENT_IN_LAST_24H");
  });

  it("blocks single-source or missing dual-source result evidence", () => {
    const result = evaluateGlobalG6SettlementGate({
      ...valid,
      global_coupon_matches_with_verified_dual_source_result: 0,
    });
    expect(result.reasons).toContain("NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT");
  });

  it("blocks duplicate return transactions and lost-coupon payouts", () => {
    const result = evaluateGlobalG6SettlementGate({
      ...valid,
      global_duplicate_return_coupons_24h: 1,
      global_lost_coupons_with_return_24h: 1,
    });
    expect(result.status).toBe("BLOCKED");
    expect(result.reasons).toContain("GLOBAL_FINANCE_INTEGRITY_MISMATCH");
  });

  it("blocks missing or mismatched return and stake amounts", () => {
    const result = evaluateGlobalG6SettlementGate({
      ...valid,
      global_return_finance_mismatches_24h: 1,
      global_stake_finance_mismatches_24h: 1,
      global_wallet_balance_mismatches_24h: 1,
    });
    expect(result.reasons).toContain("GLOBAL_FINANCE_INTEGRITY_MISMATCH");
  });

  it("blocks when the reported settled count is not covered by correct payouts/refunds/losses", () => {
    const result = evaluateGlobalG6SettlementGate({
      ...valid,
      global_won_coupons_with_one_correct_return_24h: 0,
      global_official_settlements_24h: 1,
      global_settlements_with_all_terminal_legs_24h: 0,
    });
    expect(result.reasons).toContain("GLOBAL_SETTLEMENT_OR_TERMINAL_LEG_COVERAGE_INCOMPLETE");
  });

  it("allows exactly the zero-coupon bootstrap state only when every finance mismatch counter is zero", () => {
    const empty: GlobalG6SettlementCounts = {
      ...valid,
      global_official_coupons_total: 0,
      global_active_coupons: 0,
      global_terminal_coupons: 0,
      global_active_structurally_complete_coupons: 0,
      global_active_coupons_ready_for_reconciliation: 0,
      global_coupons_with_all_terminal_legs: 0,
      global_coupon_matches_with_verified_dual_source_result: 0,
      global_official_settlements_24h: 0,
      global_settlements_with_all_terminal_legs_24h: 0,
      global_won_coupons_with_one_correct_return_24h: 0,
      global_void_coupons_with_correct_refund_24h: 0,
      global_lost_coupons_without_return_24h: 0,
    };
    expect(canBootstrapGlobalG6(empty)).toBe(true);
    expect(canBootstrapGlobalG6({ ...empty, global_official_coupons_total: 1 })).toBe(false);
    expect(canBootstrapGlobalG6({ ...empty, global_wallet_balance_missing_24h: 1 })).toBe(false);
    expect(canBootstrapGlobalG6({ ...empty, global_stake_finance_mismatches_24h: 1 })).toBe(false);
    expect(canBootstrapGlobalG6({ ...empty, global_return_finance_mismatches_24h: 1 })).toBe(false);
  });

  it("fails closed when any aggregate count is absent, malformed or negative", () => {
    expect(evaluateGlobalG6SettlementGate(null).status).toBe("UNAVAILABLE");
    expect(evaluateGlobalG6SettlementGate({ ...valid, global_official_coupons_total: "unknown" }).status)
      .toBe("UNAVAILABLE");
    expect(evaluateGlobalG6SettlementGate({ ...valid, global_official_coupons_total: -1 }).status)
      .toBe("UNAVAILABLE");
  });
});
