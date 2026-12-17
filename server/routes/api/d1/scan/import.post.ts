import { defineHandler } from "nitro";
import { isEligibleEuropeanMatch, isValidPick } from "../../../../../src/lib/domain";
import { brusselsDayKey, brusselsInputToISO } from "../../../../../src/lib/time";
import type { Gender, Match, Market, Verdict } from "../../../../../src/lib/types";
import { matchKey, type ParsedMatch, type ParsedPrediction } from "../../../../../src/lib/scan-import";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
  type D1Statement,
} from "../../../../utils/d1-auth";
import {
  buildNewD1ScanPredictions,
  canonicalScanImportMatchKey,
  dedupeScanImportMatches,
} from "../../../../utils/d1-scan-import";

const MAX_MATCHES = 300;
const MAX_PREDICTIONS = 2_000;
const QUERY_MATCH_LIMIT = 5_000;

function nextDay(day: string): string {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

function asString(value: unknown, maximum: number, required = false): string | null {
  if (value == null || value === "") return required ? null : null;
  if (typeof value !== "string" || value.length > maximum || (required && !value.trim())) return null;
  return value.trim();
}

function validGender(value: unknown): Gender | null {
  return value === "men" ? "men" : null;
}

function parseMatch(value: unknown): ParsedMatch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const kickoff = asString(row["kickoff_at"], 40, true);
  const home = asString(row["home_team"], 160, true);
  const away = asString(row["away_team"], 160, true);
  const competition = asString(row["competition"], 200);
  const country = asString(row["country"], 100);
  const gender = validGender(row["gender"]);
  if (!kickoff || !home || !away || !gender || home.toLowerCase() === away.toLowerCase()) return null;
  const date = Date.parse(kickoff);
  if (!Number.isFinite(date) || !/^\d{4}-\d{2}-\d{2}T/.test(kickoff)) return null;
  const match: ParsedMatch = {
    key: "",
    kickoff_at: new Date(date).toISOString(),
    competition,
    country,
    gender,
    home_team: home,
    away_team: away,
  };
  match.key = canonicalScanImportMatchKey(match);
  // CSV import is a senior men's European domestic-league path only.
  if (!isEligibleEuropeanMatch({
    country: match.country,
    competition: match.competition,
    league: match.competition,
    gender: match.gender,
    home_team: match.home_team,
    away_team: match.away_team,
    source: "CSV import",
  } as never)) return null;
  return match;
}

function parsePrediction(value: unknown): ParsedPrediction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const matchKeyValue = asString(row["matchKey"], 300, true);
  const market = row["market"];
  const selection = row["selection"];
  const verdict = row["verdict"];
  const modelVersion = asString(row["model_version"], 120, true);
  const groupName = asString(row["group_name"], 80, true);
  const probability = row["probability"] == null ? null : Number(row["probability"]);
  const odds = row["odds"] == null ? null : Number(row["odds"]);
  const confidence = asString(row["confidence"], 80);
  const rationale = asString(row["rationale"], 5_000);
  if (!matchKeyValue || !modelVersion || !groupName ||
      !["1X2", "DOUBLE_CHANCE", "GOALS"].includes(String(market)) ||
      typeof selection !== "string" || !isValidPick(market as Market, selection) ||
      !["WYBRANY", "ODRZUCONY"].includes(String(verdict)) ||
      (probability != null && (!Number.isFinite(probability) || probability < 0 || probability > 100)) ||
      (odds != null && (!Number.isFinite(odds) || odds <= 1 || odds > 10_000))) return null;
  return {
    matchKey: matchKeyValue,
    market: market as Market,
    selection: selection as ParsedPrediction["selection"],
    probability,
    odds,
    confidence,
    verdict: verdict as Verdict,
    rationale,
    model_version: modelVersion,
    group_name: groupName,
  };
}

async function applyBatch(db: D1DatabaseBinding, statements: D1Statement[]): Promise<void> {
  for (let offset = 0; offset < statements.length; offset += 40) {
    const results = await db.batch(statements.slice(offset, offset + 40));
    if (results.some((result) => !result.success)) throw new Error("D1 rejected part of the CSV scan import.");
  }
}

function existingMatchKey(value: Record<string, unknown>): string | null {
  if (typeof value["kickoff_at"] !== "string" ||
      typeof value["home_team"] !== "string" ||
      typeof value["away_team"] !== "string") return null;
  return matchKey(
    value["kickoff_at"],
    value["home_team"],
    value["away_team"],
    String(value["competition"] ?? ""),
    (value["gender"] ?? "unknown") as Gender,
  );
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

  const body = await parseJson<Record<string, unknown>>(request);
  if (!body || !Array.isArray(body["matches"]) || !Array.isArray(body["predictions"]) ||
      body["matches"].length === 0 || body["matches"].length > MAX_MATCHES ||
      body["predictions"].length > MAX_PREDICTIONS) {
    return jsonResponse({ ok: false, error: "INVALID_SCAN_IMPORT_PAYLOAD" }, 400);
  }
  const source = asString(body["source"], 80, true);
  if (!source) return jsonResponse({ ok: false, error: "INVALID_SCAN_IMPORT_SOURCE" }, 400);

  const parsedMatches = (body["matches"] as unknown[]).map(parseMatch);
  if (parsedMatches.some((match) => !match)) {
    return jsonResponse({
      ok: false,
      error: "INVALID_OR_OUT_OF_SCOPE_MATCH",
      message: "Import CSV dopuszcza wyłącznie poprawne mecze europejskich lig krajowych seniorów mężczyzn. Uzupełnij kraj, ligę i gender=men.",
    }, 400);
  }
  const matches = dedupeScanImportMatches(parsedMatches as ParsedMatch[]);
  const parsedPredictions = (body["predictions"] as unknown[]).map(parsePrediction);
  if (parsedPredictions.some((prediction) => !prediction)) {
    return jsonResponse({ ok: false, error: "INVALID_SCAN_IMPORT_PREDICTION" }, 400);
  }
  const predictions = parsedPredictions as ParsedPrediction[];
  const validMatchKeys = new Set(matches.map((match) => canonicalScanImportMatchKey(match)));
  if (predictions.some((prediction) => !validMatchKeys.has(prediction.matchKey))) {
    return jsonResponse({ ok: false, error: "PREDICTION_MATCH_NOT_IN_IMPORT" }, 400);
  }

  const scanId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const today = brusselsDayKey(startedAt);
  try {
    await db.prepare(
      "INSERT INTO scan_runs (id,owner_id,scan_date,source,started_at,completed_at,status,matches_found,notes,created_at) VALUES (?,?,?,?,?,NULL,'started',0,NULL,?)",
    ).bind(scanId, user.id, today, source, startedAt, startedAt).run();

    const days = [...new Set(matches.map((match) => brusselsDayKey(match.kickoff_at)))];
    if (days.length > 31) throw new Error("Jeden import CSV może obejmować maksymalnie 31 różnych dni.");
    const existingRows: Record<string, unknown>[] = [];
    for (const day of days) {
      const start = brusselsInputToISO(day + "T00:00");
      const end = brusselsInputToISO(nextDay(day) + "T00:00");
      if (!start || !end) throw new Error("Nie udało się obliczyć granic dnia Europe/Brussels.");
      const result = await db.prepare(
        "SELECT id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date FROM matches WHERE owner_id = ? AND ((kickoff_at >= ? AND kickoff_at < ?) OR kickoff_date = ?) LIMIT " + QUERY_MATCH_LIMIT,
      ).bind(user.id, start, end, day).all<Record<string, unknown>>();
      existingRows.push(...(result.results ?? []));
    }

    const matchIdsByKey = new Map<string, string>();
    for (const row of existingRows) {
      const key = existingMatchKey(row);
      if (key && typeof row["id"] === "string" && !matchIdsByKey.has(key)) {
        matchIdsByKey.set(key, row["id"]);
      }
    }

    const now = new Date().toISOString();
    const newMatches = matches.filter((match) => !matchIdsByKey.has(canonicalScanImportMatchKey(match)));
    const newMatchRows = newMatches.map((match) => {
      const id = crypto.randomUUID();
      matchIdsByKey.set(canonicalScanImportMatchKey(match), id);
      return {
        id,
        owner_id: user.id,
        scan_run_id: scanId,
        external_id: null,
        source: "CSV import",
        competition: match.competition,
        country: match.country,
        gender: match.gender,
        home_team: match.home_team,
        away_team: match.away_team,
        kickoff_at: match.kickoff_at,
        kickoff_date: brusselsDayKey(match.kickoff_at),
        status: "scheduled",
        created_at: now,
        updated_at: now,
        league: match.competition,
        notes: null,
      };
    });

    const matchStatements = newMatchRows.map((row) => db.prepare(
      "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status,created_at,updated_at,league,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      row.id,row.owner_id,row.scan_run_id,row.external_id,row.source,row.competition,row.country,row.gender,
      row.home_team,row.away_team,row.kickoff_at,row.kickoff_date,row.status,row.created_at,row.updated_at,row.league,row.notes,
    ));
    await applyBatch(db, matchStatements);

    const allMatchIds = [...new Set(matchIdsByKey.values())];
    const existingIdentities = new Set<string>();
    for (const store of [db, predictionsA, predictionsB]) {
      for (let offset = 0; offset < allMatchIds.length; offset += 40) {
        const chunk = allMatchIds.slice(offset, offset + 40);
        if (!chunk.length) continue;
        const placeholders = chunk.map(() => "?").join(",");
        const result = await store.prepare(
          "SELECT match_id,model_version,market,selection FROM predictions WHERE owner_id = ? AND match_id IN (" + placeholders + ")",
        ).bind(user.id, ...chunk).all<{ match_id: string; model_version: string; market: string; selection: string }>();
        for (const row of result.results ?? []) {
          existingIdentities.add([row.match_id,row.model_version,row.market,row.selection].join("|"));
        }
      }
    }

    const newPredictions = buildNewD1ScanPredictions(predictions, matchIdsByKey, existingIdentities);
    const predictionStatements = newPredictions.map((row) => db.prepare(
      "INSERT INTO predictions (id,owner_id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,group_name,odds,settlement_status,verified,note,scan_run_id,stake) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',0,NULL,?,?)",
    ).bind(
      crypto.randomUUID(),user.id,row.match_id,row.model_version,row.market,row.selection,row.probability,row.confidence,
      row.verdict,row.rationale,now,row.group_name,row.odds,scanId,5,
    ));
    await applyBatch(db, predictionStatements);

    const completedAt = new Date().toISOString();
    await db.prepare(
      "UPDATE scan_runs SET status='completed',matches_found=?,completed_at=?,notes=? WHERE owner_id=? AND id=?",
    ).bind(
      matches.length,
      completedAt,
      "CSV import D1 (" + source + "): nowe mecze " + newMatchRows.length + "; użyte mecze " + (matches.length - newMatchRows.length) + "; nowe prognozy " + newPredictions.length + ".",
      user.id,
      scanId,
    ).run();

    return jsonResponse({
      ok: true,
      scan_id: scanId,
      new_matches: newMatchRows.length,
      reused_matches: matches.length - newMatchRows.length,
      new_predictions: newPredictions.length,
      source: "Cloudflare D1",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Nieznany błąd importu CSV.";
    await db.prepare(
      "UPDATE scan_runs SET status='failed',completed_at=?,notes=? WHERE owner_id=? AND id=?",
    ).bind(new Date().toISOString(), message.slice(0, 2_000), user.id, scanId).run().catch(() => undefined);
    console.error("[d1-scan-import] failed", message);
    return jsonResponse({ ok: false, error: "D1_SCAN_IMPORT_FAILED", message }, 409);
  }
});
