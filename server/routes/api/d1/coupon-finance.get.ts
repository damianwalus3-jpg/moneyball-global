import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { buildD1CouponReturnAggregateSql } from "../../../utils/d1-coupon-finance";
import { brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";
import { getCouponLedgerFinancials, normalizeCouponStatus } from "../../../../src/lib/coupon-analytics";

type CouponRow = {
  id: string; name: string; coupon_type: string; status: string; stake: number | null;
  combined_odds: number | null; settled_at: string | null; created_at: string;
  source_class: string | null; recorded_return: number | null; return_transaction_count: number;
  recorded_stake: number | null; stake_transaction_count: number;
};
type LegRow = { id: string; coupon_id: string; odds: number | null; status: string };
type FinanceRow = {
  id: string; name: string; coupon_type: string; status: "won" | "lost" | "void" | "cancelled";
  stake: number | null; odds: number | null; settled_at: string | null; payout: number | null; net: number | null;
};
type Period = { count: number; stake: number | null; payout: number | null; net: number | null; incomplete: number };
type TypePeriod = Period & { won: number; lost: number; void: number; cancelled: number };
type Summary = { day: Period; week: Period; month: Period; all: Period; by_type: Record<string, TypePeriod>; history: FinanceRow[] };
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
function boundary(day: string): number {
  const iso = brusselsInputToISO(day + "T00:00");
  return iso ? Date.parse(iso) : Number.NaN;
}
function addDays(day: string, amount: number): string {
  const parts = day.split("-").map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const date = parts[2] ?? 1;
  return new Date(Date.UTC(year, month - 1, date + amount)).toISOString().slice(0, 10);
}
function period(rows: FinanceRow[], minimum: number | null): Period {
  const selected = minimum == null ? rows : rows.filter((row) => {
    if (!row.settled_at) return false;
    const timestamp = Date.parse(row.settled_at);
    return Number.isFinite(timestamp) && timestamp >= minimum;
  });
  const incomplete = selected.filter((row) => row.payout == null || row.stake == null).length;
  const knownStake = money(selected.reduce((sum, row) => sum + Number(row.stake ?? 0), 0));
  const knownPayout = money(selected.reduce((sum, row) => sum + Number(row.payout ?? 0), 0));
  const complete = incomplete === 0;
  return {
    count: selected.length,
    stake: complete ? knownStake : null,
    payout: complete ? knownPayout : null,
    net: complete ? money(knownPayout - knownStake) : null,
    incomplete,
  };
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  try {
    const couponsResult = await db.prepare(
      "WITH coupon_ledger AS (" + buildD1CouponReturnAggregateSql() + ") " +
      "SELECT c.id, c.name, c.coupon_type, c.status, c.stake, c.combined_odds, c.settled_at, c.created_at, c.source_class, " +
      "COALESCE(cl.recorded_return, 0) AS recorded_return, COALESCE(cl.return_transaction_count, 0) AS return_transaction_count, " +
      "COALESCE(cl.recorded_stake, 0) AS recorded_stake, COALESCE(cl.stake_transaction_count, 0) AS stake_transaction_count " +
      "FROM coupons c LEFT JOIN coupon_ledger cl ON cl.owner_id = c.owner_id AND cl.coupon_id = c.id " +
      "WHERE c.owner_id = ? AND lower(trim(COALESCE(c.status, ''))) IN ('won','lost','void','cancelled','canceled') " +
      "AND upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'",
    ).bind(user.id, user.id).all<CouponRow>();
    const coupons = couponsResult.results ?? [];
    const couponIds = coupons.map((row) => row.id);
    const legs: LegRow[] = [];
    for (let offset = 0; offset < couponIds.length; offset += 80) {
      const chunk = couponIds.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT id, coupon_id, odds, status FROM coupon_legs WHERE owner_id = ? AND coupon_id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<LegRow>();
      legs.push(...(result.results ?? []));
    }
    const legsByCoupon = new Map<string, LegRow[]>();
    for (const leg of legs) {
      const rows = legsByCoupon.get(leg.coupon_id) ?? [];
      rows.push(leg);
      legsByCoupon.set(leg.coupon_id, rows);
    }

    const financial: FinanceRow[] = coupons.map((coupon) => {
      const couponLegs = legsByCoupon.get(coupon.id) ?? [];
      const activeLegs = couponLegs.filter((leg) => String(leg.status).toLowerCase() !== "void");
      const legOdds = activeLegs.map((leg) => leg.odds);
      const oddsComplete = legOdds.length > 0 && legOdds.every((value) => value != null && Number.isFinite(Number(value)) && Number(value) > 1);
      const activeOdds = oddsComplete ? legOdds.reduce<number>((product, value) => product * Number(value), 1) : null;
      const rawStatus = normalizeCouponStatus(coupon.status);
      const status: "won" | "lost" | "void" | "cancelled" =
        rawStatus === "won" || rawStatus === "lost" || rawStatus === "void"
          ? rawStatus
          : rawStatus === "cancelled" || rawStatus === "canceled" ? "cancelled" : "void";
      const financial = getCouponLedgerFinancials({
        status: rawStatus,
        stake: coupon.stake,
        recorded_return: coupon.recorded_return,
        return_transaction_count: coupon.return_transaction_count,
        recorded_stake: coupon.recorded_stake,
        stake_transaction_count: coupon.stake_transaction_count,
        source_class: coupon.source_class,
      });
      const payout = financial.payout;
      const settledAt = coupon.settled_at;
      return {
        id: coupon.id,
        name: coupon.name,
        coupon_type: coupon.coupon_type,
        status,
        stake: coupon.stake == null ? null : Number(coupon.stake),
        odds: coupon.combined_odds == null ? (activeOdds == null ? null : money(activeOdds)) : Number(coupon.combined_odds),
        settled_at: settledAt,
        payout,
        net: financial.netProfit,
      };
    }).sort((left, right) => {
      const leftDate = left.settled_at ? Date.parse(left.settled_at) : Number.NEGATIVE_INFINITY;
      const rightDate = right.settled_at ? Date.parse(right.settled_at) : Number.NEGATIVE_INFINITY;
      const rightKey = Number.isFinite(rightDate) ? rightDate : -1;
      const leftKey = Number.isFinite(leftDate) ? leftDate : -1;
      return rightKey - leftKey;
    });

    const today = brusselsDayKey(new Date());
    const todayParts = today.split("-").map(Number);
    const year = todayParts[0] ?? 1970;
    const month = todayParts[1] ?? 1;
    const date = todayParts[2] ?? 1;
    const utcDay = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
    const daysSinceMonday = (utcDay + 6) % 7;
    const weekStart = addDays(today, -daysSinceMonday);
    const monthStart = today.slice(0, 8) + "01";
    const dayBoundary = boundary(today), weekBoundary = boundary(weekStart), monthBoundary = boundary(monthStart);
    const periodKey = (minimum: number) => financial.filter((row) => {
      if (!row.settled_at) return false;
      const timestamp = Date.parse(row.settled_at);
      return Number.isFinite(timestamp) && timestamp >= minimum;
    });
    const dayRows = periodKey(dayBoundary), weekRows = periodKey(weekBoundary), monthRows = periodKey(monthBoundary);
    const byType: Record<string, TypePeriod> = {};
    for (const row of financial) {
      const item = byType[row.coupon_type] ?? { count: 0, stake: 0, payout: 0, net: 0, incomplete: 0, won: 0, lost: 0, void: 0, cancelled: 0 };
      item.count += 1;
      item.stake = Number(item.stake ?? 0) + Number(row.stake ?? 0);
      item.payout = Number(item.payout ?? 0) + Number(row.payout ?? 0);
      if (row.payout == null || row.stake == null) item.incomplete += 1;
      item[row.status] += 1;
      byType[row.coupon_type] = item;
    }
    for (const item of Object.values(byType)) {
      if (item.incomplete > 0) {
        item.stake = null;
        item.payout = null;
        item.net = null;
      } else {
        item.stake = money(Number(item.stake));
        item.payout = money(Number(item.payout));
        item.net = money(Number(item.payout) - Number(item.stake));
      }
    }
    const summary: Summary = {
      day: period(dayRows, null),
      week: period(weekRows, null),
      month: period(monthRows, null),
      all: period(financial, null),
      by_type: byType,
      history: financial.slice(0, 25),
    };
    for (const bucket of [summary.day, summary.week, summary.month, summary.all]) {
      // Recompute net as unknown payouts must remain explicitly incomplete.
      const source = bucket === summary.day ? dayRows : bucket === summary.week ? weekRows : bucket === summary.month ? monthRows : financial;
      bucket.incomplete = source.filter((row) => row.payout == null || row.stake == null).length;
      if (bucket.incomplete > 0) {
        bucket.stake = null;
        bucket.payout = null;
        bucket.net = null;
      } else {
        bucket.net = money(bucket.payout! - bucket.stake!);
      }
    }
    return jsonResponse({ ok: true, summary });
  } catch (error) {
    console.error("[d1-coupon-finance] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "COUPON_FINANCE_QUERY_FAILED" }, 503);
  }
});
