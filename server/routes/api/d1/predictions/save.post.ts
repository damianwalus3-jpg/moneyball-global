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
  const matchId = typeof row["match_id"] === "string" ? row["match_id"] : "";
  const market = String(row["market"] ?? "") as Market;
  const selection = String(row["selection"] ?? "");
  const probability = numeric(row["probability"], 0, 100, false);
  const odds = numeric(row["odds"], 1.000001, 10000, true);
  const verdict = String(row["verdict"] ?? "ODRZUCONY") as Verdict;
  const confidence = nullableText(row["confidence"], 80);
  const rationale = nullableText(row["rationale"], 5000);
  const modelVersion = nullableText(row["model_version"], 120) ?? "MANUAL";
  const groupName = String(row["group_name"] ?? "TEST");
  const stake = numeric(row["stake"] ?? 5, 0, 100000, false);
  const potentialReturn = numeric(row["potential_return"], 0, 100000000, true);
  const note = nullableText(row["note"], 2000);

  if (!matchId || !["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market) ||
      !SELECTIONS[market].includes(selection) || !Number.isFinite(probability) ||
      !["WYBRANY", "ODRZUCONY"].includes(verdict) || !GROUPS.has(groupName) ||
      !Number.isFinite(stake) || (odds != null && !Number.isFinite(odds)) ||
      (potentialReturn != null && !Number.isFinite(potentialReturn))) {
    return jsonResponse({ ok: false, error: "INVALID_PREDICTION_FIELDS" }, 400);
  }

  try {
    const match = await ownerMatch(db, user.id, matchId);
    if (!match) return jsonResponse({ ok: false, error: "MATCH_NOT_FOUND_OR_OUT_OF_SCOPE" }, 409);

    if (id) {
      const stores = [db, a, b];
      const found = await Promise.all(stores.map((store) => store.prepare(
        "SELECT id FROM predictions WHERE owner_id = ? AND id = ? LIMIT 1",
      ).bind(user.id, id).first<{ id: string }>()));
      const foundIndices = found.map((value, index) => value ? index : -1).filter((index) => index >= 0);
      if (foundIndices.length === 0) return jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 404);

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
    return jsonResponse({ ok: false, error: "PREDICTION_SAVE_FAILED" }, 503);
  }
});
