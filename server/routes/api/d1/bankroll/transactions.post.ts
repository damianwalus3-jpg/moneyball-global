import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../utils/d1-auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRANSACTION_TYPES = new Set(["deposit", "withdrawal", "stake", "return", "adjustment"]);

function balanceRebuildStatement(db: NonNullable<ReturnType<typeof getD1Environment>>["DB"], ownerId: string) {
  if (!db) throw new Error("D1_BINDING_UNAVAILABLE");
  return db.prepare(
    "WITH ledger AS (" +
      " SELECT id, ROUND(SUM(CASE " +
      "   WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
      "   WHEN transaction_type IN ('withdrawal','stake') THEN -ABS(amount) " +
      "   WHEN transaction_type = 'adjustment' THEN amount " +
      "   ELSE 0 END) OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
      " FROM bankroll_transactions WHERE owner_id = ?" +
      ") UPDATE bankroll_transactions " +
      "SET balance_after = (SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) " +
      "WHERE owner_id = ?",
  ).bind(ownerId, ownerId);
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);
  const action = body["action"];
  const idValue = body["id"];
  const id = typeof idValue === "string" ? idValue : "";
  if (action !== "save" && action !== "delete") {
    return jsonResponse({ ok: false, error: "INVALID_BANKROLL_ACTION" }, 400);
  }
  if (action === "delete" || id) {
    if (!UUID.test(id)) return jsonResponse({ ok: false, error: "INVALID_TRANSACTION_ID" }, 400);
  }

  try {
    if (action === "delete") {
      const existing = await db.prepare(
        "SELECT id FROM bankroll_transactions WHERE id = ? AND owner_id = ? LIMIT 1",
      ).bind(id, user.id).first<{ id: string }>();
      if (!existing) return jsonResponse({ ok: false, error: "TRANSACTION_NOT_FOUND" }, 404);
      const results = await db.batch([
        db.prepare("DELETE FROM bankroll_transactions WHERE id = ? AND owner_id = ?").bind(id, user.id),
        balanceRebuildStatement(db, user.id),
      ]);
      if (results.length !== 2 || results.some((result) => !result.success)) {
        return jsonResponse({ ok: false, error: "BANKROLL_DELETE_FAILED" }, 503);
      }
    } else {
      const transactionType = body["transaction_type"];
      const amount = Number(body["amount"]);
      const occurredAt = body["occurred_at"];
      const note = body["note"];
      const couponId = body["coupon_id"];
      if (typeof transactionType !== "string" || !TRANSACTION_TYPES.has(transactionType)) {
        return jsonResponse({ ok: false, error: "INVALID_TRANSACTION_TYPE" }, 400);
      }
      if (!Number.isFinite(amount) || amount === 0 ||
          (transactionType !== "adjustment" && amount < 0)) {
        return jsonResponse({ ok: false, error: "INVALID_TRANSACTION_AMOUNT" }, 400);
      }
      if (typeof occurredAt !== "string" || !Number.isFinite(Date.parse(occurredAt))) {
        return jsonResponse({ ok: false, error: "INVALID_TRANSACTION_DATE" }, 400);
      }
      if (note != null && (typeof note !== "string" || note.length > 500)) {
        return jsonResponse({ ok: false, error: "INVALID_TRANSACTION_NOTE" }, 400);
      }
      if (couponId != null && (typeof couponId !== "string" || !UUID.test(couponId))) {
        return jsonResponse({ ok: false, error: "INVALID_COUPON_ID" }, 400);
      }
      if (typeof couponId === "string") {
        const coupon = await db.prepare(
          "SELECT id FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
        ).bind(couponId, user.id).first<{ id: string }>();
        if (!coupon) return jsonResponse({ ok: false, error: "COUPON_NOT_FOUND" }, 404);
      }

      const transactionId = id || crypto.randomUUID();
      const legacyType = transactionType === "return" ? "payout" : transactionType;
      const write = id
        ? db.prepare(
            "UPDATE bankroll_transactions SET transaction_type = ?, amount = ?, balance_after = NULL, " +
            "coupon_id = ?, occurred_at = ?, note = ?, type = ? WHERE id = ? AND owner_id = ?",
          ).bind(transactionType, amount, typeof couponId === "string" ? couponId : null,
            occurredAt, typeof note === "string" && note.trim() ? note.trim() : null,
            legacyType, transactionId, user.id)
        : db.prepare(
            "INSERT INTO bankroll_transactions " +
            "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
            "VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)",
          ).bind(transactionId, user.id, transactionType, amount,
            typeof couponId === "string" ? couponId : null, occurredAt,
            typeof note === "string" && note.trim() ? note.trim() : null, legacyType);

      const results = await db.batch([write, balanceRebuildStatement(db, user.id)]);
      if (results.length !== 2 || results.some((result) => !result.success) ||
          (id && Number(results[0]?.meta?.changes ?? 0) === 0)) {
        return jsonResponse({ ok: false, error: id ? "TRANSACTION_NOT_FOUND" : "BANKROLL_SAVE_FAILED" }, id ? 404 : 503);
      }
    }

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
    return jsonResponse({
      ok: true,
      transaction_id: id || (rows.find((row) => row["occurred_at"] === body["occurred_at"])?.["id"] as string | undefined) || null,
      transactions: rows,
      coupons: coupons.results ?? [],
      balance: rows[0]?.["balance_after"] ?? null,
      currency: "EUR",
    });
  } catch (error) {
    console.error("[d1-bankroll] mutation failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "BANKROLL_MUTATION_FAILED" }, 503);
  }
});
