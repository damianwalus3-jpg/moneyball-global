import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import { mergePredictionPages, type PredictionHistoryRow } from "../../../utils/d1-shards";

interface PredictionRow extends PredictionHistoryRow, Record<string, unknown> {}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const limit = Math.max(1, Math.min(100, Number(params.get("limit") ?? 50) || 50));
  const before = params.get("before");
  const [beforeCreatedAt, beforeId] = before?.split("|", 2) ?? [];
  if (before && (!beforeCreatedAt || !beforeId)) {
    return jsonResponse({ ok: false, error: "INVALID_CURSOR" }, 400);
  }

  try {
    const baseSelect =
      "SELECT p.id, p.match_id, p.model_version, p.market, p.selection, p.probability, p.confidence, p.verdict, p.rationale, p.created_at, p.odds, p.settlement_status, p.verified, p.stake, p.potential_return, p.profit_loss, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id";
    const cursorClause = beforeCreatedAt && beforeId
      ? " AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))"
      : "";
    const queryFor = (source: D1DatabaseBinding) => {
      const sql = baseSelect +
        " WHERE p.owner_id = ?" + cursorClause +
        " ORDER BY p.created_at DESC, p.id DESC LIMIT ?";
      const statement = source.prepare(sql);
      return beforeCreatedAt && beforeId
        ? statement.bind(user.id, beforeCreatedAt, beforeCreatedAt, beforeId, limit + 1)
        : statement.bind(user.id, limit + 1);
    };

    const [mainResult, shardAResult, shardBResult] = await Promise.all([
      queryFor(db).all<PredictionRow>(),
      queryFor(predictionsA).all<PredictionRow>(),
      queryFor(predictionsB).all<PredictionRow>(),
    ]);

    // Coupon-linked predictions remain in the main DB. The two archive
    // shards contain every other imported prediction, split by UUID parity.
    const page = mergePredictionPages(
      [
        mainResult.results ?? [],
        shardAResult.results ?? [],
        shardBResult.results ?? [],
      ],
      limit,
    );

    return jsonResponse({
      ok: true,
      predictions: page.rows,
      next_cursor: page.nextCursor,
      sources: {
        main: "moneyball-global-db",
        archive: ["moneyball-predictions-a-db", "moneyball-predictions-b-db"],
      },
    });
  } catch {
    return jsonResponse({ ok: false, error: "HISTORY_QUERY_FAILED" }, 503);
  }
});
