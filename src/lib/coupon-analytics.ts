export interface CouponAnalyticsRecord {
  id: string;
  coupon_type: string | null;
  status: string;
  stake: number | null;
  potential_return: number | null;
  /** Actual return transaction in the bankroll ledger, never a forecast. */
  recorded_return?: number | null;
  return_transaction_count?: number;
  /** Signed stake amount in the bankroll ledger. */
  recorded_stake?: number | null;
  stake_transaction_count?: number;
  source_class?: string | null;
  created_at?: string | null;
  settled_at?: string | null;
}

/** Canonicalize persisted coupon states, including the legacy US spelling. */
export function normalizeCouponStatus(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
}

export function isSettledCouponStatus(value: unknown): boolean {
  return ["won", "lost", "void", "cancelled", "canceled"].includes(normalizeCouponStatus(value));
}

export type CouponAnalyticsType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA" | "OTHER";
export type CouponAnalyticsFilter = "ALL" | CouponAnalyticsType;

export type CouponAnalyticsGroup = "MAIN" | "MEGA" | "EXTRA" | "JACKPOT" | "TADZIA" | "TEST" | "OTHER";

/** Exact raw coupon type grouping for the dedicated per-type statistics panels. */
export function couponMatchesExactGroup(value: unknown, group: CouponAnalyticsGroup): boolean {
  const type = String(value ?? "").trim().toUpperCase();
  if (group === "OTHER") return !["MAIN", "MEGA", "EXTRA", "JACKPOT", "TADZIA", "TEST"].includes(type);
  return type === group;
}

function couponHistorySnapshotKey(record: CouponAnalyticsRecord): string {
  const settledAt = record.settled_at == null || record.settled_at === ""
    ? null
    : Number.isFinite(Date.parse(record.settled_at))
      ? new Date(record.settled_at).toISOString()
      : String(record.settled_at).trim();
  return JSON.stringify([
    String(record.coupon_type ?? "").trim().toUpperCase(),
    normalizeCouponStatus(record.status),
    settledAt,
  ]);
}

function couponLedgerSnapshotKey(record: CouponAnalyticsRecord): string {
  const money = (value: number | null | undefined) => {
    if (value == null) return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.round((numeric + Number.EPSILON) * 100) / 100 : String(value);
  };
  const count = (value: number | undefined) => {
    if (value == null) return null;
    const numeric = Number(value);
    return Number.isSafeInteger(numeric) ? numeric : String(value);
  };
  const settledAt = record.settled_at == null || record.settled_at === ""
    ? null
    : Number.isFinite(Date.parse(record.settled_at))
      ? new Date(record.settled_at).toISOString()
      : String(record.settled_at).trim();
  return JSON.stringify([
    String(record.coupon_type ?? "").trim().toUpperCase(),
    normalizeCouponStatus(record.status),
    money(record.stake),
    money(record.recorded_return),
    count(record.return_transaction_count),
    money(record.recorded_stake),
    count(record.stake_transaction_count),
    String(record.source_class ?? "UNCLASSIFIED").trim().toUpperCase(),
  ]);
}

export interface CouponAnalyticsSummary {
  total: number;
  settled: number;
  won: number;
  lost: number;
  pending: number;
  void: number;
  cancelled: number;
  otherStatus: number;
  winRate: number | null;
  /** Gross payout amounts recorded for won coupons; stake is included. */
  grossWinnings: number | null;
  /** Stakes lost on settled losing coupons. */
  lostStakes: number | null;
  /** Actual refunds recorded for void/cancelled coupons, kept separate from winnings. */
  refunds: number | null;
  /** Actual ledger returns from wins and refunds combined. */
  totalReturned: number | null;
  netProfit: number | null;
  totalStaked: number | null;
  roi: number | null;
  financialRecordsMissing: number;
}

/** Legacy EXTRA coupons are part of the MEGA family; TEST stays separate. */
export function getCouponAnalyticsType(value: unknown): CouponAnalyticsType {
  const type = String(value ?? "").trim().toUpperCase();
  if (type === "MAIN") return "MAIN";
  if (type === "MEGA" || type === "EXTRA") return "MEGA";
  if (type === "JACKPOT") return "JACKPOT";
  if (type === "TADZIA") return "TADZIA";
  return "OTHER";
}

export function couponMatchesAnalyticsFilter(
  value: unknown,
  filter: CouponAnalyticsFilter,
): boolean {
  return filter === "ALL" || getCouponAnalyticsType(value) === filter;
}

export interface CouponLedgerFinancialInput {
  status: string;
  stake: number | null;
  recorded_return?: number | null;
  return_transaction_count?: number;
  recorded_stake?: number | null;
  stake_transaction_count?: number;
  /** Forecast-only value; deliberately ignored by ledger reconciliation. */
  potential_return?: number | null;
  source_class?: string | null;
}

export interface CouponLedgerFinancials {
  payout: number | null;
  netProfit: number | null;
  complete: boolean;
}

/** Interpret the saved bankroll ledger only; never substitute forecast potential_return. */
export function getCouponLedgerFinancials(coupon: CouponLedgerFinancialInput): CouponLedgerFinancials {
  const status = normalizeCouponStatus(coupon.status);
  if (String(coupon.source_class ?? "UNCLASSIFIED").trim().toUpperCase() === "PAPER") {
    return { payout: null, netProfit: null, complete: false };
  }
  const stake = coupon.stake == null ? null : Number(coupon.stake);
  const count = coupon.return_transaction_count == null ? null : Number(coupon.return_transaction_count);
  const returned = coupon.recorded_return == null ? null : Number(coupon.recorded_return);
  const recordedStake = coupon.recorded_stake == null ? null : Number(coupon.recorded_stake);
  const stakeCount = coupon.stake_transaction_count == null ? null : Number(coupon.stake_transaction_count);
  const validStake = stake != null && Number.isFinite(stake) && stake >= 0;
  const validCount = count != null && Number.isSafeInteger(count) && count >= 0;
  const validStakeCount = stakeCount != null && Number.isSafeInteger(stakeCount) && stakeCount >= 0;
  const validRecordedStake = recordedStake != null && Number.isFinite(recordedStake) && recordedStake >= 0;
  const validReturn = returned != null && Number.isFinite(returned) && returned >= 0;
  const stakeLedgerMatches = validStake && validStakeCount && validRecordedStake &&
    (stake === 0
      ? stakeCount === 0 && Math.abs(recordedStake) <= 0.01
      : stakeCount === 1 && Math.abs(recordedStake - stake) <= 0.01);
  if (!validStake || !validCount || !stakeLedgerMatches) {
    return { payout: null, netProfit: null, complete: false };
  }

  let payout: number | null = null;
  if (status === "lost") {
    if (count !== 0 || (returned != null && (!Number.isFinite(returned) || returned !== 0))) {
      return { payout: null, netProfit: null, complete: false };
    }
    payout = 0;
  } else if (status === "won") {
    // Decimal odds are strictly greater than 1; a real positive-stake win
    // must return more than the stake. Never let a malformed payout look like a win.
    if (count !== 1 || !validReturn || (stake > 0 && returned <= stake)) {
      return { payout: null, netProfit: null, complete: false };
    }
    payout = returned;
  } else if (status === "void" || status === "cancelled" || status === "canceled") {
    if (stake === 0 && count === 0) payout = 0;
    else {
      if (count !== 1 || !validReturn || Math.abs(returned - stake) > 0.01) {
        return { payout: null, netProfit: null, complete: false };
      }
      payout = returned;
    }
  } else {
    return { payout: null, netProfit: null, complete: false };
  }
  const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const roundedPayout = money(payout);
  return { payout: roundedPayout, netProfit: money(roundedPayout - stake), complete: true };
}


/**
 * Hit rate counts only won/lost coupons. Financial totals use actual recorded
 * return transactions; void/cancelled refunds offset stakes but do not alter hit rate.
 */
export function summarizeCoupons(records: readonly CouponAnalyticsRecord[]): CouponAnalyticsSummary {
  const unique = new Map<string, CouponAnalyticsRecord>();
  const conflictingFinancialIds = new Set<string>();
  const conflictingHistoryIds = new Set<string>();
  const officialIds = new Set<string>();
  for (const record of records) {
    const id = String(record.id ?? "").trim();
    if (!id) continue;
    if (String(record.source_class ?? "UNCLASSIFIED").trim().toUpperCase() !== "PAPER") {
      officialIds.add(id);
    }
    const previous = unique.get(id);
    if (!previous) unique.set(id, record);
    else {
      if (couponLedgerSnapshotKey(previous) !== couponLedgerSnapshotKey(record)) {
        conflictingFinancialIds.add(id);
      }
      if (couponHistorySnapshotKey(previous) !== couponHistorySnapshotKey(record)) {
        conflictingHistoryIds.add(id);
      }
    }
  }
  const coupons = [...unique.values()];
  let won=0,lost=0,pending=0,voided=0,cancelled=0,otherStatus=0;
  const statusOf=(coupon:CouponAnalyticsRecord)=>normalizeCouponStatus(coupon.status);
  for (const coupon of coupons) {
    if (conflictingHistoryIds.has(coupon.id)) {
      // Keep the unique coupon count, but do not guess which conflicting status/date is true.
      otherStatus += 1;
      continue;
    }
    const status=statusOf(coupon);
    if(status==="won")won+=1;
    else if(status==="lost")lost+=1;
    else if(status==="void")voided+=1;
    else if(status==="cancelled"||status==="canceled")cancelled+=1;
    else if(status==="pending"||status==="open"||status==="in_play")pending+=1;
    else otherStatus+=1;
  }
  const settled=won+lost;
  const money=(value:number)=>Math.round((value+Number.EPSILON)*100)/100;
  const officialSettled=coupons.filter(coupon=>
    officialIds.has(coupon.id) &&
    (conflictingFinancialIds.has(coupon.id) || ["won","lost","void","cancelled","canceled"].includes(statusOf(coupon)))
  );
  let totalStaked=0,totalReturned=0,grossWinnings=0,lostStakes=0,refunds=0,financialRecordsMissing=0;
  for(const coupon of officialSettled){
    if (conflictingFinancialIds.has(coupon.id)) {
      financialRecordsMissing += 1;
      continue;
    }
    const financial=getCouponLedgerFinancials(coupon);
    if(!financial.complete||financial.payout==null||financial.netProfit==null){
      financialRecordsMissing+=1;
      continue;
    }
    const stake=Number(coupon.stake);
    const status=statusOf(coupon);
    totalStaked+=stake;
    totalReturned+=financial.payout;
    if(status==="won")grossWinnings+=financial.payout;
    else if(status==="lost")lostStakes+=stake;
    else refunds+=financial.payout;
  }
  const financeComplete=officialSettled.length>0&&financialRecordsMissing===0;
  return {
    total:coupons.length,settled,won,lost,pending,void:voided,cancelled,otherStatus,
    winRate:settled>0?(won/settled)*100:null,
    grossWinnings:financeComplete?money(grossWinnings):null,
    lostStakes:financeComplete?money(lostStakes):null,
    refunds:financeComplete?money(refunds):null,
    totalReturned:financeComplete?money(totalReturned):null,
    netProfit:financeComplete?money(totalReturned-totalStaked):null,
    totalStaked:financeComplete?money(totalStaked):null,
    roi:financeComplete&&totalStaked>0?(money(totalReturned-totalStaked)/totalStaked)*100:null,
    financialRecordsMissing,
  };
}

export interface MonthlyCouponTrend {
  key: string;
  label: string;
  won: number;
  lost: number;
  settled: number;
  winRate: number;
}

/** Monthly results use the settlement timestamp and Brussels calendar. */
export function buildMonthlyCouponTrend(
  records: readonly CouponAnalyticsRecord[],
  limit = 6,
): MonthlyCouponTrend[] {
  const unique = new Map<string, CouponAnalyticsRecord>();
  const conflictingIds = new Set<string>();
  for (const record of records) {
    const id = String(record.id ?? "").trim();
    if (!id) continue;
    const previous = unique.get(id);
    if (!previous) unique.set(id, record);
    else if (couponHistorySnapshotKey(previous) !== couponHistorySnapshotKey(record)) {
      conflictingIds.add(id);
    }
  }

  const buckets = new Map<string, { date: Date; won: number; lost: number }>();
  const monthFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
  });
  const labelFormatter = new Intl.DateTimeFormat("pl-BE", {
    timeZone: "Europe/Brussels",
    month: "short",
    year: "2-digit",
  });

  for (const coupon of unique.values()) {
    if (conflictingIds.has(coupon.id)) continue;
    const status = normalizeCouponStatus(coupon.status);
    if (status !== "won" && status !== "lost") continue;
    // A settled result without settled_at has no defensible reporting month.
    // Never infer its settlement month from when the coupon was created.
    const dateValue = coupon.settled_at;
    if (!dateValue) continue;
    const date = new Date(dateValue);
    if (!Number.isFinite(date.getTime())) continue;
    const parts = monthFormatter.formatToParts(date);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    if (!year || !month) continue;
    const key = year + "-" + month;
    const bucket = buckets.get(key) ?? {
      date: new Date(Date.UTC(Number(year), Number(month) - 1, 15, 12)),
      won: 0,
      lost: 0,
    };
    if (status === "won") bucket.won += 1;
    else bucket.lost += 1;
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-Math.max(1, limit))
    .map(([key, bucket]) => {
      const settled = bucket.won + bucket.lost;
      return {
        key,
        label: labelFormatter.format(bucket.date),
        won: bucket.won,
        lost: bucket.lost,
        settled,
        winRate: settled > 0 ? (bucket.won / settled) * 100 : 0,
      };
    });
}
