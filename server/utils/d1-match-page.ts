import { isMoneyballMatchInScope } from "../../src/lib/daily-scan";
import { GEOGRAPHIC_EUROPE_COUNTRY_SQL_ALIASES } from "../../supabase/functions/_shared/geographic-europe";
import { isGlobalBetaPlaceholderPrediction } from "./d1-global-beta-analysis";

/**
 * Return today's owner-scoped fixtures with their independently verified final
 * result. Read the day through two disjoint, explicitly indexed branches:
 * kickoff_date is the preferred Brussels-day key, while the expression index
 * preserves compatibility for legacy rows without a matching kickoff_date.
 * This avoids a broad OR predicate and keeps both fixture reads selective.
 */
export const D1_MATCHES_SELECT = `
  WITH day_matches AS (
    SELECT
      m.id, m.owner_id, m.scan_run_id, m.external_id, m.source,
      m.competition, m.country, m.gender, m.home_team, m.away_team,
      m.kickoff_at, m.kickoff_date, m.status
    FROM matches m INDEXED BY matches_owner_kickoff_date_idx
    WHERE m.owner_id = ?
      AND m.kickoff_date = ?
      AND ${D1_EUROPE_FIXTURE_PREDICATE}

    UNION ALL

    SELECT
      m.id, m.owner_id, m.scan_run_id, m.external_id, m.source,
      m.competition, m.country, m.gender, m.home_team, m.away_team,
      m.kickoff_at, m.kickoff_date, m.status
    FROM matches m INDEXED BY matches_owner_kickoff_day_expr_idx
    WHERE m.owner_id = ?
      AND substr(m.kickoff_at, 1, 10) = ?
      AND (m.kickoff_date IS NULL OR m.kickoff_date <> ?)
      AND ${D1_EUROPE_FIXTURE_PREDICATE}
  )
  SELECT
    m.id, m.external_id, m.source, m.competition, m.country, m.gender,
    m.home_team, m.away_team, m.kickoff_at, m.kickoff_date, m.status,
    s.source AS scan_source,
    r.home_score AS result_home_score,
    r.away_score AS result_away_score,
    r.verified AS result_verified,
    r.source AS result_source,
    r.finished_at AS result_finished_at
  FROM day_matches m
  LEFT JOIN scan_runs s
    ON s.id = m.scan_run_id
   AND s.owner_id = m.owner_id
  LEFT JOIN match_results r
    ON r.owner_id = m.owner_id
   AND r.match_id = m.id
   AND r.verified = 1
  ORDER BY COALESCE(m.kickoff_at, m.kickoff_date), m.id
  LIMIT 5000
`;

/** Bindings for the two disjoint day-index branches above. */
export function d1MatchesSelectBindings(ownerId: string, day: string): [string, string, string, string, string] {
  return [ownerId, day, ownerId, day, day];
}

// Compile the canonical geographic-Europe aliases as SQL string literals. These
// values are source-controlled constants, not request data. Apply the predicate
// inside both indexed fixture branches, before verified-result and scan joins.
const D1_EUROPE_COUNTRY_SQL = GEOGRAPHIC_EUROPE_COUNTRY_SQL_ALIASES
  .map((value) => "'" + value.replace(/'/g, "''") + "'")
  .join(",");
const D1_EUROPE_FIXTURE_PREDICATE =
  "(lower(trim(m.country)) IN (" + D1_EUROPE_COUNTRY_SQL + ") " +
  "OR lower(trim(m.competition)) LIKE '%uefa%')";

export const D1_EUROPE_MATCHES_SELECT = D1_MATCHES_SELECT
  .replace(
    "WHERE m.owner_id = ?\\n      AND m.kickoff_date = ?",
    "WHERE m.owner_id = ?\\n      AND m.kickoff_date = ?\\n      AND " + D1_EUROPE_FIXTURE_PREDICATE,
  )
  .replace(
    "WHERE m.owner_id = ?\\n      AND substr(m.kickoff_at, 1, 10) = ?\\n      AND (m.kickoff_date IS NULL OR m.kickoff_date <> ?)",
    "WHERE m.owner_id = ?\\n      AND substr(m.kickoff_at, 1, 10) = ?\\n      AND (m.kickoff_date IS NULL OR m.kickoff_date <> ?)\\n      AND " + D1_EUROPE_FIXTURE_PREDICATE,
  )
  .replace("LIMIT 5000", "LIMIT 500");

export const D1_EUROPE_MATCHES_CORE_SELECT = `
  WITH day_matches AS (
    SELECT
      m.id, m.scan_run_id, m.external_id, m.source, m.competition, m.country,
      m.gender, m.home_team, m.away_team, m.kickoff_at, m.kickoff_date, m.status
    FROM matches m INDEXED BY matches_owner_kickoff_date_idx
    WHERE m.owner_id = ?
      AND m.kickoff_date = ?
      AND ${D1_EUROPE_FIXTURE_PREDICATE}

    UNION ALL

    SELECT
      m.id, m.scan_run_id, m.external_id, m.source, m.competition, m.country,
      m.gender, m.home_team, m.away_team, m.kickoff_at, m.kickoff_date, m.status
    FROM matches m INDEXED BY matches_owner_kickoff_day_expr_idx
    WHERE m.owner_id = ?
      AND substr(m.kickoff_at, 1, 10) = ?
      AND (m.kickoff_date IS NULL OR m.kickoff_date <> ?)
      AND ${D1_EUROPE_FIXTURE_PREDICATE}
  )
  SELECT * FROM day_matches
  ORDER BY COALESCE(kickoff_at, kickoff_date), id
  LIMIT 500
`;


/**
 * Apply the exact client-visible page scope before fan-out reads hit all three
 * prediction stores and API-Football forecast history. EUROPA previously sent
 * every owner's global fixture ID into those stores, even though the UI then
 * discarded non-European rows. This is the resource hotspot on the matches
 * route; keep the same canonical M49/UEFA rule used by the page.
 *
 * GLOBAL keeps its existing detection path because a fixture can belong to
 * GLOBAL through an analysis-only prediction even when its latest scan source
 * is not Global Beta.
 */
export function filterD1MatchRowsForScope(
  rows: readonly Record<string, unknown>[],
  scope: "europe" | "europe_tomorrow" | "global" | null,
): Record<string, unknown>[] {
  if (scope !== "europe" && scope !== "europe_tomorrow") return [...rows];
  return rows.filter((row) => isMoneyballMatchInScope({
    country: row["country"],
    competition: row["competition"],
    scanSource: row["scan_source"],
  }, "europe"));
}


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
