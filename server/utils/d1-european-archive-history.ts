import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";
import type { HistoricalMatchRow } from "./d1-prediction-engine";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";

export interface EuropeanArchiveHistoryTarget {
  country: string | null;
  home_team: string;
  away_team: string;
  kickoff_at: string | null;
  /** Exact competition label for GLOBAL same-competition history filtering. */
  competition?: string | null;
}

export interface EuropeanArchiveHistoryRead {
  rows: HistoricalMatchRow[];
  countries_queried: number;
  search_terms: number;
  search_entries: Array<{ country: string; term: string }>;
  fetched_rows: number;
  history_start_date: string;
  max_matches_per_team: number;
  degraded_reason?: "D1_RESOURCE_LIMIT";
}

export interface EuropeanArchiveHistoryMerge {
  rows: HistoricalMatchRow[];
  archive_rows_added: number;
  duplicate_archive_rows_ignored: number;
}

export const EUROPEAN_ARCHIVE_HISTORY_START_DATE = "2025-01-01";
export const EUROPEAN_ARCHIVE_HISTORY_START_AT = "2025-01-01T00:00:00.000Z";
export const EUROPEAN_PUBLIC_RESULTS_HISTORY_START_DATE = "2024-01-01";
export const EUROPEAN_PUBLIC_RESULTS_HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
export const GLOBAL_ARCHIVE_HISTORY_START_DATE = "2024-01-01";
export const GLOBAL_ARCHIVE_HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
export const EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM = 80;
const DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM = EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM;

// Keep archive reads below the largest D1 transaction burst. A smaller
// statement batch plus a short pause reduces pressure on D1's rolling
// resource window while preserving the exact same target rows and cutoffs.
const ARCHIVE_HISTORY_D1_BATCH_SIZE = 5;
const GLOBAL_ARCHIVE_HISTORY_D1_BATCH_SIZE = 2;
const ARCHIVE_HISTORY_D1_BATCH_PAUSE_MS = 200;
const GLOBAL_ARCHIVE_HISTORY_D1_BATCH_PAUSE_MS = 600;
const ARCHIVE_HISTORY_D1_MAX_RETRIES = 2;
const ARCHIVE_HISTORY_D1_RETRY_BASE_MS = 500;

function archiveHistoryReadFailureCode(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  if (/too many sql variables|too many bound variables|bind.{0,20}parameter limit|maximum number of variables/i.test(detail)) {
    return "D1_BIND_VARIABLE_LIMIT";
  }
  if (/too many resources consumed|database is overloaded|resource.{0,30}10 second|SQLITE_BUSY|database is locked/i.test(detail)) {
    return "D1_RESOURCE_LIMIT";
  }
  if (/timeout|timed out|deadline exceeded/i.test(detail)) return "D1_TIMEOUT";
  if (/no such table|no such index|syntax error|no query solution/i.test(detail)) return "D1_SCHEMA_OR_SQL";
  return "D1_QUERY_FAILED";
}

function pauseArchiveHistoryBatch(sourceType: SharedArchiveSourceType = "EUROPEAN_ARCHIVE"): Promise<void> {
  const delay = sourceType === "GLOBAL_ARCHIVE"
    ? GLOBAL_ARCHIVE_HISTORY_D1_BATCH_PAUSE_MS
    : ARCHIVE_HISTORY_D1_BATCH_PAUSE_MS;
  return new Promise(resolve => setTimeout(resolve, delay));
}

function isRetryableArchiveHistoryFailure(code: string): boolean {
  // D1_QUERY_FAILED is retried only as a read-only operation; schema and bind
  // failures are classified separately and fail immediately.
  return code === "D1_RESOURCE_LIMIT" || code === "D1_TIMEOUT" || code === "D1_QUERY_FAILED";
}

async function executeArchiveHistoryBatchWithRetry(
  db: D1DatabaseBinding,
  statements: D1Statement[],
): Promise<D1Result[]> {
  for (let attempt = 0; attempt <= ARCHIVE_HISTORY_D1_MAX_RETRIES; attempt += 1) {
    try {
      const results = await db.batch(statements);
      const failedResult = results.find(result => result.success !== true);
      if (results.length !== statements.length || failedResult) {
        const code = results.length !== statements.length
          ? "D1_BATCH_INCOMPLETE"
          : archiveHistoryReadFailureCode(new Error(String(failedResult?.error ?? "D1 statement failed")));
        if (attempt < ARCHIVE_HISTORY_D1_MAX_RETRIES && isRetryableArchiveHistoryFailure(code)) {
          await new Promise(resolve => setTimeout(resolve, ARCHIVE_HISTORY_D1_RETRY_BASE_MS * (2 ** attempt)));
          continue;
        }
        throw new Error("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:" + code);
      }
      return results;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:")) throw error;
      const code = archiveHistoryReadFailureCode(error);
      if (attempt < ARCHIVE_HISTORY_D1_MAX_RETRIES && isRetryableArchiveHistoryFailure(code)) {
        await new Promise(resolve => setTimeout(resolve, ARCHIVE_HISTORY_D1_RETRY_BASE_MS * (2 ** attempt)));
        continue;
      }
      throw new Error("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:" + code);
    }
  }
  throw new Error("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:D1_RETRY_EXHAUSTED");
}
type SharedArchiveSourceType = "EUROPEAN_ARCHIVE" | "GLOBAL_ARCHIVE";

function canonicalArchiveCountry(value: string): string {
  const key = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const aliases: Record<string, string> = {
    "usa": "United States",
    "u s a": "United States",
    "united states of america": "United States",
    "turkiye": "Turkey",
    "türkiye": "Turkey",
    "czechia": "Czech Republic",
    "bosnia and herzegovina": "Bosnia-Herzegovina",
    "bosnia herzegovina": "Bosnia-Herzegovina",
    "korea republic": "South Korea",
    "republic of korea": "South Korea",
    "korea republic of": "South Korea",
    "republic of ireland": "Ireland",
    "fyrom": "North Macedonia",
    "macedonia": "North Macedonia",
    "republic of moldova": "Moldova",
  };
  return aliases[key] ?? value;
}

const GENERIC_TEAM_TOKENS = new Set([
  "the", "team", "football", "club", "city", "united", "town", "athletic", "sporting",
]);
const TEAM_PREFIX_TOKENS = new Set(["fk", "ofk", "nk", "fc", "cf", "sc", "ac", "afc", "club"]);

function rawTeamSearchTokens(value: string): string[] {
  return value.toLocaleLowerCase()
    .normalize("NFC")
    .replace(/&/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && !GENERIC_TEAM_TOKENS.has(token) && !TEAM_PREFIX_TOKENS.has(token))
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, 2);
}

function originalCaseTeamSearchTokens(value: string): string[] {
  return value.normalize("NFC")
    .replace(/&/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 &&
      !GENERIC_TEAM_TOKENS.has(token.toLocaleLowerCase()) &&
      !TEAM_PREFIX_TOKENS.has(token.toLocaleLowerCase()))
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, 2);
}

export function buildEuropeanArchiveTeamSearchVariants(value: string): string[][] {
  const normalized = normalizeTeamName(value);
  if (!normalized) return [];
  const normalizedTokens = normalized.split(" ")
    .filter((token) => token.length >= 3 && !GENERIC_TEAM_TOKENS.has(token) && !TEAM_PREFIX_TOKENS.has(token))
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, 2);
  const baseVariants = [
    originalCaseTeamSearchTokens(value),
    rawTeamSearchTokens(value),
    normalizedTokens,
  ].filter((tokens) => tokens.length > 0);
  const unique = new Map<string, string[]>();
  for (const tokens of baseVariants) {
    unique.set(tokens.join("|"), tokens);
    const upperTokens = tokens.map((token) => token.toLocaleUpperCase());
    unique.set(upperTokens.join("|"), upperTokens);
  }
  return [...unique.values()];
}

function validString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized ? normalized : null;
}

function validExpectedGoals(value: unknown): number | null {
  const number = value == null || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 15 ? number : null;
}


/**
 * Search terms are deliberately broad enough to find conservative aliases
 * (e.g. "Metalac GM" -> "Metalac Gornji Milanovac"). The final team match is
 * always rechecked with teamNamesMatch before a row can influence a forecast.
 */
export function buildEuropeanArchiveHistorySearchPlan(
  targets: EuropeanArchiveHistoryTarget[],
): { countries: string[]; search_terms: string[]; search_entries: Array<{ country: string; term: string }> } {
  const countries = new Set<string>();
  const terms = new Set<string>();
  const entries = new Map<string, { country: string; term: string }>();

  for (const target of targets) {
    const rawCountry = validString(target.country);
    if (!rawCountry) continue;
    const countryKey = rawCountry.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const genericCountry = ["world", "international", "international clubs", "europe", "asia", "africa",
      "north america", "south america", "central america", "oceania", "caribbean",
      "uefa", "caf", "afc", "concacaf", "ofc", "unknown"].includes(countryKey);
    // Generic continental labels are only searchable for an explicitly
    // allowlisted senior men's club cup. Never infer a domestic country from a
    // UEFA/world fixture or search all archive countries by club name.
    const approvedGlobalCup = genericCountry &&
      isEligibleApiFootballGlobalTargetCompetition(rawCountry, target.competition, "Cup");
    if (genericCountry && !approvedGlobalCup) continue;
    const country = canonicalArchiveCountry(rawCountry);
    countries.add(country);

    for (const teamName of [target.home_team, target.away_team]) {
      for (const token of new Set(buildEuropeanArchiveTeamSearchVariants(teamName).flat())) {
        if (!token) continue;
        terms.add(token);
        entries.set(country.toLowerCase() + "|" + token, { country, term: token });
      }
    }
  }

  return {
    countries: [...countries].sort((a, b) => a.localeCompare(b)),
    search_terms: [...terms].sort((a, b) => a.localeCompare(b)),
    search_entries: [...entries.values()].sort((a, b) => a.country.localeCompare(b.country) || a.term.localeCompare(b.term)),
  };
}

function archiveHistorySql(
  countryCount: number,
  maxMatchesPerTeam: number,
  includeGlobalPublicResults = false,
  includeEuropeanPublicResults = false,
): string {
  const safeMaxMatches = Number.isSafeInteger(maxMatchesPerTeam) ? Math.max(1, Math.min(80, maxMatchesPerTeam)) : DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM;
  const countryPlaceholders = Array.from({ length: countryCount }, () => "?").join(",");
  const europeanPublicResults = includeEuropeanPublicResults
    ? " UNION ALL " +
      "SELECT -3000000000000-p.id AS fixture_id,-3000000000 AS league_id,p.season,p.competition,p.country," +
      "p.kickoff_at,p.status_short,p.home_team,p.away_team,p.fulltime_home,p.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM mb_european_public_results p INDEXED BY mb_european_public_results_country_season_kickoff_idx " +
      "WHERE p.season>=2024 AND p.country IN (" + countryPlaceholders + ") " +
      "AND p.kickoff_at>=? AND p.kickoff_at<? " +
      "AND p.status_short='FT' AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(?) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(p.country) " +
        "AND (instr(lower(p.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(p.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.away_team,json_extract(search_entry.value,'$.term'))>0))"
    : "";
  const globalPublicResults = includeGlobalPublicResults
    ? " UNION ALL " +
      "SELECT -1000000000000-p.id AS fixture_id,-1000000000 AS league_id,p.season,p.competition,p.country," +
      "p.kickoff_at,p.status_short,p.home_team,p.away_team,p.fulltime_home,p.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM mb_global_public_results p INDEXED BY mb_global_public_results_country_season_kickoff_idx " +
      "WHERE p.season>=2024 AND p.country IN (" + countryPlaceholders + ") " +
      "AND lower(trim(p.country))<>'egypt' AND p.kickoff_at>=? AND p.kickoff_at<? " +
      "AND p.status_short='FT' AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(?) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(p.country) " +
        "AND (instr(lower(p.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(p.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      " UNION ALL " +
      "SELECT -2000000000000-o.id AS fixture_id,-2000000000 AS league_id,o.season,o.competition,o.country," +
      "o.kickoff_at,o.status_short,o.home_team,o.away_team,o.fulltime_home,o.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_season_kickoff_idx " +
      "WHERE o.season>=2024 AND o.country IN (" + countryPlaceholders + ") " +
      "AND lower(trim(o.country))<>'egypt' AND o.kickoff_at>=? AND o.kickoff_at<? " +
      "AND o.status_short='FT' AND o.fulltime_home IS NOT NULL AND o.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(?) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(o.country) " +
        "AND (instr(lower(o.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(o.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(o.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(o.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      " AND NOT EXISTS (SELECT 1 FROM mb_global_public_results prior " +
        "WHERE lower(trim(prior.country))=lower(trim(o.country)) " +
        "AND lower(prior.home_team)=lower(o.home_team) AND lower(prior.away_team)=lower(o.away_team) " +
        "AND abs(strftime('%s',prior.kickoff_at)-strftime('%s',o.kickoff_at))<=14400)"
    : "";
  const publicResults = europeanPublicResults || globalPublicResults;
  return (
    "WITH eligible AS (" +
      "SELECT f.fixture_id,f.league_id,f.season,s.league_name AS competition,s.country," +
      "f.kickoff_at,f.status_short,f.home_team,f.away_team,f.fulltime_home,f.fulltime_away," +
      "xg.home_expected_goals,xg.away_expected_goals " +
      "FROM mb_european_archive_seasons s INDEXED BY mb_european_archive_seasons_country_league_idx " +
      "CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx " +
      "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
      "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
      "WHERE s.season>=2024 AND s.country IN (" + countryPlaceholders + ") " +
      "AND f.league_id=s.league_id AND f.season=s.season " +
      "AND f.kickoff_at>=? AND f.kickoff_at<? " +
      "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
      "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(?) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(s.country) " +
        "AND (instr(lower(f.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(f.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(f.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(f.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      publicResults +
    "), appearances AS (" +
      "SELECT fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
      "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,home_team AS tracked_team FROM eligible " +
      "UNION ALL " +
      "SELECT fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
      "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,away_team AS tracked_team FROM eligible" +
    "), ranked AS (" +
      "SELECT *,ROW_NUMBER() OVER (PARTITION BY country,tracked_team ORDER BY kickoff_at DESC,fixture_id DESC) AS team_rank " +
      "FROM appearances" +
    ") " +
    "SELECT DISTINCT fixture_id,league_id,season,competition,country,kickoff_at,status_short," +
      "home_team,away_team,fulltime_home,fulltime_away,home_expected_goals,away_expected_goals " +
    "FROM ranked WHERE team_rank<=" + safeMaxMatches + " " +
    "ORDER BY kickoff_at DESC,fixture_id DESC"
  );
}

/**
 * EUROPA archive read using trigram FTS candidate indexes. The previous
 * correlated json_each()+instr() predicate evaluated every team token against
 * every eligible archive fixture (production D1 insights showed ~24.5M rows
 * read and ~31s average runtime). FTS narrows both archive sources to fixture
 * row IDs first; all original country, season, kickoff, status and score
 * constraints are applied before history ranking.
 */
function archiveEuropeanHistoryFtsSql(maxMatchesPerTeam: number): string {
  const safeMaxMatches = Number.isSafeInteger(maxMatchesPerTeam)
    ? Math.max(1, Math.min(80, maxMatchesPerTeam))
    : DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM;
  return (
    "WITH search_entries AS MATERIALIZED (" +
      "SELECT lower(json_extract(value,'$.country')) AS country,json_extract(value,'$.term') AS term " +
      "FROM json_each(?) WHERE length(json_extract(value,'$.term'))>=3" +
    "), archive_candidates AS MATERIALIZED (" +
      "SELECT DISTINCT fts.rowid AS fixture_id,e.country AS search_country " +
      "FROM search_entries e " +
      "JOIN mb_european_archive_fixtures_team_fts fts " +
      "ON mb_european_archive_fixtures_team_fts MATCH ('\\\"' || replace(e.term,'\\\"','\\\"\\\"') || '\\\"')" +
    "), public_candidates AS MATERIALIZED (" +
      "SELECT DISTINCT fts.rowid AS result_id,e.country AS search_country " +
      "FROM search_entries e " +
      "JOIN mb_european_public_results_team_fts fts " +
      "ON mb_european_public_results_team_fts MATCH ('\\\"' || replace(e.term,'\\\"','\\\"\\\"') || '\\\"')" +
    "), eligible AS (" +
      "SELECT f.fixture_id,f.league_id,f.season,s.league_name AS competition,s.country," +
      "f.kickoff_at,f.status_short,f.home_team,f.away_team,f.fulltime_home,f.fulltime_away," +
      "xg.home_expected_goals,xg.away_expected_goals " +
      "FROM archive_candidates c " +
      "JOIN mb_european_archive_fixtures f ON f.fixture_id=c.fixture_id " +
      "JOIN mb_european_archive_seasons s ON s.league_id=f.league_id AND s.season=f.season " +
      "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
        "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
      "WHERE s.season>=2024 AND lower(s.country)=c.search_country " +
        "AND f.kickoff_at>=? AND f.kickoff_at<? " +
        "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
        "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL " +
      "UNION ALL " +
      "SELECT -3000000000000-p.id AS fixture_id,-3000000000 AS league_id,p.season,p.competition,p.country," +
        "p.kickoff_at,p.status_short,p.home_team,p.away_team,p.fulltime_home,p.fulltime_away," +
        "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM public_candidates c CROSS JOIN mb_european_public_results p " +
      "WHERE p.id=c.result_id AND lower(p.country)=c.search_country " +
        "AND p.season>=2024 AND p.kickoff_at>=? AND p.kickoff_at<? " +
        "AND p.status_short='FT' AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL" +
    "), appearances AS (" +
      "SELECT fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
        "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,home_team AS tracked_team FROM eligible " +
      "UNION ALL " +
      "SELECT fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
        "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,away_team AS tracked_team FROM eligible" +
    "), ranked AS (" +
      "SELECT *,ROW_NUMBER() OVER (PARTITION BY country,tracked_team ORDER BY kickoff_at DESC,fixture_id DESC) AS team_rank " +
      "FROM appearances" +
    ") " +
    "SELECT DISTINCT fixture_id,league_id,season,competition,country,kickoff_at,status_short," +
      "home_team,away_team,fulltime_home,fulltime_away,home_expected_goals,away_expected_goals " +
    "FROM ranked WHERE team_rank<=" + safeMaxMatches + " " +
    "ORDER BY kickoff_at DESC,fixture_id DESC"
  );
}

/**
 * Target-batched archive query. Each target retains its own kickoff cutoff,
 * while one SQL statement handles up to twenty targets. This avoids hundreds
 * of per-target D1 statements without letting later matches displace earlier
 * target history in the 17/80-match team window.
 */
function archiveHistoryTargetsSql(
  maxMatchesPerTeam: number,
  includeGlobalPublicResults = false,
  includeEuropeanPublicResults = false,
): string {
  const safeMaxMatches = Number.isSafeInteger(maxMatchesPerTeam)
    ? Math.max(1, Math.min(80, maxMatchesPerTeam))
    : DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM;
  const europeanPublicResults = includeEuropeanPublicResults
    ? " UNION ALL " +
      "SELECT t.target_id,-3000000000000-p.id AS fixture_id,-3000000000 AS league_id,p.season,p.competition,p.country," +
      "p.kickoff_at,p.status_short,p.home_team,p.away_team,p.fulltime_home,p.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM targets t CROSS JOIN mb_european_public_results p INDEXED BY mb_european_public_results_country_season_kickoff_idx " +
      "WHERE p.season>=2024 AND p.country=t.target_country " +
      "AND (t.target_competition IS NULL OR lower(trim(p.competition))=lower(trim(t.target_competition))) " +
      "AND p.kickoff_at>=? " +
      "AND p.kickoff_at<t.target_kickoff_at AND p.status_short='FT' " +
      "AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(t.search_entries) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(p.country) " +
        "AND (instr(lower(p.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(p.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.away_team,json_extract(search_entry.value,'$.term'))>0))"
    : "";
  const globalPublicResults = includeGlobalPublicResults
    ? " UNION ALL " +
      "SELECT t.target_id,-1000000000000-p.id AS fixture_id,-1000000000 AS league_id,p.season,p.competition,p.country," +
      "p.kickoff_at,p.status_short,p.home_team,p.away_team,p.fulltime_home,p.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM targets t CROSS JOIN mb_global_public_results p INDEXED BY mb_global_public_results_country_competition_season_kickoff_idx " +
      "WHERE p.season>=2024 AND p.country=t.target_country AND lower(trim(p.country))<>'egypt' " +
      "AND (t.target_competition IS NULL OR lower(trim(p.competition))=lower(trim(t.target_competition))) " +
      "AND p.kickoff_at>=? AND p.kickoff_at<t.target_kickoff_at " +
      "AND p.status_short='FT' AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(t.search_entries) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(p.country) " +
        "AND (instr(lower(p.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(p.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(p.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      " UNION ALL " +
      "SELECT t.target_id,-2000000000000-o.id AS fixture_id,-2000000000 AS league_id,o.season,o.competition,o.country," +
      "o.kickoff_at,o.status_short,o.home_team,o.away_team,o.fulltime_home,o.fulltime_away," +
      "NULL AS home_expected_goals,NULL AS away_expected_goals " +
      "FROM targets t CROSS JOIN mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_competition_season_kickoff_idx " +
      "WHERE o.season>=2024 AND o.country=t.target_country AND lower(trim(o.country))<>'egypt' " +
      "AND (t.target_competition IS NULL OR lower(trim(o.competition))=lower(trim(t.target_competition))) " +
      "AND o.kickoff_at>=? AND o.kickoff_at<t.target_kickoff_at " +
      "AND o.status_short='FT' AND o.fulltime_home IS NOT NULL AND o.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(t.search_entries) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(o.country) " +
        "AND (instr(lower(o.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(o.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(o.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(o.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      " AND NOT EXISTS (SELECT 1 FROM mb_global_public_results prior " +
        "WHERE lower(trim(prior.country))=lower(trim(o.country)) " +
        "AND lower(prior.home_team)=lower(o.home_team) AND lower(prior.away_team)=lower(o.away_team) " +
        "AND abs(strftime('%s',prior.kickoff_at)-strftime('%s',o.kickoff_at))<=14400)"
    : "";
  const publicResults = europeanPublicResults || globalPublicResults;
  return (
    "WITH targets AS (" +
      "SELECT CAST(json_extract(t.value,'$.fixture_id') AS INTEGER) AS target_id," +
      "json_extract(t.value,'$.country') AS target_country," +
      "json_extract(t.value,'$.competition') AS target_competition," +
      "json_extract(t.value,'$.kickoff_at') AS target_kickoff_at," +
      "json_extract(t.value,'$.search_entries') AS search_entries " +
      "FROM json_each(?) AS t" +
    "), eligible AS (" +
      "SELECT t.target_id,f.fixture_id,f.league_id,f.season,s.league_name AS competition,s.country," +
      "f.kickoff_at,f.status_short,f.home_team,f.away_team,f.fulltime_home,f.fulltime_away," +
      "xg.home_expected_goals,xg.away_expected_goals " +
      "FROM targets t " +
      "CROSS JOIN mb_european_archive_seasons s INDEXED BY mb_european_archive_seasons_country_competition_season_idx " +
      "CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx " +
      "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
      "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
      "WHERE s.season>=2024 AND s.country=t.target_country " +
      "AND (t.target_competition IS NULL OR lower(trim(s.league_name))=lower(trim(t.target_competition))) " +
      "AND f.league_id=s.league_id AND f.season=s.season " +
      "AND f.kickoff_at>=? AND f.kickoff_at<t.target_kickoff_at " +
      "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
      "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM json_each(t.search_entries) AS search_entry " +
        "WHERE lower(json_extract(search_entry.value,'$.country'))=lower(s.country) " +
        "AND (instr(lower(f.home_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(f.home_team,json_extract(search_entry.value,'$.term'))>0 " +
        "OR instr(lower(f.away_team),lower(json_extract(search_entry.value,'$.term')))>0 " +
        "OR instr(f.away_team,json_extract(search_entry.value,'$.term'))>0))" +
      publicResults +
    "), appearances AS (" +
      "SELECT target_id,fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
      "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,home_team AS tracked_team FROM eligible " +
      "UNION ALL " +
      "SELECT target_id,fixture_id,league_id,season,competition,country,kickoff_at,status_short,home_team,away_team," +
      "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals,away_team AS tracked_team FROM eligible" +
    "), ranked AS (" +
      "SELECT *,ROW_NUMBER() OVER (PARTITION BY target_id,country,tracked_team ORDER BY kickoff_at DESC,fixture_id DESC) AS team_rank " +
      "FROM appearances" +
    ") " +
    "SELECT DISTINCT target_id,fixture_id,league_id,season,competition,country,kickoff_at,status_short," +
      "home_team,away_team,fulltime_home,fulltime_away,home_expected_goals,away_expected_goals " +
    "FROM ranked WHERE team_rank<=" + safeMaxMatches + " " +
    "ORDER BY target_id,kickoff_at DESC,fixture_id DESC"
  );
}

function parseArchiveHistoryRow(
  value: Record<string, unknown>,
  sourceType: SharedArchiveSourceType = "EUROPEAN_ARCHIVE",
): HistoricalMatchRow | null {
  const fixtureId = Number(value["fixture_id"]);
  const homeTeam = validString(value["home_team"]);
  const awayTeam = validString(value["away_team"]);
  const competition = validString(value["competition"]);
  const kickoffAt = validString(value["kickoff_at"]);
  const status = String(value["status_short"] ?? "").trim().toUpperCase();
  const rawHomeScore = value["fulltime_home"];
  const rawAwayScore = value["fulltime_away"];
  const homeScore = Number(rawHomeScore);
  const awayScore = Number(rawAwayScore);
  const kickoffMs = kickoffAt ? Date.parse(kickoffAt) : Number.NaN;

  if (!Number.isSafeInteger(fixtureId) || fixtureId === 0 ||
      !homeTeam || !awayTeam || homeTeam === awayTeam ||
      !competition || !kickoffAt || !Number.isFinite(kickoffMs) ||
      !["FT", "AET", "PEN"].includes(status) ||
      rawHomeScore == null || rawHomeScore === "" ||
      rawAwayScore == null || rawAwayScore === "" ||
      !Number.isSafeInteger(homeScore) || homeScore < 0 ||
      !Number.isSafeInteger(awayScore) || awayScore < 0) {
    return null;
  }

  return {
    id: sourceType + ":" + fixtureId,
    home_team: homeTeam,
    away_team: awayTeam,
    competition,
    country: validString(value["country"]),
    league_id: Number.isSafeInteger(Number(value["league_id"])) ? Number(value["league_id"]) : null,
    kickoff_at: new Date(kickoffMs).toISOString(),
    home_score: homeScore,
    away_score: awayScore,
    home_expected_goals: validExpectedGoals(value["home_expected_goals"]),
    away_expected_goals: validExpectedGoals(value["away_expected_goals"]),
    source_type: sourceType,
  };
}

export interface EuropeanArchiveHistoryTargetWithFixtureId extends EuropeanArchiveHistoryTarget {
  fixture_id: number;
}

export interface EuropeanArchiveLeagueHistoryRead {
  rows: HistoricalMatchRow[];
  league_ids_queried: number;
  fixtures_read: number;
  maximum_fixtures_per_league: number;
}

/**
 * Reads complete chronological league context for the optional European Elo
 * shadow. Unlike per-team form history, this must include the other fixtures
 * in each league so opponent ratings are not built from a partial team-only
 * subset. It is read-only, capped per league and always bounded by the latest
 * fixture kickoff in the scan.
 */
export async function readD1EuropeanArchiveLeagueHistory(
  db: D1DatabaseBinding,
  leagueIdsInput: readonly number[],
  latestTargetKickoff: string,
  maxFixturesPerLeague = 1200,
): Promise<EuropeanArchiveLeagueHistoryRead> {
  const leagueIds = [...new Set(leagueIdsInput)]
    .filter(id => Number.isSafeInteger(id) && id > 0)
    .sort((a, b) => a - b);
  const cutoff = Date.parse(latestTargetKickoff);
  const safeMaximum = Number.isSafeInteger(maxFixturesPerLeague)
    ? Math.max(100, Math.min(1500, maxFixturesPerLeague))
    : 1200;
  if (!Number.isFinite(cutoff)) throw new Error("EUROPEAN_ARCHIVE_LEAGUE_HISTORY_INVALID_CUTOFF");
  if (!leagueIds.length) {
    return { rows: [], league_ids_queried: 0, fixtures_read: 0, maximum_fixtures_per_league: safeMaximum };
  }

  const rows: HistoricalMatchRow[] = [];
  const seen = new Set<string>();
  const before = new Date(cutoff).toISOString();
  for (let offset = 0; offset < leagueIds.length; offset += 20) {
    const chunk = leagueIds.slice(offset, offset + 20);
    const placeholders = chunk.map(() => "?").join(",");
    const sql =
      "WITH eligible AS (" +
        "SELECT f.fixture_id,f.league_id,s.league_name AS competition,s.country,f.kickoff_at," +
        "f.status_short,f.home_team,f.away_team,f.fulltime_home,f.fulltime_away," +
        "xg.home_expected_goals,xg.away_expected_goals " +
        "FROM mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx " +
        "JOIN mb_european_archive_seasons s ON s.league_id=f.league_id AND s.season=f.season " +
        "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
        "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
        "WHERE f.league_id IN (" + placeholders + ") AND f.season>=2024 " +
        "AND f.kickoff_at>=? AND f.kickoff_at<? " +
        "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
        "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL" +
      "), ranked AS (" +
        "SELECT *,ROW_NUMBER() OVER (PARTITION BY league_id ORDER BY kickoff_at DESC,fixture_id DESC) AS league_rank " +
        "FROM eligible" +
      ") " +
      "SELECT fixture_id,league_id,competition,country,kickoff_at,status_short,home_team,away_team," +
      "fulltime_home,fulltime_away,home_expected_goals,away_expected_goals " +
      "FROM ranked WHERE league_rank<=? ORDER BY league_id ASC,kickoff_at ASC,fixture_id ASC";
    let result: D1Result;
    try {
      result = await db.prepare(sql)
        .bind(...chunk, EUROPEAN_ARCHIVE_HISTORY_START_AT, before, safeMaximum)
        .all<Record<string, unknown>>();
    } catch (error) {
      throw new Error("EUROPEAN_ARCHIVE_LEAGUE_CONTEXT_FAILED:" + archiveHistoryReadFailureCode(error));
    }
    if (result.success !== true) {
      throw new Error("EUROPEAN_ARCHIVE_LEAGUE_CONTEXT_FAILED:" + archiveHistoryReadFailureCode(new Error(String(result.error ?? "D1 query failed"))));
    }
    for (const rawRow of result.results ?? []) {
      const row = parseArchiveHistoryRow(rawRow, "EUROPEAN_ARCHIVE");
      if (!row || !row.league_id || seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    if (offset + chunk.length < leagueIds.length) await pauseArchiveHistoryBatch();
  }
  return {
    rows,
    league_ids_queried: leagueIds.length,
    fixtures_read: rows.length,
    maximum_fixtures_per_league: safeMaximum,
  };
}


/**
 * Chronological fallback reader used by the backtest when the broad indexed
 * candidate query fails. Every target gets its own kickoff cutoff and a
 * country/team-scoped query, so later fixtures can never leak into an earlier
 * target. Read-only statements are sent in small, paced D1 batches. A failed
 * batch fails closed with a safe category; the report never treats partial
 * history as a complete G3 sample.
 */
export async function readD1EuropeanArchiveHistoryPerTarget(
  db: D1DatabaseBinding,
  targets: EuropeanArchiveHistoryTargetWithFixtureId[],
  batchSize = 20,
  maxMatchesPerTeam = DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM,
  sourceType: SharedArchiveSourceType = "EUROPEAN_ARCHIVE",
): Promise<Map<number, HistoricalMatchRow[]>> {
  const output = new Map<number, HistoricalMatchRow[]>();
  for (const target of targets) output.set(target.fixture_id, []);

  const safeTargetBatchSize = Number.isSafeInteger(batchSize)
    ? Math.max(1, Math.min(20, batchSize))
    : 20;
  const historyStartAt = sourceType === "GLOBAL_ARCHIVE"
    ? GLOBAL_ARCHIVE_HISTORY_START_AT
    : EUROPEAN_ARCHIVE_HISTORY_START_AT;
  const prepared: Array<{ fixture_ids: number[]; statement: D1Statement }> = [];

  for (let offset = 0; offset < targets.length; offset += safeTargetBatchSize) {
    const targetBatch = targets.slice(offset, offset + safeTargetBatchSize);
    const payload: Array<{
      fixture_id: number;
      country: string;
      competition: string | null;
      kickoff_at: string;
      search_entries: Array<{ country: string; term: string }>;
    }> = [];

    for (const target of targetBatch) {
      const plan = buildEuropeanArchiveHistorySearchPlan([target]);
      const cutoff = Date.parse(String(target.kickoff_at ?? ""));
      if (!plan.countries.length || !plan.search_entries.length || !Number.isFinite(cutoff)) continue;
      payload.push({
        fixture_id: target.fixture_id,
        country: plan.countries[0]!,
        // GLOBAL production history is exact-country + exact-competition.
        // EUROPA intentionally keeps its existing cross-competition history.
        competition: sourceType === "GLOBAL_ARCHIVE" ? validString(target.competition) : null,
        kickoff_at: new Date(cutoff).toISOString(),
        search_entries: plan.search_entries,
      });
    }
    if (!payload.length) continue;

    const includeGlobalPublicResults = sourceType === "GLOBAL_ARCHIVE";
    const includeEuropeanPublicResults = sourceType === "EUROPEAN_ARCHIVE";
    const statement = db.prepare(archiveHistoryTargetsSql(maxMatchesPerTeam, includeGlobalPublicResults, includeEuropeanPublicResults))
      .bind(...(includeGlobalPublicResults
        ? [JSON.stringify(payload), historyStartAt, historyStartAt, historyStartAt]
        : includeEuropeanPublicResults
          ? [JSON.stringify(payload), historyStartAt, EUROPEAN_PUBLIC_RESULTS_HISTORY_START_AT]
          : [JSON.stringify(payload), historyStartAt]));
    prepared.push({
      fixture_ids: payload.map(target => target.fixture_id),
      statement,
    });
  }

  // GLOBAL G3 is a read-heavy diagnostic over a much wider target set.
  // Use smaller D1 transactions and bounded retry/backoff for transient query
  // failures. Results are still accepted only after the entire batch succeeds.
  const d1BatchSize = sourceType === "GLOBAL_ARCHIVE"
    ? GLOBAL_ARCHIVE_HISTORY_D1_BATCH_SIZE
    : ARCHIVE_HISTORY_D1_BATCH_SIZE;
  for (let offset = 0; offset < prepared.length; offset += d1BatchSize) {
    const batch = prepared.slice(offset, offset + d1BatchSize);
    const results = await executeArchiveHistoryBatchWithRetry(
      db,
      batch.map(item => item.statement),
    );

    for (let resultIndex = 0; resultIndex < results.length; resultIndex += 1) {
      const result = results[resultIndex]!;
      for (const rawRow of result.results ?? []) {
        const targetId = Number(rawRow["target_id"]);
        const parsed = parseArchiveHistoryRow(rawRow, sourceType);
        if (!Number.isSafeInteger(targetId) || !parsed) continue;
        const rows = output.get(targetId);
        if (rows) rows.push(parsed);
      }
    }
    if (offset + batch.length < prepared.length) await pauseArchiveHistoryBatch(sourceType);
  }

  return output;
}

/**
 * GLOBAL G3 audit history reader. Fetch each exact country/competition once,
 * instead of repeating the same archive scan for every batch of twenty target
 * fixtures. Each target's own kickoff cutoff and 17-match-per-team limit are
 * applied by the benchmark after the grouped rows are loaded.
 *
 * The SQL intentionally has no substring team-name search and no broad
 * target CROSS JOIN. The season/competition and league/season/kickoff indexes
 * narrow each source to one domestic competition before any rows are returned.
 */
export async function readD1GlobalArchiveHistoryByCompetition(
  db: D1DatabaseBinding,
  targets: EuropeanArchiveHistoryTarget[],
): Promise<HistoricalMatchRow[]> {
  const groups = new Map<string, { country: string; competition: string; before: string }>();
  for (const target of targets) {
    const rawCountry = validString(target.country);
    const competition = validString(target.competition);
    const kickoff = Date.parse(String(target.kickoff_at ?? ""));
    if (!rawCountry || !competition || !Number.isFinite(kickoff)) continue;
    const country = canonicalArchiveCountry(rawCountry);
    const key = country.toLocaleLowerCase() + "|" + competition.toLocaleLowerCase();
    const before = new Date(kickoff).toISOString();
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { country, competition, before });
    } else if (before > existing.before) {
      // Preserve the first trimmed competition label used for the indexed
      // query; only the as-of cutoff advances for later targets.
      groups.set(key, { ...existing, before });
    }
  }
  if (!groups.size) return [];

  const prepared: D1Statement[] = [];
  for (const group of groups.values()) {
    const sources = [
      "SELECT f.fixture_id AS fixture_id,f.league_id AS league_id,f.season AS season," +
        "s.league_name AS competition,s.country AS country,f.kickoff_at AS kickoff_at," +
        "f.status_short AS status_short,f.home_team AS home_team,f.away_team AS away_team," +
        "f.fulltime_home AS fulltime_home,f.fulltime_away AS fulltime_away," +
        "xg.home_expected_goals AS home_expected_goals,xg.away_expected_goals AS away_expected_goals " +
        "FROM mb_european_archive_seasons s INDEXED BY mb_european_archive_seasons_country_competition_season_idx " +
        "JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx " +
        "ON f.league_id=s.league_id AND f.season=s.season " +
        "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
        "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
        "WHERE s.country=? AND lower(trim(s.league_name))=lower(trim(?)) AND s.season>=2024 " +
        "AND f.kickoff_at>=? AND f.kickoff_at<? " +
        "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
        "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL",
    ];
    // Both supplemental public sources are separately indexed by exact
    // country + normalized competition + season + kickoff. Keep Egypt excluded
    // from these sources exactly as the existing GLOBAL archive reader does.
    const normalizedCountry = group.country.normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    if (normalizedCountry !== "egypt") {
      sources.push(
        "SELECT -1000000000000-p.id AS fixture_id,-1000000000 AS league_id,p.season AS season," +
          "p.competition AS competition,p.country AS country,p.kickoff_at AS kickoff_at," +
          "p.status_short AS status_short,p.home_team AS home_team,p.away_team AS away_team," +
          "p.fulltime_home AS fulltime_home,p.fulltime_away AS fulltime_away," +
          "NULL AS home_expected_goals,NULL AS away_expected_goals " +
          "FROM mb_global_public_results p INDEXED BY mb_global_public_results_country_competition_season_kickoff_idx " +
          "WHERE p.country=? AND lower(trim(p.competition))=lower(trim(?)) AND p.season>=2024 " +
          "AND p.kickoff_at>=? AND p.kickoff_at<? AND p.status_short='FT' " +
          "AND p.fulltime_home IS NOT NULL AND p.fulltime_away IS NOT NULL",
        "SELECT -2000000000000-o.id AS fixture_id,-2000000000 AS league_id,o.season AS season," +
          "o.competition AS competition,o.country AS country,o.kickoff_at AS kickoff_at," +
          "o.status_short AS status_short,o.home_team AS home_team,o.away_team AS away_team," +
          "o.fulltime_home AS fulltime_home,o.fulltime_away AS fulltime_away," +
          "NULL AS home_expected_goals,NULL AS away_expected_goals " +
          "FROM mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_competition_season_kickoff_idx " +
          "WHERE o.country=? AND lower(trim(o.competition))=lower(trim(?)) AND o.season>=2024 " +
          "AND o.kickoff_at>=? AND o.kickoff_at<? AND o.status_short='FT' " +
          "AND o.fulltime_home IS NOT NULL AND o.fulltime_away IS NOT NULL",
      );
    }
    const sql = sources.join(" UNION ALL ");
    const bindings: Array<string | number | null> = [
      group.country, group.competition, GLOBAL_ARCHIVE_HISTORY_START_AT, group.before,
    ];
    if (normalizedCountry !== "egypt") {
      bindings.push(
        group.country, group.competition, GLOBAL_ARCHIVE_HISTORY_START_AT, group.before,
        group.country, group.competition, GLOBAL_ARCHIVE_HISTORY_START_AT, group.before,
      );
    }
    prepared.push(db.prepare(sql).bind(...bindings));
  }

  const rows = new Map<string, HistoricalMatchRow>();
  const batchSize = GLOBAL_ARCHIVE_HISTORY_D1_BATCH_SIZE;
  for (let offset = 0; offset < prepared.length; offset += batchSize) {
    const batch = prepared.slice(offset, offset + batchSize);
    const results = await executeArchiveHistoryBatchWithRetry(db, batch);
    for (const result of results) {
      for (const rawRow of result.results ?? []) {
        const parsed = parseArchiveHistoryRow(rawRow, "GLOBAL_ARCHIVE");
        if (parsed) rows.set(parsed.id, parsed);
      }
    }
    if (offset + batch.length < prepared.length) {
      await pauseArchiveHistoryBatch("GLOBAL_ARCHIVE");
    }
  }
  return [...rows.values()].sort((left, right) =>
    String(left.country ?? "").localeCompare(String(right.country ?? "")) ||
    String(left.competition ?? "").localeCompare(String(right.competition ?? "")) ||
    String(left.kickoff_at ?? "").localeCompare(String(right.kickoff_at ?? "")) ||
    left.id.localeCompare(right.id)
  );
}

/**
 * Reads only the most recent eighty provider-verified games per relevant archived
 * team, limited to the countries and teams in the current scan. It never uses
 * goals from unfinished fixtures or scores after extra time/penalty shoot-outs.
 */
export async function readD1EuropeanArchiveHistory(
  db: D1DatabaseBinding,
  targets: EuropeanArchiveHistoryTarget[],
  sourceType: SharedArchiveSourceType = "EUROPEAN_ARCHIVE",
  maxMatchesPerTeam = DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM,
  allowResourceLimitFallback = true,
): Promise<EuropeanArchiveHistoryRead> {
  const plan = buildEuropeanArchiveHistorySearchPlan(targets);
  const historyStartDate = sourceType === "GLOBAL_ARCHIVE"
    ? GLOBAL_ARCHIVE_HISTORY_START_DATE
    : EUROPEAN_ARCHIVE_HISTORY_START_DATE;
  const historyStartAt = sourceType === "GLOBAL_ARCHIVE"
    ? GLOBAL_ARCHIVE_HISTORY_START_AT
    : EUROPEAN_ARCHIVE_HISTORY_START_AT;
  const empty: EuropeanArchiveHistoryRead = {
    rows: [],
    countries_queried: plan.countries.length,
    search_terms: plan.search_terms.length,
    search_entries: plan.search_entries,
    fetched_rows: 0,
    history_start_date: historyStartDate,
    max_matches_per_team: Number.isSafeInteger(maxMatchesPerTeam) ? Math.max(1, Math.min(80, maxMatchesPerTeam)) : DEFAULT_MAX_RECENT_MATCHES_PER_ARCHIVED_TEAM,
  };
  if (!plan.countries.length || !plan.search_entries.length) return empty;

  const kickoffs = targets
    .map((target) => Date.parse(String(target.kickoff_at ?? "")))
    .filter((value) => Number.isFinite(value));
  if (!kickoffs.length) return empty;

  const latestKickoff = Math.max(...kickoffs);
  const from = historyStartAt;
  const before = new Date(latestKickoff).toISOString();
  const includeGlobalPublicResults = sourceType === "GLOBAL_ARCHIVE";
  const includeEuropeanPublicResults = sourceType === "EUROPEAN_ARCHIVE";
  const historyBindings: Array<string | number | null> = includeEuropeanPublicResults
    ? [
      JSON.stringify(plan.search_entries),
      from,
      before,
      EUROPEAN_PUBLIC_RESULTS_HISTORY_START_AT,
      before,
    ]
    : [...plan.countries, from, before, JSON.stringify(plan.search_entries)];
  if (includeGlobalPublicResults) {
    historyBindings.push(
      ...plan.countries, from, before, JSON.stringify(plan.search_entries),
      ...plan.countries, from, before, JSON.stringify(plan.search_entries),
    );
  }
  const historySql = includeEuropeanPublicResults
    ? archiveEuropeanHistoryFtsSql(maxMatchesPerTeam)
    : archiveHistorySql(plan.countries.length, maxMatchesPerTeam, includeGlobalPublicResults);
  const statement = db.prepare(historySql).bind(...historyBindings);
  let rawRows: Record<string, unknown>[];
  try {
    const result = await statement.all<Record<string, unknown>>();
    rawRows = result.results ?? [];
  } catch (error) {
    // The broad Europe query is intentionally the fast path. If D1's shared
    // 10-second CPU/resource window rejects it, fall back once to the existing
    // per-target indexed reader in very small batches. This preserves the same
    // countries, same-country team matching, pre-kickoff cutoff and per-team
    // limit; it changes only query shape and peak resource/bind-variable use.
    // GLOBAL uses the same fallback with its own separate history start date and
    // reads both GLOBAL-only supplemental result archives.
    const failureCode = archiveHistoryReadFailureCode(error);
    // The per-target fallback is intentionally reserved for bind-variable
    // limits. Repeating a country/league scan once per target after a D1
    // resource-window rejection amplified load in production (especially on
    // broad European matchdays). EUROPA's live scan may continue using only
    // owner-verified history and must report that archive history was skipped.
    if (failureCode === "D1_RESOURCE_LIMIT" &&
        sourceType === "EUROPEAN_ARCHIVE" &&
        !allowResourceLimitFallback) {
      return { ...empty, degraded_reason: "D1_RESOURCE_LIMIT" };
    }
    const canUseBoundedFallback =
      (sourceType === "EUROPEAN_ARCHIVE" || sourceType === "GLOBAL_ARCHIVE") &&
      (failureCode === "D1_BIND_VARIABLE_LIMIT" ||
        (failureCode === "D1_RESOURCE_LIMIT" && allowResourceLimitFallback));
    if (!canUseBoundedFallback) throw error;
    const fallbackTargets: EuropeanArchiveHistoryTargetWithFixtureId[] = targets.map((target, index) => ({
      ...target,
      fixture_id: index + 1,
    }));
    const byFixture = await readD1EuropeanArchiveHistoryPerTarget(
      db,
      fallbackTargets,
      5,
      maxMatchesPerTeam,
      sourceType,
    );
    const uniqueRows = new Map<string, HistoricalMatchRow>();
    for (const rowsForTarget of byFixture.values()) {
      for (const row of rowsForTarget) uniqueRows.set(row.id, row);
    }
    const fallbackRows = [...uniqueRows.values()].sort((left, right) =>
      String(right.kickoff_at ?? "").localeCompare(String(left.kickoff_at ?? "")) ||
      left.id.localeCompare(right.id)
    );
    return {
      ...empty,
      rows: fallbackRows,
      fetched_rows: fallbackRows.length,
    };
  }
  const rows = rawRows
    .map((row) => parseArchiveHistoryRow(row, sourceType))
    .filter((row): row is HistoricalMatchRow => row !== null);

  return {
    ...empty,
    rows,
    fetched_rows: rawRows.length,
  };
}

function sameArchivedFixture(left: HistoricalMatchRow, right: HistoricalMatchRow): boolean {
  if (!teamNamesMatch(left.home_team, right.home_team) ||
      !teamNamesMatch(left.away_team, right.away_team)) return false;
  const normalizeCountry = (value: string | null | undefined) => String(value ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const leftCountry = normalizeCountry(left.country);
  const rightCountry = normalizeCountry(right.country);
  if (leftCountry && rightCountry && leftCountry !== rightCountry) return false;
  // A local history feed may store the regulation-time score while another
  // source stores a different post-extra-time representation. Ordered teams
  // and a close kickoff are enough to identify the same scheduled fixture.
  const leftKickoff = Date.parse(String(left.kickoff_at ?? ""));
  const rightKickoff = Date.parse(String(right.kickoff_at ?? ""));
  if (!Number.isFinite(leftKickoff) || !Number.isFinite(rightKickoff)) return false;
  // Public date-only records use midnight UTC; an exact-kickoff provider may use
  // another hour on the same date. Same ordered teams and domestic country on
  // one UTC date therefore identify the same fixture across these source formats.
  const leftDay = new Date(leftKickoff).toISOString().slice(0, 10);
  const rightDay = new Date(rightKickoff).toISOString().slice(0, 10);
  return leftDay === rightDay || Math.abs(leftKickoff - rightKickoff) <= 4 * 60 * 60 * 1000;
}

function utcDayKey(value: string | null): string | null {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

function shiftUtcDay(day: string, offset: number): string {
  const timestamp = Date.parse(day + "T00:00:00.000Z");
  return new Date(timestamp + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Existing user-verified results take precedence over a duplicate global archive
 * row. Matching uses ordered teams, equal regulation-time score and near kickoff.
 */
export function mergeEuropeanArchiveHistory(
  verifiedRows: HistoricalMatchRow[],
  archiveRows: HistoricalMatchRow[],
): EuropeanArchiveHistoryMerge {
  const rows = [...verifiedRows];
  const byDay = new Map<string, HistoricalMatchRow[]>();
  const addToIndex = (row: HistoricalMatchRow): void => {
    const day = utcDayKey(row.kickoff_at);
    if (!day) return;
    const entries = byDay.get(day) ?? [];
    entries.push(row);
    byDay.set(day, entries);
  };
  for (const row of verifiedRows) addToIndex(row);

  let archiveRowsAdded = 0;
  let duplicateArchiveRowsIgnored = 0;
  for (const archiveRow of archiveRows) {
    const day = utcDayKey(archiveRow.kickoff_at);
    const neighboringDays = day
      ? [shiftUtcDay(day, -1), day, shiftUtcDay(day, 1)]
      : [];
    const possibleDuplicates = neighboringDays.flatMap((key) => byDay.get(key) ?? []);
    if (possibleDuplicates.some((row) => sameArchivedFixture(row, archiveRow))) {
      duplicateArchiveRowsIgnored += 1;
      continue;
    }
    rows.push(archiveRow);
    addToIndex(archiveRow);
    archiveRowsAdded += 1;
  }

  return { rows, archive_rows_added: archiveRowsAdded, duplicate_archive_rows_ignored: duplicateArchiveRowsIgnored };
}
