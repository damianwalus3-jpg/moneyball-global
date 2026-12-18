import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../utils/d1-auth";
import { attachCouponMembership, buildD1HistoryPage, type D1HistoryCursor } from "../../../utils/d1-history-page";

const HISTORY_COLUMNS = "id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,verified,data_source,data_coverage,rejection_reason,result_status,settled_at,stake,potential_return,profit_loss";

function parseCursor(params: URLSearchParams): D1HistoryCursor | null | "invalid" {
  const createdAt = params.get("before_created_at");
  const id = params.get("before_id");
  if (createdAt == null && id == null) return null;
  if (!createdAt || !id || id.length > 128 || !Number.isFinite(Date.parse(createdAt))) return "invalid";
  return { created_at: createdAt, id };
}

function parseCoverage(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const limit = Math.max(1, Math.min(100, Number(params.get("limit") ?? 50) || 50));
  const cursor = parseCursor(params);
  if (cursor === "invalid") return jsonResponse({ ok: false, error: "INVALID_HISTORY_CURSOR" }, 400);

  // Each source contributes up to three page sizes. This safely absorbs any
  // mirrored prediction IDs across the main DB and two shards before paging.
  const sourceLimit = limit * 3 + 1;
  const cursorSql = cursor
    ? " AND (created_at < ? OR (created_at = ? AND id < ?))"
    : "";
  const query = "SELECT " + HISTORY_COLUMNS + " FROM predictions WHERE owner_id = ?" +
    cursorSql + " ORDER BY created_at DESC, id DESC LIMIT ?";

  try {
    const load = (store: typeof db) => cursor
      ? store.prepare(query).bind(user.id, cursor.created_at, cursor.created_at, cursor.id, sourceLimit)
          .all<Record<string, unknown>>()
      : store.prepare(query).bind(user.id, sourceLimit).all<Record<string, unknown>>();

    const [main, shardA, shardB] = await Promise.all([load(db), load(a), load(b)]);
    const page = buildD1HistoryPage(
      [main.results ?? [], shardA.results ?? [], shardB.results ?? []],
      limit,
    );

    const ids = [...new Set(page.predictions.map((row) => String(row["match_id"] ?? "")).filter(Boolean))];
    const matches: Record<string, unknown>[] = [];
    for (let offset = 0; offset < ids.length; offset += 80) {
      const chunk = ids.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT id,home_team,away_team,country,competition,kickoff_at,status FROM matches WHERE owner_id = ? AND id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<Record<string, unknown>>();
      matches.push(...(result.results ?? []));
    }

    // A pick remains "selected" if it ever appeared in a coupon leg, even when
    // that coupon was later cancelled. This matches the global Statistics page.
    const predictionIds = [...new Set(page.predictions.map((row) => String(row["id"] ?? "")).filter(Boolean))];
    const includedPredictionIds = new Set<string>();
    for (let offset = 0; offset < predictionIds.length; offset += 80) {
      const chunk = predictionIds.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT DISTINCT prediction_id FROM coupon_legs WHERE owner_id = ? AND prediction_id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<{ prediction_id: string }>();
      for (const row of result.results ?? []) includedPredictionIds.add(String(row.prediction_id));
    }

    const byId = new Map(matches.map((match) => [String(match["id"]), match]));
    const predictions = attachCouponMembership(page.predictions, includedPredictionIds).map((row) => ({
      ...row,
      match: byId.get(String(row["match_id"])) ?? null,
      data_coverage: parseCoverage(row["data_coverage"]),
    }));

    return jsonResponse({
      ok: true,
      predictions,
      next_cursor: page.next_cursor,
    });
  } catch (error) {
    console.error("[d1-history] request failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "HISTORY_QUERY_FAILED" }, 503);
  }
});
