export interface GlobalG6SettlementCounts {
  global_official_coupons_total: number;
  global_active_coupons: number;
  global_terminal_coupons: number;
  global_active_structurally_complete_coupons: number;
  global_active_coupons_ready_for_reconciliation: number;
  global_coupons_with_all_terminal_legs: number;
  global_coupon_matches_with_verified_dual_source_result: number;
  global_official_settlements_24h: number;
  global_settlements_with_all_terminal_legs_24h: number;
  global_won_coupons_with_one_correct_return_24h: number;
  global_void_coupons_with_correct_refund_24h: number;
  global_lost_coupons_without_return_24h: number;
  global_duplicate_return_coupons_24h: number;
  global_lost_coupons_with_return_24h: number;
  global_return_finance_mismatches_24h: number;
  global_stake_finance_mismatches_24h: number;
  global_wallet_balance_mismatches_24h: number;
  global_wallet_balance_missing_24h: number;
}

export interface GlobalG6AuditResult {
  status: "PASS" | "BLOCKED" | "UNAVAILABLE";
  gate: string;
  reasons: string[];
  counts: GlobalG6SettlementCounts | null;
  generated_at: string;
}

const REQUIRED_COUNT_FIELDS: Array<keyof GlobalG6SettlementCounts> = [
  "global_official_coupons_total",
  "global_active_coupons",
  "global_terminal_coupons",
  "global_active_structurally_complete_coupons",
  "global_active_coupons_ready_for_reconciliation",
  "global_coupons_with_all_terminal_legs",
  "global_coupon_matches_with_verified_dual_source_result",
  "global_official_settlements_24h",
  "global_settlements_with_all_terminal_legs_24h",
  "global_won_coupons_with_one_correct_return_24h",
  "global_void_coupons_with_correct_refund_24h",
  "global_lost_coupons_without_return_24h",
  "global_duplicate_return_coupons_24h",
  "global_lost_coupons_with_return_24h",
  "global_return_finance_mismatches_24h",
  "global_stake_finance_mismatches_24h",
  "global_wallet_balance_mismatches_24h",
  "global_wallet_balance_missing_24h",
];

function parseCounts(value: unknown): GlobalG6SettlementCounts | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const parsed: Record<string, number> = {};
  for (const field of REQUIRED_COUNT_FIELDS) {
    const number = Number(raw[field]);
    if (!Number.isSafeInteger(number) || number < 0) return null;
    parsed[field] = number;
  }
  return parsed as unknown as GlobalG6SettlementCounts;
}

export function evaluateGlobalG6SettlementGate(
  value: unknown,
  generatedAt = new Date().toISOString(),
): GlobalG6AuditResult {
  const counts = parseCounts(value);
  if (!counts) {
    return {
      status: "UNAVAILABLE",
      gate: "G6_DIAGNOSTICS_UNAVAILABLE",
      reasons: ["Production health did not return every required aggregate count."],
      counts: null,
      generated_at: generatedAt,
    };
  }
  const reasons: string[] = [];
  if (counts.global_official_coupons_total === 0) reasons.push("NO_GLOBAL_COUPON");
  if (counts.global_coupon_matches_with_verified_dual_source_result === 0) reasons.push("NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT");
  if (counts.global_official_settlements_24h === 0) reasons.push("NO_GLOBAL_SETTLEMENT_IN_LAST_24H");
  const correctSettlements =
    counts.global_won_coupons_with_one_correct_return_24h +
    counts.global_void_coupons_with_correct_refund_24h +
    counts.global_lost_coupons_without_return_24h;
  if (counts.global_official_settlements_24h > 0 &&
      (correctSettlements !== counts.global_official_settlements_24h ||
       counts.global_settlements_with_all_terminal_legs_24h < counts.global_official_settlements_24h)) {
    reasons.push("GLOBAL_SETTLEMENT_OR_TERMINAL_LEG_COVERAGE_INCOMPLETE");
  }
  if (
    counts.global_duplicate_return_coupons_24h > 0 ||
    counts.global_lost_coupons_with_return_24h > 0 ||
    counts.global_return_finance_mismatches_24h > 0 ||
    counts.global_stake_finance_mismatches_24h > 0 ||
    counts.global_wallet_balance_mismatches_24h > 0 ||
    counts.global_wallet_balance_missing_24h > 0
  ) {
    reasons.push("GLOBAL_FINANCE_INTEGRITY_MISMATCH");
  }
  return {
    status: reasons.length === 0 ? "PASS" : "BLOCKED",
    gate: reasons.length === 0 ? "G6_PASS" : "G6_BLOCKED",
    reasons,
    counts,
    generated_at: generatedAt,
  };
}

/** A zero-activity G6 report is eligible only for a single guarded bootstrap coupon. */
export function canBootstrapGlobalG6(value: unknown): boolean {
  const counts = parseCounts(value);
  if (!counts || counts.global_official_coupons_total !== 0 ||
      counts.global_active_coupons !== 0 || counts.global_terminal_coupons !== 0) return false;
  return (
    counts.global_return_finance_mismatches_24h === 0 &&
    counts.global_stake_finance_mismatches_24h === 0 &&
    counts.global_wallet_balance_mismatches_24h === 0 &&
    counts.global_wallet_balance_missing_24h === 0 &&
    counts.global_duplicate_return_coupons_24h === 0 &&
    counts.global_lost_coupons_with_return_24h === 0
  );
}
