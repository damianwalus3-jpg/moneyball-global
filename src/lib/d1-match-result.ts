export interface VerifiedD1MatchResult {
  homeScore: number;
  awayScore: number;
  source: string | null;
  finishedAt: string | null;
}

function score(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const parsed = Number(typeof value === "string" ? value.trim() : value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * The matches endpoint only joins verified results. Keep this final UI guard as
 * defense in depth: never display provisional provider scores as confirmed.
 */
export function getVerifiedD1MatchResult(
  match: Record<string, unknown>,
): VerifiedD1MatchResult | null {
  const verified = match["result_verified"] === 1 ||
    match["result_verified"] === true ||
    match["result_verified"] === "1";
  if (!verified) return null;

  const homeScore = score(match["result_home_score"]);
  const awayScore = score(match["result_away_score"]);
  if (homeScore == null || awayScore == null) return null;

  const source = match["result_source"];
  const finishedAt = match["result_finished_at"];
  return {
    homeScore,
    awayScore,
    source: typeof source === "string" && source.trim() ? source.trim() : null,
    finishedAt: typeof finishedAt === "string" && finishedAt.trim() ? finishedAt : null,
  };
}
