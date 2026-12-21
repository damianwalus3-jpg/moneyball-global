import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, type D1DatabaseBinding } from "../../../utils/d1-auth";
import { brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";
import { getCouponLedgerFinancials } from "../../../../src/lib/coupon-analytics";

type CouponRow = { id: string; name: string; coupon_type: string; status: string; stake: number | null; combined_odds: number | null; settled_at: string | null; created_at: string; source_class: string | null; recorded_return: number | null; return_transaction_count: number };
type LegRow = { id: string; coupon_id: string; prediction_id: string | null; odds: number | null; status: string };
type PredictionOdds = { id: string; odds: number | null };
type FinanceRow = { id: string; name: string; coupon_type: string; status: "won" | "lost" | "void"; stake: number | null; odds: number | null; settled_at: string; payout: number | null; net: number | null };
type Period = { count: number; stake: number; payout: number; net: number | null; incomplete: number };
type TypePeriod = Period & { won: number; lost: number; void: number };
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
  const selected = minimum == null ? rows : rows.filter((row) => Date.parse(row.settled_at) >= minimum);
  const incomplete = selected.filter((row) => row.payout == null).length;
  const stake = money(selected.reduce((sum, row) => sum + Number(row.stake ?? 0), 0));
  const payout = money(selected.reduce((sum, row) => sum + Number(row.payout ?? 0), 0));
  return { count: selected.length, stake, payout, net: incomplete > 0 ? null : money(payout - stake), incomplete };
}

async function predictionOdds(stores: D1DatabaseBinding[], ownerId: string, ids: string[]): Promise<Map<string, number | null>> {
  const found = new Map<string, number | null>();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let offset = 0; offset < unique.length; offset += 80) {
    const chunk = unique.slice(offset, offset + 80);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const pages = await Promise.all(stores.map((store) => store.prepare(
      "SELECT id, odds FROM predictions WHERE owner_id = ? AND id IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<PredictionOdds>()));
    for (const page of pages) for (const row of page.results ?? []) found.set(row.id, row.odds == null ? null : Number(row.odds));
  }
  return found;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  try {
    const couponsResult = await db.prepare(
      "WITH coupon_returns AS (" +
      " SELECT owner_id, coupon_id, COUNT(*) AS return_transaction_count, ROUND(SUM(ABS(amount)), 2) AS recorded_return " +
      " FROM bankroll_transactions WHERE owner_id = ? AND coupon_id IS NOT NULL AND lower(COALESCE(transaction_type, '')) = 'return' " +
      " GROUP BY owner_id, coupon_id" +
      ") SELECT c.id, c.name, c.coupon_type, c.status, c.stake, c.combined_odds, c.settled_at, c.created_at, c.source_class, " +
      " COALESCE(cr.recorded_return, 0) AS recorded_return, COALESCE(cr.return_transaction_count, 0) AS return_transaction_count " +
      "FROM coupons c LEFT JOIN coupon_returns cr ON cr.owner_id = c.owner_id AND cr.coupon_id = c.id " +
      "WHERE c.owner_id = ? AND lower(c.status) IN ('won','lost','void','cancelled','canceled') " +
      "AND upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'",
    ).bind(user.id,user.id).all<CouponRow>();
    const coupons = couponsResult.results ?? [];
    const couponIds = coupons.map((row) => row.id);
    const legs: LegRow[] = [];
    for (let offset = 0; offset < couponIds.length; offset += 80) {
      const chunk = couponIds.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT id, coupon_id, prediction_id, odds, status FROM coupon_legs WHERE owner_id = ? AND coupon_id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<LegRow>();
      legs.push(...(result.results ?? []));
    }
    const predictionMap = await predictionOdds([db, a, b], user.id, legs.map((leg) => String(leg.prediction_id ?? "")));
    const legsByCoupon = new Map<string, LegRow[]>();
    for (const leg of legs) {
      const rows = legsByCoupon.get(leg.coupon_id) ?? [];
      rows.push(leg);
      legsByCoupon.set(leg.coupon_id, rows);
    }

    const financial: FinanceRow[] = coupons.map((coupon) => {
      const couponLegs = legsByCoupon.get(coupon.id) ?? [];
      const activeLegs = couponLegs.filter((leg) => String(leg.status).toLowerCase() !== "void");
      const legOdds = activeLegs.map((leg) => leg.odds ?? (leg.prediction_id ? predictionMap.get(leg.prediction_id) ?? null : null));
      const oddsComplete = legOdds.length > 0 && legOdds.every((value) => value != null && Number.isFinite(Number(value)) && Number(value) > 1);
      const activeOdds = oddsComplete ? legOdds.reduce<number>((product, value) => product * Number(value), 1) : null;
      const effectiveOdds = activeOdds ?? (coupon.combined_odds != null && coupon.combined_odds > 1 ? Number(coupon.combined_odds) : 1);
      const rawStatus = String(coupon.status).toLowerCase();
      const status: "won" | "lost" | "void" =
        rawStatus === "won" || rawStatus === "lost" ? rawStatus : "void";
      const financial = getCouponLedgerFinancials({
        status: rawStatus,
        stake: coupon.stake,
        recorded_return: coupon.recorded_return,
        return_transaction_count: coupon.return_transaction_count,
        source_class: coupon.source_class,
      });
      const payout = financial.payout;
      const settledAt = coupon.settled_at ?? coupon.created_at;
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
    }).sort((left, right) => Date.parse(right.settled_at) - Date.parse(left.settled_at));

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
    const periodKey = (minimum: number) => financial.filter((row) => Date.parse(row.settled_at) >= minimum);
    const dayRows = periodKey(dayBoundary), weekRows = periodKey(weekBoundary), monthRows = periodKey(monthBoundary);
    const byType: Record<string, TypePeriod> = {};
    for (const row of financial) {
      const item = byType[row.coupon_type] ?? { count: 0, stake: 0, payout: 0, net: 0, incomplete: 0, won: 0, lost: 0, void: 0 };
      item.count += 1;
      item.stake += Number(row.stake ?? 0);
      item.payout += Number(row.payout ?? 0);
      if (row.payout == null) item.incomplete += 1;
      item[row.status] += 1;
      byType[row.coupon_type] = item;
    }
    for (const item of Object.values(byType)) {
      item.stake = money(item.stake);
      item.payout = money(item.payout);
      item.net = item.incomplete > 0 ? null : money(item.payout - item.stake);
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
      bucket.incomplete = source.filter((row) => row.payout == null).length;
      bucket.net = bucket.incomplete > 0 ? null : money(bucket.payout - bucket.stake);
    }
    return jsonResponse({ ok: true, summary });
  } catch (error) {
    console.error("[d1-coupon-finance] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "COUPON_FINANCE_QUERY_FAILED" }, 503);
  }
});
