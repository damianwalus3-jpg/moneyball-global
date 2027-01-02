import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  randomToken,
  sha256,
  validOrigin,
} from "../../../utils/d1-auth";
import { D1_MATCHES_SELECT, d1MatchesSelectBindings, latestD1MatchPredictions } from "../../../utils/d1-match-page";
import { buildAssistantSharePayload } from "../../../utils/d1-assistant-share";

const EUROPA_SCAN_SOURCE = "API-Football Europe + D1 Poisson";
const SHARE_DATASET_PREFIX = "assistant_share_v1:";
const SHARE_TTL_MS = 15 * 60 * 1000;
const SHARE_RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_SHARES_PER_OWNER_WINDOW = 5;

function brusselsDayKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function parseCoverage(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function isGlobalPrediction(row: Record<string, unknown>): boolean {
  const coverage = parseCoverage(row["data_coverage"]);
  return coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true" ||
    String(row["model_version"] ?? "").toUpperCase().includes("GLOBAL_BETA");
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  let stage = "session_lookup";
  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const today = brusselsDayKey();
    const requested = await request.json().catch(() => null) as Record<string, unknown> | null;
    const requestedDate = typeof requested?.["date"] === "string" ? requested["date"] : today;
    const requestedScope = typeof requested?.["scope"] === "string" ? requested["scope"] : "europe";
    if (requestedScope !== "europe") {
      return jsonResponse({ ok: false, error: "ASSISTANT_SHARE_EUROPA_ONLY" }, 400);
    }
    if (requestedDate !== today) {
      return jsonResponse({ ok: false, error: "ASSISTANT_SHARE_TODAY_ONLY" }, 400);
    }

    stage = "scan_query";
    const scan = await db.prepare(
      "SELECT id,source,scan_date,status,started_at,completed_at,matches_found " +
      "FROM scan_runs WHERE owner_id=? AND scan_date=? AND source=? " +
      "ORDER BY started_at DESC,id DESC LIMIT 1",
    ).bind(user.id, today, EUROPA_SCAN_SOURCE).first<Record<string, unknown>>();
    if (!scan) {
      return jsonResponse({ ok: false, error: "NO_EUROPA_SCAN_FOR_TODAY" }, 409);
    }

    stage = "cleanup_expired_shares";
    const cleanupBefore = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      "DELETE FROM moneyball_import_state WHERE dataset LIKE ? AND updated_at < ?",
    ).bind(SHARE_DATASET_PREFIX + "%", cleanupBefore).run();

    const ownerHash = await sha256("moneyball-assistant-share-owner|" + user.id);
    stage = "share_rate_limit";
    const recent = await db.prepare(
      "SELECT COUNT(*) AS count FROM moneyball_import_state " +
      "WHERE dataset LIKE ? AND updated_at >= ? AND json_valid(last_id)=1 AND json_extract(last_id,'$.owner_hash')=?",
    ).bind(
      SHARE_DATASET_PREFIX + "%",
      new Date(Date.now() - SHARE_RATE_WINDOW_MS).toISOString(),
      ownerHash,
    ).first<{ count: number }>();
    if (Number(recent?.count ?? 0) >= MAX_SHARES_PER_OWNER_WINDOW) {
      return jsonResponse({ ok: false, error: "ASSISTANT_SHARE_RATE_LIMIT" }, 429);
    }

    stage = "matches_query";
    const matchResult = await db.prepare(D1_MATCHES_SELECT)
      .bind(...d1MatchesSelectBindings(user.id, today))
      .all<Record<string, unknown>>();
    const matches = (matchResult.results ?? [])
      .filter((row) => String(row["scan_source"] ?? "") === EUROPA_SCAN_SOURCE);
    // Keep the database work bounded while retaining the full match count for
    // an explicit "truncated" flag in the exported report.
    const matchIds = matches.slice(0, 100).map((row) => String(row["id"] ?? "")).filter(Boolean);

    const predictionRows: Record<string, unknown>[] = [];
    const stores = [
      { name: "main", binding: db },
      ...(env.PREDICTIONS_A ? [{ name: "predictions_a", binding: env.PREDICTIONS_A }] : []),
      ...(env.PREDICTIONS_B ? [{ name: "predictions_b", binding: env.PREDICTIONS_B }] : []),
    ];
    stage = "predictions_query";
    for (const store of stores) {
      for (let offset = 0; offset < matchIds.length; offset += 80) {
        const chunk = matchIds.slice(offset, offset + 80);
        if (!chunk.length) continue;
        const placeholders = chunk.map(() => "?").join(",");
        const result = await store.binding.prepare(
          "SELECT id,match_id,model_version,market,selection,probability,confidence,verdict," +
          "rationale,created_at,odds,rejection_reason,decision_status,data_coverage " +
          "FROM predictions WHERE owner_id=? AND match_id IN (" + placeholders + ") " +
          "ORDER BY created_at DESC,id DESC",
        ).bind(user.id, ...chunk).all<Record<string, unknown>>();
        predictionRows.push(...(result.results ?? []));
      }
    }

    const predictions = latestD1MatchPredictions(predictionRows)
      .filter((row) => !isGlobalPrediction(row))
      .map((row) => ({
        ...row,
        data_coverage: parseCoverage(row["data_coverage"]),
      }));

    stage = "build_report";
    const now = new Date();
    const payload = buildAssistantSharePayload({
      date: today,
      generatedAt: now.toISOString(),
      scan,
      matches,
      predictions,
    });
    const serializedPayload = JSON.stringify(payload);
    if (serializedPayload.length > 200_000) {
      return jsonResponse({ ok: false, error: "ASSISTANT_SHARE_REPORT_TOO_LARGE" }, 413);
    }

    const shareId = randomToken(16);
    const token = randomToken(32);
    const tokenHash = await sha256(token);
    const expiresAt = new Date(now.getTime() + SHARE_TTL_MS).toISOString();
    const dataset = SHARE_DATASET_PREFIX + shareId;
    const stored = JSON.stringify({
      token_hash: tokenHash,
      owner_hash: ownerHash,
      expires_at: expiresAt,
      payload,
    });

    stage = "persist_share";
    const write = await db.prepare(
      "INSERT INTO moneyball_import_state " +
      "(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,0,NULL,'active',?)",
    ).bind(dataset, stored, now.toISOString()).run();
    if (write.success !== true) throw new Error("ASSISTANT_SHARE_PERSIST_FAILED");

    const shareUrl = new URL("/api/d1/assistant-share/" + shareId, request.url);
    shareUrl.searchParams.set("token", token);

    return jsonResponse({
      ok: true,
      url: shareUrl.toString(),
      expires_at: expiresAt,
      expires_in_minutes: 15,
      fixtures: matches.length,
      predictions: predictions.length,
      note: "Link zawiera wyłącznie raport EUROPA do odczytu. Nie zawiera klucza API, cookie sesji, konta, kuponów ani salda.",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    console.error("[d1-assistant-share] failed", { stage, code: code.slice(0, 120) });
    return jsonResponse({
      ok: false,
      error: "ASSISTANT_SHARE_FAILED",
      diagnostic_stage: stage,
      diagnostic_code: code.slice(0, 120),
    }, 503);
  }
});
