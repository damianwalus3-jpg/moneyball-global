import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const result = await db.prepare(
      `WITH coupon_returns AS (
         SELECT owner_id, coupon_id, COUNT(*) AS return_transaction_count,
                ROUND(SUM(ABS(amount)), 2) AS recorded_return
           FROM bankroll_transactions
          WHERE owner_id = ? AND coupon_id IS NOT NULL AND transaction_type = 'return'
          GROUP BY owner_id, coupon_id
       )
       SELECT c.id, c.name, c.coupon_type, c.status, c.target_legs, c.combined_odds,
              c.stake, c.potential_return, c.created_at, c.settled_at, c.notes,
              c.source_class, COALESCE(cr.recorded_return, 0) AS recorded_return,
              COALESCE(cr.return_transaction_count, 0) AS return_transaction_count,
              COALESCE((
                SELECT json_group_array(json_object(
                  'id', l.id,
                  'leg_number', l.leg_number,
                  'prediction_id', l.prediction_id,
                  'match_id', l.match_id,
                  'odds', l.odds,
                  'status', l.status,
                  'prediction_type', l.prediction_type,
                  'pick', l.pick,
                  'home_team', m.home_team,
                  'away_team', m.away_team,
                  'competition', m.competition,
                  'kickoff_at', m.kickoff_at,
                  'market', COALESCE(NULLIF(l.prediction_type, ''), p.market),
                  'selection', COALESCE(NULLIF(l.pick, ''), p.selection),
                  'probability', p.probability,
                  'home_score', r.home_score,
                  'away_score', r.away_score,
                  'result_verified', r.verified,
                  'result_source', r.source
                ))
                FROM coupon_legs l
                LEFT JOIN predictions p ON p.id = l.prediction_id AND p.owner_id = l.owner_id
                LEFT JOIN matches m ON m.id = COALESCE(l.match_id, p.match_id) AND m.owner_id = l.owner_id
                LEFT JOIN match_results r ON r.match_id = COALESCE(l.match_id, p.match_id) AND r.owner_id = l.owner_id
                WHERE l.coupon_id = c.id AND l.owner_id = c.owner_id
              ), '[]') AS legs
         FROM coupons c
         LEFT JOIN coupon_returns cr ON cr.owner_id = c.owner_id AND cr.coupon_id = c.id
        WHERE c.owner_id = ?
        ORDER BY c.created_at DESC`,
    ).bind(user.id, user.id).all<Record<string, unknown>>();

    const coupons = (result.results ?? []).map((row) => {
      let legs: unknown[] = [];
      try { legs = JSON.parse(String(row["legs"] ?? "[]")) as unknown[]; } catch { legs = []; }
      return { ...row, legs };
    });

    return jsonResponse({ ok: true, coupons });
  } catch {
    return jsonResponse({ ok: false, error: "COUPONS_QUERY_FAILED" }, 503);
  }
});
