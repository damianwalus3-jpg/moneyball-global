import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const [transactions, coupons] = await Promise.all([
      db.prepare(
        "SELECT id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note " +
        "FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 500",
      ).bind(user.id).all<Record<string, unknown>>(),
      db.prepare(
        "SELECT id, owner_id, scan_run_id, name, coupon_type, status, target_legs, combined_odds, " +
        "stake, potential_return, created_at, settled_at, notes, source_class " +
        "FROM coupons WHERE owner_id = ? ORDER BY created_at DESC LIMIT 500",
      ).bind(user.id).all<Record<string, unknown>>(),
    ]);
    const rows = transactions.results ?? [];
    const latest = rows[0];
    return jsonResponse({
      ok: true,
      transactions: rows,
      coupons: coupons.results ?? [],
      balance: latest ? latest["balance_after"] ?? null : null,
      currency: "EUR",
    });
  } catch {
    return jsonResponse({ ok: false, error: "BANKROLL_QUERY_FAILED" }, 503);
  }
});
