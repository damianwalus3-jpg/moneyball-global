import {
  calculatePoissonPicks,
  summarizeTeamForm,
  type HistoricalMatchRow,
  type PoissonModelOptions,
} from "./d1-prediction-engine";
import { GLOBAL_BETA_MAX_MATCHES_PER_TEAM } from "./d1-global-beta-analysis";
import { GLOBAL_G3_PRODUCTION_MARKET_WEIGHT } from "./d1-global-market-blend";
import {
  mergeEuropeanArchiveHistory,
  readD1GlobalArchiveHistoryByCompetition,
  type EuropeanArchiveHistoryTarget,
} from "./d1-european-archive-history";
import type { D1DatabaseBinding } from "./d1-auth";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";
import { isApprovedG3ManualClosingSourceUrl } from "./global-g3-archive-csv-import";

export const GLOBAL_OWNER_G3_MIN_HISTORY_FIXTURES = 60;
export const GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS = 30;
export const GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS = 730;
/**
 * The authenticated GLOBAL history import can exceed the old 240-row diagnostic cap.
 * Keep the owner-scoped extraction bounded while leaving enough headroom for
 * the complete 2024+ GLOBAL sample. The report still fails closed at this cap.
 */
export const GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT = 2500;

export const GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface GlobalOwnerMarketQuoteRow {
  match_id: string;
  kickoff_at: string;
  provider: string;
  bookmaker: string;
  mapped_selection: string;
  odds: number | string;
  phase: string;
  suspended: number | boolean | string;
  price_timestamp?: string | null;
  /** Exact provider fixture ID stored with the immutable quote row. */
  provider_fixture_id?: string | null;
  provider_polled_at?: string | null;
  captured_at?: string | null;
  raw_quote?: string | null;
  /** 1 when the quote was recovered through the exact owner-scoped ODDS match row. */
  matched_via_odds_match_metadata?: number | boolean | null;
  /** 1 when the quote was linked by an exact API-Football provider fixture ID. */
  matched_via_provider_fixture_id?: number | boolean | null;
}

export interface GlobalOwnerMarketQuoteTarget {
  id: string;
  external_id?: string | null;
  source?: string | null;
  kickoff_at?: string | null;
  country?: string | null;
  competition?: string | null;
  home_team?: string | null;
  away_team?: string | null;
  odds_match_ids?: string[];
}

export interface GlobalOwnerOddsMatchCandidateTarget {
  id: string;
  kickoff_at: string;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
}

export interface GlobalOwnerOddsMatchCandidateRow {
  target_match_id: string;
  target_kickoff_at: string;
  target_country: string;
  target_competition: string;
  target_home_team: string;
  target_away_team: string;
  odds_match_id: string;
  odds_match_source: string;
  odds_match_external_id: string;
  odds_country: string;
  odds_competition: string;
  odds_home_team: string;
  odds_away_team: string;
  odds_kickoff_at: string;
}

export interface GlobalOwnerOddsScopeMismatchSample {
  target_country: string;
  odds_country: string;
  target_competition: string;
  odds_competition: string;
  count: number;
}
export interface GlobalOwnerOddsTeamNameMismatchSample {
  target_home_team: string;
  odds_home_team: string;
  target_away_team: string;
  odds_away_team: string;
  target_country: string;
  odds_country: string;
  target_competition: string;
  odds_competition: string;
  home_team_match: boolean;
  away_team_match: boolean;
  home_shared_tokens: string[];
  away_shared_tokens: string[];
  count: number;
}

const GLOBAL_TEAM_NAME_GENERIC_TOKENS = new Set([
  "the", "team", "football", "club", "city", "united", "town", "athletic", "sporting",
]);

function sharedMeaningfulTeamTokens(left: unknown, right: unknown): string[] {
  const leftTokens = new Set(normalizeTeamName(left).split(/\s+/).filter(token =>
    token.length >= 3 && !GLOBAL_TEAM_NAME_GENERIC_TOKENS.has(token)
  ));
  const rightTokens = new Set(normalizeTeamName(right).split(/\s+/).filter(token =>
    token.length >= 3 && !GLOBAL_TEAM_NAME_GENERIC_TOKENS.has(token)
  ));
  return [...leftTokens].filter(token => rightTokens.has(token)).sort();
}

function normalizeGlobalOwnerOddsScopeLabel(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * The old ODDS D1 archive was written against the canonical scanned match ID.
 * GLOBAL history imports intentionally create a separate ID. Reconcile those
 * records only when owner, exact country/competition scope, ordered teams and
 * kickoff (within four hours) identify one unique ODDS match.
 */
export function buildGlobalOwnerOddsMatchCandidateQueries(
  ownerId: string,
  targets: GlobalOwnerOddsMatchCandidateTarget[],
): Array<{ sql: string; bindings: string[] }> {
  const safeOwner = String(ownerId ?? "").trim();
  const unique = new Map<string, GlobalOwnerOddsMatchCandidateTarget>();
  for (const target of targets) {
    const id = String(target.id ?? "").trim();
    const kickoff = String(target.kickoff_at ?? "").trim();
    const kickoffMs = Date.parse(kickoff);
    const country = String(target.country ?? "").trim();
    const competition = String(target.competition ?? "").trim();
    const homeTeam = String(target.home_team ?? "").trim();
    const awayTeam = String(target.away_team ?? "").trim();
    // Incomplete target metadata must not trigger a broad kickoff-only lookup.
    if (!id || !Number.isFinite(kickoffMs) || !country || !competition || !homeTeam || !awayTeam) continue;
    unique.set(id, {
      id,
      kickoff_at: new Date(kickoffMs).toISOString(),
      country,
      competition,
      home_team: homeTeam,
      away_team: awayTeam,
    });
  }
  const rows = [...unique.values()];
  if (!safeOwner || !rows.length) return [];

  const recentQuote = "datetime(COALESCE(NULLIF(TRIM(o.price_timestamp),''),NULLIF(TRIM(o.provider_polled_at),''),NULLIF(TRIM(o.captured_at),'')))";
  const verifiedManualClosing =
    "lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv') " +
    "AND json_extract(o.raw_quote,'$.import_method')='manual_user_csv' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>'' " +
    "AND (" +
    "lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://footiqo.com/database/leagues/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://www.footiqo.com/database/leagues/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://bet-done.com/en/knowledge/databases/football/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://www.bet-done.com/en/knowledge/databases/football/%')";
  // For source-declared closing rows the kickoff is only an internal grouping
  // sentinel proving all 1/X/2 selections belong to the same fixture. The raw
  // price_timestamp remains NULL and is never represented as a captured quote.
  const quoteTimestamp = "CASE WHEN (" + verifiedManualClosing + ") THEN datetime(t.target_kickoff_at) ELSE " + recentQuote + " END";
  const verifiedOddsPapiClosing =
    "lower(trim(o.provider))='oddspapi-historical' " +
    "AND json_extract(o.raw_quote,'$.import_method')='oddspapi_historical_api' " +
    "AND json_extract(o.raw_quote,'$.source_endpoint')='GET /v4/historical-odds' " +
    "AND json_extract(o.raw_quote,'$.source_url')='https://oddspapi.io/en/docs/get-historical-odds' " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_status')='finished' " +
    "AND json_extract(o.raw_quote,'$.odds_stage')='closing' " +
    "AND json_extract(o.raw_quote,'$.source_cutoff')='scheduled_kickoff' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_result_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_match_id')=o.match_id " +
    "AND json_extract(o.raw_quote,'$.fixtureId')=o.provider_fixture_id " +
    "AND julianday(json_extract(o.raw_quote,'$.target_kickoff_at'))=julianday(m.kickoff_at) " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_status_id')=2 " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_start_time') IS NOT NULL " +
    "AND ABS(julianday(json_extract(o.raw_quote,'$.provider_fixture_start_time'))-julianday(m.kickoff_at))<=4.0/24.0 " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.target_result_source'),''))<>'' " +
    "AND json_type(o.raw_quote,'$.target_home_score')='integer' " +
    "AND json_type(o.raw_quote,'$.target_away_score')='integer' " +
    "AND julianday(json_extract(o.raw_quote,'$.price_timestamp'))=julianday(o.price_timestamp) " +
    "AND datetime(json_extract(o.raw_quote,'$.price_timestamp'))<datetime(m.kickoff_at) " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>''";
  const verifiedOddsRelayClosing =
    "lower(trim(o.provider))='oddsrelay-historical' " +
    "AND json_extract(o.raw_quote,'$.import_method')='oddsrelay_historical_closing_api' " +
    "AND json_extract(o.raw_quote,'$.source_endpoint')='GET /v2/historical/closing' " +
    "AND json_extract(o.raw_quote,'$.source_url')='https://oddsrelay.io/docs/guides/historical-odds' " +
    "AND json_extract(o.raw_quote,'$.odds_stage')='closing' " +
    "AND json_extract(o.raw_quote,'$.source_cutoff')='scheduled_kickoff' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_result_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_match_id')=o.match_id " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_region'),''))<>'' " +
    "AND lower(trim(json_extract(o.raw_quote,'$.provider_region'))) NOT IN ('uk','gr') " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_event_id'),''))<>'' " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_sport_key'),'')) LIKE 'soccer%' " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))=julianday(o.price_timestamp) " +
    "AND julianday(json_extract(o.raw_quote,'$.target_kickoff_at'))=julianday(m.kickoff_at) " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))<julianday(json_extract(o.raw_quote,'$.provider_commence_time')) " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))<julianday(m.kickoff_at) " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>''";

  const queries: Array<{ sql: string; bindings: string[] }> = [];
  for (let offset = 0; offset < rows.length; offset += 40) {
    const chunk = rows.slice(offset, offset + 40).map(target => {
      const kickoffMs = Date.parse(target.kickoff_at);
      return {
        ...target,
        kickoff_from: new Date(kickoffMs - 4 * 60 * 60 * 1000).toISOString(),
        kickoff_to: new Date(kickoffMs + 4 * 60 * 60 * 1000).toISOString(),
      };
    });
    queries.push({
      sql:
        "WITH target_matches AS (" +
        "SELECT json_extract(value,'$.id') AS target_match_id," +
        "json_extract(value,'$.kickoff_at') AS target_kickoff_at," +
        "json_extract(value,'$.country') AS target_country," +
        "json_extract(value,'$.competition') AS target_competition," +
        "json_extract(value,'$.home_team') AS target_home_team," +
        "json_extract(value,'$.away_team') AS target_away_team," +
        "json_extract(value,'$.kickoff_from') AS target_kickoff_from," +
        "json_extract(value,'$.kickoff_to') AS target_kickoff_to " +
        "FROM json_each(?)" +
        ") " +
        "SELECT t.target_match_id,t.target_kickoff_at,t.target_country,t.target_competition," +
        "t.target_home_team,t.target_away_team," +
        "m.id AS odds_match_id,m.source AS odds_match_source,m.external_id AS odds_match_external_id," +
        "m.country AS odds_country,m.competition AS odds_competition," +
        "m.home_team AS odds_home_team,m.away_team AS odds_away_team,m.kickoff_at AS odds_kickoff_at " +
        "FROM target_matches t " +
        "CROSS JOIN matches m INDEXED BY matches_owner_kickoff_idx " +
        "WHERE m.owner_id=? AND m.kickoff_at>=t.target_kickoff_from AND m.kickoff_at<=t.target_kickoff_to " +
        "AND m.id IS NOT t.target_match_id " +
        "AND lower(trim(COALESCE(m.source,''))) NOT IN ('api-football-global-history','api-football-history') " +
        "AND trim(COALESCE(m.country,''))<>'' AND trim(COALESCE(m.competition,''))<>'' " +
        "AND trim(COALESCE(m.home_team,''))<>'' AND trim(COALESCE(m.away_team,''))<>'' " +
        "AND EXISTS (SELECT 1 FROM (" +
        "SELECT LOWER(TRIM(o.provider)) AS provider_key,LOWER(TRIM(o.bookmaker)) AS bookmaker_key," +
        "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='1' THEN " + quoteTimestamp + " END) AS timestamp_1," +
        "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='X' THEN " + quoteTimestamp + " END) AS timestamp_x," +
        "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='2' THEN " + quoteTimestamp + " END) AS timestamp_2 " +
        "FROM provider_odds o INDEXED BY provider_odds_owner_match_capture_idx " +
        "WHERE o.owner_id=m.owner_id AND o.match_id=m.id " +
        "AND o.mapped_market='1X2' AND LOWER(TRIM(o.phase))='prematch' AND o.suspended=0 AND o.odds>1 AND o.odds<=1000 " +
        "AND UPPER(TRIM(o.mapped_selection)) IN ('1','X','2') " +
        "AND TRIM(COALESCE(o.bookmaker,''))<>'' AND LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null') " +
        "AND TRIM(COALESCE(o.provider,''))<>'' " +
        "AND LOWER(o.provider) NOT LIKE '%tipsaudit%' AND LOWER(o.provider) NOT LIKE '%fair%market%' " +
        "AND LOWER(o.provider) NOT LIKE '%strikerapi%' " +
        "AND lower(trim(o.provider))<>'5dollarfootballapi' " +
        "AND ((((" + verifiedOddsPapiClosing + ") OR (" + verifiedOddsRelayClosing + ")) AND " + recentQuote + "<datetime(t.target_kickoff_at)) " +
        "OR (" + verifiedManualClosing + ") " +
        "OR (" + recentQuote + ">=datetime(t.target_kickoff_at,'-14 days') " +
        "AND " + recentQuote + "<=datetime(t.target_kickoff_at))) " +
        "GROUP BY LOWER(TRIM(o.provider)),LOWER(TRIM(o.bookmaker)) " +
        "HAVING COUNT(DISTINCT UPPER(TRIM(o.mapped_selection)))=3" +
        ") quote_triplet " +
        "WHERE timestamp_1 IS NOT NULL AND timestamp_x IS NOT NULL AND timestamp_2 IS NOT NULL " +
        "AND julianday(MAX(timestamp_1,timestamp_x,timestamp_2))-julianday(MIN(timestamp_1,timestamp_x,timestamp_2))<=1.0/24.0) " +
        "LIMIT 4001",
      bindings: [JSON.stringify(chunk), safeOwner],
    });
  }
  return queries;
}

export interface GlobalOwnerOddsMatchCandidateReadResult {
  rows: GlobalOwnerOddsMatchCandidateRow[];
  truncated_batches: number;
}

/** Read the bounded owner-scoped ODDS match candidates using the kickoff index. */
export async function readGlobalOwnerOddsMatchCandidates(
  db: D1DatabaseBinding,
  queries: Array<{ sql: string; bindings: string[] }>,
): Promise<GlobalOwnerOddsMatchCandidateReadResult> {
  const output: GlobalOwnerOddsMatchCandidateRow[] = [];
  let truncatedBatches = 0;
  const statements = queries.map(query => db.prepare(query.sql).bind(...query.bindings));
  for (let offset = 0; offset < statements.length; offset += 20) {
    const batch = statements.slice(offset, offset + 20);
    const results = await db.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("GLOBAL_G3_ODDS_MATCH_CANDIDATE_BATCH_FAILED");
    }
    for (const result of results) {
      const rows = (result.results ?? []) as unknown as GlobalOwnerOddsMatchCandidateRow[];
      if (rows.length >= 4001) truncatedBatches += 1;
      output.push(...rows);
    }
  }
  return { rows: output, truncated_batches: truncatedBatches };
}

export interface GlobalOwnerOddsMatchLinkResult {
  oddsMatchIdsByTarget: Map<string, string[]>;
  candidate_rows_read: number;
  target_matches_linked: number;
  ambiguous_targets: number;
  rejected_scope_candidates: number;
  rejected_country_candidates: number;
  rejected_competition_candidates: number;
  rejected_both_scope_candidates: number;
  scope_mismatch_samples: GlobalOwnerOddsScopeMismatchSample[];
  team_name_mismatch_samples: GlobalOwnerOddsTeamNameMismatchSample[];
  rejected_home_team_candidates: number;
  rejected_away_team_candidates: number;
  home_team_match_candidates: number;
  away_team_match_candidates: number;
  both_team_name_match_candidates: number;
  rejected_kickoff_candidates: number;
  candidate_rows_truncated: boolean;
}

/**
 * Resolve candidates with the same conservative scope/team/time matching used
 * by the D1 cross-provider fixture importer. A target with zero or multiple
 * canonical ODDS matches is not linked. A canonical ODDS match cannot be
 * reused for two different history targets.
 */
export function resolveGlobalOwnerOddsMatchLinks(
  targets: GlobalOwnerOddsMatchCandidateTarget[],
  candidates: GlobalOwnerOddsMatchCandidateRow[],
  candidateRowsTruncated = false,
): GlobalOwnerOddsMatchLinkResult {
  const targetById = new Map(targets.map(target => [String(target.id), target]));
  const byTarget = new Map<string, Set<string>>();
  const ambiguous = new Set<string>();
  let rejectedScope = 0;
  let rejectedCountry = 0;
  let rejectedCompetition = 0;
  let rejectedBothScope = 0;
  const scopeMismatchCounts = new Map<string, GlobalOwnerOddsScopeMismatchSample>();
  const teamNameMismatchCounts = new Map<string, GlobalOwnerOddsTeamNameMismatchSample>();
  let rejectedHome = 0;
  let rejectedAway = 0;
  let homeTeamMatchCandidates = 0;
  let awayTeamMatchCandidates = 0;
  let bothTeamNameMatchCandidates = 0;
  let rejectedKickoff = 0;
  // The SQL reads one row beyond its hard cap. If the cap was reached, do not
  // resolve any partial candidate set because a second match may be hidden.
  if (candidateRowsTruncated) {
    return {
      oddsMatchIdsByTarget: new Map(),
      candidate_rows_read: candidates.length,
      target_matches_linked: 0,
      ambiguous_targets: 0,
      rejected_scope_candidates: 0,
      rejected_country_candidates: 0,
      rejected_competition_candidates: 0,
      rejected_both_scope_candidates: 0,
      scope_mismatch_samples: [],
      team_name_mismatch_samples: [],
      rejected_home_team_candidates: 0,
      rejected_away_team_candidates: 0,
      home_team_match_candidates: 0,
      away_team_match_candidates: 0,
      both_team_name_match_candidates: 0,
      rejected_kickoff_candidates: 0,
      candidate_rows_truncated: true,
    };
  }

  for (const candidate of candidates) {
    const targetId = String(candidate.target_match_id ?? "").trim();
    const target = targetById.get(targetId);
    const oddsMatchId = String(candidate.odds_match_id ?? "").trim();
    if (!target || !oddsMatchId) continue;
    // Candidate rows share only an owner and a broad kickoff window. First
    // prove ordered home/away teams and precise kickoff; only then compare
    // country/competition. Otherwise unrelated matches at the same hour are
    // misleadingly counted as scope mismatches.
    const homeTeamMatches = teamNamesMatch(target.home_team, candidate.odds_home_team);
    const awayTeamMatches = teamNamesMatch(target.away_team, candidate.odds_away_team);
    if (homeTeamMatches) homeTeamMatchCandidates += 1;
    else rejectedHome += 1;
    if (awayTeamMatches) awayTeamMatchCandidates += 1;
    else rejectedAway += 1;
    if (homeTeamMatches && awayTeamMatches) bothTeamNameMatchCandidates += 1;
    if (!homeTeamMatches || !awayTeamMatches) {
      const sample: GlobalOwnerOddsTeamNameMismatchSample = {
        target_home_team: String(target.home_team ?? "").trim(),
        odds_home_team: String(candidate.odds_home_team ?? "").trim(),
        target_away_team: String(target.away_team ?? "").trim(),
        odds_away_team: String(candidate.odds_away_team ?? "").trim(),
        target_country: String(target.country ?? "").trim(),
        odds_country: String(candidate.odds_country ?? "").trim(),
        target_competition: String(target.competition ?? "").trim(),
        odds_competition: String(candidate.odds_competition ?? "").trim(),
        home_team_match: homeTeamMatches,
        away_team_match: awayTeamMatches,
        home_shared_tokens: sharedMeaningfulTeamTokens(target.home_team, candidate.odds_home_team),
        away_shared_tokens: sharedMeaningfulTeamTokens(target.away_team, candidate.odds_away_team),
        count: 0,
      };
      const sampleKey = JSON.stringify([
        sample.target_home_team,
        sample.odds_home_team,
        sample.target_away_team,
        sample.odds_away_team,
        sample.target_country,
        sample.odds_country,
        sample.target_competition,
        sample.odds_competition,
      ]);
      const existing = teamNameMismatchCounts.get(sampleKey);
      if (existing) existing.count += 1;
      else teamNameMismatchCounts.set(sampleKey, { ...sample, count: 1 });
      continue;
    }
    const targetKickoff = Date.parse(target.kickoff_at);
    const oddsKickoff = Date.parse(candidate.odds_kickoff_at);
    if (!Number.isFinite(targetKickoff) || !Number.isFinite(oddsKickoff) ||
        Math.abs(targetKickoff - oddsKickoff) > 4 * 60 * 60 * 1000) {
      rejectedKickoff += 1;
      continue;
    }

    const targetCountryKey = normalizeGlobalOwnerOddsScopeLabel(target.country);
    const oddsCountryKey = normalizeGlobalOwnerOddsScopeLabel(candidate.odds_country);
    const targetCompetitionKey = normalizeGlobalOwnerOddsScopeLabel(target.competition);
    const oddsCompetitionKey = normalizeGlobalOwnerOddsScopeLabel(candidate.odds_competition);
    const countryMatches = Boolean(targetCountryKey && oddsCountryKey && targetCountryKey === oddsCountryKey);
    const competitionMatches = Boolean(targetCompetitionKey && oddsCompetitionKey && targetCompetitionKey === oddsCompetitionKey);
    if (!countryMatches || !competitionMatches) {
      rejectedScope += 1;
      if (!countryMatches && !competitionMatches) rejectedBothScope += 1;
      else if (!countryMatches) rejectedCountry += 1;
      else rejectedCompetition += 1;
      const sample: GlobalOwnerOddsScopeMismatchSample = {
        target_country: String(target.country ?? "").trim(),
        odds_country: String(candidate.odds_country ?? "").trim(),
        target_competition: String(target.competition ?? "").trim(),
        odds_competition: String(candidate.odds_competition ?? "").trim(),
        count: 0,
      };
      const sampleKey = JSON.stringify([
        sample.target_country,
        sample.odds_country,
        sample.target_competition,
        sample.odds_competition,
      ]);
      const existing = scopeMismatchCounts.get(sampleKey);
      if (existing) existing.count += 1;
      else scopeMismatchCounts.set(sampleKey, { ...sample, count: 1 });
      continue;
    }
    const ids = byTarget.get(targetId) ?? new Set<string>();
    ids.add(oddsMatchId);
    byTarget.set(targetId, ids);
  }

  const links = new Map<string, string[]>();
  for (const [targetId, ids] of byTarget) {
    if (ids.size === 1) links.set(targetId, [...ids]);
    else if (ids.size > 1) ambiguous.add(targetId);
  }

  const targetsByOddsMatch = new Map<string, string[]>();
  for (const [targetId, ids] of links) {
    for (const oddsMatchId of ids) {
      const matchedTargets = targetsByOddsMatch.get(oddsMatchId) ?? [];
      matchedTargets.push(targetId);
      targetsByOddsMatch.set(oddsMatchId, matchedTargets);
    }
  }
  for (const [oddsMatchId, matchedTargets] of targetsByOddsMatch) {
    if (matchedTargets.length <= 1) continue;
    for (const targetId of matchedTargets) {
      links.delete(targetId);
      ambiguous.add(targetId);
    }
  }

  return {
    oddsMatchIdsByTarget: links,
    candidate_rows_read: candidates.length,
    target_matches_linked: links.size,
    ambiguous_targets: ambiguous.size,
    rejected_scope_candidates: rejectedScope,
    rejected_country_candidates: rejectedCountry,
    rejected_competition_candidates: rejectedCompetition,
    rejected_both_scope_candidates: rejectedBothScope,
    scope_mismatch_samples: [...scopeMismatchCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    team_name_mismatch_samples: [...teamNameMismatchCounts.values()]
      .sort((a, b) =>
        (Number(b.home_team_match) + Number(b.away_team_match)) -
          (Number(a.home_team_match) + Number(a.away_team_match)) ||
        (b.home_shared_tokens.length + b.away_shared_tokens.length) -
          (a.home_shared_tokens.length + a.away_shared_tokens.length) ||
        b.count - a.count
      )
      .slice(0, 12),
    rejected_home_team_candidates: rejectedHome,
    rejected_away_team_candidates: rejectedAway,
    home_team_match_candidates: homeTeamMatchCandidates,
    away_team_match_candidates: awayTeamMatchCandidates,
    both_team_name_match_candidates: bothTeamNameMatchCandidates,
    rejected_kickoff_candidates: rejectedKickoff,
    candidate_rows_truncated: false,
  };
}

export interface GlobalOwnerOddsArchiveMatchRow {
  odds_match_id: string;
  odds_match_source: string;
  odds_match_external_id: string;
  odds_country: string;
  odds_competition: string;
  odds_home_team: string;
  odds_away_team: string;
  odds_kickoff_at: string;
}

export interface GlobalOwnerOddsArchiveReadResult {
  rows: GlobalOwnerOddsArchiveMatchRow[];
  truncated: boolean;
}

/**
 * Read the owner-scoped ODDS match universe across the complete date span of
 * all G3 targets (plus the resolver's four-hour tolerance). Do not narrow the
 * search separately around each target: first compare ordered teams across
 * the whole relevant historical span, then verify country, competition and the
 * exact per-target kickoff tolerance in the resolver.
 */
export function buildGlobalOwnerOddsArchiveMatchQueries(
  ownerId: string,
  targets: Array<Pick<GlobalOwnerOddsMatchCandidateTarget, "kickoff_at">>,
): Array<{ sql: string; bindings: string[] }> {
  const safeOwner = String(ownerId ?? "").trim();
  const targetKickoffs = targets
    .map(target => Date.parse(String(target.kickoff_at ?? "")))
    .filter(Number.isFinite);
  if (!safeOwner || !targetKickoffs.length) return [];
  // A candidate can only link if its kickoff is within four hours of at least
  // one G3 target. Search that entire continuous target-history date span first
  // (team-first), then keep the exact per-target ±4h check in the resolver.
  // This is equivalent for final links but avoids scanning unrelated years and
  // future fixtures in the owner's ODDS archive.
  const archiveFrom = new Date(Math.min(...targetKickoffs) - 4 * 60 * 60 * 1000).toISOString();
  const archiveTo = new Date(Math.max(...targetKickoffs) + 4 * 60 * 60 * 1000).toISOString();
  const recentQuote = "datetime(COALESCE(NULLIF(TRIM(o.price_timestamp),''),NULLIF(TRIM(o.provider_polled_at),''),NULLIF(TRIM(o.captured_at),'')))";
  const verifiedManualClosing =
    "lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv') " +
    "AND json_extract(o.raw_quote,'$.import_method')='manual_user_csv' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>'' " +
    "AND (" +
    "lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://footiqo.com/database/leagues/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://www.footiqo.com/database/leagues/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://bet-done.com/en/knowledge/databases/football/%' " +
    "OR lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://www.bet-done.com/en/knowledge/databases/football/%')";
  // For source-declared closing rows the kickoff is only an internal grouping
  // sentinel proving all 1/X/2 selections belong to the same fixture. The raw
  // price_timestamp remains NULL and is never represented as a captured quote.
  const quoteTimestamp = "CASE WHEN (" + verifiedManualClosing + ") THEN datetime(m.kickoff_at) ELSE " + recentQuote + " END";
  const verifiedOddsPapiClosing =
    "lower(trim(o.provider))='oddspapi-historical' " +
    "AND json_extract(o.raw_quote,'$.import_method')='oddspapi_historical_api' " +
    "AND json_extract(o.raw_quote,'$.source_endpoint')='GET /v4/historical-odds' " +
    "AND json_extract(o.raw_quote,'$.source_url')='https://oddspapi.io/en/docs/get-historical-odds' " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_status')='finished' " +
    "AND json_extract(o.raw_quote,'$.odds_stage')='closing' " +
    "AND json_extract(o.raw_quote,'$.source_cutoff')='scheduled_kickoff' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_result_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_match_id')=o.match_id " +
    "AND json_extract(o.raw_quote,'$.fixtureId')=o.provider_fixture_id " +
    "AND julianday(json_extract(o.raw_quote,'$.target_kickoff_at'))=julianday(m.kickoff_at) " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_status_id')=2 " +
    "AND json_extract(o.raw_quote,'$.provider_fixture_start_time') IS NOT NULL " +
    "AND ABS(julianday(json_extract(o.raw_quote,'$.provider_fixture_start_time'))-julianday(m.kickoff_at))<=4.0/24.0 " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.target_result_source'),''))<>'' " +
    "AND json_type(o.raw_quote,'$.target_home_score')='integer' " +
    "AND json_type(o.raw_quote,'$.target_away_score')='integer' " +
    "AND julianday(json_extract(o.raw_quote,'$.price_timestamp'))=julianday(o.price_timestamp) " +
    "AND datetime(json_extract(o.raw_quote,'$.price_timestamp'))<datetime(m.kickoff_at) " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>''";
  const verifiedOddsRelayClosing =
    "lower(trim(o.provider))='oddsrelay-historical' " +
    "AND json_extract(o.raw_quote,'$.import_method')='oddsrelay_historical_closing_api' " +
    "AND json_extract(o.raw_quote,'$.source_endpoint')='GET /v2/historical/closing' " +
    "AND json_extract(o.raw_quote,'$.source_url')='https://oddsrelay.io/docs/guides/historical-odds' " +
    "AND json_extract(o.raw_quote,'$.odds_stage')='closing' " +
    "AND json_extract(o.raw_quote,'$.source_cutoff')='scheduled_kickoff' " +
    "AND json_extract(o.raw_quote,'$.price_time_kind')='closing_before_kickoff' " +
    "AND json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_result_verified')=1 " +
    "AND json_extract(o.raw_quote,'$.target_match_id')=o.match_id " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_region'),''))<>'' " +
    "AND lower(trim(json_extract(o.raw_quote,'$.provider_region'))) NOT IN ('uk','gr') " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_event_id'),''))<>'' " +
    "AND trim(coalesce(json_extract(o.raw_quote,'$.provider_sport_key'),'')) LIKE 'soccer%' " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))=julianday(o.price_timestamp) " +
    "AND julianday(json_extract(o.raw_quote,'$.target_kickoff_at'))=julianday(m.kickoff_at) " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))<julianday(json_extract(o.raw_quote,'$.provider_commence_time')) " +
    "AND julianday(json_extract(o.raw_quote,'$.close_at'))<julianday(m.kickoff_at) " +
    "AND TRIM(COALESCE(json_extract(o.raw_quote,'$.closing_batch_id'),''))<>''";

  return [{
    sql:
      "SELECT m.id AS odds_match_id,m.source AS odds_match_source,m.external_id AS odds_match_external_id," +
      "m.country AS odds_country,m.competition AS odds_competition," +
      "m.home_team AS odds_home_team,m.away_team AS odds_away_team,m.kickoff_at AS odds_kickoff_at " +
      "FROM matches m INDEXED BY matches_owner_kickoff_idx " +
      "WHERE m.owner_id=? AND m.kickoff_at>=? AND m.kickoff_at<=? " +
      "AND lower(trim(COALESCE(m.source,''))) NOT IN ('api-football-global-history','api-football-history') " +
      "AND trim(COALESCE(m.country,''))<>'' AND trim(COALESCE(m.competition,''))<>'' " +
      "AND trim(COALESCE(m.home_team,''))<>'' AND trim(COALESCE(m.away_team,''))<>'' " +
      "AND EXISTS (SELECT 1 FROM (" +
      "SELECT LOWER(TRIM(o.provider)) AS provider_key,LOWER(TRIM(o.bookmaker)) AS bookmaker_key," +
      "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='1' THEN " + quoteTimestamp + " END) AS timestamp_1," +
      "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='X' THEN " + quoteTimestamp + " END) AS timestamp_x," +
      "MAX(CASE WHEN UPPER(TRIM(o.mapped_selection))='2' THEN " + quoteTimestamp + " END) AS timestamp_2 " +
      "FROM provider_odds o INDEXED BY provider_odds_owner_match_capture_idx " +
      "WHERE o.owner_id=m.owner_id AND o.match_id=m.id " +
      "AND o.mapped_market='1X2' AND LOWER(TRIM(o.phase))='prematch' AND o.suspended=0 AND o.odds>1 AND o.odds<=1000 " +
      "AND UPPER(TRIM(o.mapped_selection)) IN ('1','X','2') " +
      "AND TRIM(COALESCE(o.bookmaker,''))<>'' AND LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null') " +
      "AND TRIM(COALESCE(o.provider,''))<>'' " +
      "AND LOWER(o.provider) NOT LIKE '%tipsaudit%' AND LOWER(o.provider) NOT LIKE '%fair%market%' " +
      "AND LOWER(o.provider) NOT LIKE '%strikerapi%' " +
      "AND lower(trim(o.provider))<>'5dollarfootballapi' " +
      "AND ((((" + verifiedOddsPapiClosing + ") OR (" + verifiedOddsRelayClosing + ")) AND " + recentQuote + "<datetime(m.kickoff_at)) " +
      "OR (" + verifiedManualClosing + ") " +
      "OR (" + recentQuote + ">=datetime(m.kickoff_at,'-14 days') " +
      "AND " + recentQuote + "<=datetime(m.kickoff_at))) " +
      "GROUP BY LOWER(TRIM(o.provider)),LOWER(TRIM(o.bookmaker)) " +
      "HAVING COUNT(DISTINCT UPPER(TRIM(o.mapped_selection)))=3" +
      ") quote_triplet " +
      "WHERE timestamp_1 IS NOT NULL AND timestamp_x IS NOT NULL AND timestamp_2 IS NOT NULL " +
      "AND julianday(MAX(timestamp_1,timestamp_x,timestamp_2))-julianday(MIN(timestamp_1,timestamp_x,timestamp_2))<=1.0/24.0) " +
      "ORDER BY m.kickoff_at ASC,m.id ASC LIMIT 20001",
    bindings: [safeOwner, archiveFrom, archiveTo],
  }];
}

/** Execute the bounded target-span archive read once, with a sentinel row to fail closed. */
export async function readGlobalOwnerOddsArchiveMatches(
  db: D1DatabaseBinding,
  queries: Array<{ sql: string; bindings: string[] }>,
): Promise<GlobalOwnerOddsArchiveReadResult> {
  const output: GlobalOwnerOddsArchiveMatchRow[] = [];
  if (!queries.length) return { rows: output, truncated: false };
  const statements = queries.map(query => db.prepare(query.sql).bind(...query.bindings));
  for (let offset = 0; offset < statements.length; offset += 20) {
    const batch = statements.slice(offset, offset + 20);
    const results = await db.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("GLOBAL_G3_ODDS_ARCHIVE_MATCH_READ_FAILED");
    }
    for (const result of results) {
      output.push(...((result.results ?? []) as unknown as GlobalOwnerOddsArchiveMatchRow[]));
    }
  }
  return { rows: output, truncated: output.length >= 20001 };
}

export interface GlobalOwnerOddsKickoffMismatchSample {
  target_home_team: string;
  target_away_team: string;
  odds_home_team: string;
  odds_away_team: string;
  target_country: string;
  odds_country: string;
  target_competition: string;
  odds_competition: string;
  kickoff_delta_hours: number;
  odds_kickoff_at: string;
  count: number;
}

export interface GlobalOwnerOddsArchiveLinkResult {
  oddsMatchIdsByTarget: Map<string, string[]>;
  archive_match_rows_read: number;
  team_pair_candidates: number;
  scope_match_candidates: number;
  scope_mismatch_candidates: number;
  country_mismatch_candidates: number;
  competition_mismatch_candidates: number;
  kickoff_mismatch_candidates: number;
  target_matches_linked: number;
  ambiguous_targets: number;
  team_name_mismatch_samples: GlobalOwnerOddsTeamNameMismatchSample[];
  scope_mismatch_samples: GlobalOwnerOddsScopeMismatchSample[];
  kickoff_mismatch_samples: GlobalOwnerOddsKickoffMismatchSample[];
  archive_matches_truncated: boolean;
}

/**
 * Reconcile the entire owner-scoped odds archive by ordered home/away team
 * identity first. Only then validate country/competition and kickoff (±4h).
 * Each target must map to exactly one ODDS match and each ODDS match may be
 * used by only one target. No date-only or partial-team links are accepted.
 */
export function resolveGlobalOwnerOddsArchiveLinks(
  targets: GlobalOwnerOddsMatchCandidateTarget[],
  archiveMatches: GlobalOwnerOddsArchiveMatchRow[],
  archiveMatchesTruncated = false,
): GlobalOwnerOddsArchiveLinkResult {
  const targetRows = new Map<string, GlobalOwnerOddsMatchCandidateTarget>();
  for (const target of targets) {
    const id = String(target.id ?? "").trim();
    if (id) targetRows.set(id, target);
  }
  const byTarget = new Map<string, string[]>();
  const ambiguous = new Set<string>();
  const scopeSamples = new Map<string, GlobalOwnerOddsScopeMismatchSample>();
  const teamSamples = new Map<string, GlobalOwnerOddsTeamNameMismatchSample>();
  const kickoffSamples = new Map<string, GlobalOwnerOddsKickoffMismatchSample>();
  const teamMatchCache = new Map<string, boolean>();
  const sharedTokensCache = new Map<string, string[]>();
  const cachedTeamMatch = (left: unknown, right: unknown): boolean => {
    const key = JSON.stringify([String(left ?? ""), String(right ?? "")]);
    const cached = teamMatchCache.get(key);
    if (cached !== undefined) return cached;
    const matched = teamNamesMatch(left, right);
    teamMatchCache.set(key, matched);
    return matched;
  };
  const cachedSharedTokens = (left: unknown, right: unknown): string[] => {
    const key = JSON.stringify([String(left ?? ""), String(right ?? "")]);
    const cached = sharedTokensCache.get(key);
    if (cached) return cached;
    const tokens = sharedMeaningfulTeamTokens(left, right);
    sharedTokensCache.set(key, tokens);
    return tokens;
  };
  let teamPairCandidates = 0;
  let scopeMatchCandidates = 0;
  let scopeMismatchCandidates = 0;
  let countryMismatchCandidates = 0;
  let competitionMismatchCandidates = 0;
  let kickoffMismatchCandidates = 0;

  if (archiveMatchesTruncated) {
    return {
      oddsMatchIdsByTarget: new Map(),
      archive_match_rows_read: archiveMatches.length,
      team_pair_candidates: 0,
      scope_match_candidates: 0,
      scope_mismatch_candidates: 0,
      country_mismatch_candidates: 0,
      competition_mismatch_candidates: 0,
      kickoff_mismatch_candidates: 0,
      target_matches_linked: 0,
      ambiguous_targets: 0,
      team_name_mismatch_samples: [],
      scope_mismatch_samples: [],
      kickoff_mismatch_samples: [],
      archive_matches_truncated: true,
    };
  }

  for (const [targetId, target] of targetRows) {
    const targetKickoff = Date.parse(target.kickoff_at);
    if (!Number.isFinite(targetKickoff)) continue;
    const targetCountryKey = normalizeGlobalOwnerOddsScopeLabel(target.country);
    const targetCompetitionKey = normalizeGlobalOwnerOddsScopeLabel(target.competition);
    if (!targetCountryKey || !targetCompetitionKey) continue;

    const matchingIds = new Set<string>();
    for (const candidate of archiveMatches) {
      const homeTeamMatches = cachedTeamMatch(target.home_team, candidate.odds_home_team);
      const awayTeamMatches = cachedTeamMatch(target.away_team, candidate.odds_away_team);
      if (!homeTeamMatches || !awayTeamMatches) {
        const homeShared = cachedSharedTokens(target.home_team, candidate.odds_home_team);
        const awayShared = cachedSharedTokens(target.away_team, candidate.odds_away_team);
        if (homeTeamMatches || awayTeamMatches || homeShared.length || awayShared.length) {
          const sample: GlobalOwnerOddsTeamNameMismatchSample = {
            target_home_team: String(target.home_team ?? "").trim(),
            odds_home_team: String(candidate.odds_home_team ?? "").trim(),
            target_away_team: String(target.away_team ?? "").trim(),
            odds_away_team: String(candidate.odds_away_team ?? "").trim(),
            target_country: String(target.country ?? "").trim(),
            odds_country: String(candidate.odds_country ?? "").trim(),
            target_competition: String(target.competition ?? "").trim(),
            odds_competition: String(candidate.odds_competition ?? "").trim(),
            home_team_match: homeTeamMatches,
            away_team_match: awayTeamMatches,
            home_shared_tokens: homeShared,
            away_shared_tokens: awayShared,
            count: 0,
          };
          const key = JSON.stringify([
            sample.target_home_team,sample.odds_home_team,sample.target_away_team,sample.odds_away_team,
            sample.target_country,sample.odds_country,sample.target_competition,sample.odds_competition,
          ]);
          const existing = teamSamples.get(key);
          if (existing) existing.count += 1;
          else if (teamSamples.size < 500) teamSamples.set(key, { ...sample, count: 1 });
        }
        continue;
      }

      teamPairCandidates += 1;
      const oddsCountryKey = normalizeGlobalOwnerOddsScopeLabel(candidate.odds_country);
      const oddsCompetitionKey = normalizeGlobalOwnerOddsScopeLabel(candidate.odds_competition);
      const countryMatches = Boolean(oddsCountryKey && oddsCountryKey === targetCountryKey);
      const competitionMatches = Boolean(oddsCompetitionKey && oddsCompetitionKey === targetCompetitionKey);
      if (!countryMatches || !competitionMatches) {
        scopeMismatchCandidates += 1;
        if (!countryMatches) countryMismatchCandidates += 1;
        if (!competitionMatches) competitionMismatchCandidates += 1;
        const sample: GlobalOwnerOddsScopeMismatchSample = {
          target_country: String(target.country ?? "").trim(),
          odds_country: String(candidate.odds_country ?? "").trim(),
          target_competition: String(target.competition ?? "").trim(),
          odds_competition: String(candidate.odds_competition ?? "").trim(),
          count: 0,
        };
        const key = JSON.stringify([sample.target_country,sample.odds_country,sample.target_competition,sample.odds_competition]);
        const existing = scopeSamples.get(key);
        if (existing) existing.count += 1;
        else if (scopeSamples.size < 500) scopeSamples.set(key, { ...sample, count: 1 });
        continue;
      }

      scopeMatchCandidates += 1;
      const oddsKickoff = Date.parse(candidate.odds_kickoff_at);
      const deltaMs = Math.abs(targetKickoff - oddsKickoff);
      if (!Number.isFinite(oddsKickoff) || deltaMs > 4 * 60 * 60 * 1000) {
        kickoffMismatchCandidates += 1;
        if (Number.isFinite(deltaMs)) {
          const sample: GlobalOwnerOddsKickoffMismatchSample = {
            target_home_team: String(target.home_team ?? "").trim(),
            target_away_team: String(target.away_team ?? "").trim(),
            odds_home_team: String(candidate.odds_home_team ?? "").trim(),
            odds_away_team: String(candidate.odds_away_team ?? "").trim(),
            target_country: String(target.country ?? "").trim(),
            odds_country: String(candidate.odds_country ?? "").trim(),
            target_competition: String(target.competition ?? "").trim(),
            odds_competition: String(candidate.odds_competition ?? "").trim(),
            kickoff_delta_hours: Math.round(deltaMs / 3600000 * 100) / 100,
            odds_kickoff_at: String(candidate.odds_kickoff_at ?? ""),
            count: 0,
          };
          const key = JSON.stringify([targetId,candidate.odds_match_id]);
          const existing = kickoffSamples.get(key);
          if (existing) existing.count += 1;
          else if (kickoffSamples.size < 500) kickoffSamples.set(key, { ...sample, count: 1 });
        }
        continue;
      }
      matchingIds.add(String(candidate.odds_match_id));
    }
    if (matchingIds.size === 1) byTarget.set(targetId, [...matchingIds]);
    else if (matchingIds.size > 1) ambiguous.add(targetId);
  }

  const targetsByOddsMatch = new Map<string, string[]>();
  for (const [targetId, ids] of byTarget) {
    for (const oddsMatchId of ids) {
      const linkedTargets = targetsByOddsMatch.get(oddsMatchId) ?? [];
      linkedTargets.push(targetId);
      targetsByOddsMatch.set(oddsMatchId, linkedTargets);
    }
  }
  for (const linkedTargets of targetsByOddsMatch.values()) {
    if (linkedTargets.length <= 1) continue;
    for (const targetId of linkedTargets) {
      byTarget.delete(targetId);
      ambiguous.add(targetId);
    }
  }

  return {
    oddsMatchIdsByTarget: byTarget,
    archive_match_rows_read: archiveMatches.length,
    team_pair_candidates: teamPairCandidates,
    scope_match_candidates: scopeMatchCandidates,
    scope_mismatch_candidates: scopeMismatchCandidates,
    country_mismatch_candidates: countryMismatchCandidates,
    competition_mismatch_candidates: competitionMismatchCandidates,
    kickoff_mismatch_candidates: kickoffMismatchCandidates,
    target_matches_linked: byTarget.size,
    ambiguous_targets: ambiguous.size,
    team_name_mismatch_samples: [...teamSamples.values()].sort((a,b) =>
      (Number(b.home_team_match)+Number(b.away_team_match))-(Number(a.home_team_match)+Number(a.away_team_match)) ||
      (b.home_shared_tokens.length+b.away_shared_tokens.length)-(a.home_shared_tokens.length+a.away_shared_tokens.length) ||
      b.count-a.count
    ).slice(0,12),
    scope_mismatch_samples: [...scopeSamples.values()].sort((a,b)=>b.count-a.count).slice(0,12),
    kickoff_mismatch_samples: [...kickoffSamples.values()].sort((a,b)=>a.kickoff_delta_hours-b.kickoff_delta_hours).slice(0,12),
    archive_matches_truncated: false,
  };
}

export function buildGlobalOwnerMarketQuoteQueries(
  ownerId: string,
  targetsOrMatchIds: Array<string | GlobalOwnerMarketQuoteTarget>,
): Array<{ sql: string; bindings: string[] }> {
  const safeOwner = String(ownerId ?? "").trim();
  const unique = new Map<string, GlobalOwnerMarketQuoteTarget>();
  for (const value of targetsOrMatchIds) {
    const target = typeof value === "string" ? { id: value } : value;
    const id = String(target.id ?? "").trim();
    if (!id) continue;
    const oddsMatchIds = [...new Set((target.odds_match_ids ?? [])
      .map(value => String(value ?? "").trim())
      .filter(value => value && value !== id))];
    unique.set(id, {
      id,
      external_id: String(target.external_id ?? "").trim() || null,
      source: String(target.source ?? "").trim() || null,
      kickoff_at: String(target.kickoff_at ?? "").trim() || null,
      odds_match_ids: oddsMatchIds,
    });
  }
  const targets = [...unique.values()];
  if (!safeOwner || !targets.length) return [];
  const queries: Array<{ sql: string; bindings: string[] }> = [];
  for (let offset = 0; offset < targets.length; offset += 40) {
    const chunk = targets.slice(offset, offset + 40);
    queries.push({
      sql:
        "WITH target_matches AS (" +
        "SELECT json_extract(value,'$.id') AS target_match_id," +
        "json_extract(value,'$.external_id') AS target_external_id," +
        "json_extract(value,'$.source') AS target_source," +
        "json_extract(value,'$.kickoff_at') AS target_kickoff_at," +
        "json_extract(value,'$.odds_match_ids') AS target_odds_match_ids " +
        "FROM json_each(?)" +
        "), matched_quotes AS (" +
        "SELECT t.target_match_id AS match_id,t.target_kickoff_at AS kickoff_at," +
        "o.provider,o.bookmaker,o.mapped_selection,o.odds,o.phase,o.suspended," +
        "o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote,o.provider_fixture_id," +
        "0 AS matched_via_odds_match_metadata,0 AS matched_via_provider_fixture_id " +
        "FROM target_matches t CROSS JOIN provider_odds o INDEXED BY provider_odds_owner_match_capture_idx " +
        "INNER JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
        "WHERE o.owner_id=? AND o.match_id=t.target_match_id " +
        "AND o.mapped_market='1X2' AND o.phase='prematch' AND o.suspended=0 AND o.odds>1 " +
        "AND TRIM(COALESCE(o.bookmaker,''))<>'' AND LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null') " +
        "AND TRIM(COALESCE(o.provider,''))<>'' " +
        "AND LOWER(o.provider) NOT LIKE '%tipsaudit%' AND LOWER(o.provider) NOT LIKE '%fair%market%' " +
        "AND LOWER(o.provider) NOT LIKE '%strikerapi%' " +
        "UNION ALL " +
        "SELECT t.target_match_id AS match_id,t.target_kickoff_at AS kickoff_at," +
        "o.provider,o.bookmaker,o.mapped_selection,o.odds,o.phase,o.suspended," +
        "o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote,o.provider_fixture_id," +
        "1 AS matched_via_odds_match_metadata,0 AS matched_via_provider_fixture_id " +
        "FROM target_matches t " +
        "CROSS JOIN json_each(t.target_odds_match_ids) odds_match " +
        "CROSS JOIN provider_odds o INDEXED BY provider_odds_owner_match_capture_idx " +
        "WHERE o.owner_id=? AND o.match_id=odds_match.value " +
        "AND o.match_id IS NOT t.target_match_id " +
        "AND o.mapped_market='1X2' AND o.phase='prematch' AND o.suspended=0 AND o.odds>1 " +
        "AND TRIM(COALESCE(o.bookmaker,''))<>'' AND LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null') " +
        "AND TRIM(COALESCE(o.provider,''))<>'' " +
        "AND LOWER(o.provider) NOT LIKE '%tipsaudit%' AND LOWER(o.provider) NOT LIKE '%fair%market%' " +
        "AND LOWER(o.provider) NOT LIKE '%strikerapi%' " +
        "UNION ALL " +
        "SELECT t.target_match_id AS match_id,t.target_kickoff_at AS kickoff_at," +
        "o.provider,o.bookmaker,o.mapped_selection,o.odds,o.phase,o.suspended," +
        "o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote,o.provider_fixture_id," +
        "0 AS matched_via_odds_match_metadata,1 AS matched_via_provider_fixture_id " +
        "FROM target_matches t CROSS JOIN provider_odds o INDEXED BY provider_odds_owner_provider_fixture_idx " +
        "WHERE t.target_source='API-Football-Global-History' " +
        "AND o.owner_id=? AND o.provider='API-Football' " +
        "AND o.provider_fixture_id=t.target_external_id " +
        "AND o.match_id IS NOT t.target_match_id " +
        "AND o.mapped_market='1X2' AND o.phase='prematch' AND o.suspended=0 AND o.odds>1 " +
        "AND TRIM(COALESCE(o.bookmaker,''))<>'' AND LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null') " +
        "AND TRIM(COALESCE(o.provider,''))<>'' " +
        "AND LOWER(o.provider) NOT LIKE '%tipsaudit%' AND LOWER(o.provider) NOT LIKE '%fair%market%' " +
        "AND LOWER(o.provider) NOT LIKE '%strikerapi%' " +
        "UNION ALL " +
        "SELECT t.target_match_id AS match_id,t.target_kickoff_at AS kickoff_at," +
        "a.provider,a.bookmaker,a.mapped_selection,a.odds,a.phase,a.suspended," +
        "a.price_timestamp,a.provider_polled_at,a.captured_at,a.raw_quote,a.provider_fixture_id," +
        "0 AS matched_via_odds_match_metadata,0 AS matched_via_provider_fixture_id " +
        "FROM target_matches t " +
        "CROSS JOIN global_prematch_quote_snapshots_v2 a INDEXED BY global_prematch_quote_snapshots_v2_owner_match_idx " +
        "WHERE a.owner_id=? AND a.match_id=t.target_match_id " +
        "AND a.provider IN ('PropLine','API-Football') AND a.provider_fixture_id<>'' " +
        "AND a.snapshot_window='FINAL_6H_PREMATCH' " +
        "AND a.mapped_market='1X2' AND a.phase='prematch' AND a.suspended=0 AND a.odds>1 " +
        "AND json_valid(a.raw_quote)=1 AND json_extract(a.raw_quote,'$.fixture_scope')='global' " +
        "AND json_extract(a.raw_quote,'$.evidence_window')='last_6h_before_kickoff' " +
        "AND ((a.provider='PropLine' " +
        "AND json_extract(a.raw_quote,'$.source')='PropLine free soccer odds API' " +
        "AND julianday(json_extract(a.raw_quote,'$.source_timestamps.outcome.last_seen_at'))=julianday(a.price_timestamp)) " +
        "OR (a.provider='API-Football' " +
        "AND json_extract(a.raw_quote,'$.source')='API-Football Pro pre-match odds API' " +
        "AND json_extract(a.raw_quote,'$.timestamp_field')='update' " +
        "AND json_extract(a.raw_quote,'$.source_endpoint') LIKE 'GET /odds?date=%' " +
        "AND julianday(json_extract(a.raw_quote,'$.price_timestamp'))=julianday(a.price_timestamp))) " +
        "AND a.price_timestamp IS NOT NULL AND datetime(a.price_timestamp)<=datetime(t.target_kickoff_at) " +
        "AND datetime(a.price_timestamp)>=datetime(t.target_kickoff_at,'-6 hours') " +
        "AND datetime(a.provider_polled_at)<=datetime(t.target_kickoff_at) " +
        "AND datetime(a.captured_at)<=datetime(t.target_kickoff_at) " +
        "AND TRIM(COALESCE(a.bookmaker,''))<>'' AND TRIM(COALESCE(a.provider,''))<>''" +
        ") " +
        "SELECT * FROM matched_quotes " +
        "ORDER BY match_id,provider,bookmaker,COALESCE(price_timestamp,provider_polled_at,captured_at) DESC " +
        "LIMIT 4000",
      bindings: [JSON.stringify(chunk), safeOwner, safeOwner, safeOwner, safeOwner],
    });
  }
  return queries;
}

/**
 * Read the bounded owner quote query list through D1 batches instead of
 * issuing one network round-trip per 40 fixture IDs.
 */
export const GLOBAL_OWNER_MARKET_QUOTE_D1_BATCH_SIZE = 5;
export const GLOBAL_OWNER_MARKET_QUOTE_D1_BATCH_DELAY_MS = 200;

export async function readGlobalOwnerMarketQuoteRows(
  db: D1DatabaseBinding,
  queries: Array<{ sql: string; bindings: string[] }>,
): Promise<GlobalOwnerMarketQuoteRow[]> {
  const output: GlobalOwnerMarketQuoteRow[] = [];
  const statements = queries.map((query) => db.prepare(query.sql).bind(...query.bindings));
  for (let offset = 0; offset < statements.length; offset += GLOBAL_OWNER_MARKET_QUOTE_D1_BATCH_SIZE) {
    const batch = statements.slice(offset, offset + GLOBAL_OWNER_MARKET_QUOTE_D1_BATCH_SIZE);
    const results = await db.batch(batch);
    if (results.length !== batch.length || results.some((result) => result.success !== true)) {
      throw new Error("GLOBAL_G3_MARKET_QUOTE_BATCH_FAILED");
    }
    for (const result of results) {
      output.push(...((result.results ?? []) as unknown as GlobalOwnerMarketQuoteRow[]));
    }
    if (offset + batch.length < statements.length) {
      // G3 is read-only and can span thousands of historical targets. Pace
      // small ODDS batches to stay below D1's rolling resource window without
      // changing a single target, quote predicate or cutoff.
      await new Promise<void>((resolve) => setTimeout(resolve, GLOBAL_OWNER_MARKET_QUOTE_D1_BATCH_DELAY_MS));
    }
  }
  return output;
}

export interface GlobalOwnerMarketProbabilityResult {
  probabilitiesByFixture: Map<string, [number, number, number]>;
  complete_bookmaker_triplets: number;
  rejected_quote_rows: number;
  valid_quote_rows: number;
  valid_quote_rows_by_provider: Record<string, number>;
  complete_triplets_by_provider: Record<string, number>;
  complete_triplets_by_bookmaker: Record<string, number>;
  incomplete_groups_missing_1: number;
  incomplete_groups_missing_x: number;
  incomplete_groups_missing_2: number;
  triplets_rejected_timestamp_spread: number;
  triplets_accepted_as_verified_closing: number;
}

export function buildGlobalOwnerMarketProbabilities(
  rows: GlobalOwnerMarketQuoteRow[],
): GlobalOwnerMarketProbabilityResult {
  type Quote = {
    selection: "1" | "X" | "2";
    odds: number;
    timestamp: number | null;
    closingBatchId: string | null;
    timeKind: "timestamped" | "closing_before_kickoff";
  };
  const groups = new Map<string, Map<string, Quote>>();
  const validQuoteRowsByProvider = new Map<string, number>();
  let rejected = 0;
  let validQuoteRows = 0;
  for (const row of rows) {
    const matchId = String(row.match_id ?? "").trim();
    const provider = String(row.provider ?? "").trim().toLowerCase();
    const bookmaker = String(row.bookmaker ?? "").trim().toLowerCase();
    const selection = String(row.mapped_selection ?? "").trim().toUpperCase();
    const phase = String(row.phase ?? "").trim().toLowerCase();
    const suspended = row.suspended === true || row.suspended === 1 ||
      String(row.suspended ?? "").trim().toLowerCase() === "true";
    const odds = Number(row.odds);
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    let rawQuote: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(String(row.raw_quote ?? ""));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rawQuote = parsed as Record<string, unknown>;
      }
    } catch {
      rawQuote = {};
    }
    const declaredClosing = rawQuote["price_time_kind"] === "closing_before_kickoff" &&
      rawQuote["closing_before_kickoff_verified"] === true;
    const timestampRaw = String(row.price_timestamp || (!declaredClosing ? row.provider_polled_at || row.captured_at : "") || "").trim();
    const parsedTimestamp = timestampRaw ? Date.parse(timestampRaw) : Number.NaN;
    const timestamp = Number.isFinite(parsedTimestamp) ? parsedTimestamp : null;
    const closingBatchId = String(rawQuote["closing_batch_id"] ?? "").trim() || null;
    const sourceUrl = String(rawQuote["source_url"] ?? "").trim();
    const manualClosingVerified = rawQuote["import_method"] === "manual_user_csv" &&
      isApprovedG3ManualClosingSourceUrl(sourceUrl) &&
      rawQuote["price_time_kind"] === "closing_before_kickoff" &&
      rawQuote["closing_before_kickoff_verified"] === true;
    const oddsApiIoPublicClosingVerified = provider.toLowerCase() === "odds-api.io" &&
      rawQuote["import_method"] === "public_dataset_viewer" &&
      rawQuote["source_license"] === "CC-BY-4.0" &&
      rawQuote["source_dataset_version"] === "1.1.0" &&
      sourceUrl === "https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample" &&
      rawQuote["source_sport"] === "Football" &&
      rawQuote["source_market"] === "ML" &&
      rawQuote["source_competition"] === "England Premier League";
    const oddsPapiHistoricalClosingVerified = provider === "oddspapi-historical" &&
      rawQuote["import_method"] === "oddspapi_historical_api" &&
      rawQuote["source_endpoint"] === "GET /v4/historical-odds" &&
      sourceUrl === "https://oddspapi.io/en/docs/get-historical-odds" &&
      rawQuote["provider_fixture_status"] === "finished" &&
      rawQuote["odds_stage"] === "closing" &&
      rawQuote["price_time_kind"] === "closing_before_kickoff" &&
      rawQuote["closing_before_kickoff_verified"] === true &&
      rawQuote["source_cutoff"] === "scheduled_kickoff" &&
      rawQuote["target_result_verified"] === true &&
      rawQuote["target_match_id"] === matchId &&
      String(rawQuote["fixtureId"] ?? "").trim().length > 0 &&
      String(row.provider_fixture_id ?? "").trim() === String(rawQuote["fixtureId"] ?? "").trim() &&
      String(rawQuote["target_result_source"] ?? "").trim().length > 0 &&
      Number.isInteger(Number(rawQuote["target_home_score"])) && Number(rawQuote["target_home_score"]) >= 0 &&
      Number.isInteger(Number(rawQuote["target_away_score"])) && Number(rawQuote["target_away_score"]) >= 0 &&
      Number.isFinite(kickoff) &&
      Date.parse(String(rawQuote["target_kickoff_at"] ?? "")) === kickoff &&
      Number(rawQuote["provider_fixture_status_id"]) === 2 &&
      Number.isFinite(Date.parse(String(rawQuote["provider_fixture_start_time"] ?? ""))) &&
      Math.abs(Date.parse(String(rawQuote["provider_fixture_start_time"])) - kickoff) <= 4 * 60 * 60 * 1000 &&
      timestamp != null && timestamp < kickoff &&
      Date.parse(String(rawQuote["price_timestamp"] ?? "")) === timestamp;
    const oddsRelayHistoricalClosingVerified = provider === "oddsrelay-historical" &&
      rawQuote["import_method"] === "oddsrelay_historical_closing_api" &&
      rawQuote["source_endpoint"] === "GET /v2/historical/closing" &&
      sourceUrl === "https://oddsrelay.io/docs/guides/historical-odds" &&
      rawQuote["odds_stage"] === "closing" &&
      rawQuote["source_cutoff"] === "scheduled_kickoff" &&
      rawQuote["price_time_kind"] === "closing_before_kickoff" &&
      rawQuote["closing_before_kickoff_verified"] === true &&
      rawQuote["target_result_verified"] === true &&
      rawQuote["target_match_id"] === matchId &&
      !["uk", "gr"].includes(String(rawQuote["provider_region"] ?? "").trim().toLowerCase()) &&
      String(rawQuote["provider_region"] ?? "").trim().length > 0 &&
      String(rawQuote["provider_event_id"] ?? "").trim().length > 0 &&
      String(rawQuote["provider_sport_key"] ?? "").startsWith("soccer") &&
      timestamp != null && Number.isFinite(kickoff) && timestamp < kickoff &&
      Date.parse(String(rawQuote["close_at"])) === timestamp &&
      Number.isFinite(Date.parse(String(rawQuote["provider_commence_time"] ?? ""))) &&
      Number.isFinite(Date.parse(String(rawQuote["target_kickoff_at"] ?? ""))) &&
      timestamp < Date.parse(String(rawQuote["provider_commence_time"])) &&
      timestamp < Date.parse(String(rawQuote["target_kickoff_at"]));
    const verifiedClosing = rawQuote["price_time_kind"] === "closing_before_kickoff" &&
      rawQuote["closing_before_kickoff_verified"] === true &&
      (manualClosingVerified || oddsApiIoPublicClosingVerified || oddsPapiHistoricalClosingVerified || oddsRelayHistoricalClosingVerified) &&
      /^https:\/\//i.test(sourceUrl) && Boolean(closingBatchId);
    const age = timestamp == null ? null : kickoff - timestamp;
    const timestampValid = timestamp != null && age != null && age >= 0 &&
      (age <= GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS || oddsPapiHistoricalClosingVerified || oddsRelayHistoricalClosingVerified);
    const closingValid = verifiedClosing;
    if (!matchId || !provider || provider === "5dollarfootballapi" || !bookmaker || !["1", "X", "2"].includes(selection) ||
        phase !== "prematch" || suspended || !Number.isFinite(odds) || odds <= 1 || odds > 1000 ||
        !Number.isFinite(kickoff) || (!timestampValid && !closingValid)) {
      rejected += 1;
      continue;
    }
    validQuoteRows += 1;
    validQuoteRowsByProvider.set(provider, (validQuoteRowsByProvider.get(provider) ?? 0) + 1);
    const normalizedSelection = selection as "1" | "X" | "2";
    const groupKey = JSON.stringify([matchId, provider, bookmaker, closingValid ? closingBatchId : ""]);
    const group = groups.get(groupKey) ?? new Map<string, Quote>();
    const quote: Quote = {
      selection: normalizedSelection,
      odds,
      timestamp,
      closingBatchId: closingValid ? closingBatchId : null,
      timeKind: closingValid ? "closing_before_kickoff" : "timestamped",
    };
    const existing = group.get(normalizedSelection);
    if (!existing || (existing.timestamp == null && timestamp != null) ||
        (existing.timestamp != null && timestamp != null && timestamp > existing.timestamp)) {
      group.set(normalizedSelection, quote);
    }
    groups.set(groupKey, group);
  }

  const distributions = new Map<string, Array<[number, number, number]>>();
  const completeTripletsByProvider = new Map<string, number>();
  const completeTripletsByBookmaker = new Map<string, number>();
  let completeTriplets = 0;
  let incompleteGroupsMissing1 = 0;
  let incompleteGroupsMissingX = 0;
  let incompleteGroupsMissing2 = 0;
  let tripletsRejectedTimestampSpread = 0;
  let tripletsAcceptedAsVerifiedClosing = 0;
  const latestGroups = new Map<string, {
    groupKey: string;
    selections: Map<string, Quote>;
    latestTimestamp: number;
    batchOrder: string;
  }>();
  for (const [groupKey, selections] of groups) {
    const [matchId, provider, bookmaker, batchOrder = ""] = JSON.parse(groupKey) as [string, string, string, string?];
    const latestTimestamp = Math.max(...[...selections.values()].map(quote => quote.timestamp ?? 0));
    const identity = JSON.stringify([matchId, provider, bookmaker]);
    const current = latestGroups.get(identity);
    if (!current || latestTimestamp > current.latestTimestamp ||
        (latestTimestamp === current.latestTimestamp && batchOrder > current.batchOrder)) {
      latestGroups.set(identity, { groupKey, selections, latestTimestamp, batchOrder });
    }
  }
  for (const { groupKey, selections } of latestGroups.values()) {
    const one = selections.get("1");
    const draw = selections.get("X");
    const two = selections.get("2");
    if (!one) incompleteGroupsMissing1 += 1;
    if (!draw) incompleteGroupsMissingX += 1;
    if (!two) incompleteGroupsMissing2 += 1;
    if (!one || !draw || !two) continue;
    const quotes = [one, draw, two];
    const verifiedClosingBatchIds = new Set(quotes.map(quote => quote.closingBatchId));
    const sameVerifiedClosingBatch = quotes.every(quote =>
      quote.timeKind === "closing_before_kickoff" && Boolean(quote.closingBatchId),
    ) && verifiedClosingBatchIds.size === 1;
    if (quotes.every(quote => quote.timestamp != null)) {
      const timestamps = quotes.map(quote => quote.timestamp as number);
      const spread = Math.max(...timestamps) - Math.min(...timestamps);
      if (spread > 60 * 60 * 1000) {
        tripletsRejectedTimestampSpread += 1;
        continue;
      }
      if (sameVerifiedClosingBatch) tripletsAcceptedAsVerifiedClosing += 1;
    } else {
      if (!quotes.every(quote => quote.timestamp == null) || !sameVerifiedClosingBatch) {
        tripletsRejectedTimestampSpread += 1;
        continue;
      }
      tripletsAcceptedAsVerifiedClosing += 1;
    }
    const implied = [1 / one.odds, 1 / draw.odds, 1 / two.odds];
    const overround = implied.reduce((sum, value) => sum + value, 0);
    if (!Number.isFinite(overround) || overround <= 0) continue;
    const probabilities = implied.map(value => value / overround) as [number, number, number];
    const [matchId, provider, bookmaker] = JSON.parse(groupKey) as [string, string, string];
    const values = distributions.get(matchId) ?? [];
    values.push(probabilities);
    distributions.set(matchId, values);
    completeTriplets += 1;
    completeTripletsByProvider.set(provider, (completeTripletsByProvider.get(provider) ?? 0) + 1);
    completeTripletsByBookmaker.set(bookmaker, (completeTripletsByBookmaker.get(bookmaker) ?? 0) + 1);
  }

  const toSortedRecord = (value: Map<string, number>): Record<string, number> =>
    Object.fromEntries([...value.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const probabilitiesByFixture = new Map<string, [number, number, number]>();
  for (const [matchId, values] of distributions) {
    if (!values.length) continue;
    const mean = [0, 1, 2].map(index =>
      values.reduce((sum, value) => sum + value[index]!, 0) / values.length
    );
    const total = mean.reduce((sum, value) => sum + value, 0);
    if (total > 0) probabilitiesByFixture.set(matchId, mean.map(value => value / total) as [number, number, number]);
  }
  return {
    probabilitiesByFixture,
    complete_bookmaker_triplets: completeTriplets,
    rejected_quote_rows: rejected,
    valid_quote_rows: validQuoteRows,
    valid_quote_rows_by_provider: toSortedRecord(validQuoteRowsByProvider),
    complete_triplets_by_provider: toSortedRecord(completeTripletsByProvider),
    complete_triplets_by_bookmaker: toSortedRecord(completeTripletsByBookmaker),
    incomplete_groups_missing_1: incompleteGroupsMissing1,
    incomplete_groups_missing_x: incompleteGroupsMissingX,
    incomplete_groups_missing_2: incompleteGroupsMissing2,
    triplets_rejected_timestamp_spread: tripletsRejectedTimestampSpread,
    triplets_accepted_as_verified_closing: tripletsAcceptedAsVerifiedClosing,
  };
}

export const GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE = 500;
export const GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT = 20_000;

export interface GlobalOwnerHistoryCursor {
  kickoff_at: string;
  id: string;
}

export interface GlobalOwnerHistoryPageRead {
  rows: GlobalOwnerHistoryInput[];
  source_rows_truncated: boolean;
  pages_fetched: number;
}

/** Stable keyset pagination for the full owner-verified G3 history. */
export function buildGlobalOwnerHistoryPageQuery(
  ownerId: string,
  fromIso: string,
  toIso: string,
  cursor: GlobalOwnerHistoryCursor | null,
  limit = GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE,
): { sql: string; bindings: Array<string | number> } {
  const safeLimit = Number.isSafeInteger(limit)
    ? Math.max(1, Math.min(GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE, limit))
    : GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE;
  const cursorClause = cursor
    ? "AND (m.kickoff_at>? OR (m.kickoff_at=? AND m.id>?)) "
    : "";
  const bindings: Array<string | number> = [
    ownerId,
    ownerId,
    fromIso,
    toIso,
    ...(cursor ? [cursor.kickoff_at, cursor.kickoff_at, cursor.id] : []),
    safeLimit,
  ];
  return {
    sql:
      "SELECT m.id,m.source,m.external_id,m.country,m.competition,m.home_team,m.away_team,m.kickoff_at,m.gender," +
      "mr.home_score,mr.away_score " +
      "FROM matches m INNER JOIN match_results mr " +
      "ON mr.owner_id=m.owner_id AND mr.match_id=m.id " +
      "WHERE m.owner_id=? AND mr.owner_id=? " +
      "AND mr.verified=1 AND mr.home_score IS NOT NULL AND mr.away_score IS NOT NULL " +
      "AND ((m.source='API-Football-Global-History' AND mr.source='API-Football-Global-History') " +
      "OR (lower(m.source) IN ('api-football','footynomad') AND instr(mr.source,'+')>0)) " +
      "AND lower(trim(m.country))<>'egypt' " +
      "AND m.kickoff_at>=? AND m.kickoff_at<? " +
      cursorClause +
      "ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?",
    bindings,
  };
}

/**
 * Read all eligible owner-history source rows in small, deterministic pages.
 * A hard cap is retained as a safety valve, but normal pagination no longer
 * treats the first 2,500 rows as the complete dataset or silently truncates
 * the chronological 60/20/20 G3 split.
 */
export async function readGlobalOwnerHistoryRows(
  db: D1DatabaseBinding,
  ownerId: string,
  fromIso = "2024-01-01T00:00:00.000Z",
  toIso = new Date().toISOString(),
  hardLimit = GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT,
): Promise<GlobalOwnerHistoryPageRead> {
  const safeHardLimit = Number.isSafeInteger(hardLimit)
    ? Math.max(1, Math.min(100_000, hardLimit))
    : GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT;
  const rows: GlobalOwnerHistoryInput[] = [];
  let cursor: GlobalOwnerHistoryCursor | null = null;
  let pagesFetched = 0;
  while (rows.length <= safeHardLimit) {
    const remainingWithOverflowProbe = safeHardLimit + 1 - rows.length;
    const pageLimit = Math.min(GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE, remainingWithOverflowProbe);
    const query = buildGlobalOwnerHistoryPageQuery(ownerId, fromIso, toIso, cursor, pageLimit);
    const result = await db.prepare(query.sql).bind(...query.bindings).all<GlobalOwnerHistoryInput>();
    const page = result.results ?? [];
    pagesFetched += 1;
    if (!page.length) {
      return { rows, source_rows_truncated: false, pages_fetched: pagesFetched };
    }
    rows.push(...page);
    const last = page[page.length - 1]!;
    const lastKickoff = String(last.kickoff_at ?? "");
    const lastId = String(last.id ?? "");
    if (!lastKickoff || !lastId) {
      throw new Error("GLOBAL_G3_OWNER_HISTORY_CURSOR_INVALID");
    }
    cursor = { kickoff_at: lastKickoff, id: lastId };
    if (rows.length > safeHardLimit) {
      return {
        rows: rows.slice(0, safeHardLimit),
        source_rows_truncated: true,
        pages_fetched: pagesFetched,
      };
    }
    if (page.length < pageLimit) {
      return { rows, source_rows_truncated: false, pages_fetched: pagesFetched };
    }
    // A small gap prevents many consecutive page reads from monopolizing D1's
    // rolling resource window when an account has a large history.
    await new Promise<void>(resolve => setTimeout(resolve, 40));
  }
  return { rows, source_rows_truncated: true, pages_fetched: pagesFetched };
}

export function buildGlobalOwnerHistoryQuery(
  ownerId: string,
  fromIso = "2024-01-01T00:00:00.000Z",
  toIso = new Date().toISOString(),
  limit = GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
): { sql: string; bindings: Array<string | number> } {
  const safeLimit = Number.isSafeInteger(limit)
    ? Math.max(1, Math.min(GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT, limit))
    : GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT;
  return {
    sql:
      "SELECT m.id,m.source,m.external_id,m.country,m.competition,m.home_team,m.away_team,m.kickoff_at,m.gender," +
      "mr.home_score,mr.away_score " +
      "FROM matches m INNER JOIN match_results mr " +
      "ON mr.owner_id=m.owner_id AND mr.match_id=m.id " +
      "WHERE m.owner_id=? AND mr.owner_id=? " +
      "AND mr.verified=1 AND mr.home_score IS NOT NULL AND mr.away_score IS NOT NULL " +
      "AND ((m.source='API-Football-Global-History' AND mr.source='API-Football-Global-History') " +
      "OR (lower(m.source) IN ('api-football','footynomad') AND instr(mr.source,'+')>0)) " +
      "AND lower(trim(m.country))<>'egypt' " +
      "AND m.kickoff_at>=? AND m.kickoff_at<? " +
      "ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?",
    bindings: [ownerId, ownerId, fromIso, toIso, safeLimit],
  };
}

export interface GlobalOwnerHistoryInput extends HistoricalMatchRow {
  gender?: string | null;
  source?: string | null;
  external_id?: string | null;
}

/**
 * Shared GLOBAL archive history is needed when either side has fewer
 * than the model's full 17 prior owner-verified results in the same country
 * and exact competition. This avoids dropping usable history from the
 * production model merely because the lower four-match eligibility floor
 * has already been met.
 *
 * Normalized labels are used only to decide whether a read may be skipped.
 * A name variation can cause an unnecessary read, but cannot suppress
 * history that would be required by a known exact match.
 */
export function selectGlobalOwnerArchiveHistoryTargets(
  rows: GlobalOwnerHistoryInput[],
): GlobalOwnerHistoryInput[] {
  const canonical = deduplicateGlobalOwnerG3Targets(rows);
  const kickoffsByTeam = new Map<string, number[]>();
  const teamKey = (row: GlobalOwnerHistoryInput, team: unknown) =>
    [normalized(row.country), normalized(row.competition), normalizeTeamName(String(team ?? ""))].join("|");

  for (const row of canonical) {
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff)) continue;
    for (const team of [row.home_team, row.away_team]) {
      const key = teamKey(row, team);
      if (!key || key.endsWith("|")) continue;
      const values = kickoffsByTeam.get(key) ?? [];
      values.push(kickoff);
      kickoffsByTeam.set(key, values);
    }
  }
  for (const values of kickoffsByTeam.values()) values.sort((a, b) => a - b);

  const countPrior = (values: number[] | undefined, cutoff: number): number => {
    if (!values?.length) return 0;
    let low = 0;
    let high = values.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (values[middle]! < cutoff) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  return canonical.filter(row => {
    const cutoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(cutoff)) return false;
    const homePrior = countPrior(kickoffsByTeam.get(teamKey(row, row.home_team)), cutoff);
    const awayPrior = countPrior(kickoffsByTeam.get(teamKey(row, row.away_team)), cutoff);
    return homePrior < GLOBAL_BETA_MAX_MATCHES_PER_TEAM || awayPrior < GLOBAL_BETA_MAX_MATCHES_PER_TEAM;
  });
}

/**
 * Load only relevant shared GLOBAL archive history for the complete bounded
 * owner sample. Each target has its own kickoff cutoff; statements are batched
 * in groups of twenty. This preserves the production past-only time window
 * while avoiding one network round-trip per historical fixture.
 */
/**
 * Safe fallback categories for shared archive reads. Owner-verified history
 * remains available and is still evaluated against the unchanged G3 sample
 * minima. Schema/SQL errors are deliberately not suppressed.
 */
export function getGlobalOwnerArchiveHistoryFallbackCode(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const prefix = "EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:";
  if (!message.startsWith(prefix)) return null;
  const code = message.slice(prefix.length).split(":")[0] || "D1_QUERY_FAILED";
  return new Set([
    "D1_RESOURCE_LIMIT",
    "D1_TIMEOUT",
    "D1_QUERY_FAILED",
    "D1_BATCH_INCOMPLETE",
  ]).has(code) ? code : null;
}

export async function readGlobalOwnerArchiveHistoryForBenchmark(
  db: D1DatabaseBinding,
  rows: GlobalOwnerHistoryInput[],
): Promise<HistoricalMatchRow[]> {
  if (!rows.length) return [];
  const targets: EuropeanArchiveHistoryTarget[] =
    selectGlobalOwnerArchiveHistoryTargets(rows).map(row => ({
      country: row.country ?? null,
      competition: row.competition ?? null,
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: row.kickoff_at ?? null,
    }));
  if (!targets.length) return [];

  // Read each exact country/competition once. The result is a shared league
  // history pool; selectGlobalOwnerHistoryForTarget applies every target's
  // strict kickoff cutoff and the same 17-game per-team union as production.
  return readD1GlobalArchiveHistoryByCompetition(db, targets);
}

export interface GlobalOwnerG3Metrics {
  sample: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  top_label_ece: number | null;
}

export interface ForecastRow {
  actual: "1" | "X" | "2";
  model: [number, number, number];
  baseline: [number, number, number];
  market: [number, number, number] | null;
}

function normalized(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isEligibleGlobalOwnerHistoryRow(row: GlobalOwnerHistoryInput): boolean {
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const gender = String(row.gender ?? "").trim().toLowerCase();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();
  const kickoff = Date.parse(String(row.kickoff_at ?? ""));
  const homeScore = Number(row.home_score);
  const awayScore = Number(row.away_score);
  return Boolean(country && competition && home && away && home !== away) &&
    ["men", "male", "m", "mens", "men senior"].includes(gender) &&
    !isWomensTeam(home + " " + away + " " + competition) &&
    !isExcludedSeniorTeam(home) && !isExcludedSeniorTeam(away) &&
    Number.isFinite(kickoff) &&
    Number.isSafeInteger(homeScore) && homeScore >= 0 &&
    Number.isSafeInteger(awayScore) && awayScore >= 0 &&
    (isEligibleApiFootballGlobalTargetCompetition(country, competition, "League") ||
      isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup"));
}

function outcome(row: HistoricalMatchRow): "1" | "X" | "2" | null {
  const home = Number(row.home_score);
  const away = Number(row.away_score);
  if (!Number.isSafeInteger(home) || !Number.isSafeInteger(away) || home < 0 || away < 0) return null;
  return home > away ? "1" : home < away ? "2" : "X";
}

export function selectGlobalOwnerHistoryForTarget(
  target: Pick<HistoricalMatchRow, "country" | "competition" | "kickoff_at">,
  history: HistoricalMatchRow[],
): HistoricalMatchRow[] {
  const cutoff = Date.parse(String(target.kickoff_at ?? ""));
  const country = normalized(target.country);
  const competition = normalized(target.competition);
  if (!Number.isFinite(cutoff) || !country || !competition) return [];

  // Preserve the complete exact-scope past-only league pool here. The
  // production summarizeTeamForm function applies its result-availability
  // delay first, then selects the latest 17 games for each target team. Capping
  // this shared pool earlier would let not-yet-available results displace older
  // valid games and reduce the eligible benchmark sample.
  return history.filter((row) =>
    normalized(row.country) === country &&
    normalized(row.competition) === competition &&
    Date.parse(String(row.kickoff_at ?? "")) < cutoff
  );
}

function baselineProbabilities(
  target: HistoricalMatchRow,
  history: HistoricalMatchRow[],
): [number, number, number] | null {
  const cutoff = Date.parse(String(target.kickoff_at ?? ""));
  const country = normalized(target.country);
  const competition = normalized(target.competition);
  const prior = history.filter((row) =>
    normalized(row.country) === country &&
    normalized(row.competition) === competition &&
    Date.parse(String(row.kickoff_at ?? "")) < cutoff
  );
  if (prior.length < 10) return null;
  const counts = [1, 1, 1];
  for (const row of prior) {
    const actual = outcome(row);
    if (!actual) continue;
    const index = actual === "1" ? 0 : actual === "X" ? 1 : 2;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const total = counts.reduce((sum, value) => sum + value, 0);
  return counts.map((value) => value / total) as [number, number, number];
}

export function splitGlobalOwnerHistoryChronologically<T>(rows: T[]): { development: T[]; validation: T[]; holdout: T[] } {
  const devEnd = Math.floor(rows.length * 0.6);
  const validationEnd = Math.floor(rows.length * 0.8);
  return {
    development: rows.slice(0, devEnd),
    validation: rows.slice(devEnd, validationEnd),
    holdout: rows.slice(validationEnd),
  };
}


const GLOBAL_OWNER_G3_MINIMUM_RESULT_AVAILABILITY_DELAY_MS = 3 * 60 * 60 * 1000;
const GLOBAL_OWNER_G3_ELO_BLEND_WEIGHTS = [0, 0.1, 0.2, 0.3] as const;

interface GlobalOwnerG3EloHistoryRow {
  id: string;
  kickoff_ms: number;
  home_key: string;
  away_key: string;
  home_score: number;
  away_score: number;
}

interface GlobalOwnerG3EloTarget {
  id: string;
  kickoff_ms: number;
  home_key: string;
  away_key: string;
}

interface GlobalOwnerG3EloRating {
  rating: number;
  appearances: number;
}

/**
 * Calculate each target's chronological Elo expectation once for the complete
 * exact country + competition scope. Historical results enter the rating only
 * after the same three-hour result-availability delay used by summarizeTeamForm.
 *
 * Targets are processed in kickoff order and each historical league row is
 * consumed at most once per competition. This avoids the repeated full-history
 * Elo reconstruction that caused the earlier G3 experiment to time out.
 */
function buildGlobalOwnerG3EloExpectations(
  targets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
): Map<string, number> {
  const historyByScope = new Map<string, GlobalOwnerG3EloHistoryRow[]>();
  const seenHistoryIds = new Set<string>();
  for (const row of history) {
    const id = String(row.id ?? "").trim();
    const kickoffMs = Date.parse(String(row.kickoff_at ?? ""));
    const country = normalized(row.country);
    const competition = normalized(row.competition);
    const homeScore = row.home_score;
    const awayScore = row.away_score;
    if (!id || !Number.isFinite(kickoffMs) || !country || !competition ||
        homeScore == null || awayScore == null ||
        !Number.isSafeInteger(homeScore) || homeScore < 0 ||
        !Number.isSafeInteger(awayScore) || awayScore < 0) continue;
    const homeKey = normalizeTeamName(String(row.home_team ?? ""));
    const awayKey = normalizeTeamName(String(row.away_team ?? ""));
    if (!homeKey || !awayKey || homeKey === awayKey) continue;
    const scopeKey = country + "\u0000" + competition;
    const historyIdKey = scopeKey + "\u0000" + id;
    if (seenHistoryIds.has(historyIdKey)) continue;
    seenHistoryIds.add(historyIdKey);
    const rows = historyByScope.get(scopeKey) ?? [];
    rows.push({ id, kickoff_ms: kickoffMs, home_key: homeKey, away_key: awayKey, home_score: homeScore, away_score: awayScore });
    historyByScope.set(scopeKey, rows);
  }
  for (const rows of historyByScope.values()) {
    rows.sort((left, right) => left.kickoff_ms - right.kickoff_ms || left.id.localeCompare(right.id));
  }

  const targetsByScope = new Map<string, Array<GlobalOwnerG3EloTarget & { order_id: string }>>();
  for (const target of targets) {
    const id = String(target.id ?? "").trim();
    const kickoffMs = Date.parse(String(target.kickoff_at ?? ""));
    const country = normalized(target.country);
    const competition = normalized(target.competition);
    const homeKey = normalizeTeamName(String(target.home_team ?? ""));
    const awayKey = normalizeTeamName(String(target.away_team ?? ""));
    if (!id || !Number.isFinite(kickoffMs) || !country || !competition ||
        !homeKey || !awayKey || homeKey === awayKey) continue;
    const scopeKey = country + "\u0000" + competition;
    const scopedTargets = targetsByScope.get(scopeKey) ?? [];
    scopedTargets.push({ id, kickoff_ms: kickoffMs, home_key: homeKey, away_key: awayKey, order_id: id });
    targetsByScope.set(scopeKey, scopedTargets);
  }

  const expectations = new Map<string, number>();
  for (const [scopeKey, scopedTargets] of targetsByScope) {
    const leagueRows = historyByScope.get(scopeKey) ?? [];
    if (!leagueRows.length) continue;
    scopedTargets.sort((left, right) => left.kickoff_ms - right.kickoff_ms || left.order_id.localeCompare(right.order_id));
    const ratings = new Map<string, GlobalOwnerG3EloRating>();
    const getRating = (teamKey: string): GlobalOwnerG3EloRating => {
      const current = ratings.get(teamKey);
      if (current) return current;
      const created = { rating: 1500, appearances: 0 };
      ratings.set(teamKey, created);
      return created;
    };
    let historyIndex = 0;
    for (const target of scopedTargets) {
      // A score is not assumed to be available until three hours after kickoff.
      const availabilityCutoff = target.kickoff_ms - GLOBAL_OWNER_G3_MINIMUM_RESULT_AVAILABILITY_DELAY_MS;
      while (historyIndex < leagueRows.length && leagueRows[historyIndex]!.kickoff_ms < availabilityCutoff) {
        const match = leagueRows[historyIndex++]!;
        const home = getRating(match.home_key);
        const away = getRating(match.away_key);
        const expectedHome = 1 / (1 + Math.pow(10, -((home.rating + 60 - away.rating) / 400)));
        const actualHome = match.home_score > match.away_score ? 1 :
          match.home_score === match.away_score ? 0.5 : 0;
        const change = 20 * (actualHome - expectedHome);
        home.rating += change;
        away.rating -= change;
        home.appearances++;
        away.appearances++;
      }
      const home = ratings.get(target.home_key);
      const away = ratings.get(target.away_key);
      if (!home || !away || home.appearances < 4 || away.appearances < 4) continue;
      const expectation = 1 / (1 + Math.pow(10, -((home.rating + 60 - away.rating) / 400)));
      if (Number.isFinite(expectation) && expectation > 0 && expectation < 1) {
        expectations.set(target.id, expectation);
      }
    }
  }
  return expectations;
}

interface PreparedGlobalOwnerG3Target {
  target_id: string;
  actual: "1" | "X" | "2";
  home: ReturnType<typeof summarizeTeamForm>;
  away: ReturnType<typeof summarizeTeamForm>;
  baseline: [number, number, number];
  elo_home_expectation: number | null;
  league_home_goals_avg: number | null;
  league_away_goals_avg: number | null;
  league_history_sample: number;
}

function prepareGlobalOwnerG3Targets(
  targets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  eloExpectationsByTargetId: ReadonlyMap<string, number> = new Map(),
  includeLeagueBaseline = false,
): PreparedGlobalOwnerG3Target[] {
  const prepared: PreparedGlobalOwnerG3Target[] = [];
  for (const target of targets) {
    const country = String(target.country ?? "");
    const competition = String(target.competition ?? "");
    // Preserve the full exact-scope past-only pool here. summarizeTeamForm
    // applies the 3-hour result-availability delay and then selects the latest
    // 17 eligible matches for each team; the baseline uses prior same-league rows.
    const priorHistory = selectGlobalOwnerHistoryForTarget(target, history);
    const home = summarizeTeamForm(
      priorHistory, target.home_team, target.kickoff_at ?? undefined,
      undefined, country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, competition,
    );
    const away = summarizeTeamForm(
      priorHistory, target.away_team, target.kickoff_at ?? undefined,
      undefined, country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, competition,
    );
    if (home.matches < 4 || away.matches < 4) continue;
    const baseline = baselineProbabilities(target, priorHistory);
    const actual = outcome(target);
    if (!baseline || !actual) continue;
    const targetKickoffMs = Date.parse(String(target.kickoff_at ?? ""));
    const resultAvailabilityCutoff = targetKickoffMs - GLOBAL_OWNER_G3_MINIMUM_RESULT_AVAILABILITY_DELAY_MS;
    const leagueRows = includeLeagueBaseline && Number.isFinite(resultAvailabilityCutoff)
      ? priorHistory.filter(row => {
          const kickoffMs = Date.parse(String(row.kickoff_at ?? ""));
          return Number.isFinite(kickoffMs) &&
            kickoffMs <= resultAvailabilityCutoff &&
            Number.isSafeInteger(row.home_score) && (row.home_score ?? -1) >= 0 &&
            Number.isSafeInteger(row.away_score) && (row.away_score ?? -1) >= 0;
        })
      : [];
    const leagueHomeGoalsAvg = leagueRows.length
      ? leagueRows.reduce((sum, row) => sum + Number(row.home_score), 0) / leagueRows.length
      : null;
    const leagueAwayGoalsAvg = leagueRows.length
      ? leagueRows.reduce((sum, row) => sum + Number(row.away_score), 0) / leagueRows.length
      : null;
    const hasUsableLeagueBaseline = leagueRows.length >= 30 &&
      leagueHomeGoalsAvg != null && leagueHomeGoalsAvg >= 0.3 && leagueHomeGoalsAvg <= 4.5 &&
      leagueAwayGoalsAvg != null && leagueAwayGoalsAvg >= 0.2 && leagueAwayGoalsAvg <= 4.0;
    prepared.push({
      target_id: String(target.id ?? ""),
      actual,
      home,
      away,
      baseline,
      elo_home_expectation: eloExpectationsByTargetId.get(String(target.id ?? "")) ?? null,
      league_home_goals_avg: hasUsableLeagueBaseline ? leagueHomeGoalsAvg : null,
      league_away_goals_avg: hasUsableLeagueBaseline ? leagueAwayGoalsAvg : null,
      league_history_sample: leagueRows.length,
    });
  }
  return prepared;
}

function evaluatePreparedGlobalOwnerG3Targets(
  prepared: PreparedGlobalOwnerG3Target[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]>,
  modelOptions: Pick<
    PoissonModelOptions,
    "recency_half_life_days" | "venue_shrinkage_matches" | "dixon_coles_rho" | "probability_temperature" | "elo_blend_weight" | "xg_blend_weight"
  >,
  includeLeagueBaseline = false,
): ForecastRow[] {
  const output: ForecastRow[] = [];
  for (const target of prepared) {
    const leagueOptions = includeLeagueBaseline &&
      target.league_home_goals_avg != null && target.league_away_goals_avg != null
      ? {
          league_home_goals_avg: target.league_home_goals_avg,
          league_away_goals_avg: target.league_away_goals_avg,
        }
      : {};
    const eloOptions = target.elo_home_expectation != null && (modelOptions.elo_blend_weight ?? 0) > 0
      ? { elo_home_expectation: target.elo_home_expectation }
      : {};
    const targetModelOptions = { ...modelOptions, ...leagueOptions, ...eloOptions };
    const picks = calculatePoissonPicks(target.home, target.away, targetModelOptions)
      .filter((pick) => pick.market === "1X2");
    const find = (selection: "1" | "X" | "2") =>
      picks.find((pick) => pick.selection === selection)?.probability;
    const p1 = find("1");
    const px = find("X");
    const p2 = find("2");
    if (p1 == null || px == null || p2 == null) continue;
    const total = p1 + px + p2;
    if (!Number.isFinite(total) || total <= 0) continue;
    output.push({
      actual: target.actual,
      model: [p1 / total, px / total, p2 / total],
      baseline: target.baseline,
      market: marketProbabilitiesByFixture.get(target.target_id) ?? null,
    });
  }
  return output;
}

function evaluate(
  targets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
  modelOptions: Pick<PoissonModelOptions, "recency_half_life_days" | "venue_shrinkage_matches"> = {
    recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
  },
): ForecastRow[] {
  const prepared = prepareGlobalOwnerG3Targets(targets, history);
  return evaluatePreparedGlobalOwnerG3Targets(prepared, marketProbabilitiesByFixture, modelOptions);
}

function calculateMetrics(rows: ForecastRow[], key: "model" | "baseline" | "market"): GlobalOwnerG3Metrics {
  const evaluatedRows = key === "market" ? rows.filter(row => row.market !== null) : rows;
  if (!evaluatedRows.length) {
    return { sample: 0, accuracy_percent: null, brier_score: null, log_loss: null, top_label_ece: null };
  }
  let correct = 0;
  let brier = 0;
  let logLoss = 0;
  const bins = Array.from({ length: 10 }, () => ({
    probabilities: [] as number[],
    hits: [] as number[],
  }));
  for (const row of evaluatedRows) {
    const probabilities = row[key]!;

    const actualIndex = row.actual === "1" ? 0 : row.actual === "X" ? 1 : 2;
    const predictedIndex = probabilities.indexOf(Math.max(...probabilities));
    const hit = predictedIndex === actualIndex ? 1 : 0;
    correct += hit;
    brier += probabilities.reduce((sum, probability, index) =>
      sum + (probability - (index === actualIndex ? 1 : 0)) ** 2, 0);
    logLoss += -Math.log(Math.max(1e-12, probabilities[actualIndex] ?? 0));
    const confidence = probabilities[predictedIndex] ?? 0;
    const bin = bins[Math.min(9, Math.floor(confidence * 10))]!;
    bin.probabilities.push(confidence);
    bin.hits.push(hit);
  }
  const ece = bins.reduce((sum, bin) => {
    if (!bin.probabilities.length) return sum;
    const meanProbability = bin.probabilities.reduce((a, b) => a + b, 0) / bin.probabilities.length;
    const observed = bin.hits.reduce((a, b) => a + b, 0) / bin.hits.length;
    return sum + bin.probabilities.length / evaluatedRows.length * Math.abs(meanProbability - observed);
  }, 0);
  return {
    sample: evaluatedRows.length,
    accuracy_percent: correct / evaluatedRows.length * 100,
    brier_score: brier / evaluatedRows.length,
    log_loss: logLoss / evaluatedRows.length,
    top_label_ece: ece,
  };
}

const GLOBAL_OWNER_G3_TEMPERATURE_CANDIDATES = [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.35, 1.5, 1.75, 2.0] as const;

export interface GlobalOwnerG3TemperatureShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
  selection_method: "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER" | "MIN_DEVELOPMENT_ECE_THEN_BRIER";
  candidate_count: number;
  selected_temperature: number | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    temperature: number;
    development_brier_score: number | null;
    development_log_loss: number | null;
    development_top_label_ece: number | null;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  holdout_used_for_selection: false;
  validation_used_for_selection: false;
  applied_to_live_scan: false;
}

/** Apply the same monotonic scalar temperature used by calculatePoissonPicks. */
function scaleGlobalOwnerG3Probabilities(
  probabilities: [number, number, number],
  temperature: number,
): [number, number, number] {
  if (!Number.isFinite(temperature) || temperature < 0.5 || temperature > 2.5) {
    return probabilities;
  }
  if (temperature === 1) return [...probabilities] as [number, number, number];
  const scaled = probabilities.map(value => Math.pow(Math.max(0, value), 1 / temperature));
  const total = scaled.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) return probabilities;
  return scaled.map(value => value / total) as [number, number, number];
}

/**
 * Shadow-only calibration study. The temperature is selected exclusively on
 * the chronological development partition using log-loss (Brier tie-break).
 * Validation and untouched holdout are evaluated only after the parameter is
 * frozen. This does not change the main G3 gate or live prediction engine.
 */
export function buildGlobalOwnerG3TemperatureShadowReport(
  developmentRows: ForecastRow[],
  validationRows: ForecastRow[],
  holdoutRows: ForecastRow[],
  selectionMethod: GlobalOwnerG3TemperatureShadowReport["selection_method"] = "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER",
): GlobalOwnerG3TemperatureShadowReport {
  const candidates = GLOBAL_OWNER_G3_TEMPERATURE_CANDIDATES.map(temperature => {
    const rows = developmentRows.map(row => ({
      ...row,
      model: scaleGlobalOwnerG3Probabilities(row.model, temperature),
    }));
    return { temperature, rows, metrics: calculateMetrics(rows, "model") };
  });
  const comparable = candidates.filter(candidate =>
    candidate.metrics.log_loss != null &&
    candidate.metrics.brier_score != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) => {
    const leftPrimary = selectionMethod === "MIN_DEVELOPMENT_ECE_THEN_BRIER"
      ? left.metrics.top_label_ece!
      : left.metrics.log_loss!;
    const rightPrimary = selectionMethod === "MIN_DEVELOPMENT_ECE_THEN_BRIER"
      ? right.metrics.top_label_ece!
      : right.metrics.log_loss!;
    return (leftPrimary - rightPrimary) ||
      (left.metrics.brier_score! - right.metrics.brier_score!) ||
      (Math.abs(left.temperature - 1) - Math.abs(right.temperature - 1)) ||
      (left.temperature - right.temperature);
  });
  const selected = developmentRows.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const temperature = selected?.temperature ?? 1;
  const apply = (rows: ForecastRow[]) => rows.map(row => ({
    ...row,
    model: scaleGlobalOwnerG3Probabilities(row.model, temperature),
  }));
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT",
    selection_method: selectionMethod,
    candidate_count: candidates.length,
    selected_temperature: selected?.temperature ?? null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      temperature: candidate.temperature,
      development_brier_score: candidate.metrics.brier_score,
      development_log_loss: candidate.metrics.log_loss,
      development_top_label_ece: candidate.metrics.top_label_ece,
    })),
    development: calculateMetrics(selected?.rows ?? developmentRows, "model"),
    validation: calculateMetrics(apply(validationRows), "model"),
    untouched_holdout: calculateMetrics(apply(holdoutRows), "model"),
    holdout_used_for_selection: false,
    validation_used_for_selection: false,
    applied_to_live_scan: false,
  };
}

export interface GlobalOwnerG3RecencyParameterShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  selected_options: {
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
  } | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
    development_brier_score: number | null;
    development_log_loss: number | null;
    development_top_label_ece: number | null;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  holdout_used_for_selection: false;
  validation_used_for_selection: false;
  applied_to_live_scan: false;
}

const GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_CANDIDATES = [90, 180, 365, 730, 1460] as const;
const GLOBAL_OWNER_G3_VENUE_SHRINKAGE_CANDIDATES = [2, 4, 8] as const;

/**
 * Shadow-only hyperparameter study. It chooses the recency/shrinkage pair on
 * development outcomes only, then freezes that pair before evaluating later
 * validation and untouched-holdout targets. It never writes live model policy.
 */
export function buildGlobalOwnerG3RecencyParameterShadowReport(
  developmentTargets: HistoricalMatchRow[],
  validationTargets: HistoricalMatchRow[],
  holdoutTargets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
): GlobalOwnerG3RecencyParameterShadowReport {
  // Prepare each target's strict-cutoff history/team form only once. All
  // candidates reuse these immutable summaries; only Poisson options differ.
  const developmentPrepared = prepareGlobalOwnerG3Targets(developmentTargets, history);
  const validationPrepared = prepareGlobalOwnerG3Targets(validationTargets, history);
  const holdoutPrepared = prepareGlobalOwnerG3Targets(holdoutTargets, history);
  const candidates = GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_CANDIDATES.flatMap(recencyHalfLifeDays =>
    GLOBAL_OWNER_G3_VENUE_SHRINKAGE_CANDIDATES.map(venueShrinkageMatches => {
      const options = {
        recency_half_life_days: recencyHalfLifeDays,
        venue_shrinkage_matches: venueShrinkageMatches,
      };
      const rows = evaluatePreparedGlobalOwnerG3Targets(
        developmentPrepared,
        marketProbabilitiesByFixture,
        options,
      );
      return {
        options,
        rows,
        metrics: calculateMetrics(rows, "model"),
      };
    }),
  );
  const comparable = candidates.filter(candidate =>
    candidate.metrics.brier_score != null &&
    candidate.metrics.log_loss != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (Math.abs(left.options.recency_half_life_days - GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS) -
      Math.abs(right.options.recency_half_life_days - GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS)) ||
    (Math.abs(left.options.venue_shrinkage_matches - 4) -
      Math.abs(right.options.venue_shrinkage_matches - 4)) ||
    (left.options.recency_half_life_days - right.options.recency_half_life_days) ||
    (left.options.venue_shrinkage_matches - right.options.venue_shrinkage_matches)
  );
  const selected = developmentPrepared.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const options = selected?.options ?? {
    recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
    venue_shrinkage_matches: 4,
  };
  const validation = evaluatePreparedGlobalOwnerG3Targets(
    validationPrepared,
    marketProbabilitiesByFixture,
    options,
  );
  const holdout = evaluatePreparedGlobalOwnerG3Targets(
    holdoutPrepared,
    marketProbabilitiesByFixture,
    options,
  );
  const fallbackDevelopment = selected ? selected.rows :
    evaluatePreparedGlobalOwnerG3Targets(
      developmentPrepared,
      marketProbabilitiesByFixture,
      {
        recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
        venue_shrinkage_matches: 4,
      },
    );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    selected_options: selected ? { ...selected.options } : null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      recency_half_life_days: candidate.options.recency_half_life_days,
      venue_shrinkage_matches: candidate.options.venue_shrinkage_matches,
      development_brier_score: candidate.metrics.brier_score,
      development_log_loss: candidate.metrics.log_loss,
      development_top_label_ece: candidate.metrics.top_label_ece,
    })),
    development: calculateMetrics(fallbackDevelopment, "model"),
    validation: calculateMetrics(validation, "model"),
    untouched_holdout: calculateMetrics(holdout, "model"),
    validation_market: calculateMetrics(validation, "market"),
    untouched_holdout_market: calculateMetrics(holdout, "market"),
    holdout_used_for_selection: false,
    validation_used_for_selection: false,
    applied_to_live_scan: false,
  };
}

const GLOBAL_OWNER_G3_MARKET_BLEND_WEIGHTS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8] as const;

export interface GlobalOwnerG3MarketBlendShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT_MARKET_QUOTES";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  development_quote_sample: number;
  selected_market_weight: number | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    market_weight: number;
    development_brier_score: number | null;
    development_log_loss: number | null;
    development_top_label_ece: number | null;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_baseline: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_baseline: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  selected_candidate_meets_unchanged_model_and_market_rules: boolean;
  holdout_used_for_selection: false;
  validation_used_for_selection: false;
  applied_to_live_scan: false;
}

function blendGlobalOwnerG3MarketProbabilities(
  model: [number, number, number],
  market: [number, number, number],
  marketWeight: number,
): [number, number, number] {
  const values = model.map((probability, index) =>
    probability * (1 - marketWeight) + market[index]! * marketWeight
  ) as [number, number, number];
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0 ||
      values.some(value => !Number.isFinite(value) || value < 0)) return model;
  return values.map(value => value / total) as [number, number, number];
}

/**
 * Development-only challenger that blends the independent Poisson model with
 * the no-vig market consensus for the exact same historical fixture.
 *
 * The market weight is selected exclusively on development by Brier score
 * (log-loss tie-break). Validation and untouched holdout are used only once,
 * after the weight is frozen. It is diagnostic only and never changes the
 * production scanner or the primary G3 gate by itself.
 */
export function buildGlobalOwnerG3ProductionMarketBlendReport(
  developmentRows: ForecastRow[],
  validationRows: ForecastRow[],
  holdoutRows: ForecastRow[],
  developmentSelectedWeight: number | null,
): GlobalOwnerG3ProductionMarketBlendReport {
  const marketRows = (rows: ForecastRow[]) => rows.filter(row => row.market !== null);
  const blendRows = (rows: ForecastRow[]) => marketRows(rows).map(row => ({
    ...row,
    model: blendGlobalOwnerG3MarketProbabilities(
      row.model,
      row.market!,
      GLOBAL_G3_PRODUCTION_MARKET_WEIGHT,
    ),
  }));
  const developmentMarketRows = marketRows(developmentRows);
  const validationMarketRows = marketRows(validationRows);
  const holdoutMarketRows = marketRows(holdoutRows);
  const developmentBlendedRows = blendRows(developmentRows);
  const validationBlendedRows = blendRows(validationRows);
  const holdoutBlendedRows = blendRows(holdoutRows);
  const development = calculateMetrics(developmentBlendedRows, "model");
  const validation = calculateMetrics(validationBlendedRows, "model");
  const validationBaseline = calculateMetrics(validationMarketRows, "baseline");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const untouchedHoldout = calculateMetrics(holdoutBlendedRows, "model");
  const untouchedHoldoutBaseline = calculateMetrics(holdoutMarketRows, "baseline");
  const untouchedHoldoutMarket = calculateMetrics(holdoutMarketRows, "market");

  const developmentWeightMatchesLiveConfig =
    developmentSelectedWeight != null &&
    Math.abs(developmentSelectedWeight - GLOBAL_G3_PRODUCTION_MARKET_WEIGHT) < 1e-9;
  const validationSampleSufficient =
    validation.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationBaseline.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validation.sample === validationBaseline.sample &&
    validation.sample === validationMarket.sample;
  const holdoutSampleSufficient =
    untouchedHoldout.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    untouchedHoldoutBaseline.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    untouchedHoldoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    untouchedHoldout.sample === untouchedHoldoutBaseline.sample &&
    untouchedHoldout.sample === untouchedHoldoutMarket.sample;

  const notMateriallyWorse = (candidate: GlobalOwnerG3Metrics, comparator: GlobalOwnerG3Metrics): boolean =>
    candidate.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    candidate.sample === comparator.sample &&
    candidate.brier_score != null && comparator.brier_score != null &&
    candidate.log_loss != null && comparator.log_loss != null &&
    candidate.top_label_ece != null && comparator.top_label_ece != null &&
    candidate.brier_score <= comparator.brier_score + 0.01 &&
    candidate.log_loss <= comparator.log_loss + 0.02 &&
    candidate.top_label_ece <= comparator.top_label_ece + 0.03;

  const validationPassesBaseline = validationSampleSufficient &&
    notMateriallyWorse(validation, validationBaseline);
  const validationPassesMarket = validationSampleSufficient &&
    notMateriallyWorse(validation, validationMarket);
  const holdoutPassesBaseline = holdoutSampleSufficient &&
    notMateriallyWorse(untouchedHoldout, untouchedHoldoutBaseline);
  const holdoutPassesMarket = holdoutSampleSufficient &&
    notMateriallyWorse(untouchedHoldout, untouchedHoldoutMarket);

  let status: GlobalOwnerG3ProductionMarketBlendReport["status"] = "PASS";
  if (developmentMarketRows.length < GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS ||
      !validationSampleSufficient || !holdoutSampleSufficient) {
    status = "BLOCKED_INSUFFICIENT_MARKET_SAMPLE";
  } else if (!developmentWeightMatchesLiveConfig) {
    status = "BLOCKED_DEVELOPMENT_WEIGHT_MISMATCH";
  } else if (!validationPassesBaseline || !validationPassesMarket ||
      !holdoutPassesBaseline || !holdoutPassesMarket) {
    status = "BLOCKED_MODEL_OR_MARKET_METRICS";
  }

  return {
    status,
    production_market_weight: GLOBAL_G3_PRODUCTION_MARKET_WEIGHT,
    development_selected_market_weight: developmentSelectedWeight,
    development_quote_sample: developmentMarketRows.length,
    development,
    validation,
    validation_baseline: validationBaseline,
    validation_market: validationMarket,
    untouched_holdout: untouchedHoldout,
    untouched_holdout_baseline: untouchedHoldoutBaseline,
    untouched_holdout_market: untouchedHoldoutMarket,
    validation_passes_baseline: validationPassesBaseline,
    validation_passes_market: validationPassesMarket,
    holdout_passes_baseline: holdoutPassesBaseline,
    holdout_passes_market: holdoutPassesMarket,
    validation_sample_sufficient: validationSampleSufficient,
    holdout_sample_sufficient: holdoutSampleSufficient,
    development_weight_matches_live_config: developmentWeightMatchesLiveConfig,
    development_used_for_weight_selection: true,
    validation_used_for_selection: false,
    untouched_holdout_used_for_selection: false,
    applied_to_live_scan: true,
    model_version: "GLOBAL_BETA_G3_MARKET_80",
  };
}

export function buildGlobalOwnerG3MarketBlendShadowReport(
  developmentRows: ForecastRow[],
  validationRows: ForecastRow[],
  holdoutRows: ForecastRow[],
): GlobalOwnerG3MarketBlendShadowReport {
  const developmentMarketRows = developmentRows.filter(row => row.market !== null);
  const validationMarketRows = validationRows.filter(row => row.market !== null);
  const holdoutMarketRows = holdoutRows.filter(row => row.market !== null);
  const candidates = GLOBAL_OWNER_G3_MARKET_BLEND_WEIGHTS.map(marketWeight => {
    const rows = developmentMarketRows.map(row => ({
      ...row,
      model: blendGlobalOwnerG3MarketProbabilities(row.model, row.market!, marketWeight),
    }));
    return { marketWeight, rows, metrics: calculateMetrics(rows, "model") };
  });
  const comparable = developmentMarketRows.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? candidates.filter(candidate =>
        candidate.metrics.brier_score != null && candidate.metrics.log_loss != null
      )
    : [];
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (left.marketWeight - right.marketWeight)
  );
  const selected = comparable[0];
  const marketWeight = selected?.marketWeight ?? 0;
  const apply = (rows: ForecastRow[]) => rows.filter(row => row.market !== null).map(row => ({
    ...row,
    model: blendGlobalOwnerG3MarketProbabilities(row.model, row.market!, marketWeight),
  }));
  const selectedDevelopmentRows = selected?.rows ?? developmentMarketRows;
  const selectedValidationRows = apply(validationRows);
  const selectedHoldoutRows = apply(holdoutRows);
  const validationModel = calculateMetrics(selectedValidationRows, "model");
  const validationBaseline = calculateMetrics(validationMarketRows, "baseline");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const holdoutModel = calculateMetrics(selectedHoldoutRows, "model");
  const holdoutBaseline = calculateMetrics(holdoutMarketRows, "baseline");
  const holdoutMarket = calculateMetrics(holdoutMarketRows, "market");
  const withinUnchangedTolerance = (
    candidate: GlobalOwnerG3Metrics,
    comparator: GlobalOwnerG3Metrics,
  ): boolean => Boolean(
    candidate.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    candidate.sample === comparator.sample &&
    candidate.brier_score != null && comparator.brier_score != null &&
    candidate.log_loss != null && comparator.log_loss != null &&
    candidate.top_label_ece != null && comparator.top_label_ece != null &&
    candidate.brier_score <= comparator.brier_score + 0.01 &&
    candidate.log_loss <= comparator.log_loss + 0.02 &&
    candidate.top_label_ece <= comparator.top_label_ece + 0.03
  );
  const selectedCandidateMeetsRules = Boolean(
    selected &&
    withinUnchangedTolerance(validationModel, validationBaseline) &&
    withinUnchangedTolerance(validationModel, validationMarket) &&
    withinUnchangedTolerance(holdoutModel, holdoutBaseline) &&
    withinUnchangedTolerance(holdoutModel, holdoutMarket)
  );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT_MARKET_QUOTES",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    development_quote_sample: developmentMarketRows.length,
    selected_market_weight: selected?.marketWeight ?? null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      market_weight: candidate.marketWeight,
      development_brier_score: candidate.metrics.brier_score,
      development_log_loss: candidate.metrics.log_loss,
      development_top_label_ece: candidate.metrics.top_label_ece,
    })),
    development: calculateMetrics(selectedDevelopmentRows, "model"),
    validation: validationModel,
    untouched_holdout: holdoutModel,
    validation_baseline: validationBaseline,
    validation_market: validationMarket,
    untouched_holdout_baseline: holdoutBaseline,
    untouched_holdout_market: holdoutMarket,
    selected_candidate_meets_unchanged_model_and_market_rules: selectedCandidateMeetsRules,
    holdout_used_for_selection: false,
    validation_used_for_selection: false,
    applied_to_live_scan: false,
  };
}

export interface GlobalOwnerG3DixonColesTemperatureShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  base_options: {
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
  };
  selected_options: {
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
    dixon_coles_rho: number;
    probability_temperature: number;
  } | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    dixon_coles_rho: number;
    probability_temperature: number;
    development_brier_score: number | null;
    development_log_loss: number | null;
    development_top_label_ece: number | null;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  holdout_used_for_selection: false;
  validation_used_for_selection: false;
  market_used_for_selection: false;
  applied_to_live_scan: false;
}

const GLOBAL_OWNER_G3_DIXON_COLES_RHO_CANDIDATES = [-0.15, -0.10, -0.05, 0, 0.05] as const;
const GLOBAL_OWNER_G3_PROBABILITY_TEMPERATURE_CANDIDATES = [0.8, 1, 1.15, 1.35, 1.6] as const;

/**
 * Shadow-only second-stage model experiment.
 *
 * The recency/venue pair is frozen from its independent development-only
 * study. Dixon-Coles rho and 1X2 temperature are then selected on development
 * outcomes only. Validation, untouched holdout and market quotes are never
 * consulted during selection and this configuration is not applied live.
 */
export function buildGlobalOwnerG3DixonColesTemperatureShadowReport(
  developmentTargets: HistoricalMatchRow[],
  validationTargets: HistoricalMatchRow[],
  holdoutTargets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  recencyParameterShadow: GlobalOwnerG3RecencyParameterShadowReport,
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
): GlobalOwnerG3DixonColesTemperatureShadowReport {
  const baseOptions = recencyParameterShadow.selected_options ?? {
    recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
    venue_shrinkage_matches: 4,
  };
  // Reuse strict-cutoff team forms. Only the probability model parameters differ.
  const developmentPrepared = prepareGlobalOwnerG3Targets(developmentTargets, history);
  const validationPrepared = prepareGlobalOwnerG3Targets(validationTargets, history);
  const holdoutPrepared = prepareGlobalOwnerG3Targets(holdoutTargets, history);
  const candidates = GLOBAL_OWNER_G3_DIXON_COLES_RHO_CANDIDATES.flatMap(dixonColesRho =>
    GLOBAL_OWNER_G3_PROBABILITY_TEMPERATURE_CANDIDATES.map(probabilityTemperature => {
      const options = {
        ...baseOptions,
        dixon_coles_rho: dixonColesRho,
        probability_temperature: probabilityTemperature,
      };
      const rows = evaluatePreparedGlobalOwnerG3Targets(
        developmentPrepared,
        marketProbabilitiesByFixture,
        options,
      );
      return { options, rows, metrics: calculateMetrics(rows, "model") };
    }),
  );
  const comparable = candidates.filter(candidate =>
    candidate.metrics.brier_score != null &&
    candidate.metrics.log_loss != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (Math.abs(left.options.dixon_coles_rho) - Math.abs(right.options.dixon_coles_rho)) ||
    (Math.abs(left.options.probability_temperature - 1) -
      Math.abs(right.options.probability_temperature - 1)) ||
    (left.options.dixon_coles_rho - right.options.dixon_coles_rho) ||
    (left.options.probability_temperature - right.options.probability_temperature)
  );
  const selected = developmentPrepared.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const options = selected?.options ?? {
    ...baseOptions,
    dixon_coles_rho: 0,
    probability_temperature: 1,
  };
  const validation = evaluatePreparedGlobalOwnerG3Targets(
    validationPrepared,
    marketProbabilitiesByFixture,
    options,
  );
  const holdout = evaluatePreparedGlobalOwnerG3Targets(
    holdoutPrepared,
    marketProbabilitiesByFixture,
    options,
  );
  const fallbackDevelopment = selected ? selected.rows :
    evaluatePreparedGlobalOwnerG3Targets(
      developmentPrepared,
      marketProbabilitiesByFixture,
      options,
    );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    base_options: { ...baseOptions },
    selected_options: selected ? { ...selected.options } : null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      dixon_coles_rho: candidate.options.dixon_coles_rho,
      probability_temperature: candidate.options.probability_temperature,
      development_brier_score: candidate.metrics.brier_score,
      development_log_loss: candidate.metrics.log_loss,
      development_top_label_ece: candidate.metrics.top_label_ece,
    })),
    development: calculateMetrics(fallbackDevelopment, "model"),
    validation: calculateMetrics(validation, "model"),
    untouched_holdout: calculateMetrics(holdout, "model"),
    validation_market: calculateMetrics(validation, "market"),
    untouched_holdout_market: calculateMetrics(holdout, "market"),
    holdout_used_for_selection: false,
    validation_used_for_selection: false,
    market_used_for_selection: false,
    applied_to_live_scan: false,
  };
}


export interface GlobalOwnerG3EloBlendShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
  selection_method: "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER";
  candidate_count: number;
  selected_elo_blend_weight: number | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    elo_blend_weight: number;
    development: GlobalOwnerG3Metrics;
    development_elo_coverage: number;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_model_same_market_sample: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_model_same_market_sample: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  validation_elo_coverage: number;
  untouched_holdout_elo_coverage: number;
  selected_candidate_meets_unchanged_model_and_market_rules: boolean;
  validation_used_for_selection: false;
  untouched_holdout_used_for_selection: false;
  applied_to_live_scan: false;
}

/**
 * Diagnostic-only Elo blend challenger. The chronological Elo state is built
 * once per exact competition and each target; candidate weights reuse those
 * precomputed expectations. Only development outcomes select the weight.
 * Validation and untouched holdout are evaluated after the weight is frozen.
 */
export function buildGlobalOwnerG3EloBlendShadowReport(
  developmentTargets: HistoricalMatchRow[],
  validationTargets: HistoricalMatchRow[],
  holdoutTargets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
): GlobalOwnerG3EloBlendShadowReport {
  const allTargets = [...developmentTargets, ...validationTargets, ...holdoutTargets];
  const eloExpectations = buildGlobalOwnerG3EloExpectations(allTargets, history);
  const developmentPrepared = prepareGlobalOwnerG3Targets(developmentTargets, history, eloExpectations);
  const validationPrepared = prepareGlobalOwnerG3Targets(validationTargets, history, eloExpectations);
  const holdoutPrepared = prepareGlobalOwnerG3Targets(holdoutTargets, history, eloExpectations);
  const baseOptions = { recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS };
  const candidates = GLOBAL_OWNER_G3_ELO_BLEND_WEIGHTS.map(eloBlendWeight => {
    const rows = evaluatePreparedGlobalOwnerG3Targets(
      developmentPrepared,
      new Map(),
      { ...baseOptions, elo_blend_weight: eloBlendWeight },
    );
    return {
      eloBlendWeight,
      rows,
      metrics: calculateMetrics(rows, "model"),
      eloCoverage: developmentPrepared.filter(target => target.elo_home_expectation != null).length,
    };
  });
  const comparable = candidates.filter(candidate =>
    candidate.metrics.log_loss != null && candidate.metrics.brier_score != null
  );
  comparable.sort((left, right) =>
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.eloBlendWeight - right.eloBlendWeight)
  );
  const selected = developmentPrepared.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const selectedWeight = selected?.eloBlendWeight ?? 0;
  const selectedOptions = { ...baseOptions, elo_blend_weight: selectedWeight };
  const validationRows = evaluatePreparedGlobalOwnerG3Targets(
    validationPrepared,
    marketProbabilitiesByFixture,
    selectedOptions,
  );
  const holdoutRows = evaluatePreparedGlobalOwnerG3Targets(
    holdoutPrepared,
    marketProbabilitiesByFixture,
    selectedOptions,
  );
  const selectedDevelopmentRows = selected?.rows ?? evaluatePreparedGlobalOwnerG3Targets(
    developmentPrepared,
    new Map(),
    baseOptions,
  );
  const validationMarketRows = validationRows.filter(row => row.market !== null);
  const holdoutMarketRows = holdoutRows.filter(row => row.market !== null);
  const validationModelSameSample = calculateMetrics(validationMarketRows, "model");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const holdoutModelSameSample = calculateMetrics(holdoutMarketRows, "model");
  const holdoutMarket = calculateMetrics(holdoutMarketRows, "market");
  const validationMetrics = calculateMetrics(validationRows, "model");
  const holdoutMetrics = calculateMetrics(holdoutRows, "model");
  const validationBaseline = calculateMetrics(validationRows, "baseline");
  const holdoutBaseline = calculateMetrics(holdoutRows, "baseline");
  const enoughSamples = validationMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const selectedCandidateMeetsRules = Boolean(
    enoughSamples &&
    validationMetrics.brier_score != null && validationBaseline.brier_score != null &&
    holdoutMetrics.brier_score != null && holdoutBaseline.brier_score != null &&
    validationMetrics.log_loss != null && validationBaseline.log_loss != null &&
    holdoutMetrics.log_loss != null && holdoutBaseline.log_loss != null &&
    validationMetrics.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutMetrics.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationMetrics.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutMetrics.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationMetrics.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutMetrics.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationMetrics.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutMetrics.top_label_ece <= holdoutBaseline.top_label_ece + 0.03 &&
    validationModelSameSample.brier_score != null && validationMarket.brier_score != null &&
    holdoutModelSameSample.brier_score != null && holdoutMarket.brier_score != null &&
    validationModelSameSample.log_loss != null && validationMarket.log_loss != null &&
    holdoutModelSameSample.log_loss != null && holdoutMarket.log_loss != null &&
    validationModelSameSample.top_label_ece != null && validationMarket.top_label_ece != null &&
    holdoutModelSameSample.top_label_ece != null && holdoutMarket.top_label_ece != null &&
    validationModelSameSample.sample === validationMarket.sample &&
    holdoutModelSameSample.sample === holdoutMarket.sample &&
    validationModelSameSample.brier_score <= validationMarket.brier_score + 0.01 &&
    holdoutModelSameSample.brier_score <= holdoutMarket.brier_score + 0.01 &&
    validationModelSameSample.log_loss <= validationMarket.log_loss + 0.02 &&
    holdoutModelSameSample.log_loss <= holdoutMarket.log_loss + 0.02 &&
    validationModelSameSample.top_label_ece <= validationMarket.top_label_ece + 0.03 &&
    holdoutModelSameSample.top_label_ece <= holdoutMarket.top_label_ece + 0.03
  );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT",
    selection_method: "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER",
    candidate_count: candidates.length,
    selected_elo_blend_weight: selected?.eloBlendWeight ?? null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      elo_blend_weight: candidate.eloBlendWeight,
      development: candidate.metrics,
      development_elo_coverage: candidate.eloCoverage,
    })),
    development: calculateMetrics(selectedDevelopmentRows, "model"),
    validation: validationMetrics,
    untouched_holdout: holdoutMetrics,
    validation_model_same_market_sample: validationModelSameSample,
    validation_market: validationMarket,
    untouched_holdout_model_same_market_sample: holdoutModelSameSample,
    untouched_holdout_market: holdoutMarket,
    validation_elo_coverage: validationPrepared.filter(target => target.elo_home_expectation != null).length,
    untouched_holdout_elo_coverage: holdoutPrepared.filter(target => target.elo_home_expectation != null).length,
    selected_candidate_meets_unchanged_model_and_market_rules: selectedCandidateMeetsRules,
    validation_used_for_selection: false,
    untouched_holdout_used_for_selection: false,
    applied_to_live_scan: false,
  };
}


export interface GlobalOwnerG3XgBlendShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT_XG";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  selected_xg_blend_weight: number | null;
  development_targets: number;
  development_with_complete_xg: number;
  validation_targets: number;
  validation_with_complete_xg: number;
  untouched_holdout_targets: number;
  untouched_holdout_with_complete_xg: number;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    xg_blend_weight: number;
    development: GlobalOwnerG3Metrics;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_baseline: GlobalOwnerG3Metrics;
  untouched_holdout_baseline: GlobalOwnerG3Metrics;
  validation_model_same_market_sample: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_model_same_market_sample: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  selected_candidate_meets_unchanged_model_and_market_rules: boolean;
  validation_used_for_selection: false;
  untouched_holdout_used_for_selection: false;
  market_used_for_selection: false;
  applied_to_live_scan: false;
}

const GLOBAL_OWNER_G3_XG_BLEND_CANDIDATES = [0.1, 0.2, 0.3, 0.4] as const;

function hasCompleteGlobalOwnerG3Xg(target: PreparedGlobalOwnerG3Target): boolean {
  return target.home.xg_matches >= 4 &&
    target.away.xg_matches >= 4 &&
    target.home.avg_xg_for != null &&
    target.home.avg_xg_against != null &&
    target.away.avg_xg_for != null &&
    target.away.avg_xg_against != null;
}

/**
 * Shadow-only xG blend study. A fixed xG-complete subset is selected before
 * tuning, the weight is chosen only on chronological development outcomes,
 * and the frozen weight is evaluated on later validation/holdout partitions.
 * Missing paired xG data never causes a fallback to an xG-labelled prediction.
 */
export function buildGlobalOwnerG3XgBlendShadowReport(
  developmentTargets: HistoricalMatchRow[],
  validationTargets: HistoricalMatchRow[],
  holdoutTargets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
): GlobalOwnerG3XgBlendShadowReport {
  const developmentPrepared = prepareGlobalOwnerG3Targets(developmentTargets, history)
    .filter(hasCompleteGlobalOwnerG3Xg);
  const validationPrepared = prepareGlobalOwnerG3Targets(validationTargets, history)
    .filter(hasCompleteGlobalOwnerG3Xg);
  const holdoutPrepared = prepareGlobalOwnerG3Targets(holdoutTargets, history)
    .filter(hasCompleteGlobalOwnerG3Xg);
  const baseOptions = {
    recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
    venue_shrinkage_matches: 4,
  };
  const candidates = GLOBAL_OWNER_G3_XG_BLEND_CANDIDATES.map(xgBlendWeight => {
    const rows = evaluatePreparedGlobalOwnerG3Targets(
      developmentPrepared,
      marketProbabilitiesByFixture,
      { ...baseOptions, xg_blend_weight: xgBlendWeight },
    );
    return {
      xgBlendWeight,
      rows,
      metrics: calculateMetrics(rows, "model"),
    };
  });
  const comparable = candidates.filter(candidate =>
    candidate.metrics.brier_score != null &&
    candidate.metrics.log_loss != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (left.xgBlendWeight - right.xgBlendWeight)
  );
  const selected = developmentPrepared.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const selectedOptions = {
    ...baseOptions,
    ...(selected ? { xg_blend_weight: selected.xgBlendWeight } : {}),
  };
  const developmentRows = selected?.rows ?? evaluatePreparedGlobalOwnerG3Targets(
    developmentPrepared, marketProbabilitiesByFixture, baseOptions,
  );
  const validationRows = evaluatePreparedGlobalOwnerG3Targets(
    validationPrepared, marketProbabilitiesByFixture, selectedOptions,
  );
  const holdoutRows = evaluatePreparedGlobalOwnerG3Targets(
    holdoutPrepared, marketProbabilitiesByFixture, selectedOptions,
  );
  const validationMarketRows = validationRows.filter(row => row.market !== null);
  const holdoutMarketRows = holdoutRows.filter(row => row.market !== null);
  const validationModelSameSample = calculateMetrics(validationMarketRows, "model");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const holdoutModelSameSample = calculateMetrics(holdoutMarketRows, "model");
  const holdoutMarket = calculateMetrics(holdoutMarketRows, "market");
  const validationMetrics = calculateMetrics(validationRows, "model");
  const holdoutMetrics = calculateMetrics(holdoutRows, "model");
  const validationBaseline = calculateMetrics(validationRows, "baseline");
  const holdoutBaseline = calculateMetrics(holdoutRows, "baseline");
  const enoughSamples =
    validationMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const meetsRules = Boolean(
    selected && enoughSamples &&
    validationMetrics.brier_score != null && validationBaseline.brier_score != null &&
    holdoutMetrics.brier_score != null && holdoutBaseline.brier_score != null &&
    validationMetrics.log_loss != null && validationBaseline.log_loss != null &&
    holdoutMetrics.log_loss != null && holdoutBaseline.log_loss != null &&
    validationMetrics.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutMetrics.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationMetrics.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutMetrics.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationMetrics.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutMetrics.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationMetrics.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutMetrics.top_label_ece <= holdoutBaseline.top_label_ece + 0.03 &&
    validationModelSameSample.brier_score != null && validationMarket.brier_score != null &&
    holdoutModelSameSample.brier_score != null && holdoutMarket.brier_score != null &&
    validationModelSameSample.log_loss != null && validationMarket.log_loss != null &&
    holdoutModelSameSample.log_loss != null && holdoutMarket.log_loss != null &&
    validationModelSameSample.top_label_ece != null && validationMarket.top_label_ece != null &&
    holdoutModelSameSample.top_label_ece != null && holdoutMarket.top_label_ece != null &&
    validationModelSameSample.sample === validationMarket.sample &&
    holdoutModelSameSample.sample === holdoutMarket.sample &&
    validationModelSameSample.brier_score <= validationMarket.brier_score + 0.01 &&
    holdoutModelSameSample.brier_score <= holdoutMarket.brier_score + 0.01 &&
    validationModelSameSample.log_loss <= validationMarket.log_loss + 0.02 &&
    holdoutModelSameSample.log_loss <= holdoutMarket.log_loss + 0.02 &&
    validationModelSameSample.top_label_ece <= validationMarket.top_label_ece + 0.03 &&
    holdoutModelSameSample.top_label_ece <= holdoutMarket.top_label_ece + 0.03
  );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT_XG",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    selected_xg_blend_weight: selected?.xgBlendWeight ?? null,
    development_targets: developmentTargets.length,
    development_with_complete_xg: developmentPrepared.length,
    validation_targets: validationTargets.length,
    validation_with_complete_xg: validationPrepared.length,
    untouched_holdout_targets: holdoutTargets.length,
    untouched_holdout_with_complete_xg: holdoutPrepared.length,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      xg_blend_weight: candidate.xgBlendWeight,
      development: candidate.metrics,
    })),
    development: calculateMetrics(developmentRows, "model"),
    validation: validationMetrics,
    untouched_holdout: holdoutMetrics,
    validation_baseline: validationBaseline,
    untouched_holdout_baseline: holdoutBaseline,
    validation_model_same_market_sample: validationModelSameSample,
    validation_market: validationMarket,
    untouched_holdout_model_same_market_sample: holdoutModelSameSample,
    untouched_holdout_market: holdoutMarket,
    selected_candidate_meets_unchanged_model_and_market_rules: meetsRules,
    validation_used_for_selection: false,
    untouched_holdout_used_for_selection: false,
    market_used_for_selection: false,
    applied_to_live_scan: false,
  };
}


export interface GlobalOwnerG3LeagueBaselineShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT_BASELINES";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  selected_options: {
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
  } | null;
  development_targets: number;
  development_with_league_baseline: number;
  validation_targets: number;
  validation_with_league_baseline: number;
  untouched_holdout_targets: number;
  untouched_holdout_with_league_baseline: number;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    recency_half_life_days: number;
    venue_shrinkage_matches: number;
    development: GlobalOwnerG3Metrics;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_baseline: GlobalOwnerG3Metrics;
  untouched_holdout_baseline: GlobalOwnerG3Metrics;
  validation_model_same_market_sample: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_model_same_market_sample: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  selected_candidate_meets_unchanged_model_and_market_rules: boolean;
  validation_used_for_selection: false;
  untouched_holdout_used_for_selection: false;
  market_used_for_selection: false;
  applied_to_live_scan: false;
}

const GLOBAL_OWNER_G3_LEAGUE_BASELINE_HALF_LIFE_CANDIDATES = [90, 180, 365] as const;
const GLOBAL_OWNER_G3_LEAGUE_BASELINE_SHRINKAGE_CANDIDATES = [2, 4, 8] as const;

/**
 * Shadow-only league-normalized Poisson challenger. Competition means are
 * calculated from exact-country/competition completed results that were
 * available at least three hours before each target kickoff. Candidates are
 * selected on development Brier only, frozen, then checked on later splits.
 */
export function buildGlobalOwnerG3LeagueBaselineShadowReport(
  developmentTargets: HistoricalMatchRow[],
  validationTargets: HistoricalMatchRow[],
  holdoutTargets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
  marketProbabilitiesByFixture: ReadonlyMap<string, [number, number, number]> = new Map(),
): GlobalOwnerG3LeagueBaselineShadowReport {
  const developmentPrepared = prepareGlobalOwnerG3Targets(developmentTargets, history, new Map(), true)
    .filter(target => target.league_home_goals_avg != null && target.league_away_goals_avg != null);
  const validationPrepared = prepareGlobalOwnerG3Targets(validationTargets, history, new Map(), true)
    .filter(target => target.league_home_goals_avg != null && target.league_away_goals_avg != null);
  const holdoutPrepared = prepareGlobalOwnerG3Targets(holdoutTargets, history, new Map(), true)
    .filter(target => target.league_home_goals_avg != null && target.league_away_goals_avg != null);
  const candidates = GLOBAL_OWNER_G3_LEAGUE_BASELINE_HALF_LIFE_CANDIDATES.flatMap(recencyHalfLifeDays =>
    GLOBAL_OWNER_G3_LEAGUE_BASELINE_SHRINKAGE_CANDIDATES.map(venueShrinkageMatches => {
      const options = { recency_half_life_days: recencyHalfLifeDays, venue_shrinkage_matches: venueShrinkageMatches };
      const rows = evaluatePreparedGlobalOwnerG3Targets(
        developmentPrepared, new Map(), options, true,
      );
      return { options, rows, metrics: calculateMetrics(rows, "model") };
    }),
  );
  const comparable = candidates.filter(candidate =>
    candidate.metrics.brier_score != null &&
    candidate.metrics.log_loss != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (Math.abs(left.options.recency_half_life_days - GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS) -
      Math.abs(right.options.recency_half_life_days - GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS)) ||
    (Math.abs(left.options.venue_shrinkage_matches - 4) -
      Math.abs(right.options.venue_shrinkage_matches - 4))
  );
  const selected = developmentPrepared.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const options = selected?.options ?? {
    recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
    venue_shrinkage_matches: 4,
  };
  const developmentRows = selected?.rows ?? evaluatePreparedGlobalOwnerG3Targets(
    developmentPrepared, new Map(), options, true,
  );
  const validationRows = evaluatePreparedGlobalOwnerG3Targets(
    validationPrepared, marketProbabilitiesByFixture, options, true,
  );
  const holdoutRows = evaluatePreparedGlobalOwnerG3Targets(
    holdoutPrepared, marketProbabilitiesByFixture, options, true,
  );
  const validationMetrics = calculateMetrics(validationRows, "model");
  const holdoutMetrics = calculateMetrics(holdoutRows, "model");
  const validationBaseline = calculateMetrics(validationRows, "baseline");
  const holdoutBaseline = calculateMetrics(holdoutRows, "baseline");
  const validationMarketRows = validationRows.filter(row => row.market !== null);
  const holdoutMarketRows = holdoutRows.filter(row => row.market !== null);
  const validationModelSameMarketSample = calculateMetrics(validationMarketRows, "model");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const holdoutModelSameMarketSample = calculateMetrics(holdoutMarketRows, "model");
  const holdoutMarket = calculateMetrics(holdoutMarketRows, "market");
  const enoughSamples =
    validationMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMetrics.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const meetsRules = Boolean(
    selected && enoughSamples &&
    validationMetrics.brier_score != null && validationBaseline.brier_score != null &&
    holdoutMetrics.brier_score != null && holdoutBaseline.brier_score != null &&
    validationMetrics.log_loss != null && validationBaseline.log_loss != null &&
    holdoutMetrics.log_loss != null && holdoutBaseline.log_loss != null &&
    validationMetrics.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutMetrics.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationMetrics.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutMetrics.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationMetrics.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutMetrics.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationMetrics.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutMetrics.top_label_ece <= holdoutBaseline.top_label_ece + 0.03 &&
    validationModelSameMarketSample.brier_score != null && validationMarket.brier_score != null &&
    holdoutModelSameMarketSample.brier_score != null && holdoutMarket.brier_score != null &&
    validationModelSameMarketSample.log_loss != null && validationMarket.log_loss != null &&
    holdoutModelSameMarketSample.log_loss != null && holdoutMarket.log_loss != null &&
    validationModelSameMarketSample.top_label_ece != null && validationMarket.top_label_ece != null &&
    holdoutModelSameMarketSample.top_label_ece != null && holdoutMarket.top_label_ece != null &&
    validationModelSameMarketSample.sample === validationMarket.sample &&
    holdoutModelSameMarketSample.sample === holdoutMarket.sample &&
    validationModelSameMarketSample.brier_score <= validationMarket.brier_score + 0.01 &&
    holdoutModelSameMarketSample.brier_score <= holdoutMarket.brier_score + 0.01 &&
    validationModelSameMarketSample.log_loss <= validationMarket.log_loss + 0.02 &&
    holdoutModelSameMarketSample.log_loss <= holdoutMarket.log_loss + 0.02 &&
    validationModelSameMarketSample.top_label_ece <= validationMarket.top_label_ece + 0.03 &&
    holdoutModelSameMarketSample.top_label_ece <= holdoutMarket.top_label_ece + 0.03
  );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT_BASELINES",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    selected_options: selected ? { ...selected.options } : null,
    development_targets: developmentTargets.length,
    development_with_league_baseline: developmentPrepared.length,
    validation_targets: validationTargets.length,
    validation_with_league_baseline: validationPrepared.length,
    untouched_holdout_targets: holdoutTargets.length,
    untouched_holdout_with_league_baseline: holdoutPrepared.length,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      recency_half_life_days: candidate.options.recency_half_life_days,
      venue_shrinkage_matches: candidate.options.venue_shrinkage_matches,
      development: candidate.metrics,
    })),
    development: calculateMetrics(developmentRows, "model"),
    validation: validationMetrics,
    untouched_holdout: holdoutMetrics,
    validation_baseline: validationBaseline,
    untouched_holdout_baseline: holdoutBaseline,
    validation_model_same_market_sample: validationModelSameMarketSample,
    validation_market: validationMarket,
    untouched_holdout_model_same_market_sample: holdoutModelSameMarketSample,
    untouched_holdout_market: holdoutMarket,
    selected_candidate_meets_unchanged_model_and_market_rules: meetsRules,
    validation_used_for_selection: false,
    untouched_holdout_used_for_selection: false,
    market_used_for_selection: false,
    applied_to_live_scan: false,
  };
}


export interface GlobalOwnerG3DrawCalibrationShadowReport {
  status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
  selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS";
  candidate_count: number;
  selected_draw_odds_multiplier: number | null;
  development_selection_metrics: GlobalOwnerG3Metrics | null;
  candidates: Array<{
    draw_odds_multiplier: number;
    development: GlobalOwnerG3Metrics;
  }>;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  validation_baseline: GlobalOwnerG3Metrics;
  untouched_holdout_baseline: GlobalOwnerG3Metrics;
  validation_model_same_market_sample: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout_model_same_market_sample: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  selected_candidate_meets_unchanged_model_and_market_rules: boolean;
  validation_used_for_selection: false;
  untouched_holdout_used_for_selection: false;
  market_used_for_selection: false;
  applied_to_live_scan: false;
}

const GLOBAL_OWNER_G3_DRAW_ODDS_MULTIPLIERS = [0.7, 0.85, 1, 1.15, 1.3, 1.5] as const;

/**
 * Apply a draw-odds multiplier by changing only the unnormalised draw mass,
 * then renormalizing the 1X2 vector. This is diagnostic calibration, not a
 * prediction-engine default.
 */
function scaleGlobalOwnerG3DrawProbability(
  probabilities: [number, number, number],
  multiplier: number,
): [number, number, number] {
  if (!Number.isFinite(multiplier) || multiplier < 0.5 || multiplier > 2) {
    return probabilities;
  }
  const scaled: [number, number, number] = [
    Math.max(0, probabilities[0]),
    Math.max(0, probabilities[1]) * multiplier,
    Math.max(0, probabilities[2]),
  ];
  const total = scaled[0] + scaled[1] + scaled[2];
  if (!Number.isFinite(total) || total <= 0) return probabilities;
  return [scaled[0] / total, scaled[1] / total, scaled[2] / total];
}

/**
 * Selects a draw-only probability adjustment using development Brier score,
 * freezes it, and then evaluates validation/holdout and same-sample markets.
 * It cannot use market probabilities for selection or change live scanning.
 */
export function buildGlobalOwnerG3DrawCalibrationShadowReport(
  developmentRows: ForecastRow[],
  validationRows: ForecastRow[],
  holdoutRows: ForecastRow[],
): GlobalOwnerG3DrawCalibrationShadowReport {
  const candidates = GLOBAL_OWNER_G3_DRAW_ODDS_MULTIPLIERS.map(drawOddsMultiplier => {
    const rows = developmentRows.map(row => ({
      ...row,
      model: scaleGlobalOwnerG3DrawProbability(row.model, drawOddsMultiplier),
    }));
    return {
      drawOddsMultiplier,
      rows,
      metrics: calculateMetrics(rows, "model"),
    };
  });
  const comparable = candidates.filter(candidate =>
    candidate.metrics.brier_score != null &&
    candidate.metrics.log_loss != null &&
    candidate.metrics.top_label_ece != null
  );
  comparable.sort((left, right) =>
    (left.metrics.brier_score! - right.metrics.brier_score!) ||
    (left.metrics.log_loss! - right.metrics.log_loss!) ||
    (Math.abs(left.drawOddsMultiplier - 1) - Math.abs(right.drawOddsMultiplier - 1)) ||
    (left.drawOddsMultiplier - right.drawOddsMultiplier)
  );
  const selected = developmentRows.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS
    ? comparable[0]
    : undefined;
  const multiplier = selected?.drawOddsMultiplier ?? 1;
  const apply = (rows: ForecastRow[]) => rows.map(row => ({
    ...row,
    model: scaleGlobalOwnerG3DrawProbability(row.model, multiplier),
  }));
  const selectedDevelopmentRows = selected?.rows ?? developmentRows;
  const validation = apply(validationRows);
  const holdout = apply(holdoutRows);
  const validationModel = calculateMetrics(validation, "model");
  const holdoutModel = calculateMetrics(holdout, "model");
  const validationBaseline = calculateMetrics(validation, "baseline");
  const holdoutBaseline = calculateMetrics(holdout, "baseline");
  const validationMarketRows = validation.filter(row => row.market !== null);
  const holdoutMarketRows = holdout.filter(row => row.market !== null);
  const validationModelSameMarket = calculateMetrics(validationMarketRows, "model");
  const validationMarket = calculateMetrics(validationMarketRows, "market");
  const holdoutModelSameMarket = calculateMetrics(holdoutMarketRows, "model");
  const holdoutMarket = calculateMetrics(holdoutMarketRows, "market");
  const enoughSamples =
    validationModel.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutModel.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const meetsRules = Boolean(
    selected && enoughSamples &&
    validationModel.brier_score != null && validationBaseline.brier_score != null &&
    holdoutModel.brier_score != null && holdoutBaseline.brier_score != null &&
    validationModel.log_loss != null && validationBaseline.log_loss != null &&
    holdoutModel.log_loss != null && holdoutBaseline.log_loss != null &&
    validationModel.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutModel.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationModel.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutModel.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationModel.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutModel.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationModel.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutModel.top_label_ece <= holdoutBaseline.top_label_ece + 0.03 &&
    validationModelSameMarket.brier_score != null && validationMarket.brier_score != null &&
    holdoutModelSameMarket.brier_score != null && holdoutMarket.brier_score != null &&
    validationModelSameMarket.log_loss != null && validationMarket.log_loss != null &&
    holdoutModelSameMarket.log_loss != null && holdoutMarket.log_loss != null &&
    validationModelSameMarket.top_label_ece != null && validationMarket.top_label_ece != null &&
    holdoutModelSameMarket.top_label_ece != null && holdoutMarket.top_label_ece != null &&
    validationModelSameMarket.sample === validationMarket.sample &&
    holdoutModelSameMarket.sample === holdoutMarket.sample &&
    validationModelSameMarket.brier_score <= validationMarket.brier_score + 0.01 &&
    holdoutModelSameMarket.brier_score <= holdoutMarket.brier_score + 0.01 &&
    validationModelSameMarket.log_loss <= validationMarket.log_loss + 0.02 &&
    holdoutModelSameMarket.log_loss <= holdoutMarket.log_loss + 0.02 &&
    validationModelSameMarket.top_label_ece <= validationMarket.top_label_ece + 0.03 &&
    holdoutModelSameMarket.top_label_ece <= holdoutMarket.top_label_ece + 0.03
  );
  return {
    status: selected ? "COMPLETE" : "INSUFFICIENT_DEVELOPMENT",
    selection_method: "MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS",
    candidate_count: candidates.length,
    selected_draw_odds_multiplier: selected?.drawOddsMultiplier ?? null,
    development_selection_metrics: selected?.metrics ?? null,
    candidates: candidates.map(candidate => ({
      draw_odds_multiplier: candidate.drawOddsMultiplier,
      development: candidate.metrics,
    })),
    development: calculateMetrics(selectedDevelopmentRows, "model"),
    validation: validationModel,
    untouched_holdout: holdoutModel,
    validation_baseline: validationBaseline,
    untouched_holdout_baseline: holdoutBaseline,
    validation_model_same_market_sample: validationModelSameMarket,
    validation_market: validationMarket,
    untouched_holdout_model_same_market_sample: holdoutModelSameMarket,
    untouched_holdout_market: holdoutMarket,
    selected_candidate_meets_unchanged_model_and_market_rules: meetsRules,
    validation_used_for_selection: false,
    untouched_holdout_used_for_selection: false,
    market_used_for_selection: false,
    applied_to_live_scan: false,
  };
}

export interface GlobalOwnerG3ProductionMarketBlendReport {
  status: "PASS" | "BLOCKED_DEVELOPMENT_WEIGHT_MISMATCH" | "BLOCKED_INSUFFICIENT_MARKET_SAMPLE" | "BLOCKED_MODEL_OR_MARKET_METRICS";
  production_market_weight: number;
  development_selected_market_weight: number | null;
  development_quote_sample: number;
  development: GlobalOwnerG3Metrics;
  validation: GlobalOwnerG3Metrics;
  validation_baseline: GlobalOwnerG3Metrics;
  validation_market: GlobalOwnerG3Metrics;
  untouched_holdout: GlobalOwnerG3Metrics;
  untouched_holdout_baseline: GlobalOwnerG3Metrics;
  untouched_holdout_market: GlobalOwnerG3Metrics;
  validation_passes_baseline: boolean;
  validation_passes_market: boolean;
  holdout_passes_baseline: boolean;
  holdout_passes_market: boolean;
  validation_sample_sufficient: boolean;
  holdout_sample_sufficient: boolean;
  development_weight_matches_live_config: boolean;
  development_used_for_weight_selection: true;
  validation_used_for_selection: false;
  untouched_holdout_used_for_selection: false;
  applied_to_live_scan: true;
  model_version: "GLOBAL_BETA_G3_MARKET_80";
}

export interface GlobalOwnerG3Report {
  gate: "PASS" | "BLOCKED_INSUFFICIENT_OWNER_HISTORY" | "BLOCKED_MODEL_OR_SAMPLE" | "BLOCKED_MARKET_COMPARISON_UNAVAILABLE";
  owner_verified_history_fixtures: number;
  duplicate_fixture_ids_removed: number;
  development: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  validation: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  untouched_holdout: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  temperature_calibration_shadow: GlobalOwnerG3TemperatureShadowReport;
  temperature_ece_shadow: GlobalOwnerG3TemperatureShadowReport;
  recency_parameter_shadow: GlobalOwnerG3RecencyParameterShadowReport;
  market_blend_shadow: GlobalOwnerG3MarketBlendShadowReport;
  production_market_blend: GlobalOwnerG3ProductionMarketBlendReport;
  dixon_coles_temperature_shadow: GlobalOwnerG3DixonColesTemperatureShadowReport;
  elo_blend_shadow: GlobalOwnerG3EloBlendShadowReport;
  xg_blend_shadow: GlobalOwnerG3XgBlendShadowReport;
  league_baseline_shadow: GlobalOwnerG3LeagueBaselineShadowReport;
  draw_calibration_shadow: GlobalOwnerG3DrawCalibrationShadowReport;
  market_implied_comparison: {
    status: "OWNER_PREMATCH_1X2_QUOTE_CONSENSUS" | "NOT_AVAILABLE";
    sample: number;
    validation_sample: number;
    holdout_sample: number;
    complete_bookmaker_triplets: number;
    development_targets_with_quotes: number;
    validation_targets_with_quotes: number;
    holdout_targets_with_quotes: number;
    validation_model_same_sample: GlobalOwnerG3Metrics;
    validation: GlobalOwnerG3Metrics;
    holdout_model_same_sample: GlobalOwnerG3Metrics;
    untouched_holdout: GlobalOwnerG3Metrics;
  };
  policy: {
    team_history_max: number;
    team_history_min: number;
    recency_half_life_days: number;
    exact_competition_scope: true;
    past_only: true;
    validation_min: number;
    holdout_min: number;
  };
  source_rows_truncated: boolean;
  shared_archive_history_rows_read: number;
  shared_archive_history_duplicates_ignored: number;
  production_coupon_gate: "NOT_APPROVED_REQUIRES_G4_AND_G6";
}

/**
 * Deduplicate the same API-Football event when it exists both as a normal
 * scanned fixture and as a separate API-Football-Global-History row. Prefer
 * the normal scanned row because it retains the exact ODDS D1 match ID and
 * its already-captured prices. Conflicting scores/teams are excluded.
 */
export function deduplicateGlobalOwnerG3Targets(
  rows: GlobalOwnerHistoryInput[],
): GlobalOwnerHistoryInput[] {
  const byId = new Map<string, GlobalOwnerHistoryInput>();
  const byProviderFixture = new Map<string, string>();
  const conflicts = new Set<string>();
  const conflictedProviderKeys = new Set<string>();
  const priority = (row: GlobalOwnerHistoryInput) =>
    String(row.source ?? "").trim().toLowerCase() === "api-football" ? 2 : 1;
  const sameFixture = (left: GlobalOwnerHistoryInput, right: GlobalOwnerHistoryInput) =>
    normalized(left.country) === normalized(right.country) &&
    normalized(left.competition) === normalized(right.competition) &&
    normalized(left.home_team) === normalized(right.home_team) &&
    normalized(left.away_team) === normalized(right.away_team) &&
    Number(left.home_score) === Number(right.home_score) &&
    Number(left.away_score) === Number(right.away_score);
  for (const row of rows) {
    const id = String(row.id ?? "").trim();
    if (!id || !isEligibleGlobalOwnerHistoryRow(row)) continue;
    const existingId = byId.get(id);
    if (existingId && !sameFixture(existingId, row)) {
      conflicts.add(id);
      continue;
    }
    const source = String(row.source ?? "").trim().toLowerCase();
    const externalId = String(row.external_id ?? "").trim();
    const providerKey = externalId && ["api-football", "api-football-global-history"].includes(source)
      ? "api-football:" + externalId
      : "";
    if (providerKey) {
      if (conflictedProviderKeys.has(providerKey)) {
        conflicts.add(id);
        continue;
      }
      const previousId = byProviderFixture.get(providerKey);
      const previous = previousId ? byId.get(previousId) : undefined;
      if (previousId && previous) {
        if (!sameFixture(previous, row)) {
          conflicts.add(previousId);
          conflicts.add(id);
          byProviderFixture.delete(providerKey);
          conflictedProviderKeys.add(providerKey);
        } else if (priority(row) > priority(previous)) {
          byId.delete(previousId);
          byId.set(id, row);
          byProviderFixture.set(providerKey, id);
        }
        continue;
      }
      byProviderFixture.set(providerKey, id);
    }
    if (!existingId) byId.set(id, row);
  }
  for (const id of conflicts) byId.delete(id);
  return [...byId.values()].filter(row => !conflicts.has(String(row.id ?? "")));
}

export function buildGlobalOwnerG3Report(
  rows: GlobalOwnerHistoryInput[],
  options: {
    sourceRowsTruncated?: boolean;
    archiveHistoryRows?: HistoricalMatchRow[];
    marketProbabilitiesByFixture?: ReadonlyMap<string, [number, number, number]>;
    marketCompleteTriplets?: number;
  } = {},
): GlobalOwnerG3Report {
  const canonicalTargets = deduplicateGlobalOwnerG3Targets(rows);
  const byId = new Map<string, HistoricalMatchRow>();
  for (const row of canonicalTargets) {
    const id = String(row.id ?? "").trim();
    if (!id) continue;
    byId.set(id, {
      id,
      home_team: String(row.home_team),
      away_team: String(row.away_team),
      competition: String(row.competition),
      country: String(row.country),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
      home_score: Number(row.home_score),
      away_score: Number(row.away_score),
      source_type: "OWNER_VERIFIED",
    });
  }
  const ownerHistory = [...byId.values()].sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    a.id.localeCompare(b.id)
  );
  const archiveRows = options.archiveHistoryRows ?? [];
  const mergedHistory = mergeEuropeanArchiveHistory(ownerHistory, archiveRows);
  const modelHistory = mergedHistory.rows.sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    a.id.localeCompare(b.id)
  );
  const chronological = splitGlobalOwnerHistoryChronologically(ownerHistory);
  // Only authenticated owner fixtures are forecast targets. Shared archive
  // rows are allowed solely as strictly pre-kickoff model history, matching
  // the production GLOBAL scan's verified + GLOBAL_ARCHIVE input merge.
  const marketProbabilitiesByFixture = options.marketProbabilitiesByFixture ?? new Map();
  const marketQuoteTargetCoverage = {
    development: chronological.development.filter(row =>
      marketProbabilitiesByFixture.has(String(row.id ?? ""))).length,
    validation: chronological.validation.filter(row =>
      marketProbabilitiesByFixture.has(String(row.id ?? ""))).length,
    untouched_holdout: chronological.holdout.filter(row =>
      marketProbabilitiesByFixture.has(String(row.id ?? ""))).length,
  };
  const development = evaluate(chronological.development, modelHistory, marketProbabilitiesByFixture);
  const validation = evaluate(chronological.validation, modelHistory, marketProbabilitiesByFixture);
  const holdout = evaluate(chronological.holdout, modelHistory, marketProbabilitiesByFixture);
  const temperatureCalibrationShadow = buildGlobalOwnerG3TemperatureShadowReport(
    development,
    validation,
    holdout,
    "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER",
  );
  const temperatureEceShadow = buildGlobalOwnerG3TemperatureShadowReport(
    development,
    validation,
    holdout,
    "MIN_DEVELOPMENT_ECE_THEN_BRIER",
  );
  const recencyParameterShadow = buildGlobalOwnerG3RecencyParameterShadowReport(
    chronological.development,
    chronological.validation,
    chronological.holdout,
    modelHistory,
    marketProbabilitiesByFixture,
  );
  const dixonColesTemperatureShadow = buildGlobalOwnerG3DixonColesTemperatureShadowReport(
    chronological.development,
    chronological.validation,
    chronological.holdout,
    modelHistory,
    recencyParameterShadow,
    marketProbabilitiesByFixture,
  );
  const eloBlendShadow = buildGlobalOwnerG3EloBlendShadowReport(
    chronological.development,
    chronological.validation,
    chronological.holdout,
    modelHistory,
    marketProbabilitiesByFixture,
  );
  const marketBlendShadow = buildGlobalOwnerG3MarketBlendShadowReport(
    development,
    validation,
    holdout,
  );
  const productionMarketBlend = buildGlobalOwnerG3ProductionMarketBlendReport(
    development,
    validation,
    holdout,
    marketBlendShadow.selected_market_weight,
  );
  const xgBlendShadow = buildGlobalOwnerG3XgBlendShadowReport(
    chronological.development,
    chronological.validation,
    chronological.holdout,
    modelHistory,
    marketProbabilitiesByFixture,
  );
  const leagueBaselineShadow = buildGlobalOwnerG3LeagueBaselineShadowReport(
    chronological.development,
    chronological.validation,
    chronological.holdout,
    modelHistory,
    marketProbabilitiesByFixture,
  );
  const drawCalibrationShadow = buildGlobalOwnerG3DrawCalibrationShadowReport(
    development,
    validation,
    holdout,
  );
  const devModel = calculateMetrics(development, "model");
  const devBaseline = calculateMetrics(development, "baseline");
  const validationModel = calculateMetrics(validation, "model");
  const validationBaseline = calculateMetrics(validation, "baseline");
  const holdoutModel = calculateMetrics(holdout, "model");
  const holdoutBaseline = calculateMetrics(holdout, "baseline");
  // G3 compares the exact fixed blend shipped in the GLOBAL scanner with
  // both the same-sample market and the independent baseline. The weight is
  // still selected only from development outcomes; validation and holdout
  // are strictly evaluation-only and the selected weight must equal the
  // production constant used by the live scanner.
  const validationModelOnMarketSample = productionMarketBlend.validation;
  const holdoutModelOnMarketSample = productionMarketBlend.untouched_holdout;
  const validationMarket = productionMarketBlend.validation_market;
  const holdoutMarket = productionMarketBlend.untouched_holdout_market;
  const marketComparisonSample = validationMarket.sample + holdoutMarket.sample;
  const marketComparisonAvailable =
    validationMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdoutMarket.sample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const enoughSamples = validation.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdout.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const primaryModelNotMateriallyWorseThanBaseline =
    validationModel.brier_score != null && validationBaseline.brier_score != null &&
    holdoutModel.brier_score != null && holdoutBaseline.brier_score != null &&
    validationModel.log_loss != null && validationBaseline.log_loss != null &&
    holdoutModel.log_loss != null && holdoutBaseline.log_loss != null &&
    validationModel.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutModel.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationModel.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutModel.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationModel.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutModel.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationModel.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutModel.top_label_ece <= holdoutBaseline.top_label_ece + 0.03;
  const modelNotMateriallyWorse = enoughSamples && marketComparisonAvailable &&
    primaryModelNotMateriallyWorseThanBaseline &&
    productionMarketBlend.status === "PASS";
  const sourceRowsTruncated = options.sourceRowsTruncated === true;
  const sampleInsufficient = sourceRowsTruncated ||
    ownerHistory.length < GLOBAL_OWNER_G3_MIN_HISTORY_FIXTURES ||
    validation.length < GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS ||
    holdout.length < GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  return {
    gate: sampleInsufficient
      ? "BLOCKED_INSUFFICIENT_OWNER_HISTORY"
      : !marketComparisonAvailable ? "BLOCKED_MARKET_COMPARISON_UNAVAILABLE"
      : modelNotMateriallyWorse ? "PASS" : "BLOCKED_MODEL_OR_SAMPLE",
    owner_verified_history_fixtures: ownerHistory.length,
    duplicate_fixture_ids_removed: rows.filter(isEligibleGlobalOwnerHistoryRow).length - canonicalTargets.length,
    development: {
      targets: chronological.development.length,
      evaluated: development.length,
      model: devModel,
      baseline: devBaseline,
    },
    validation: {
      targets: chronological.validation.length,
      evaluated: validation.length,
      model: validationModel,
      baseline: validationBaseline,
    },
    untouched_holdout: {
      targets: chronological.holdout.length,
      evaluated: holdout.length,
      model: holdoutModel,
      baseline: holdoutBaseline,
    },
    temperature_calibration_shadow: temperatureCalibrationShadow,
    temperature_ece_shadow: temperatureEceShadow,
    recency_parameter_shadow: recencyParameterShadow,
    market_blend_shadow: marketBlendShadow,
    production_market_blend: productionMarketBlend,
    dixon_coles_temperature_shadow: dixonColesTemperatureShadow,
    elo_blend_shadow: eloBlendShadow,
    xg_blend_shadow: xgBlendShadow,
    league_baseline_shadow: leagueBaselineShadow,
    draw_calibration_shadow: drawCalibrationShadow,
    market_implied_comparison: {
      status: marketComparisonAvailable ? "OWNER_PREMATCH_1X2_QUOTE_CONSENSUS" : "NOT_AVAILABLE",
      sample: marketComparisonSample,
      validation_sample: validationMarket.sample,
      holdout_sample: holdoutMarket.sample,
      complete_bookmaker_triplets: Number(options.marketCompleteTriplets ?? 0),
      development_targets_with_quotes: marketQuoteTargetCoverage.development,
      validation_targets_with_quotes: marketQuoteTargetCoverage.validation,
      holdout_targets_with_quotes: marketQuoteTargetCoverage.untouched_holdout,
      validation_model_same_sample: validationModelOnMarketSample,
      validation: validationMarket,
      holdout_model_same_sample: holdoutModelOnMarketSample,
      untouched_holdout: holdoutMarket,
    },
    source_rows_truncated: sourceRowsTruncated,
    shared_archive_history_rows_read: archiveRows.length,
    shared_archive_history_duplicates_ignored: mergedHistory.duplicate_archive_rows_ignored,
    policy: {
      team_history_max: GLOBAL_BETA_MAX_MATCHES_PER_TEAM,
      team_history_min: 4,
      recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
      exact_competition_scope: true,
      past_only: true,
      validation_min: GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS,
      holdout_min: GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS,
    },
    production_coupon_gate: "NOT_APPROVED_REQUIRES_G4_AND_G6",
  };
}


/**
 * Count exact target-date eligibility for a historical archive with a stated
 * UTC coverage floor. Invalid timestamps are reported separately and never
 * treated as covered. Eligibility alone does not establish quote availability.
 */
export function summarizeGlobalOwnerArchiveFloorEligibility(
  rows: readonly { kickoff_at?: string | null }[],
  archiveFloor: string,
): {
  targets: number;
  targets_on_or_after_archive_floor: number;
  targets_before_archive_floor: number;
  targets_with_invalid_kickoff: number;
} {
  const floor = Date.parse(archiveFloor);
  if (!Number.isFinite(floor)) {
    throw new Error("GLOBAL_OWNER_INVALID_ARCHIVE_FLOOR");
  }
  let onOrAfter = 0;
  let before = 0;
  let invalid = 0;
  for (const row of rows) {
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff)) invalid += 1;
    else if (kickoff >= floor) onOrAfter += 1;
    else before += 1;
  }
  return {
    targets: rows.length,
    targets_on_or_after_archive_floor: onOrAfter,
    targets_before_archive_floor: before,
    targets_with_invalid_kickoff: invalid,
  };
}
