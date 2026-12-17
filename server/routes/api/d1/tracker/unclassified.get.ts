import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../../utils/d1-auth";

type Row = { entity_type: "prediction" | "coupon"; entity_id: string; label: string; detail: string; created_at: string };

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const params = new URL(request.url).searchParams;
  const entityType = params.get("entity_type") ?? "prediction";
  if (entityType !== "prediction" && entityType !== "coupon") return jsonResponse({ ok: false, error: "INVALID_ENTITY_TYPE" }, 400);
  const limit = Math.max(1, Math.min(100, Number(params.get("limit") ?? 51) || 51));
  const offset = Math.max(0, Math.min(1_000_000, Number(params.get("offset") ?? 0) || 0));
  try {
    let rows: Row[] = [];
    if (entityType === "prediction") {
      const sql = `SELECT 'prediction' AS entity_type, p.id AS entity_id,
        COALESCE(m.home_team, 'Nieznana drużyna') || ' — ' || COALESCE(m.away_team, 'Nieznana drużyna') AS label,
        COALESCE(p.market, '—') || ' · ' || COALESCE(p.selection, '—') || ' · ' || COALESCE(p.group_name, 'bez kategorii') AS detail,
        p.created_at
        FROM predictions p LEFT JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id
        WHERE p.owner_id = ? AND p.source_class IS NULL
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?`;
      const [m, x, y] = await Promise.all([
        db.prepare(sql).bind(user.id, offset + limit).all<Row>(),
        a.prepare(sql).bind(user.id, offset + limit).all<Row>(),
        b.prepare(sql).bind(user.id, offset + limit).all<Row>(),
      ]);
      rows = [...(m.results ?? []), ...(x.results ?? []), ...(y.results ?? [])];
    } else {
      const result = await db.prepare(
        "SELECT 'coupon' AS entity_type, c.id AS entity_id, COALESCE(NULLIF(c.name, ''), c.coupon_type) AS label, COALESCE(c.coupon_type, '—') || ' · ' || COALESCE(c.status, '—') || ' · ' || COALESCE(CAST(c.target_legs AS TEXT), '—') || ' nóg' AS detail, c.created_at FROM coupons c WHERE c.owner_id = ? AND c.source_class IS NULL ORDER BY c.created_at DESC, c.id DESC LIMIT ?",
      ).bind(user.id, offset + limit).all<Row>();
      rows = result.results ?? [];
    }
    rows.sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)) || x.entity_type.localeCompare(y.entity_type) || x.entity_id.localeCompare(y.entity_id));
    return jsonResponse({ ok: true, rows: rows.slice(offset, offset + limit), has_more: rows.length > offset + limit });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_UNCLASSIFIED_QUERY_FAILED" }, 503);
  }
});
