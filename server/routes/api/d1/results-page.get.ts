import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import { isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";
import { buildD1ResultsPage, type D1ResultsCursor } from "../../../../utils/d1-results-page";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHUNK = 80;

async function selectPredictions(
  db: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; offset < matchIds.length; offset += CHUNK) {
    const chunk = matchIds.slice(offset, offset + CHUNK);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const result = await db.prepare(
      "SELECT * FROM predictions WHERE owner_id = ? AND match_id IN (" + placeholders + ") " +
      "AND (model_version = 'MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%')",
    ).bind(ownerId, ...chunk).all<Record<string, unknown>>();
    rows.push(...(result.results ?? []));
  }
  return rows;
}

async function selectResults(
  db: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; offset < matchIds.length; offset += CHUNK) {
    const chunk = matchIds.slice(offset, offset + CHUNK);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const result = await db.prepare(
      "SELECT * FROM match_results WHERE owner_id = ? AND match_id IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<Record<string, unknown>>();
    rows.push(...(result.results ?? []));
  }
  return rows;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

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
  const filter = params.get("filter") ?? "all";
  const search = (params.get("search") ?? "").trim().slice(0, 120);
  if (!["all", "final", "rejected", "jackpot"].includes(filter)) {
    return jsonResponse({ ok: false, error: "INVALID_RESULTS_FILTER" }, 400);
  }

  const beforeKickoff = params.get("before_kickoff");
  const beforeId = params.get("before_id");
  let cursor: D1ResultsCursor | null = null;
  if (beforeKickoff || beforeId) {
    if (!beforeKickoff || !beforeId || !Number.isFinite(Date.parse(beforeKickoff)) || !UUID.test(beforeId)) {
      return jsonResponse({ ok: false, error: "INVALID_RESULTS_CURSOR" }, 400);
    }
    cursor = { kickoff_at: beforeKickoff, id: beforeId };
  }

  const now = new Date();
  const from = new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString();
  const to = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

  try {
    const matchesResult = await db.prepare(
      "SELECT * FROM matches WHERE owner_id = ? AND kickoff_at >= ? AND kickoff_at <= ? " +
      "ORDER BY kickoff_at DESC, id DESC",
    ).bind(user.id, from, to).all<Record<string, unknown>>();
    const matches = (matchesResult.results ?? []).filter((match) =>
      isEligibleEuropeanMatch(match as unknown as Match),
    );
    const matchIds = matches.map((match) => String(match["id"])).filter(Boolean);

    const [mainPredictions, shardAPredictions, shardBPredictions, results] = await Promise.all([
      selectPredictions(db, user.id, matchIds),
      selectPredictions(predictionsA, user.id, matchIds),
      selectPredictions(predictionsB, user.id, matchIds),
      selectResults(db, user.id, matchIds),
    ]);
    const predictionsById = new Map<string, Record<string, unknown>>();
    for (const prediction of [...mainPredictions, ...shardAPredictions, ...shardBPredictions]) {
      const id = String(prediction["id"] ?? "");
      if (id) predictionsById.set(id, prediction);
    }

    const page = buildD1ResultsPage({
      matches,
      predictions: [...predictionsById.values()],
      results,
      filter: filter as "all" | "final" | "rejected" | "jackpot",
      search,
      cursor,
      now,
      pageSize: 30,
    });
    return jsonResponse({ ok: true, ...page });
  } catch (error) {
    console.error("[d1-results-page] request failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "RESULTS_PAGE_QUERY_FAILED" }, 503);
  }
});
