import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
  type D1Result,
} from "../../../utils/d1-auth";
import { fetchEligibleD1Matches } from "../../../utils/d1-dashboard";
import { buildD1PredictionPage, type D1PredictionCursor } from "../../../utils/d1-prediction-page";
import type { Market, Prediction } from "../../../../src/lib/types";

const CHUNK = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COLUMNS = [
  "id", "owner_id", "match_id", "model_version", "market", "selection",
  "probability", "confidence", "verdict", "rationale", "created_at",
  "group_name", "odds", "settlement_status", "verified", "note",
  "stake", "potential_return", "profit_loss", "data_source", "data_coverage",
  "rejection_reason", "scan_run_id", "settled_at", "decision_status", "source_class",
].join(",");

type QueryKind = "filtered" | "stats" | "rows";
interface QueryTask {
  kind: QueryKind;
  statement: ReturnType<D1DatabaseBinding["prepare"]>;
}

function modelClause(scope: string): string {
  return scope === "current"
    ? " AND (model_version = 'MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%')"
    : "";
}

async function readPredictionStore(
  store: D1DatabaseBinding,
  ownerId: string,
  filteredMatchIds: string[],
  statsMatchIds: string[],
  market: Market,
  modelScope: "current" | "all",
  verdict: "all" | "WYBRANY" | "ODRZUCONY",
  cursor: D1PredictionCursor | null,
  pageSize: number,
): Promise<{
  rows: Record<string, unknown>[];
  filtered: Array<{ id: string; settlement_status: string }>;
  stats: Array<{ id: string; verdict: string; verified: number | boolean; settlement_status: string }>;
}> {
  const aggregate = {
    rows: [] as Record<string, unknown>[],
    filtered: [] as Array<{ id: string; settlement_status: string }>,
    stats: [] as Array<{ id: string; verdict: string; verified: number | boolean; settlement_status: string }>,
  };
  const tasks: QueryTask[] = [];
  const model = modelClause(modelScope);
  const verdictSql = verdict === "all" ? "" : " AND verdict = ?";
  const verdictValues = verdict === "all" ? [] : [verdict];

  for (let offset = 0; offset < filteredMatchIds.length; offset += CHUNK) {
    const ids = filteredMatchIds.slice(offset, offset + CHUNK);
    if (!ids.length) continue;
    const inSql = ids.map(() => "?").join(",");
    const where = " owner_id = ? AND market = ?" + model + " AND match_id IN (" + inSql + ")";
    const values: (string | number | null)[] = [ownerId, market, ...ids];

    tasks.push({
      kind: "filtered",
      statement: store.prepare(
        "SELECT id, settlement_status FROM predictions WHERE" + where + verdictSql,
      ).bind(...values, ...verdictValues),
    });

    const cursorSql = cursor ? " AND (created_at < ? OR (created_at = ? AND id < ?))" : "";
    const cursorValues = cursor ? [cursor.created_at, cursor.created_at, cursor.id] : [];
    tasks.push({
      kind: "rows",
      statement: store.prepare(
        "SELECT " + COLUMNS + " FROM predictions WHERE" + where + verdictSql + cursorSql +
        " ORDER BY created_at DESC, id DESC LIMIT ?",
      ).bind(...values, ...verdictValues, ...cursorValues, pageSize + 1),
    });
  }

  for (let offset = 0; offset < statsMatchIds.length; offset += CHUNK) {
    const ids = statsMatchIds.slice(offset, offset + CHUNK);
    if (!ids.length) continue;
    const inSql = ids.map(() => "?").join(",");
    const where = " owner_id = ? AND market = ?" + model + " AND match_id IN (" + inSql + ")";
    tasks.push({
      kind: "stats",
      statement: store.prepare(
        "SELECT id, verdict, verified, settlement_status FROM predictions WHERE" + where,
      ).bind(ownerId, market, ...ids),
    });
  }

  for (let offset = 0; offset < tasks.length; offset += 80) {
    const batch = tasks.slice(offset, offset + 80);
    const results: D1Result[] = await store.batch(batch.map((task) => task.statement));
    for (let index = 0; index < results.length; index += 1) {
      const result = results[index];
      const task = batch[index];
      if (!result || !task) continue;
      if (task.kind === "filtered") {
        aggregate.filtered.push(...(result.results ?? []) as Array<{ id: string; settlement_status: string }>);
      } else if (task.kind === "stats") {
        aggregate.stats.push(...(result.results ?? []) as Array<{ id: string; verdict: string; verified: number | boolean; settlement_status: string }>);
      } else {
        aggregate.rows.push(...(result.results ?? []));
      }
    }
  }

  return aggregate;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, predictionsA = env?.PREDICTIONS_A, predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const market = params.get("market") ?? "";
  const modelScope = params.get("model_scope") ?? "current";
  const verdict = params.get("verdict") ?? "all";
  const search = (params.get("search") ?? "").trim().slice(0, 120);
  const beforeCreatedAt = params.get("before_created_at");
  const beforeId = params.get("before_id");
  const pageSize = Math.max(1, Math.min(100, Number(params.get("page_size") ?? 50) || 50));

  if (!["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market)) {
    return jsonResponse({ ok: false, error: "INVALID_PREDICTION_MARKET" }, 400);
  }
  if (!["current", "all"].includes(modelScope)) {
    return jsonResponse({ ok: false, error: "INVALID_MODEL_SCOPE" }, 400);
  }
  if (!["all", "WYBRANY", "ODRZUCONY"].includes(verdict)) {
    return jsonResponse({ ok: false, error: "INVALID_PREDICTION_VERDICT" }, 400);
  }

  let cursor: D1PredictionCursor | null = null;
  if (beforeCreatedAt || beforeId) {
    if (!beforeCreatedAt || !beforeId || !Number.isFinite(Date.parse(beforeCreatedAt)) || !UUID.test(beforeId)) {
      return jsonResponse({ ok: false, error: "INVALID_PREDICTION_CURSOR" }, 400);
    }
    cursor = { created_at: beforeCreatedAt, id: beforeId };
  }

  try {
    const allMatches = await fetchEligibleD1Matches(db, user.id);
    const needle = search.toLocaleLowerCase();
    const matches = needle
      ? allMatches.filter((match) => [
          match.home_team, match.away_team, match.competition, match.league, match.country,
        ].some((value) => String(value ?? "").toLocaleLowerCase().includes(needle)))
      : allMatches;
    const matchIds = matches.map((match) => match.id);

    const baseMatchIds = allMatches.map((match) => match.id);
    const [main, shardA, shardB] = await Promise.all([
      readPredictionStore(db, user.id, matchIds, baseMatchIds, market as Market, modelScope as "current" | "all", verdict as "all" | "WYBRANY" | "ODRZUCONY", cursor, pageSize),
      readPredictionStore(predictionsA, user.id, matchIds, baseMatchIds, market as Market, modelScope as "current" | "all", verdict as "all" | "WYBRANY" | "ODRZUCONY", cursor, pageSize),
      readPredictionStore(predictionsB, user.id, matchIds, baseMatchIds, market as Market, modelScope as "current" | "all", verdict as "all" | "WYBRANY" | "ODRZUCONY", cursor, pageSize),
    ]);
    const filteredById = new Map<string, { id: string; settlement_status: string }>();
    for (const item of [...main.filtered, ...shardA.filtered, ...shardB.filtered]) filteredById.set(item.id, item);
    const statsById = new Map<string, { id: string; verdict: string; verified: number | boolean; settlement_status: string }>();
    for (const item of [...main.stats, ...shardA.stats, ...shardB.stats]) statsById.set(item.id, item);
    const filteredRows = [...filteredById.values()];
    const statsRows = [...statsById.values()];
    const result = buildD1PredictionPage({
      predictions: [...main.rows, ...shardA.rows, ...shardB.rows],
      matches,
      market: market as Market,
      modelScope: modelScope as "current" | "all",
      verdict: verdict as "all" | "WYBRANY" | "ODRZUCONY",
      cursor,
      counts: {
        total_count: filteredRows.length,
        pending_count: filteredRows.filter((item) => item.settlement_status === "pending").length,
        won: statsRows.filter((item) => (item.verified === true || Number(item.verified) === 1) && item.verdict === "WYBRANY" && item.settlement_status === "won").length,
        settled: statsRows.filter((item) => (item.verified === true || Number(item.verified) === 1) && item.verdict === "WYBRANY" && ["won", "lost"].includes(item.settlement_status)).length,
      },
      pageSize,
    });
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    console.error("[d1-predictions-page] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "PREDICTIONS_PAGE_QUERY_FAILED" }, 503);
  }
});
