import { isGlobalBetaPlaceholderPrediction } from "./d1-global-beta-analysis";


/**
 * Return today's owner-scoped fixtures with their independently verified final
 * result. match_results has UNIQUE(owner_id, match_id), so this join cannot
 * multiply fixture cards. Unverified provider candidates are intentionally
 * excluded from the app response.
 */
export const D1_MATCHES_SELECT = `
  SELECT
    m.id, m.external_id, m.source, m.competition, m.country, m.gender,
    m.home_team, m.away_team, m.kickoff_at, m.kickoff_date, m.status,
    s.source AS scan_source,
    r.home_score AS result_home_score,
    r.away_score AS result_away_score,
    r.verified AS result_verified,
    r.source AS result_source,
    r.finished_at AS result_finished_at
  FROM matches m
  LEFT JOIN scan_runs s
    ON s.id = m.scan_run_id
   AND s.owner_id = m.owner_id
  LEFT JOIN match_results r
    ON r.owner_id = m.owner_id
   AND r.match_id = m.id
   AND r.verified = 1
  WHERE m.owner_id = ?
    AND (m.kickoff_date = ? OR substr(m.kickoff_at, 1, 10) = ?)
  ORDER BY COALESCE(m.kickoff_at, m.kickoff_date), m.id
  LIMIT 5000
`;

export type D1MatchPredictionRow = Record<string, unknown>;

/**
 * Merge duplicate market selections from the main and prediction-shard databases.
 * Stores are queried independently, so their result arrays are not globally
 * ordered. Sort before deduplication or an older main-database row can hide a
 * newer prediction stored in shard A/B.
 */
export function latestD1MatchPredictions(rows: D1MatchPredictionRow[]): D1MatchPredictionRow[] {
  const ordered = [...rows].sort((left, right) => {
    const leftTime = Date.parse(String(left["created_at"] ?? ""));
    const rightTime = Date.parse(String(right["created_at"] ?? ""));
    const safeLeft = Number.isFinite(leftTime) ? leftTime : Number.NEGATIVE_INFINITY;
    const safeRight = Number.isFinite(rightTime) ? rightTime : Number.NEGATIVE_INFINITY;
    return safeRight - safeLeft ||
      String(right["id"] ?? "").localeCompare(String(left["id"] ?? ""));
  });

  const seen = new Set<string>();
  return ordered.filter((row) => {
    if (isGlobalBetaPlaceholderPrediction(row)) return false;
    const globalBeta = String(row["model_version"] ?? "").toUpperCase().includes("GLOBAL_BETA");
    const scope = globalBeta ? "GLOBAL_BETA" : "EUROPE";
    const key = String(row["match_id"] ?? "") + "|" +
      String(row["market"] ?? "") + "|" + String(row["selection"] ?? "—") + "|" + scope;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
