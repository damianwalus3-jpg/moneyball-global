import {
  dedupeEuropeanMatches,
  hasFreshConfirmedOdds,
  hasMinimumCouponExpectedValue,
  hasSufficientPredictionEvidence,
  isEligibleEuropeanMatch,
} from "../../src/lib/domain";
import { brusselsDayKey } from "../../src/lib/time";
import type { D1DatabaseBinding } from "./d1-auth";
import type { Match, Prediction } from "../../src/lib/types";
import { latestD1MatchPredictions } from "./d1-match-page";

export type D1DashboardPrediction = Prediction & { verified: boolean };
export type D1DashboardPick = {
  prediction_id: string;
  market: string;
  selection: string;
  probability: number | null;
  odds: number | null;
  settlement_status: string;
  match_id: string;
  home_team: string;
  away_team: string;
  competition: string | null;
  league: string | null;
  kickoff_at: string | null;
  kickoff_date: string | null;
  match_status: string;
  home_score: number | null;
  away_score: number | null;
  rationale: string | null;
  confidence: string | null;
  data_coverage: Record<string, unknown> | null;
};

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
function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function dateKey(match: Match): string {
  return match.kickoff_at ? brusselsDayKey(match.kickoff_at) : String(match.kickoff_date ?? "");
}
export function isMatchUpcoming(match: Match, nowMs: number): boolean {
  const status = String(match.status ?? "").trim().toLowerCase();
  if (["finished", "ft", "aet", "pen", "postponed", "cancelled", "abandoned", "live", "in_play", "1h", "2h", "ht"].includes(status)) return false;
  const kickoff = match.kickoff_at ? Date.parse(match.kickoff_at) : Number.NaN;
  return Number.isFinite(kickoff) && kickoff > nowMs;
}
export async function fetchEligibleD1Matches(db: D1DatabaseBinding, ownerId: string): Promise<Match[]> {
  const result = await db.prepare(
    "SELECT * FROM matches WHERE owner_id = ? AND (kickoff_at IS NOT NULL OR kickoff_date IS NOT NULL) ORDER BY COALESCE(kickoff_at, kickoff_date), id LIMIT 10000",
  ).bind(ownerId).all<Match>();
  return dedupeEuropeanMatches((result.results ?? []).filter(isEligibleEuropeanMatch));
}

export async function fetchD1PredictionsForMatches(
  stores: D1DatabaseBinding[],
  ownerId: string,
  matchIds: string[],
): Promise<D1DashboardPrediction[]> {
  const ids = [...new Set(matchIds.filter(Boolean))];
  if (!ids.length) return [];
  const query = "SELECT id, owner_id, match_id, model_version, market, selection, probability, confidence, verdict, rationale, created_at, group_name, odds, settlement_status, verified, data_source, data_coverage, rejection_reason, decision_status FROM predictions WHERE owner_id = ? AND match_id IN (PLACEHOLDERS) AND (model_version = 'MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%')";
  const allRows: Record<string, unknown>[] = [];
  for (const store of stores) {
    for (let offset = 0; offset < ids.length; offset += 40 * 80) {
      const statements = [];
      for (let start = offset; start < Math.min(offset + 40 * 80, ids.length); start += 40) {
        const chunk = ids.slice(start, start + 40);
        if (!chunk.length) continue;
        const statement = query.replace("PLACEHOLDERS", chunk.map(() => "?").join(","));
        statements.push(store.prepare(statement).bind(ownerId, ...chunk));
      }
      for (let index = 0; index < statements.length; index += 80) {
        const result = await store.batch(statements.slice(index, index + 80));
        for (const response of result) allRows.push(...(response.results ?? []));
      }
    }
  }
  const normalized: D1DashboardPrediction[] = allRows.map((row) => ({
    id: String(row["id"] ?? ""),
    owner_id: String(row["owner_id"] ?? ownerId),
    match_id: String(row["match_id"] ?? ""),
    model_version: String(row["model_version"] ?? ""),
    market: String(row["market"] ?? "1X2") as Prediction["market"],
    selection: String(row["selection"] ?? "—") as Prediction["selection"],
    probability: numberOrNull(row["probability"]),
    confidence: row["confidence"] == null ? null : String(row["confidence"]),
    verdict: String(row["verdict"] ?? "ODRZUCONY") as Prediction["verdict"],
    rationale: row["rationale"] == null ? null : String(row["rationale"]),
    created_at: String(row["created_at"] ?? ""),
    group_name: String(row["group_name"] ?? ""),
    note: row["note"] == null ? null : String(row["note"]),
    odds: numberOrNull(row["odds"]),
    settlement_status: String(row["settlement_status"] ?? "pending") as Prediction["settlement_status"],
    verified: Number(row["verified"] ?? 0) === 1 || row["verified"] === true,
    data_source: row["data_source"] == null ? null : String(row["data_source"]),
    data_coverage: parseCoverage(row["data_coverage"]),
    rejection_reason: row["rejection_reason"] == null ? null : String(row["rejection_reason"]),
    decision_status: row["decision_status"] == null ? null : String(row["decision_status"]) as NonNullable<Prediction["decision_status"]>,
  }));
  return normalized;
}
export function latestEligibleD1Predictions(rows: D1DashboardPrediction[]): D1DashboardPrediction[] {
  return latestD1MatchPredictions(rows as unknown as Record<string, unknown>[]) as unknown as D1DashboardPrediction[];
}
export function isD1CouponCandidate(
  prediction: D1DashboardPrediction,
  match: Match | undefined,
  nowMs: number,
): boolean {
  return Boolean(match) &&
    prediction.verdict === "WYBRANY" &&
    prediction.settlement_status === "pending" &&
    prediction.selection !== "—" &&
    prediction.probability != null &&
    Number(prediction.probability) > 65 &&
    hasSufficientPredictionEvidence(prediction) &&
    hasFreshConfirmedOdds(prediction, nowMs) &&
    hasMinimumCouponExpectedValue(prediction, 0.03) &&
    isMatchUpcoming(match as Match, nowMs);
}
export function getD1MatchDay(match: Match): string {
  return dateKey(match);
}
export function normalizeD1SelectedPick(
  prediction: D1DashboardPrediction,
  match: Match,
  result?: { home_score: number | null; away_score: number | null },
): D1DashboardPick {
  return {
    prediction_id: prediction.id,
    market: prediction.market,
    selection: prediction.selection,
    probability: prediction.probability,
    odds: prediction.odds,
    settlement_status: prediction.settlement_status,
    match_id: match.id,
    home_team: match.home_team,
    away_team: match.away_team,
    competition: match.competition,
    league: match.league ?? null,
    kickoff_at: match.kickoff_at,
    kickoff_date: match.kickoff_date ?? null,
    match_status: String(match.status ?? "unknown"),
    home_score: result?.home_score ?? null,
    away_score: result?.away_score ?? null,
    rationale: prediction.rationale,
    confidence: prediction.confidence,
    data_coverage: prediction.data_coverage ?? null,
  };
}
