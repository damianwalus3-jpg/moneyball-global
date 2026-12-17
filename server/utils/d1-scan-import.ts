import { CANDIDATE_MIN_PROBABILITY } from "../../src/lib/domain";
import { matchKey, type ParsedMatch, type ParsedPrediction } from "../../src/lib/scan-import";
import type { Gender } from "../../src/lib/types";

export function hasValidD1ScanVerdict(
  probability: number | null,
  verdict: string,
): boolean {
  return verdict === "ODRZUCONY" || (
    verdict === "WYBRANY" &&
    probability != null &&
    Number.isFinite(probability) &&
    probability > CANDIDATE_MIN_PROBABILITY
  );
}

export interface NewD1ScanPrediction {
  match_id: string;
  model_version: string;
  market: ParsedPrediction["market"];
  selection: ParsedPrediction["selection"];
  probability: number | null;
  confidence: string | null;
  verdict: ParsedPrediction["verdict"];
  rationale: string | null;
  group_name: string;
  odds: number | null;
}

export function canonicalScanImportMatchKey(match: ParsedMatch): string {
  return matchKey(
    match.kickoff_at,
    match.home_team,
    match.away_team,
    match.competition ?? "",
    match.gender,
  );
}


export function canonicalExistingD1MatchKey(row: Record<string, unknown>): string | null {
  const kickoff = row["kickoff_at"];
  const home = row["home_team"];
  const away = row["away_team"];
  if (typeof kickoff !== "string" || !kickoff ||
      typeof home !== "string" || !home ||
      typeof away !== "string" || !away) return null;
  const gender = typeof row["gender"] === "string" && row["gender"].trim()
    ? row["gender"].trim() as Gender
    : "men";
  return matchKey(
    kickoff,
    home,
    away,
    typeof row["competition"] === "string" ? row["competition"] : "",
    gender,
  );
}

export function dedupeScanImportMatches(matches: ParsedMatch[]): ParsedMatch[] {
  const unique = new Map<string, ParsedMatch>();
  for (const match of matches) {
    const key = canonicalScanImportMatchKey(match);
    if (!unique.has(key)) unique.set(key, { ...match, key });
  }
  return [...unique.values()];
}

export function scanPredictionIdentity(
  matchId: string,
  prediction: Pick<ParsedPrediction, "model_version" | "market" | "selection">,
): string {
  return [matchId, prediction.model_version, prediction.market, prediction.selection].join("|");
}

export function buildNewD1ScanPredictions(
  predictions: ParsedPrediction[],
  matchIdsByKey: ReadonlyMap<string, string>,
  existingIdentities: ReadonlySet<string>,
): NewD1ScanPrediction[] {
  const seen = new Set(existingIdentities);
  const output: NewD1ScanPrediction[] = [];
  for (const prediction of predictions) {
    if (!hasValidD1ScanVerdict(prediction.probability, prediction.verdict)) {
      throw new Error("Prognoza WYBRANY musi mieć prawdopodobieństwo ściśle większe niż 65%.");
    }
    const matchId = matchIdsByKey.get(prediction.matchKey);
    if (!matchId) throw new Error("Nie udało się powiązać prognozy z meczem.");
    const identity = scanPredictionIdentity(matchId, prediction);
    if (seen.has(identity)) continue;
    seen.add(identity);
    output.push({
      match_id: matchId,
      model_version: prediction.model_version,
      market: prediction.market,
      selection: prediction.selection,
      probability: prediction.probability,
      confidence: prediction.confidence,
      verdict: prediction.verdict,
      rationale: prediction.rationale,
      group_name: prediction.group_name,
      odds: prediction.odds,
    });
  }
  return output;
}
