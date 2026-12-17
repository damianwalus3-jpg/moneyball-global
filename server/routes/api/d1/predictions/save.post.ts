import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";
import { isEligibleEuropeanMatch } from "../../../../../src/lib/domain";
import type { Market, Prediction, Verdict } from "../../../../../src/lib/types";

const EDITABLE_COLUMNS = [
  "match_id", "model_version", "selection", "probability", "confidence",
  "verdict", "rationale", "group_name", "odds", "stake", "potential_return", "note",
] as const;
const SELECTIONS: Record<Market, readonly string[]> = {
  "1X2": ["1", "X", "2"],
  "DOUBLE_CHANCE": ["1X", "X2", "12"],
  "GOALS": ["BTTS_YES", "BTTS_NO", "OVER_1.5", "UNDER_1.5", "OVER_2.5", "UNDER_2.5", "OVER_3.5", "UNDER_3.5"],
};
const GROUPS = new Set(["TEST", "MAIN", "MEGA", "EXTRA"]);

interface ExistingPrediction extends Record<string, unknown> {
  id: string;
  match_id: string;
  market: string;
  selection: string;
}

function nullableText(value: unknown, maximum: number): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > maximum) throw new Error("INVALID_TEXT_FIELD");
  return value;
}
function numeric(value: unknown, min: number, max: number, optional: boolean): number | null {
  if (value == null || value === "") return optional ? null : Number.NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : Number.NaN;
}
async function ownerMatch(db: D1DatabaseBinding, ownerId: string, matchId: string) {
  const match = await db.prepare(
    "SELECT id,owner_id,source,competition,league,country,gender,home_team,away_team,kickoff_at,kickoff_date,status FROM matches WHERE owner_id = ? AND id = ? LIMIT 1",
  ).bind(ownerId, matchId).first<Record<string, unknown>>();
  return match && isEligibleEuropeanMatch(match as never) ? match : null;
}
function invalidFields(input: {
  market: string;
  selection: string;
  verdict: string;
  groupName: string;
  probability: number | null;
  odds: number | null;
  stake: number | null;
  potentialReturn: number | null;
}): boolean {
  return !["1X2", "DOUBLE_CHANCE", "GOALS"].includes(input.market) ||
    !SELECTIONS[input.market as Market]?.includes(input.selection) ||
    !["WYBRANY", "ODRZUCONY"].includes(input.verdict) ||
    !GROUPS.has(input.groupName) ||
    !Number.isFinite(input.probability) ||
    (input.odds != null && !Number.isFinite(input.odds)) ||
    !Number.isFinite(input.stake) ||
    (input.potentialReturn != null && !Number.isFinite(input.potentialReturn));
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  if (!body || !body["row"] || typeof body["row"] !== "object" || Array.isArray(body["row"])) {
    return jsonResponse({ ok: false, error: "INVALID_PREDICTION_BODY" }, 400);
  }
  const row = body["row"] as Record<string, unknown>;
  const id = typeof body["id"] === "string" ? body["id"] : null;

  try {
    const stores = [db, a, b];
    let existing: ExistingPrediction | null = null;
    let foundIndices: number[] = [];
    if (id) {
      const found = await Promise.all(stores.map((store) => store.prepare(
        "SELECT id,match_id,market,selection,probability,odds,confidence,verdict,model_version,group_name,stake,potential_return,rationale,note " +
        "FROM predictions WHERE owner_id = ? AND id = ? LIMIT 1",
      ).bind(user.id, id).first<ExistingPrediction>()));
      foundIndices = found.map((value, index) => value ? index : -1).filter((index) => index >= 0);
      existing = found.find((value): value is ExistingPrediction => Boolean(value)) ?? null;
      if (!existing) return jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 404);
    }

    const matchId = typeof row["match_id"] === "string"
      ? row["match_id"]
      : String(existing?.match_id ?? "");
    const market = String(existing?.market ?? row["market"] ?? "") as Market;
    const selection = String(row["selection"] ?? existing?.selection ?? "");
    const verdict = String(row["verdict"] ?? existing?.["verdict"] ?? "ODRZUCONY") as Verdict;
    const groupName = String(row["group_name"] ?? existing?.["group_name"] ?? "TEST");

    const probability = "probability" in row
      ? numeric(row["probability"], 0, 100, false)
      : existing?.["probability"] == null ? null : Number(existing["probability"]);
    const odds = "odds" in row
      ? numeric(row["odds"], 1.000001, 10000, true)
      : existing?.["odds"] == null ? null : Number(existing["odds"]);
    const stake = "stake" in row
      ? numeric(row["stake"], 0, 100000, false)
      : existing?.["stake"] == null ? 5 : Number(existing["stake"]);
    const potentialReturn = "potential_return" in row
      ? numeric(row["potential_return"], 0, 100000000, true)
      : existing?.["potential_return"] == null ? null : Number(existing["potential_return"]);

    let confidence: string | null = existing?.["confidence"] == null ? null : String(existing["confidence"]);
    let rationale: string | null = existing?.["rationale"] == null ? null : String(existing["rationale"]);
    let note: string | null = existing?.["note"] == null ? null : String(existing["note"]);
    let modelVersion = String(existing?.["model_version"] ?? "MANUAL");
    if ("confidence" in row) confidence = nullableText(row["confidence"], 80);
    if ("rationale" in row) rationale = nullableText(row["rationale"], 5000);
    if ("note" in row) note = nullableText(row["note"], 2000);
    if ("model_version" in row) modelVersion = nullableText(row["model_version"], 120) ?? "MANUAL";

    if (!matchId || !SELECTIONS[market]?.includes(selection) ||
        (id && "market" in row && String(row["market"]) !== market) ||
        !["WYBRANY", "ODRZUCONY"].includes(verdict) ||
        !GROUPS.has(groupName) ||
        ("probability" in row && !Number.isFinite(probability)) ||
        ("odds" in row && odds != null && !Number.isFinite(odds)) ||
        ("stake" in row && !Number.isFinite(stake)) ||
        ("potential_return" in row && potentialReturn != null && !Number.isFinite(potentialReturn))) {
      return jsonResponse({ ok: false, error: "INVALID_PREDICTION_FIELDS" }, 400);
    }

    const match = await ownerMatch(db, user.id, matchId);
    if (!match) return jsonResponse({ ok: false, error: "MATCH_NOT_FOUND_OR_OUT_OF_SCOPE" }, 409);

    if (id) {
      const linked = await db.prepare(
        "SELECT 1 AS used FROM coupon_legs WHERE owner_id = ? AND prediction_id = ? LIMIT 1",
      ).bind(user.id, id).first<{ used: number }>();
      const patch: Record<string, string | number | null> = {};
      for (const column of EDITABLE_COLUMNS) {
        if (column in row) {
          const value = row[column];
          patch[column] = value == null ? null : value as string | number;
        }
      }
      if (linked && Object.keys(patch).some((key) => key !== "verdict" && key !== "note")) {
        return jsonResponse({ ok: false, error: "PREDICTION_ALREADY_USED_IN_COUPON" }, 409);
      }
      if (!Object.keys(patch).length) return jsonResponse({ ok: true, id, updated: false });
      const columns = Object.keys(patch);
      const sql = "UPDATE predictions SET " + columns.map((column) => column + " = ?").join(",") +
        " WHERE owner_id = ? AND id = ?";
      await Promise.all(foundIndices.map((index) =>
        stores[index]!.prepare(sql).bind(...columns.map((column) => patch[column] ?? null), user.id, id).run(),
      ));
      return jsonResponse({ ok: true, id, updated: true });
    }

    if (!Number.isFinite(probability) || !Number.isFinite(stake)) {
      return jsonResponse({ ok: false, error: "INVALID_PREDICTION_FIELDS" }, 400);
    }
    const predictionId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await db.prepare(
      "INSERT INTO predictions (id,owner_id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,group_name,odds,settlement_status,verified,note,stake,potential_return) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      predictionId, user.id, matchId, modelVersion, market, selection, probability,
      confidence, verdict, rationale, createdAt, groupName, odds, "pending", 0, note,
      stake, potentialReturn,
    ).run();
    return jsonResponse({ ok: true, id: predictionId, created: true });
  } catch (error) {
    console.error("[d1-prediction-save] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "PREDICTION_SAVE_FAILED" }, 400);
  }
});
