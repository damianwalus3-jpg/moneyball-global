import { isEligibleEuropeanMatch } from "../../src/lib/domain";
import { latestD1MatchPredictions } from "./d1-match-page";
import type { Match } from "../../src/lib/types";

export interface D1DashboardPredictionRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  model_version: string;
  market: string;
  selection: string;
  probability: number | null;
  odds: number | null;
  settlement_status: string;
  verdict: string;
  verified?: number | boolean;
  created_at: string;
  rationale: string | null;
  confidence: string | null;
  data_coverage: string | Record<string, unknown> | null;
}

export interface D1DashboardResultRow {
  match_id: string;
  home_score: number | null;
  away_score: number | null;
  verified: number | boolean;
}

export interface D1DashboardSelectedPick {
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
}

export interface D1DashboardMarketStats {
  won: number;
  settled: number;
  rate: number | null;
}

export type D1DashboardHitRates = Partial<Record<"1X2" | "DOUBLE_CHANCE" | "GOALS", D1DashboardMarketStats>>;

export function isDashboardModelVersion(modelVersion: string): boolean {
  return modelVersion === "MONEYBALL GLOBAL 3.8" || modelVersion.startsWith("MANUAL");
}

function parseCoverage(value: D1DashboardPredictionRow["data_coverage"]): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function isVerified(value: number | boolean | undefined): boolean {
  return value === true || value === 1;
}

export function countDashboardCandidates(
  predictions: D1DashboardPredictionRow[],
  matches: Match[],
  nowMilliseconds = Date.now(),
): number {
  const matchesById = new Map(matches.map((match) => [match.id, match]));
  const candidateMatchIds = new Set<string>();

  for (const prediction of predictions) {
    if (!isDashboardModelVersion(prediction.model_version)) continue;
    if (prediction.verdict !== "WYBRANY" || prediction.settlement_status !== "pending") continue;
    if (prediction.selection === "—" || prediction.probability == null || Number(prediction.probability) <= 65) continue;

    const match = matchesById.get(prediction.match_id);
    if (!match || !isEligibleEuropeanMatch(match) || !match.kickoff_at) continue;
    const kickoff = Date.parse(match.kickoff_at);
    if (!Number.isFinite(kickoff) || kickoff <= nowMilliseconds) continue;
    if (["finished", "postponed", "cancelled", "live"].includes(String(match.status).toLowerCase())) continue;
    candidateMatchIds.add(match.id);
  }

  return candidateMatchIds.size;
}

export function buildDashboardSelectedPicks(
  predictions: D1DashboardPredictionRow[],
  matches: Match[],
  results: D1DashboardResultRow[],
  brusselsDay: string,
): D1DashboardSelectedPick[] {
  const matchesById = new Map(
    matches.filter(isEligibleEuropeanMatch).map((match) => [match.id, match]),
  );
  const resultsByMatch = new Map(
    results.filter((result) => isVerified(result.verified)).map((result) => [result.match_id, result]),
  );

  const eligibleRows = predictions.filter((prediction) => {
    if (!isDashboardModelVersion(prediction.model_version) || prediction.verdict !== "WYBRANY") return false;
    const match = matchesById.get(prediction.match_id);
    if (!match) return false;
    const localDate = match.kickoff_date || (match.kickoff_at
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "Europe/Brussels",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(match.kickoff_at))
      : null);
    return localDate === brusselsDay;
  });

  const latestRows = latestD1MatchPredictions(eligibleRows) as D1DashboardPredictionRow[];
  return latestRows
    .map((prediction) => {
      const match = matchesById.get(prediction.match_id);
      if (!match) return null;
      const result = resultsByMatch.get(match.id);
      return {
        prediction_id: prediction.id,
        market: prediction.market,
        selection: prediction.selection,
        probability: prediction.probability == null ? null : Number(prediction.probability),
        odds: prediction.odds == null ? null : Number(prediction.odds),
        settlement_status: prediction.settlement_status,
        match_id: match.id,
        home_team: match.home_team,
        away_team: match.away_team,
        competition: match.competition,
        league: match.league ?? null,
        kickoff_at: match.kickoff_at,
        kickoff_date: match.kickoff_date ?? null,
        match_status: match.status,
        home_score: result?.home_score ?? null,
        away_score: result?.away_score ?? null,
        rationale: prediction.rationale,
        confidence: prediction.confidence,
        data_coverage: parseCoverage(prediction.data_coverage),
      } satisfies D1DashboardSelectedPick;
    })
    .filter((pick): pick is D1DashboardSelectedPick => pick !== null)
    .sort((left, right) => {
      const leftTime = Date.parse(left.kickoff_at ?? "");
      const rightTime = Date.parse(right.kickoff_at ?? "");
      return (Number.isFinite(leftTime) ? leftTime : Number.POSITIVE_INFINITY) -
        (Number.isFinite(rightTime) ? rightTime : Number.POSITIVE_INFINITY) ||
        left.prediction_id.localeCompare(right.prediction_id);
    })
    .slice(0, 100);
}

export function buildDashboardHitRates(
  rows: Array<{ match_id: string; market: string; won: number; lost: number }>,
  eligibleMatchIds: ReadonlySet<string>,
): D1DashboardHitRates {
  const totals = new Map<string, { won: number; settled: number }>();
  for (const row of rows) {
    if (!eligibleMatchIds.has(row.match_id)) continue;
    if (!["1X2", "DOUBLE_CHANCE", "GOALS"].includes(row.market)) continue;
    const current = totals.get(row.market) ?? { won: 0, settled: 0 };
    current.won += Math.max(0, Number(row.won) || 0);
    current.settled += Math.max(0, Number(row.won) || 0) + Math.max(0, Number(row.lost) || 0);
    totals.set(row.market, current);
  }

  const output: D1DashboardHitRates = {};
  for (const [market, values] of totals) {
    output[market as keyof D1DashboardHitRates] = {
      won: values.won,
      settled: values.settled,
      rate: values.settled > 0 ? Math.round((values.won / values.settled) * 1000) / 10 : null,
    };
  }
  return output;
}
