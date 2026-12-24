import {
  calculateD1PredictionSettlement,
  getRotatingBatchOffset,
  normalizeResultTeam,
  resolveD1PredictionSettlementStatus,
  getD1MatchTerminalStatus,
  assertD1BatchSucceeded,
  getD1PendingResultCutoffIso,
  isD1PendingSettlementStatus,
  shouldIgnoreD1RejectedPredictionForSettlement,
  isD1GlobalAnalysisOnlyPrediction,
  isD1PendingCouponLegStatus,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";
import {
  calculateD1CouponFinance,
  isOfficialD1CouponFinanceSource,
  buildD1CouponStakeInsertSql,
  buildD1CouponReturnUpsertSql,
  buildD1CouponReturnDeleteSql,
} from "./d1-coupon-finance";
import { rotateEspnLeagues } from "../../supabase/functions/moneyball-results-sync/espn-leagues";
import { partitionD1ResultMatches, type D1ResultScope } from "./d1-result-match-scope";
import { fetchD1EspnScoreboard, mergeD1EspnFixtureObservations, selectD1SupportedEspnLeagues } from "./d1-results-espn";
import { checkPublicResultConfirmation, classifyPublicFixtureStatus, getExactPublicFixtures, parseFootyNomadResultsForMatches, type PublicScoreFixture } from "./d1-results-public-feeds";
import { confirmPublicResult } from "./d1-results-public-feeds";
import { fetchOpenLigaDbResults, fetchTheSportsDbResult } from "./d1-results-additional-feeds";
import { fetchSportScoreResults } from "./d1-results-sportscore";
import { fetchFootballDataOrgResults } from "./d1-results-football-data-org";
import { D1_RESULT_PROVIDERS } from "./d1-result-provider-list";
import { fetchOpenMatchdayResults, selectOpenMatchdayObservation } from "./d1-results-open-matchday";
import type { D1DatabaseBinding, D1Result, D1WorkerEnv } from "./d1-auth";
import { fetchD1ApiFootballResults, getExactD1ApiFootballFixture } from "./d1-results-api-football";
import {
  getD1ApiFootballResultCooldownMs,
  readD1ApiFootballCircuitBreaker,
  recordD1ApiFootballRateLimitDuringRun,
  shouldPauseD1ApiFootballAfterError,
  shouldSkipD1ApiFootballRequest,
} from "./d1-api-football-circuit-breaker";
import {
  D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED,
  nextD1TheSportsDbCooldownMs,
  readD1TheSportsDbCircuitBreaker,
} from "./d1-the-sports-db-circuit-breaker";

export interface D1DueMatch {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  status: string;
  country?: string;
  competition?: string;
  league?: string;
  gender?: string;
}
type DueMatch = D1DueMatch;

/** Plan which result scopes own each canonical fixture before any provider request is made. */
export function buildD1ResultScopePlan(
  candidates: D1DueMatch[],
  globalPendingIds: ReadonlySet<string>,
  europePendingIds: ReadonlySet<string>,
): {
  due: D1DueMatch[];
  scopeByMatchId: Map<string, D1ResultScope>;
  outOfScopeMatches: number;
  globalOutOfScopeMatches: number;
  globalDueMatches: number;
} {
  const globalCandidates = candidates.filter(match => globalPendingIds.has(match.id));
  const globalScoped = partitionD1ResultMatches(globalCandidates, "global");
  const globalDueIds = new Set(globalScoped.eligible.map(match => match.id));
  // GLOBAL-only candidates must never enter Europe's settlement path.
  // Shared fixtures can settle both coupon namespaces from one dual-source result.
  const europeCandidates = candidates.filter(match =>
    !globalPendingIds.has(match.id) || europePendingIds.has(match.id)
  );
  const europeScoped = partitionD1ResultMatches(europeCandidates, "europe");
  const europeDueIds = new Set(europeScoped.eligible.map(match => match.id));
  const scopeByMatchId = new Map<string, D1ResultScope>();
  const dueMap = new Map<string, D1DueMatch>();
  for (const match of candidates) {
    const isGlobal = globalDueIds.has(match.id);
    const isEurope = europeDueIds.has(match.id);
    if (!isGlobal && !isEurope) continue;
    dueMap.set(match.id, match);
    scopeByMatchId.set(match.id, isGlobal && isEurope ? "both" : isGlobal ? "global" : "europe");
  }
  const due = [...dueMap.values()];
  return {
    due,
    scopeByMatchId,
    outOfScopeMatches: globalScoped.excluded.length + europeScoped.excluded.length,
    globalOutOfScopeMatches: globalScoped.excluded.length,
    globalDueMatches: [...scopeByMatchId.values()].filter(scope => scope === "global" || scope === "both").length,
  };
}

export function isD1TheSportsDbRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b429\b|rate[\s_-]?limit|too many requests/i.test(message);
}

export function shouldRequestD1TheSportsDb(remainingQueries: number, rateLimitedThisRun: boolean): boolean {
  return !rateLimitedThisRun && Number.isFinite(remainingQueries) && remainingQueries > 0;
}

export function prioritizeD1CouponLinkedMatches<T extends { id: string; kickoff_at: string }>(
  matches: T[],
  priorityMatchIds: string[],
): T[] {
  const priority = new Set(priorityMatchIds);
  return [...matches].sort((left, right) => {
    const priorityOrder = Number(!priority.has(left.id)) - Number(!priority.has(right.id));
    return priorityOrder || left.kickoff_at.localeCompare(right.kickoff_at) || left.id.localeCompare(right.id);
  });
}

interface PendingPrediction {
  id: string;
  owner_id: string;
  match_id: string;
  market: string;
  selection: string;
  prediction_type: string | null;
  pick: string | null;
  odds: number | null;
  stake: number | null;
  settlement_status: string | null;
  verdict: string | null;
  decision_status: string | null;
  data_coverage: string | null;
}

interface CouponRow {
  id: string;
  owner_id: string;
  name: string | null;
  coupon_type: string;
  target_legs: number;
  status: string;
  stake: number | null;
  source_class: string | null;
}

interface CouponLegRow {
  id: string;
  status: string;
  odds: number | null;
}

const PREDICTION_STORES = ["DB", "PREDICTIONS_A", "PREDICTIONS_B"] as const;
const MAX_DUE_MATCHES = 400;
const MAX_DATE_REQUESTS_PER_RUN = 4;
const MAX_ESPN_LEAGUES_PER_DATE = 8;
const MAX_THESPORTSDB_QUERIES_PER_RUN = 4;
const MAX_COUPON_RECONCILIATION_SWEEP = 200;
// Pending fixtures remain eligible for the full current season; batches stay bounded and rotate.

export function createD1ResultSyncStageError(stage: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message.slice(0, 300) : "UNKNOWN_D1_RESULT_SYNC_ERROR";
  return new Error("D1_RESULT_SYNC_STAGE:" + stage + "; " + detail);
}

function brusselsDay(value: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function rotateWindow<T>(items: T[], rotationSlot: number, limit: number): T[] {
  if (items.length === 0 || limit < 1) return [];
  const count = Math.min(items.length, Math.trunc(limit));
  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  const start = (slot * count) % items.length;
  return Array.from({ length: count }, (_, index) => items[(start + index) % items.length]!);
}

async function fetchPublicFeedsForDate(
  env: D1WorkerEnv,
  date: string,
  matches: DueMatch[],
  rotationSlot: number,
  sportScoreSnapshot: Awaited<ReturnType<typeof fetchSportScoreResults>>,
) {
  const errors: string[] = [];
  let footyNomad: PublicScoreFixture[] = [];
  try {
    const response = await fetch("https://footynomad.com/fixtures/" + date, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MoneyballGlobal/2.0)", "Accept": "text/html" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("FootyNomad HTTP " + response.status);
    footyNomad = parseFootyNomadResultsForMatches(await response.text(), date, matches);
  } catch (error) {
    errors.push("FootyNomad " + date + ": " + (error instanceof Error ? error.message : "request_failed"));
  }
  const leagueNeeds = matches.map((match) => ({
    country: match.country,
    league: match.competition,
    gender: "men",
  }));
  const allMappedLeagues = selectD1SupportedEspnLeagues(leagueNeeds);
  const unmappedCompetitions = [...new Set(matches.flatMap((match) =>
    selectD1SupportedEspnLeagues([{
      country: match.country,
      league: match.competition,
      gender: "men",
    }]).length > 0
      ? []
      : [(match.country || "Unknown country") + " / " + (match.competition || "Unknown competition")]
  ))];
  if (unmappedCompetitions.length > 0) {
    errors.push(
      "ESPN competition mapping unavailable for " + date + ": " +
      unmappedCompetitions.slice(0, 20).join("; ") +
      (unmappedCompetitions.length > 20 ? "; +" + (unmappedCompetitions.length - 20) + " more" : ""),
    );
  }
  const leagues = rotateEspnLeagues(allMappedLeagues, rotationSlot, MAX_ESPN_LEAGUES_PER_DATE);
  const espn: PublicScoreFixture[] = [];
  const espnFixturesByLeague: Record<string, number> = {};
  const espnFailedLeagues: string[] = [];
  const [requests, globalRequest] = await Promise.all([
    Promise.allSettled(leagues.map((league) => fetchD1EspnScoreboard(league, date))),
    fetchD1EspnScoreboard("all", date).then(
      (fixtures) => ({ status: "fulfilled" as const, fixtures }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    ),
  ]);
  for (let index = 0; index < requests.length; index += 1) {
    const result = requests[index];
    const league = leagues[index];
    if (!result || !league) continue;
    if (result.status === "fulfilled") {
      espnFixturesByLeague[league] = result.value.length;
      espn.push(...result.value);
    } else {
      espnFailedLeagues.push(league);
      errors.push("ESPN " + league + ": " + (result.reason instanceof Error ? result.reason.message : "request_failed"));
    }
  }
  const espnGlobalFixtures = globalRequest.status === "fulfilled" ? globalRequest.fixtures : [];
  if (globalRequest.status === "rejected") {
    errors.push("ESPN all " + date + ": " +
      (globalRequest.reason instanceof Error ? globalRequest.reason.message : "request_failed"));
  }
  const combinedEspn = mergeD1EspnFixtureObservations(espn, espnGlobalFixtures);
  const [openLigaDb, footballDataOrg] = await Promise.all([
    fetchOpenLigaDbResults(date, matches),
    fetchFootballDataOrgResults(env, date, matches),
  ]);
  if (footballDataOrg.error) errors.push(footballDataOrg.error);
  const sportScoreUtcDates = new Set(matches.flatMap((match) => {
    const timestamp = Date.parse(match.kickoff_at);
    return Number.isFinite(timestamp) ? [new Date(timestamp).toISOString().slice(0, 10)] : [];
  }));
  const sportScore = {
    fixtures: sportScoreSnapshot.fixtures.filter((fixture) =>
      matches.some((match) => getExactPublicFixtures(match, [fixture]).length === 1)
    ),
    datesQueried: sportScoreSnapshot.datesQueried.filter((utcDate) => sportScoreUtcDates.has(utcDate)),
    errors: sportScoreSnapshot.errors.filter((error) =>
      [...sportScoreUtcDates].some((utcDate) => error.startsWith("SportScore " + utcDate + ":"))
    ),
  };
  errors.push(...openLigaDb.errors, ...sportScore.errors);
  return {
    footyNomad,
    espn: combinedEspn,
    espnGlobalFixturesReceived: espnGlobalFixtures.length,
    espnGlobalScoreboardQueried: true,
    openLigaDb,
    footballDataOrg,
    sportScore,
    errors,
    espnLeaguesQueried: leagues.length,
    espnLeaguesRequested: leagues,
    espnFixturesByLeague,
    espnFailedLeagues,
    unmappedCompetitions: unmappedCompetitions.length,
    unmappedCompetitionLabels: unmappedCompetitions,
  };
}
/**
 * Resolve one independent observation for an exact match.
 *
 * OpenMatchday intentionally combines multiple independent upstream rows. It
 * is not ambiguous when each upstream contributes one row and all agree.
 * Other providers remain strict: duplicate exact fixture rows are rejected.
 */
export function selectIndependentResultForMatch(
  match: D1ResultMatchIdentity,
  fixtures: PublicScoreFixture[],
  allowOpenMatchdayConsensus = false,
): { fixture: PublicScoreFixture | null; failure: string | null } {
  const exact = getExactPublicFixtures(match, fixtures);
  if (allowOpenMatchdayConsensus) return selectOpenMatchdayObservation(exact);
  if (exact.length === 0) return { fixture: null, failure: null };
  if (exact.length !== 1) {
    return { fixture: null, failure: "INDEPENDENT_RESULT_MATCH_NOT_UNIQUE" };
  }
  return { fixture: exact[0]!, failure: null };
}

export interface D1IndependentAlternateFeed {
  fixtures: PublicScoreFixture[];
  allowOpenMatchdayConsensus?: boolean;
}

export function confirmD1IndependentAlternatePair(
  match: D1ResultMatchIdentity,
  feeds: D1IndependentAlternateFeed[],
): {
  result: ReturnType<typeof confirmPublicResult>;
  confirmedBy: string | null;
  failure: string | null;
} {
  const observations: PublicScoreFixture[] = [];
  for (const feed of feeds) {
    const selected = selectIndependentResultForMatch(
      match,
      feed.fixtures,
      feed.allowOpenMatchdayConsensus === true,
    );
    if (selected.failure) {
      return { result: null, confirmedBy: null, failure: selected.failure };
    }
    if (!selected.fixture) continue;
    const fixture = selected.fixture;
    if (observations.some((item) => item.source === fixture.source)) {
      return { result: null, confirmedBy: null, failure: "INDEPENDENT_RESULT_PROVIDER_NOT_DISTINCT" };
    }
    for (const prior of observations) {
      const confirmed = confirmPublicResult(match, [prior], [fixture]);
      if (confirmed) {
        return {
          result: confirmed,
          confirmedBy: prior.source + "+" + fixture.source,
          failure: null,
        };
      }
      const priorState = classifyPublicFixtureStatus(prior.status_short);
      const currentState = classifyPublicFixtureStatus(fixture.status_short);
      if (priorState !== currentState ||
        (priorState === "finished" && (
          prior.home_score !== fixture.home_score || prior.away_score !== fixture.away_score
        )) ||
        (priorState === "void" && prior.status_short !== fixture.status_short)) {
        return { result: null, confirmedBy: null, failure: "INDEPENDENT_ALTERNATE_SCORE_OR_STATUS_MISMATCH" };
      }
    }
    observations.push(fixture);
  }
  return { result: null, confirmedBy: null, failure: null };
}

export interface D1HighlightlyAlternateFeed {
  fixtures: PublicScoreFixture[];
  allowOpenMatchdayConsensus?: boolean;
}

/**
 * Confirm a stored Highlightly final observation against another exact,
 * independent provider. The helper is deliberately fail-closed: a duplicate,
 * non-final, void-reason mismatch or score mismatch blocks later providers.
 */
export function confirmD1StoredHighlightlyWithAlternates(
  match: D1ResultMatchIdentity,
  highlightly: PublicScoreFixture | null,
  feeds: D1HighlightlyAlternateFeed[],
): {
  result: ReturnType<typeof confirmPublicResult>;
  confirmedBy: string | null;
  failure: string | null;
} {
  if (!highlightly) {
    return { result: null, confirmedBy: null, failure: "HIGHLIGHTLY_OBSERVATION_MISSING" };
  }

  const exactHighlightly = getExactPublicFixtures(match, [highlightly]);
  if (exactHighlightly.length !== 1) {
    return { result: null, confirmedBy: null, failure: "HIGHLIGHTLY_MATCH_NOT_UNIQUE" };
  }
  const highlightlyState = classifyPublicFixtureStatus(exactHighlightly[0]!.status_short);
  if (highlightlyState !== "finished" && highlightlyState !== "void") {
    return { result: null, confirmedBy: null, failure: "HIGHLIGHTLY_NOT_FINAL" };
  }

  for (const feed of feeds) {
    const selected = selectIndependentResultForMatch(
      match,
      feed.fixtures,
      feed.allowOpenMatchdayConsensus === true,
    );
    if (selected.failure) {
      return { result: null, confirmedBy: null, failure: selected.failure };
    }
    const independent = selected.fixture;
    if (!independent) continue;

    const independentState = classifyPublicFixtureStatus(independent.status_short);
    if (independentState !== "finished" && independentState !== "void") {
      return { result: null, confirmedBy: null, failure: "INDEPENDENT_RESULT_NOT_FINAL" };
    }

    const result = confirmPublicResult(match, [independent], exactHighlightly);
    if (!result) {
      return {
        result: null,
        confirmedBy: null,
        failure: "HIGHLIGHTLY_ALTERNATE_SCORE_OR_STATUS_MISMATCH",
      };
    }
    return {
      result,
      confirmedBy: independent.source + "+Highlightly",
      failure: null,
    };
  }

  return { result: null, confirmedBy: null, failure: null };
}

export function getStores(env: D1WorkerEnv): Array<{ name: string; db: D1DatabaseBinding }> {
  return PREDICTION_STORES.flatMap((name) => {
    const db = env[name];
    return db ? [{ name, db }] : [];
  });
}

/**
 * Return match IDs that still need settlement work. Read pending predictions from
 * every prediction shard and pending coupon legs from the primary D1 database.
 * The bounded rotating pages keep retries fair without repeatedly polling
 * already-settled historical fixtures.
 */
/**
 * Split match IDs into small D1 bind batches. D1 has a much lower bind-variable
 * ceiling than a large in-memory pending queue can contain.
 */
export function chunkD1PendingResultMatchIds(
  ids: string[],
  maxIdsPerQuery = 40,
): string[][] {
  const size = Number.isFinite(maxIdsPerQuery)
    ? Math.max(1, Math.min(40, Math.trunc(maxIdsPerQuery)))
    : 40;
  const unique = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  const chunks: string[][] = [];
  for (let offset = 0; offset < unique.length; offset += size) {
    chunks.push(unique.slice(offset, offset + size));
  }
  return chunks;
}

/**
 * Find coupon legs through both canonical fixture identity and the authoritative
 * prediction foreign key. The prediction_id path recovers imported/legacy legs
 * whose stored match_id differs from the canonical D1 match row.
 */
function couponScopeSql(scope: D1ResultScope, alias = "c"): string {
  const globalCoupon =
    "(instr(COALESCE(" + alias + ".notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0 " +
    "OR COALESCE(" + alias + ".name, '') LIKE 'MONEYBALL AUTO GLOBAL %')";
  return scope === "both" ? "" : scope === "global" ? " AND " + globalCoupon : " AND NOT " + globalCoupon;
}

export function buildD1CouponLegLookupQueries(
  ownerId: string,
  matchId: string,
  predictionIds: string[],
  scope: D1ResultScope = "europe",
): Array<{ sql: string; bindings: string[] }> {
  const chunks = chunkD1PendingResultMatchIds(predictionIds);
  const pages = chunks.length ? chunks : [[]];
  return pages.map((ids) => ({
    sql:
      "SELECT id, coupon_id, prediction_id, status, prediction_type, pick " +
      "FROM coupon_legs WHERE owner_id = ? AND (match_id = ?" +
      (ids.length ? " OR prediction_id IN (" + ids.map(() => "?").join(",") + ")" : "") +
      ") AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = coupon_id AND c.owner_id = coupon_legs.owner_id" +
      couponScopeSql(scope) + ")",
    bindings: [ownerId, matchId, ...ids],
  }));
}

/**
 * Build the canonical match lookup for a still-active prediction/coupon.
 * API-Football-History is written by the historical importer using the same
 * provider's numeric fixture IDs; it must not be discarded by the retry path.
 */
export function buildD1MatchesByPendingIdsQuery(
  ids: string[],
  nowIso: string,
  fromIso: string,
): { sql: string; bindings: string[] } {
  const uniqueIds = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  if (!uniqueIds.length) throw new Error("At least one pending match ID is required.");
  if (uniqueIds.length > 40) throw new Error("Pending match ID query exceeds the safe D1 bind-variable batch size.");
  return {
    sql:
      "SELECT id, owner_id, external_id, source, home_team, away_team, kickoff_at, status, country, competition, league, gender " +
      "FROM matches WHERE lower(source) IN ('api-football','api-football-history') " +
      "AND external_id GLOB '[0-9]*' AND kickoff_at <= ? AND kickoff_at >= ? " +
      "AND id IN (" + uniqueIds.map(() => "?").join(",") + ")",
    bindings: [nowIso, fromIso, ...uniqueIds],
  };
}

/**
 * Active coupon reconciliation must enqueue every leg of the coupon, not only
 * legs whose own status is pending. A partial write can leave a leg won/lost
 * while the parent coupon is still active; replay then needs that match ID to
 * reconcile the coupon finance safely.
 */
export function buildD1PendingCouponMatchJoin(scope: D1ResultScope = "europe"): string {
  const legStatus = "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  return (
    " FROM coupon_legs cl INNER JOIN coupons c " +
    "ON c.id = cl.coupon_id AND c.owner_id = cl.owner_id " +
    "LEFT JOIN predictions p ON p.id = cl.prediction_id AND p.owner_id = cl.owner_id " +
    "WHERE (lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " +
    "OR (lower(COALESCE(c.status, '')) = 'lost' AND " + legStatus + " NOT IN ('won','lost','void'))) " +
    "AND COALESCE(p.match_id, cl.match_id) IS NOT NULL" + couponScopeSql(scope)
  );
}

/** Load pending fixtures in small independent queries instead of one large IN clause. */
export async function getD1MatchesByPendingIds(
  db: D1DatabaseBinding,
  ids: string[],
  nowIso: string,
  fromIso: string,
): Promise<D1DueMatch[]> {
  const matches = new Map<string, D1DueMatch>();
  for (const chunk of chunkD1PendingResultMatchIds(ids)) {
    const query = buildD1MatchesByPendingIdsQuery(chunk, nowIso, fromIso);
    const result = await db.prepare(query.sql).bind(...query.bindings).all<D1DueMatch>();
    for (const row of result.results ?? []) matches.set(row.id, row);
  }
  return [...matches.values()];
}

export function buildD1OldestPendingCouponMatchesQuery(
  limit = 400,
  scope: D1ResultScope = "europe",
): { sql: string; bindings: number[] } {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(400, Math.trunc(limit))) : 400;
  return {
    sql:
      "SELECT COALESCE(p.match_id, cl.match_id) AS match_id" +
      buildD1PendingCouponMatchJoin(scope) +
      " GROUP BY COALESCE(p.match_id, cl.match_id) " +
      "ORDER BY MIN(c.created_at) ASC, match_id ASC LIMIT ?",
    bindings: [safeLimit],
  };
}

/**
 * Return active coupons whose existing leg outcomes are already sufficient
 * to settle them. No provider data is fetched or inferred by this repair pass:
 * it only reconciles explicit, previously persisted won/lost/void leg states.
 */
/**
 * A persisted result may be replayed without another provider request only
 * when its source label records two distinct source observations and the score
 * is a valid, non-negative integer pair. Single-source history imports do not
 * satisfy this condition.
 */
export function isReusableD1VerifiedResult(
  source: unknown,
  homeScore: unknown,
  awayScore: unknown,
): boolean {
  const allowedSources = new Set([
    "api-football",
    "footynomad",
    "espn",
    "highlightly",
    "thesportsdb",
    "openligadb",
    "openmatchday-fixturedl",
    "openmatchday-soccerway",
    "openmatchday-fd.co.uk",
  ]);
  if (homeScore == null || awayScore == null || String(homeScore).trim() === "" || String(awayScore).trim() === "") return false;
  const sources = String(source ?? "").split("+").map((value) => value.trim().toLowerCase()).filter(Boolean);
  const home = Number(homeScore);
  const away = Number(awayScore);
  return sources.length === 2 &&
    sources.every((provider) => allowedSources.has(provider)) &&
    sources[0] !== sources[1] &&
    Number.isInteger(home) && home >= 0 &&
    Number.isInteger(away) && away >= 0;
}

interface StoredD1VerifiedResult {
  owner_id: string;
  match_id: string;
  home_score: number;
  away_score: number;
  source: string;
}

export const D1_STORED_RESULT_READ_BATCH_STATEMENTS = 20;

export function chunkD1ReusableStoredResultsQueries<T>(
  queries: T[],
  maxStatements = D1_STORED_RESULT_READ_BATCH_STATEMENTS,
): T[][] {
  const size = Number.isSafeInteger(maxStatements)
    ? Math.max(1, Math.min(50, maxStatements))
    : D1_STORED_RESULT_READ_BATCH_STATEMENTS;
  const batches: T[][] = [];
  for (let offset = 0; offset < queries.length; offset += size) {
    batches.push(queries.slice(offset, offset + size));
  }
  return batches;
}

export function buildD1ReusableStoredResultsQueries(
  matches: Array<{ id: string; owner_id: string }>,
): Array<{ sql: string; bindings: string[] }> {
  const matchIdsByOwner = new Map<string, string[]>();
  for (const match of matches) {
    const ownerId = String(match.owner_id ?? "").trim();
    const matchId = String(match.id ?? "").trim();
    if (!ownerId || !matchId) continue;
    const ids = matchIdsByOwner.get(ownerId) ?? [];
    ids.push(matchId);
    matchIdsByOwner.set(ownerId, ids);
  }

  const queries: Array<{ sql: string; bindings: string[] }> = [];
  for (const [ownerId, ids] of matchIdsByOwner) {
    for (const chunk of chunkD1PendingResultMatchIds(ids)) {
      queries.push({
        // match_results has UNIQUE(owner_id, match_id), so SQLite can seek
        // directly to at most one row per owner/match via its unique autoindex.
        // verified=1 is then checked on that single row; do not force a second index.
        sql:
          "SELECT owner_id, match_id, home_score, away_score, source FROM match_results " +
          "WHERE owner_id = ? AND verified = 1 AND match_id IN (" +
          chunk.map(() => "?").join(",") + ")",
        bindings: [ownerId, ...chunk],
      });
    }
  }
  return queries;
}

function storedD1VerifiedResultKey(ownerId: string, matchId: string): string {
  return JSON.stringify([ownerId, matchId]);
}

async function getD1ReusableStoredResults(
  db: D1DatabaseBinding,
  matches: DueMatch[],
): Promise<Map<string, StoredD1VerifiedResult>> {
  const output = new Map<string, StoredD1VerifiedResult>();
  const queries = buildD1ReusableStoredResultsQueries(matches);
  const batches = chunkD1ReusableStoredResultsQueries(queries);
  const ownerCount = new Set(matches.map(match => match.owner_id).filter(Boolean)).size;
  console.log("[moneyball-d1-results-sync] stored dual-source read plan", JSON.stringify({
    matches: matches.length,
    owners: ownerCount,
    queries: queries.length,
    batches: batches.length,
    statements_per_batch: D1_STORED_RESULT_READ_BATCH_STATEMENTS,
  }));

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
    const batch = batches[batchIndex]!;
    const statements = batch.map(query => db.prepare(query.sql).bind(...query.bindings));
    let results: D1Result[];
    try {
      // D1 is single-threaded per database. A bounded read-only batch pays
      // request overhead once for many indexed owner/match lookups, instead
      // of queueing a separate network request for every owner partition.
      results = await db.batch(statements);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "UNKNOWN_D1_STORED_RESULT_BATCH_ERROR";
      throw new Error(
        "D1_STORED_RESULTS_BATCH_READ_FAILED: batch=" + (batchIndex + 1) + "/" + batches.length +
        "; statements=" + batch.length +
        "; matches=" + matches.length +
        "; owners=" + ownerCount +
        "; queries=" + queries.length +
        "; error=" + detail.slice(0, 250),
      );
    }
    if (results.length !== batch.length) {
      throw new Error(
        "D1_STORED_RESULTS_BATCH_RESULT_MISMATCH: batch=" + (batchIndex + 1) +
        "; expected=" + batch.length + "; actual=" + results.length +
        "; matches=" + matches.length + "; owners=" + ownerCount +
        "; queries=" + queries.length,
      );
    }
    for (let resultIndex = 0; resultIndex < results.length; resultIndex += 1) {
      const result = results[resultIndex]!;
      if (!result.success) {
        throw new Error(
          "D1_STORED_RESULTS_BATCH_STATEMENT_FAILED: batch=" + (batchIndex + 1) +
          "; statement=" + resultIndex +
          "; error=" + String(result.error ?? "UNKNOWN_D1_STATEMENT_ERROR").slice(0, 250),
        );
      }
      for (const rawRow of result.results ?? []) {
        const row = rawRow as unknown as StoredD1VerifiedResult;
        if (!isReusableD1VerifiedResult(row.source, row.home_score, row.away_score)) continue;
        output.set(storedD1VerifiedResultKey(row.owner_id, row.match_id), row);
      }
    }
  }
  return output;
}

interface StoredD1HighlightlyObservation {
  owner_id: string;
  match_id: string;
  highlightly_match_id: string;
  status_short: string;
  home_score: number | null;
  away_score: number | null;
  kickoff_at: string;
  observed_at: string;
}

/**
 * Select the latest fresh Highlightly observation already linked to this exact
 * D1 match by the strict Highlightly parser. The stored match_id/owner_id link
 * is authoritative; kickoff is rechecked before it is used for confirmation.
 */
export function selectD1FreshHighlightlyObservation(
  match: DueMatch,
  observations: StoredD1HighlightlyObservation[],
  now = new Date(),
): PublicScoreFixture | null {
  const nowMs = now.getTime();
  const cutoffMs = nowMs - 12 * 60 * 60 * 1000;
  const matchKickoff = Date.parse(match.kickoff_at);
  if (!Number.isFinite(matchKickoff)) return null;

  const latest = observations
    .filter((row) => row.owner_id === match.owner_id && row.match_id === match.id && Boolean(row.highlightly_match_id))
    .sort((a, b) => {
      const delta = Date.parse(b.observed_at) - Date.parse(a.observed_at);
      return delta || b.highlightly_match_id.localeCompare(a.highlightly_match_id);
    })[0];
  if (!latest) return null;

  const observedAt = Date.parse(latest.observed_at);
  const observationKickoff = Date.parse(latest.kickoff_at);
  if (!Number.isFinite(observedAt) || observedAt < cutoffMs || observedAt > nowMs) return null;
  if (!Number.isFinite(observationKickoff) || brusselsDay(latest.kickoff_at) !== brusselsDay(match.kickoff_at)) return null;
  if (Math.abs(observationKickoff - matchKickoff) > 6 * 60 * 60 * 1000) return null;
  const selected = latest;

  return {
    source: "Highlightly",
    external_match_id: selected.highlightly_match_id,
    fixture_id: selected.highlightly_match_id,
    status_short: String(selected.status_short ?? "").trim().toUpperCase(),
    kickoff_at: selected.kickoff_at,
    // Observations are stored only after strict team/kickoff matching to this
    // canonical match. Use the canonical labels; never rematch by fuzzy names.
    home_team: match.home_team,
    away_team: match.away_team,
    home_score: selected.home_score == null || !isScore(Number(selected.home_score))
      ? null
      : Number(selected.home_score),
    away_score: selected.away_score == null || !isScore(Number(selected.away_score))
      ? null
      : Number(selected.away_score),
  };
}

async function getD1FreshHighlightlyResults(
  db: D1DatabaseBinding,
  matches: DueMatch[],
  now: Date,
): Promise<Map<string, PublicScoreFixture>> {
  const output = new Map<string, PublicScoreFixture>();
  const matchIds = [...new Set(matches.map((match) => match.id))];
  const cutoff = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();
  const rowsByIdentity = new Map<string, StoredD1HighlightlyObservation[]>();

  for (const chunk of chunkD1PendingResultMatchIds(matchIds)) {
    const rows = await db.prepare(
      "SELECT owner_id, match_id, highlightly_match_id, status_short, home_score, away_score, kickoff_at, observed_at " +
      "FROM moneyball_highlightly_observations WHERE match_id IN (" +
      chunk.map(() => "?").join(",") + ") AND observed_at >= ? " +
      "ORDER BY observed_at DESC, id DESC",
    ).bind(...chunk, cutoff).all<StoredD1HighlightlyObservation>();
    for (const row of rows.results ?? []) {
      const key = row.owner_id + "|" + row.match_id;
      const list = rowsByIdentity.get(key) ?? [];
      list.push(row);
      rowsByIdentity.set(key, list);
    }
  }

  for (const match of matches) {
    const observations = rowsByIdentity.get(match.owner_id + "|" + match.id) ?? [];
    const fixture = selectD1FreshHighlightlyObservation(match, observations, now);
    if (fixture) output.set(match.id, fixture);
  }
  return output;
}

/**
 * Aggregate read-only diagnostics for active coupons. Does not expose owner IDs,
 * coupon IDs, stakes or bank balances; it only reports counts by coupon type/leg target.
 */
export function buildD1CouponReconciliationReadinessQuery(): string {
  const normalizedStatus =
    "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  return (
    "WITH active_coupon_state AS (" +
    " SELECT c.id, COALESCE(c.coupon_type, '(empty)') AS coupon_type, " +
    " COALESCE(c.target_legs, 0) AS target_legs, COUNT(cl.id) AS actual_legs, " +
    " SUM(CASE WHEN cl.id IS NOT NULL AND " + normalizedStatus + " NOT IN ('won','lost','void') THEN 1 ELSE 0 END) AS pending_legs, " +
    " SUM(CASE WHEN cl.id IS NOT NULL AND " + normalizedStatus + " = 'lost' THEN 1 ELSE 0 END) AS lost_legs " +
    " FROM coupons c LEFT JOIN coupon_legs cl ON cl.coupon_id = c.id AND cl.owner_id = c.owner_id " +
    " WHERE lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " +
    " GROUP BY c.id, c.coupon_type, c.target_legs" +
    ") " +
    "SELECT coupon_type, target_legs, COUNT(*) AS active_coupons, " +
    " SUM(CASE WHEN ((upper(trim(coupon_type)) = 'JACKPOT' AND actual_legs BETWEEN 3 AND 20) " +
    " OR (upper(trim(coupon_type)) <> 'JACKPOT' AND actual_legs >= 1 AND actual_legs = target_legs)) THEN 1 ELSE 0 END) AS structurally_complete_coupons, " +
    " SUM(CASE WHEN pending_legs > 0 THEN 1 ELSE 0 END) AS coupons_with_pending_legs, " +
    " SUM(CASE WHEN lost_legs > 0 THEN 1 ELSE 0 END) AS coupons_with_lost_legs, " +
    " SUM(CASE WHEN pending_legs = 0 THEN 1 ELSE 0 END) AS coupons_with_all_legs_terminal, " +
    " SUM(CASE WHEN ((upper(trim(coupon_type)) = 'JACKPOT' AND actual_legs BETWEEN 3 AND 20) " +
    " OR (upper(trim(coupon_type)) <> 'JACKPOT' AND actual_legs >= 1 AND actual_legs = target_legs)) " +
    " AND (lost_legs > 0 OR pending_legs = 0) THEN 1 ELSE 0 END) AS ready_for_reconciliation " +
    "FROM active_coupon_state GROUP BY coupon_type, target_legs ORDER BY coupon_type, target_legs"
  );
}

/**
 * Show only aggregate labels for unresolved coupon leg snapshots so unsupported
 * legacy market/pick values can be diagnosed without exposing individual coupons.
 */
export function buildD1PendingCouponLegSelectionDiagnosticsQuery(): string {
  const normalizedStatus =
    "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  return (
    "SELECT COALESCE(NULLIF(trim(cl.prediction_type), ''), '(empty)') AS prediction_type, " +
    "COALESCE(NULLIF(trim(cl.pick), ''), '(empty)') AS pick, " +
    normalizedStatus + " AS status, COUNT(*) AS legs " +
    "FROM coupon_legs cl INNER JOIN coupons c ON c.id = cl.coupon_id AND c.owner_id = cl.owner_id " +
    "WHERE lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " +
    "AND " + normalizedStatus + " NOT IN ('won','lost','void') " +
    "GROUP BY cl.prediction_type, cl.pick, " + normalizedStatus + " ORDER BY legs DESC LIMIT 20"
  );
}

/**
 * Classify unresolved coupon legs by their result-pipeline blocker. Returns only
 * aggregate counts—never teams, match IDs, owners, coupon IDs or selections.
 */
export function buildD1PendingCouponLegMatchDiagnosticsQuery(): string {
  const normalizedStatus =
    "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  const linkedMatchId = "COALESCE(p.match_id, cl.match_id)";
  return (
    "WITH pending_coupon_legs AS (" +
    " SELECT 1 AS leg_marker, " + linkedMatchId + " AS linked_match_id, " +
    " m.id AS found_match_id, m.source AS match_source, m.external_id, " +
    " m.kickoff_at, m.status AS match_status, mr.match_id AS verified_result_match_id " +
    " FROM coupon_legs cl INNER JOIN coupons c ON c.id = cl.coupon_id AND c.owner_id = cl.owner_id " +
    " LEFT JOIN predictions p ON p.id = cl.prediction_id AND p.owner_id = cl.owner_id " +
    " LEFT JOIN matches m ON m.id = " + linkedMatchId + " AND m.owner_id = cl.owner_id " +
    " LEFT JOIN match_results mr ON mr.match_id = " + linkedMatchId +
    " AND mr.owner_id = cl.owner_id AND mr.verified = 1 " +
    " WHERE lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " +
    " AND " + normalizedStatus + " NOT IN ('won','lost','void')" +
    ") " +
    "SELECT CASE " +
    " WHEN linked_match_id IS NULL THEN 'MISSING_MATCH_ID' " +
    " WHEN found_match_id IS NULL THEN 'MATCH_ROW_MISSING' " +
    " WHEN verified_result_match_id IS NOT NULL THEN 'VERIFIED_RESULT_EXISTS' " +
    " WHEN lower(COALESCE(match_source, '')) NOT IN ('api-football','api-football-history') THEN 'UNSUPPORTED_MATCH_SOURCE' " +
    " WHEN COALESCE(external_id, '') NOT GLOB '[0-9]*' THEN 'INVALID_PROVIDER_FIXTURE_ID' " +
    " WHEN julianday(kickoff_at) IS NULL THEN 'INVALID_KICKOFF' " +
    " WHEN julianday(kickoff_at) < julianday('now', '-180 days') THEN 'OUTSIDE_LOOKBACK' " +
    " WHEN lower(COALESCE(match_status, '')) IN ('finished','postponed','cancelled','abandoned') THEN 'TERMINAL_MATCH_WITHOUT_VERIFIED_RESULT' " +
    " WHEN julianday(kickoff_at) <= julianday('now') THEN 'PAST_KICKOFF_AWAITING_VERIFIED_RESULT' " +
    " ELSE 'NOT_YET_KICKED_OFF' END AS blocker, COUNT(*) AS legs, " +
    " MIN(kickoff_at) AS earliest_kickoff_at, MAX(kickoff_at) AS latest_kickoff_at " +
    "FROM pending_coupon_legs GROUP BY blocker ORDER BY legs DESC"
  );
}

/**
 * Distinguish past-kickoff coupon legs that have a fresh Highlightly final
 * observation from legs that have not yet been observed by that independent feed.
 * The query is aggregate-only and never returns match/coupon/user identifiers.
 */
export function buildD1PendingCouponHighlightlyDiagnosticsQuery(): string {
  const normalizedStatus =
    "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  const linkedMatchId = "COALESCE(p.match_id, cl.match_id)";
  const finalHighlightlyStatus = "upper(COALESCE(highlightly_status, '')) IN ('FT','AET','PEN','AWD','WO')";
  const recentObservation = "julianday(highlightly_observed_at) >= julianday('now', '-12 hours')";
  return (
    "WITH pending_coupon_legs AS (" +
    " SELECT 1 AS leg_marker, " + linkedMatchId + " AS linked_match_id, " +
    " m.kickoff_at, m.status AS match_status, mr.match_id AS verified_result_match_id, " +
    " ho.status_short AS highlightly_status, ho.home_score AS highlightly_home_score, " +
    " ho.away_score AS highlightly_away_score, ho.observed_at AS highlightly_observed_at " +
    " FROM coupon_legs cl INNER JOIN coupons c ON c.id = cl.coupon_id AND c.owner_id = cl.owner_id " +
    " LEFT JOIN predictions p ON p.id = cl.prediction_id AND p.owner_id = cl.owner_id " +
    " LEFT JOIN matches m ON m.id = " + linkedMatchId + " AND m.owner_id = cl.owner_id " +
    " LEFT JOIN match_results mr ON mr.match_id = " + linkedMatchId +
    " AND mr.owner_id = cl.owner_id AND mr.verified = 1 " +
    " LEFT JOIN moneyball_highlightly_observations ho ON ho.id = (" +
    " SELECT ho2.id FROM moneyball_highlightly_observations ho2 " +
    " WHERE ho2.owner_id = cl.owner_id AND ho2.match_id = " + linkedMatchId +
    " ORDER BY ho2.observed_at DESC, ho2.id DESC LIMIT 1) " +
    " WHERE lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " +
    " AND " + normalizedStatus + " NOT IN ('won','lost','void')" +
    ") " +
    "SELECT CASE " +
    " WHEN verified_result_match_id IS NOT NULL THEN 'VERIFIED_RESULT_EXISTS' " +
    " WHEN julianday(kickoff_at) > julianday('now') THEN 'NOT_YET_KICKED_OFF' " +
    " WHEN highlightly_observed_at IS NULL OR NOT (" + recentObservation + ") THEN 'NO_RECENT_HIGHLIGHTLY_OBSERVATION' " +
    " WHEN " + finalHighlightlyStatus + " AND (highlightly_home_score IS NULL OR highlightly_away_score IS NULL) THEN 'HIGHLIGHTLY_FINAL_SCORE_INCOMPLETE' " +
    " WHEN " + finalHighlightlyStatus + " THEN 'HIGHLIGHTLY_FINAL_AWAITING_SECOND_SOURCE' " +
    " ELSE 'HIGHLIGHTLY_OBSERVATION_NOT_FINAL' END AS blocker, COUNT(*) AS legs " +
    "FROM pending_coupon_legs " +
    "WHERE linked_match_id IS NOT NULL AND julianday(kickoff_at) <= julianday('now') " +
    "GROUP BY blocker ORDER BY legs DESC"
  );
}

export function buildD1ReadyCouponReconciliationQuery(
  limit = MAX_COUPON_RECONCILIATION_SWEEP,
  scope: D1ResultScope = "europe",
): { sql: string; bindings: number[] } {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(MAX_COUPON_RECONCILIATION_SWEEP, Math.trunc(limit)))
    : MAX_COUPON_RECONCILIATION_SWEEP;
  const normalizedStatus =
    "lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))";
  const normalizedCouponType = "upper(trim(COALESCE(c.coupon_type, '')))";
  return {
    sql:
      "SELECT c.id, c.owner_id FROM coupons c " +
      "INNER JOIN coupon_legs cl ON cl.coupon_id = c.id AND cl.owner_id = c.owner_id " +
      "WHERE lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play') " + couponScopeSql(scope) + " " +
      "GROUP BY c.id, c.owner_id, c.coupon_type, c.target_legs, c.created_at " +
      "HAVING ((" + normalizedCouponType + " = 'JACKPOT' AND COUNT(*) BETWEEN 3 AND 20) " +
      "OR (" + normalizedCouponType + " <> 'JACKPOT' AND COUNT(*) = c.target_legs)) " +
      "AND (SUM(CASE WHEN " + normalizedStatus + " = 'lost' THEN 1 ELSE 0 END) > 0 " +
      "OR SUM(CASE WHEN " + normalizedStatus + " NOT IN ('won','lost','void') THEN 1 ELSE 0 END) = 0) " +
      "ORDER BY c.created_at ASC, c.id ASC LIMIT ?",
    bindings: [safeLimit],
  };
}

/**
 * Select result dates fairly: reserve half the request budget for dates with
 * active coupons, then rotate both coupon and background queues. This prevents
 * one old date with a missing provider event from starving every newer date.
 */
export function selectFairD1ResultDates(
  dates: string[],
  couponDates: string[],
  rotationSlot: number,
  limit = MAX_DATE_REQUESTS_PER_RUN,
): string[] {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(0, Math.trunc(limit))
    : MAX_DATE_REQUESTS_PER_RUN;
  if (safeLimit === 0) return [];

  const availableDates = [...new Set(dates
    .map((date) => String(date).trim())
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))]
    .sort((a, b) => a.localeCompare(b));
  if (availableDates.length === 0) return [];

  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  const available = new Set(availableDates);
  const priorityDates = [...new Set(couponDates
    .map((date) => String(date).trim())
    .filter((date) => available.has(date)))];
  if (priorityDates.length === 0) return rotateWindow(availableDates, slot, safeLimit);

  const prioritySet = new Set(priorityDates);
  const backgroundDates = availableDates.filter((date) => !prioritySet.has(date));
  const couponSlots = Math.min(Math.ceil(safeLimit / 2), priorityDates.length);
  const selected = [
    ...rotateWindow(priorityDates, slot, couponSlots),
    ...rotateWindow(backgroundDates, slot, safeLimit - couponSlots),
  ];
  const selectedSet = new Set(selected);
  if (selected.length >= safeLimit) return selected.slice(0, safeLimit);

  // Fill unused slots when either queue has fewer dates than its reserved share.
  for (const date of [
    ...rotateWindow(priorityDates, slot, priorityDates.length),
    ...rotateWindow(backgroundDates, slot, backgroundDates.length),
  ]) {
    if (selectedSet.has(date)) continue;
    selected.push(date);
    selectedSet.add(date);
    if (selected.length >= safeLimit) break;
  }
  return selected;
}

export function buildD1PendingPredictionMatchIdsQueries(
  scope: "europe" | "global",
): { countSql: string; pageSql: string } {
  const globalPrediction = "json_valid(data_coverage) = 1 AND " +
    "lower(COALESCE(json_extract(data_coverage, '$.global_analysis_only'), 'false')) = 'true' AND " +
    "lower(COALESCE(json_extract(data_coverage, '$.fixture_scope'), '')) = 'global'";
  const predictionScope = scope === "global"
    ? " AND " + globalPrediction
    : " AND NOT (" + globalPrediction + ")";
  // Let D1 choose the best compatible index. INDEXED BY can turn a valid
  // pending-queue query into SQLITE_ERROR when a shard has a different plan.
  const from = " FROM predictions ";
  const where =
    "WHERE lower(COALESCE(settlement_status, 'pending')) IN ('pending','open','in_play') " +
    "AND match_id IS NOT NULL" + predictionScope;
  return {
    countSql: "SELECT COUNT(DISTINCT match_id) AS count" + from + where,
    pageSql: "SELECT DISTINCT match_id" + from + where + " ORDER BY match_id LIMIT ? OFFSET ?",
  };
}

export async function getD1PendingResultMatchIds(
  db: D1DatabaseBinding,
  stores: Array<{ name: string; db: D1DatabaseBinding }>,
  rotationSlot: number,
  pageSize = 200,
  scope: "europe" | "global" = "europe",
): Promise<string[]> {
  const ids = new Set<string>();
  const queries = buildD1PendingPredictionMatchIdsQueries(scope);
  for (const store of stores) {
    const count = await store.db.prepare(queries.countSql)
      .first<{ count: number }>();
    const total = Number(count?.count ?? 0);
    if (total <= 0) continue;
    const offset = getRotatingBatchOffset(total, rotationSlot, pageSize);
    const rows = await store.db.prepare(queries.pageSql)
      .bind(pageSize, offset).all<{ match_id: string }>();
    for (const row of rows.results ?? []) if (row.match_id) ids.add(row.match_id);
  }

  // Resolve the canonical fixture through only this scope's active coupons.
  const couponMatchJoin = buildD1PendingCouponMatchJoin(scope);
  const couponCount = await db.prepare(
    "SELECT COUNT(DISTINCT COALESCE(p.match_id, cl.match_id)) AS count" + couponMatchJoin,
  ).first<{ count: number }>();
  const totalCouponMatches = Number(couponCount?.count ?? 0);
  if (totalCouponMatches > 0) {
    const query = buildD1OldestPendingCouponMatchesQuery(Math.max(pageSize, 400), scope);
    const rows = await db.prepare(query.sql).bind(...query.bindings).all<{ match_id: string }>();
    for (const row of rows.results ?? []) if (row.match_id) ids.add(row.match_id);
  }
  return [...ids];
}

async function updatePredictionsForMatch(
  stores: Array<{ name: string; db: D1DatabaseBinding }>,
  match: DueMatch,
  result: { home: number; away: number } | null,
  voidReason: string | null,
  now: string,
  scope: D1ResultScope,
): Promise<{
  outcomes: Map<string, "won" | "lost" | "void">;
  predictionIds: string[];
  newlySettled: number;
  found: number;
  pendingBefore: number;
  rejectedPendingIgnored: number;
  unsupportedPending: number;
  unsupportedMarketSelections: Record<string, number>;
}> {
  const outcomes = new Map<string, "won" | "lost" | "void">();
  const predictionIds = new Set<string>();
  const newlySettledIds = new Set<string>();
  let found = 0;
  let pendingBefore = 0;
  let rejectedPendingIgnored = 0;
  let unsupportedPending = 0;
  const unsupportedMarketSelections: Record<string, number> = {};
  for (const store of stores) {
    const rows = await store.db.prepare(
      "SELECT id, owner_id, match_id, market, selection, prediction_type, pick, odds, stake, settlement_status, verdict, decision_status, data_coverage FROM predictions " +
      "WHERE owner_id = ? AND match_id = ?",
    ).bind(match.owner_id, match.id).all<PendingPrediction>();
    const predictionRows = rows.results ?? [];
    found += predictionRows.length;
    const statements = [];
    for (const prediction of predictionRows) {
      // Only the matching prediction namespace is eligible in each result run.
      // GLOBAL analysis forecasts remain non-betting observations in EUROPA, but
      // their outcomes are evaluated by the independent GLOBAL result pipeline.
      const globalAnalysisPrediction = isD1GlobalAnalysisOnlyPrediction(prediction.data_coverage);
      if (scope !== "both" && (scope === "global" ? !globalAnalysisPrediction : globalAnalysisPrediction)) continue;
      predictionIds.add(prediction.id);
      const isPending = isD1PendingSettlementStatus(prediction.settlement_status);
      if (shouldIgnoreD1RejectedPredictionForSettlement(
        scope,
        globalAnalysisPrediction,
        isPending,
        prediction.verdict,
        prediction.decision_status,
      )) {
        rejectedPendingIgnored += 1;
        continue;
      }
      if (isPending) pendingBefore += 1;
      const status = resolveD1PredictionSettlementStatus(
        prediction.settlement_status,
        prediction.market,
        prediction.selection,
        result,
        voidReason,
        prediction.prediction_type,
        prediction.pick,
      );
      if (!status) {
        if (isPending) {
          unsupportedPending += 1;
          const market = String(prediction.market ?? "").trim() || "(empty)";
          const selection = String(prediction.selection ?? "").trim() || "(empty)";
          const key = market + " | " + selection;
          unsupportedMarketSelections[key] = Number(unsupportedMarketSelections[key] ?? 0) + 1;
        }
        continue;
      }
      outcomes.set(prediction.id, status);
      if (!isPending) continue;
      const stake = Number(prediction.stake ?? 5);
      const odds = prediction.odds == null ? null : Number(prediction.odds);
      const profitLoss = status === "won" && odds != null && Number.isFinite(odds)
        ? roundMoney(stake * (odds - 1))
        : status === "lost" ? -roundMoney(stake) : 0;
      statements.push(store.db.prepare(
        "UPDATE predictions SET settlement_status = ?, result_status = ?, verified = 1, " +
        "settled_at = ?, profit_loss = ?, note = CASE WHEN ? = 'void' THEN ? ELSE note END " +
        "WHERE id = ? AND owner_id = ? AND lower(COALESCE(settlement_status, 'pending')) IN ('pending','open','in_play')",
      ).bind(
        status,
        status,
        now,
        profitLoss,
        status,
        voidReason,
        prediction.id,
        match.owner_id,
      ));
      newlySettledIds.add(prediction.id);
    }
    for (let offset = 0; offset < statements.length; offset += 40) {
      const results = await store.db.batch(statements.slice(offset, offset + 40));
      assertD1BatchSucceeded(results, "prediction settlement for store " + store.name + " match " + match.id);
    }
  }
  return {
    outcomes,
    predictionIds: [...predictionIds],
    newlySettled: newlySettledIds.size,
    found,
    pendingBefore,
    rejectedPendingIgnored,
    unsupportedPending,
    unsupportedMarketSelections,
  };
}

export async function reconcileD1Coupon(
  db: D1DatabaseBinding,
  ownerId: string,
  couponId: string,
  now: string,
): Promise<"pending" | "won" | "lost" | "void" | "skipped"> {
  const coupon = await db.prepare(
    "SELECT id, owner_id, name, coupon_type, target_legs, status, stake, source_class " +
    "FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
  ).bind(couponId, ownerId).first<CouponRow>();
  if (!coupon || !isD1PendingSettlementStatus(coupon.status)) return "skipped";

  const legRows = await db.prepare(
    "SELECT id, status, odds FROM coupon_legs WHERE owner_id = ? AND coupon_id = ? ORDER BY leg_number, id",
  ).bind(ownerId, couponId).all<CouponLegRow>();
  const finance = calculateD1CouponFinance({
    stake: coupon.stake,
    target_legs: coupon.target_legs,
    coupon_type: coupon.coupon_type,
    legs: legRows.results ?? [],
  });
  if (finance.status === "pending") return "pending";

  const official = isOfficialD1CouponFinanceSource(coupon.source_class);

  const statements = [
    db.prepare(
      "UPDATE coupons SET status = ?, combined_odds = COALESCE(?, combined_odds), " +
      "total_odds = COALESCE(?, total_odds), potential_return = COALESCE(?, potential_return), " +
      "settled_at = ? WHERE id = ? AND owner_id = ? AND lower(COALESCE(status, 'pending')) IN ('pending','open','in_play')",
    ).bind(
      finance.status,
      finance.odds,
      finance.odds,
      finance.potential_return,
      now,
      couponId,
      ownerId,
    ),
  ];

  if (official) {
    statements.push(db.prepare(buildD1CouponStakeInsertSql()).bind(
      crypto.randomUUID(), now, "Stawka kuponu " + (coupon.name ?? "MONEYBALL"),
      couponId, ownerId, finance.status,
    ));
    if (finance.payout == null) {
      statements.push(db.prepare(buildD1CouponReturnDeleteSql()).bind(
        ownerId, couponId, couponId, ownerId, finance.status,
      ));
    } else {
      statements.push(db.prepare(buildD1CouponReturnUpsertSql()).bind(
        crypto.randomUUID(), finance.payout, now,
        "Automatyczne rozliczenie MONEYBALL: " + (coupon.name ?? "kupon"),
        couponId, ownerId, finance.status,
      ));
    }
  }

  if (official) {
    statements.push(db.prepare(
      "WITH ledger AS (" +
      " SELECT id, ROUND(SUM(CASE " +
      " WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
      " WHEN transaction_type = 'adjustment' THEN amount ELSE -ABS(amount) END) " +
      " OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
      " FROM bankroll_transactions WHERE owner_id = ?" +
      ") UPDATE bankroll_transactions SET balance_after = " +
      "(SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) " +
      "WHERE owner_id = ? AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? " +
      "AND c.owner_id = ? AND c.status = ?)",
    ).bind(ownerId, ownerId, couponId, ownerId, finance.status));
  }

  const result = await db.batch(statements);
  if (result.some((entry) => !entry.success)) {
    throw new Error("D1 coupon finance batch failed for " + couponId);
  }
  return finance.status;
}

async function reconcileD1ReadyCoupons(
  db: D1DatabaseBinding,
  now: string,
  scope: D1ResultScope,
): Promise<{ examined: number; settled: number; errors: number }> {
  const query = buildD1ReadyCouponReconciliationQuery(MAX_COUPON_RECONCILIATION_SWEEP, scope);
  const rows = await db.prepare(query.sql).bind(...query.bindings)
    .all<{ id: string; owner_id: string }>();
  let examined = 0;
  let settled = 0;
  let errors = 0;
  for (const coupon of rows.results ?? []) {
    examined += 1;
    try {
      const status = await reconcileD1Coupon(db, coupon.owner_id, coupon.id, now);
      if (status === "won" || status === "lost" || status === "void") settled += 1;
    } catch (error) {
      errors += 1;
      console.error("[moneyball-d1-coupon-sweep]", error instanceof Error ? error.message : "reconciliation_failed");
    }
  }
  return { examined, settled, errors };
}

export async function processMatchResult(
  db: D1DatabaseBinding,
  stores: Array<{ name: string; db: D1DatabaseBinding }>,
  match: DueMatch,
  fixture: PublicScoreFixture,
  now: string,
  resultSource: string,
  scope: D1ResultScope = "europe",
): Promise<{
  predictions: number;
  coupons: number;
  status: string;
  predictionsFound: number;
  pendingPredictionsBefore: number;
  rejectedPendingIgnored: number;
  unsupportedPendingPredictions: number;
  unsupportedMarketSelections: Record<string, number>;
  couponLegsFound: number;
  pendingCouponLegsBefore: number;
  couponLegSnapshotSettlements: number;
  couponsExamined: number;
}> {
  const state = classifyPublicFixtureStatus(fixture.status_short);
  const score = state === "finished" && isScore(fixture.home_score) && isScore(fixture.away_score)
    ? { home: fixture.home_score, away: fixture.away_score }
    : null;
  const isVoid = state === "void";
  if (state !== "finished" && !isVoid) return { predictions: 0, coupons: 0, status: state, predictionsFound: 0, pendingPredictionsBefore: 0, rejectedPendingIgnored: 0, unsupportedPendingPredictions: 0, unsupportedMarketSelections: {}, couponLegsFound: 0, pendingCouponLegsBefore: 0, couponLegSnapshotSettlements: 0, couponsExamined: 0 };
  if (state === "finished" && !score) return { predictions: 0, coupons: 0, status: "finished_without_verified_score", predictionsFound: 0, pendingPredictionsBefore: 0, rejectedPendingIgnored: 0, unsupportedPendingPredictions: 0, unsupportedMarketSelections: {}, couponLegsFound: 0, pendingCouponLegsBefore: 0, couponLegSnapshotSettlements: 0, couponsExamined: 0 };

  if (score) {
    const resultId = crypto.randomUUID();
    const finishedAt = now;
    const outcome = score.home > score.away ? "1" : score.home < score.away ? "2" : "X";
    const resultWrite = await db.prepare(
      "INSERT INTO match_results (id, owner_id, match_id, home_score, away_score, outcome_1x2, verified, source, finished_at, verified_at, created_at, home_goals, away_goals, settled_at, notes) " +
      "VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(owner_id, match_id) DO UPDATE SET home_score = excluded.home_score, " +
      "away_score = excluded.away_score, outcome_1x2 = excluded.outcome_1x2, verified = 1, " +
      "source = excluded.source, finished_at = excluded.finished_at, verified_at = excluded.verified_at, " +
      "home_goals = excluded.home_goals, away_goals = excluded.away_goals, settled_at = excluded.settled_at, notes = excluded.notes",
    ).bind(
      resultId,
      match.owner_id,
      match.id,
      score.home,
      score.away,
      outcome,
      resultSource,
      finishedAt,
      now,
      now,
      score.home,
      score.away,
      now,
      "Potwierdzony wynik " + resultSource + " fixture " + fixture.fixture_id,
    ).run();
    if (!resultWrite.success) throw new Error("D1 verified result write failed for " + match.id);
  }

  const predictionSettlement = await updatePredictionsForMatch(
    stores,
    match,
    score,
    isVoid ? "Status potwierdzony przez " + resultSource + ": " + fixture.status_short : null,
    now,
    scope,
  );
  const outcomes = predictionSettlement.outcomes;

  // Coupon legs are operationally linked to a prediction ID. Search by both
  // match_id and every prediction ID found across the main/A/B stores. This
  // prevents a stale imported match_id from hiding a real coupon leg forever.
  const couponLegRowsById = new Map<string, {
    id: string;
    coupon_id: string;
    prediction_id: string;
    status: string;
    prediction_type: string | null;
    pick: string | null;
  }>();
  for (const lookup of buildD1CouponLegLookupQueries(
    match.owner_id,
    match.id,
    predictionSettlement.predictionIds,
    scope,
  )) {
    const page = await db.prepare(lookup.sql).bind(...lookup.bindings)
      .all<{
        id: string;
        coupon_id: string;
        prediction_id: string;
        status: string;
        prediction_type: string | null;
        pick: string | null;
      }>();
    for (const leg of page.results ?? []) couponLegRowsById.set(leg.id, leg);
  }
  const couponLegRows = [...couponLegRowsById.values()];
  const couponLegsFound = couponLegRows.length;
  const pendingCouponLegsBefore = couponLegRows.filter((leg) =>
    isD1PendingCouponLegStatus(leg.status)
  ).length;
  const affectedCoupons = new Set<string>();
  const legStatements = [];
  let couponLegSnapshotSettlements = 0;
  for (const leg of couponLegRows) {
    // Include every linked coupon, not only pending legs. A prior cron may have
    // updated some legs before another batch failed and skipped coupon reconciliation.
    affectedCoupons.add(leg.coupon_id);
    if (!isD1PendingCouponLegStatus(leg.status)) continue;
    const predictionOutcome = outcomes.get(leg.prediction_id);
    // Coupon leg snapshots freeze the user's accepted selection. Prefer that
    // immutable market/pick pair even if the linked prediction was later edited.
    const snapshotOutcome = resolveD1PredictionSettlementStatus(
      "pending",
      null,
      null,
      score,
      null,
      leg.prediction_type,
      leg.pick,
    );
    const status = isVoid ? "void" : snapshotOutcome ?? predictionOutcome;
    if (!status) continue;
    if (snapshotOutcome && !predictionOutcome) couponLegSnapshotSettlements += 1;
    legStatements.push(db.prepare(
      "UPDATE coupon_legs SET status = ?, result_status = ? WHERE id = ? AND owner_id = ? " +
      "AND lower(replace(replace(COALESCE(status, 'pending'), ' ', '_'), '-', '_')) NOT IN ('won','lost','void')",
    ).bind(status, status, leg.id, match.owner_id));
  }
  for (let offset = 0; offset < legStatements.length; offset += 40) {
    const results = await db.batch(legStatements.slice(offset, offset + 40));
    assertD1BatchSucceeded(results, "coupon-leg settlement for match " + match.id);
  }

  let settledCoupons = 0;
  for (const couponId of affectedCoupons) {
    const status = await reconcileD1Coupon(db, match.owner_id, couponId, now);
    if (status !== "pending" && status !== "skipped") settledCoupons += 1;
  }
  // A match is marked terminal only after every dependent settlement step succeeds.
  // If a shard or coupon write fails before this point, the next cron can replay it.
  const terminalStatus = getD1MatchTerminalStatus(fixture.status_short);
  const matchUpdate = await db.prepare(
    "UPDATE matches SET status = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
  ).bind(terminalStatus, now, match.id, match.owner_id).run();
  if (!matchUpdate.success) throw new Error("D1 final match status write failed for " + match.id);

  return {
    predictions: predictionSettlement.newlySettled,
    coupons: settledCoupons,
    status: isVoid ? "void" : "finished",
    predictionsFound: predictionSettlement.found,
    pendingPredictionsBefore: predictionSettlement.pendingBefore,
    rejectedPendingIgnored: predictionSettlement.rejectedPendingIgnored,
    unsupportedPendingPredictions: predictionSettlement.unsupportedPending,
    unsupportedMarketSelections: predictionSettlement.unsupportedMarketSelections,
    couponLegsFound,
    pendingCouponLegsBefore,
    couponLegSnapshotSettlements,
    couponsExamined: affectedCoupons.size,
  };
}

export interface D1ResultSyncSummary {
  ok: boolean;
  reason?: string;
  due_matches?: number;
  provider_dates_requested?: number;
  out_of_scope_matches?: number;
  global_due_matches?: number;
  global_out_of_scope_matches?: number;
  result_sources?: string[];
  public_feed_dates_requested?: number;
  football_data_org_configured?: boolean;
  football_data_org_requests?: number;
  football_data_org_fixtures_received?: number;
  football_data_org_confirmations?: number;
  api_football_configured?: boolean;
  api_football_transport?: "direct" | "dedicated_egress" | "not_configured" | "misconfigured";
  api_football_http_status?: number | null;
  api_football_requests?: number;
  api_football_requests_skipped?: number;
  api_football_cooldown_until?: string | null;
  api_football_cooldown_source?: string | null;
  api_football_cooldown_transport?: "direct" | "dedicated_egress" | "not_configured" | "misconfigured";
  api_football_fixtures_received?: number;
  api_football_confirmations?: number;
  api_football_remaining_per_minute?: number | null;
  api_football_remaining_daily?: number | null;
  dual_source_confirmations?: number;
  the_sports_db_queries?: number;
  the_sports_db_fixtures_received?: number;
  the_sports_db_confirmations?: number;
  the_sports_db_rate_limited?: boolean;
  the_sports_db_requests_skipped_after_rate_limit?: number;
  the_sports_db_cooldown_until?: string | null;
  the_sports_db_cooldown_count?: number;
  the_sports_db_enabled?: boolean;
  the_sports_db_disabled_reason?: string | null;
  openligadb_leagues_queried?: string[];
  openligadb_fixtures_received?: number;
  openligadb_confirmations?: number;
  sportscore_dates_queried?: string[];
  sportscore_widget_queried?: boolean;
  sportscore_widget_fixtures_received?: number;
  sportscore_fixtures_received?: number;
  sportscore_confirmations?: number;
  openmatchday_competitions_queried?: string[];
  openmatchday_fixtures_received?: number;
  openmatchday_confirmations?: number;
  footynomad_fixture_candidates?: number;
  espn_leagues_queried?: number;
  espn_fixtures_received?: number;
  espn_global_scoreboard_queried?: boolean;
  espn_global_fixtures_received?: number;
  espn_leagues_requested?: string[];
  espn_fixtures_by_league?: Record<string, number>;
  espn_failed_leagues?: string[];
  unmapped_competitions?: number;
  unmapped_competition_labels?: string[];
  d1_match_candidates_checked?: number;
  ambiguous_d1_match_candidates?: number;
  unconfirmed_reasons?: Record<string, number>;
  verified_results_saved?: number;
  void_fixtures?: number;
  predictions_settled?: number;
  coupons_settled?: number;
  predictions_found?: number;
  pending_predictions_seen?: number;
  rejected_pending_predictions_ignored?: number;
  unsupported_pending_predictions?: number;
  unsupported_pending_market_selections?: Record<string, number>;
  coupon_legs_found?: number;
  pending_coupon_legs_seen?: number;
  coupon_leg_snapshot_settlements?: number;
  coupons_examined?: number;
  coupon_reconciliation_sweep_examined?: number;
  coupon_reconciliation_sweep_settled?: number;
  coupon_reconciliation_sweep_errors?: number;
  stored_highlightly_observations_found?: number;
  stored_highlightly_confirmations?: number;
  stored_dual_source_results_reused?: number;
  provider_errors?: string[];
  api_football_cooldown_diagnostic?: string | null;
  api_football_cooldown_diagnostic_detail?: string | null;
}

function addProcessedD1MatchSummary(
  summary: D1ResultSyncSummary,
  processed: Awaited<ReturnType<typeof processMatchResult>>,
): void {
  if (processed.status === "finished") summary.verified_results_saved = Number(summary.verified_results_saved) + 1;
  if (processed.status === "void") summary.void_fixtures = Number(summary.void_fixtures) + 1;
  summary.predictions_settled = Number(summary.predictions_settled) + processed.predictions;
  summary.coupons_settled = Number(summary.coupons_settled) + processed.coupons;
  summary.predictions_found = Number(summary.predictions_found) + processed.predictionsFound;
  summary.pending_predictions_seen = Number(summary.pending_predictions_seen) + processed.pendingPredictionsBefore;
  summary.rejected_pending_predictions_ignored = Number(summary.rejected_pending_predictions_ignored) + processed.rejectedPendingIgnored;
  summary.unsupported_pending_predictions = Number(summary.unsupported_pending_predictions) + processed.unsupportedPendingPredictions;
  const unsupportedSelections = summary.unsupported_pending_market_selections ?? {};
  for (const [key, count] of Object.entries(processed.unsupportedMarketSelections)) {
    unsupportedSelections[key] = Number(unsupportedSelections[key] ?? 0) + count;
  }
  summary.unsupported_pending_market_selections = unsupportedSelections;
  summary.coupon_legs_found = Number(summary.coupon_legs_found) + processed.couponLegsFound;
  summary.pending_coupon_legs_seen = Number(summary.pending_coupon_legs_seen) + processed.pendingCouponLegsBefore;
  summary.coupon_leg_snapshot_settlements = Number(summary.coupon_leg_snapshot_settlements) + processed.couponLegSnapshotSettlements;
  summary.coupons_examined = Number(summary.coupons_examined) + processed.couponsExamined;
}

export async function runD1AutomaticResultSync(
  env: D1WorkerEnv,
  now = new Date(),
): Promise<D1ResultSyncSummary> {
  const db = env.DB;
  if (!db) return { ok: false, reason: "D1_BINDING_UNAVAILABLE" };
  let stage = "INITIALIZE";
  try {
  const nowIso = now.toISOString();
  // Cron runs every 30 minutes; this stable slot rotates both date and league batches.
  const rotationSlot = Math.floor(now.getTime() / (30 * 60 * 1000));
  const fromIso = getD1PendingResultCutoffIso(now);
  const stores = getStores(env);
  // Each heavy D1 read is deliberately serialized. D1 Free enforces a rolling
  // CPU/resource window, and parallel scope scans were producing overload errors
  // before the result provider stage could even discover due fixtures.
  stage = "EUROPE_COUPON_RECONCILIATION";
  const europeCouponSweep = await reconcileD1ReadyCoupons(db, nowIso, "europe");
  stage = "GLOBAL_COUPON_RECONCILIATION";
  const globalCouponSweep = await reconcileD1ReadyCoupons(db, nowIso, "global");
  const couponSweep = {
    examined: europeCouponSweep.examined + globalCouponSweep.examined,
    settled: europeCouponSweep.settled + globalCouponSweep.settled,
    errors: europeCouponSweep.errors + globalCouponSweep.errors,
  };
  stage = "EUROPE_PENDING_MATCH_IDS";
  const pendingMatchIds = await getD1PendingResultMatchIds(db, stores, rotationSlot, 200, "europe");
  stage = "GLOBAL_PENDING_MATCH_IDS";
  const globalPendingMatchIds = await getD1PendingResultMatchIds(db, stores, rotationSlot, 200, "global");
  // Each scope keeps its own coupon priority list. If the same canonical fixture
  // is present in both modes, fetch/confirm its result once and settle both scopes
  // through separate coupon and prediction filters.
  stage = "EUROPE_OLDEST_COUPON_MATCHES";
  const oldestCouponQuery = buildD1OldestPendingCouponMatchesQuery(MAX_DUE_MATCHES, "europe");
  const oldestCouponRows = await db.prepare(oldestCouponQuery.sql).bind(...oldestCouponQuery.bindings)
    .all<{ match_id: string }>();
  stage = "GLOBAL_OLDEST_COUPON_MATCHES";
  const oldestGlobalCouponQuery = buildD1OldestPendingCouponMatchesQuery(MAX_DUE_MATCHES, "global");
  const oldestGlobalCouponRows = await db.prepare(oldestGlobalCouponQuery.sql).bind(...oldestGlobalCouponQuery.bindings)
    .all<{ match_id: string }>();
  const oldestCouponMatchIds = (oldestCouponRows.results ?? []).map((row) => row.match_id).filter(Boolean);
  const oldestGlobalCouponMatchIds = (oldestGlobalCouponRows.results ?? []).map((row) => row.match_id).filter(Boolean);
  // Regular retry path: no verified result yet, regardless of a "finished" status.
  // Pending predictions/coupon legs are loaded separately in <=40-ID queries so
  // a large backlog can never exceed D1's SQL bind-variable limit.
  const duePredicate =
    "source = 'API-Football' AND external_id GLOB '[0-9]*' " +
    "AND kickoff_at <= ? AND kickoff_at >= ? " +
    "AND lower(status) NOT IN ('postponed','cancelled','abandoned') AND NOT EXISTS (" +
    "SELECT 1 FROM match_results mr WHERE mr.owner_id = matches.owner_id " +
    "AND mr.match_id = matches.id AND mr.verified = 1)";
  stage = "DUE_MATCH_COUNT";
  const dueCountResult = await db.prepare(
    "SELECT COUNT(*) AS count FROM matches WHERE " + duePredicate,
  ).bind(nowIso, fromIso).first<{ count: number }>();
  const totalDueMatches = Number(dueCountResult?.count ?? 0);
  const dueOffset = getRotatingBatchOffset(totalDueMatches, rotationSlot, MAX_DUE_MATCHES);
  const dueResult = totalDueMatches > 0
    ? await db.prepare(
      "SELECT id, owner_id, external_id, source, home_team, away_team, kickoff_at, status, country, competition, league, gender " +
      "FROM matches WHERE " + duePredicate +
      " ORDER BY kickoff_at ASC, id ASC LIMIT ? OFFSET ?",
    ).bind(nowIso, fromIso, MAX_DUE_MATCHES, dueOffset).all<DueMatch>()
    : { results: [] as DueMatch[] };
  stage = "EUROPE_PENDING_MATCH_ROWS";
  const pendingRows = pendingMatchIds.length
    ? await getD1MatchesByPendingIds(db, pendingMatchIds, nowIso, fromIso)
    : [];
  stage = "GLOBAL_PENDING_MATCH_ROWS";
  const globalPendingRows = globalPendingMatchIds.length
    ? await getD1MatchesByPendingIds(db, globalPendingMatchIds, nowIso, fromIso)
    : [];
  const globalPendingIds = new Set(globalPendingRows.map((row) => row.id));
  const europePendingIds = new Set(pendingRows.map((row) => row.id));
  const candidateMap = new Map<string, DueMatch>();
  for (const row of [...(dueResult.results ?? []), ...pendingRows, ...globalPendingRows]) candidateMap.set(row.id, row);
  const candidates = [...candidateMap.values()].sort((a, b) =>
    a.kickoff_at.localeCompare(b.kickoff_at) || a.id.localeCompare(b.id)
  );
  if (candidates.length === 0) {
    return {
      ok: true,
      reason: "NO_DUE_API_FOOTBALL_MATCHES",
      due_matches: 0,
      coupon_reconciliation_sweep_examined: couponSweep.examined,
      coupon_reconciliation_sweep_settled: couponSweep.settled,
      coupon_reconciliation_sweep_errors: couponSweep.errors,
      coupon_leg_snapshot_settlements: 0,
    };
  }
  const scopePlan = buildD1ResultScopePlan(candidates, globalPendingIds, europePendingIds);
  const due = scopePlan.due;
  const resultScopeByMatchId = scopePlan.scopeByMatchId;
  const outOfScopeMatches = scopePlan.outOfScopeMatches;
  const globalDueMatches = scopePlan.globalDueMatches;
  if (!due.length) {
    return {
      ok: true,
      reason: candidates.length ? "NO_DUE_SCOPED_MATCHES_IN_ROTATED_BATCH" : "NO_DUE_API_FOOTBALL_MATCHES",
      due_matches: 0,
      global_due_matches: 0,
      out_of_scope_matches: outOfScopeMatches,
      global_out_of_scope_matches: scopePlan.globalOutOfScopeMatches,
      coupon_reconciliation_sweep_examined: couponSweep.examined,
      coupon_reconciliation_sweep_settled: couponSweep.settled,
      coupon_reconciliation_sweep_errors: couponSweep.errors,
      coupon_leg_snapshot_settlements: 0,
    };
  }

  const summary: D1ResultSyncSummary = {
    ok: true,
    due_matches: due.length,
    out_of_scope_matches: outOfScopeMatches,
    global_due_matches: globalDueMatches,
    global_out_of_scope_matches: scopePlan.globalOutOfScopeMatches,
    provider_dates_requested: 0,
    result_sources: [...D1_RESULT_PROVIDERS],
    public_feed_dates_requested: 0,
    football_data_org_configured: Boolean(env.FOOTBALL_DATA_ORG_TOKEN?.trim()),
    football_data_org_requests: 0,
    football_data_org_fixtures_received: 0,
    football_data_org_confirmations: 0,
    api_football_configured: Boolean((env.API_FOOTBALL_API_KEY?.trim() || env.API_FOOTBALL_KEY?.trim() || "") || (env.API_FOOTBALL_PROXY_URL?.trim() && env.API_FOOTBALL_PROXY_TOKEN?.trim())),
    api_football_transport: (env.API_FOOTBALL_PROXY_URL?.trim() && env.API_FOOTBALL_PROXY_TOKEN?.trim()) ? "dedicated_egress" : ((env.API_FOOTBALL_API_KEY?.trim() || env.API_FOOTBALL_KEY?.trim()) ? "direct" : "not_configured"),
    api_football_http_status: null,
    api_football_requests: 0,
    api_football_requests_skipped: 0,
    api_football_cooldown_until: null,
    api_football_cooldown_source: null,
    api_football_fixtures_received: 0,
    api_football_confirmations: 0,
    api_football_remaining_per_minute: null,
    api_football_remaining_daily: null,
    dual_source_confirmations: 0,
    the_sports_db_queries: 0,
    the_sports_db_enabled: D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED,
    the_sports_db_disabled_reason: D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED
      ? null
      : "SHARED_FREE_KEY_REPEATED_HTTP_429_ON_CLOUDFLARE_EGRESS",
    the_sports_db_fixtures_received: 0,
    the_sports_db_confirmations: 0,
    the_sports_db_rate_limited: false,
    the_sports_db_requests_skipped_after_rate_limit: 0,
    the_sports_db_cooldown_until: null,
    the_sports_db_cooldown_count: 0,
    openligadb_leagues_queried: [],
    openligadb_fixtures_received: 0,
    openligadb_confirmations: 0,
    sportscore_dates_queried: [],
    sportscore_widget_queried: false,
    sportscore_widget_fixtures_received: 0,
    sportscore_fixtures_received: 0,
    sportscore_confirmations: 0,
    openmatchday_competitions_queried: [],
    openmatchday_fixtures_received: 0,
    openmatchday_confirmations: 0,
    footynomad_fixture_candidates: 0,
    espn_leagues_queried: 0,
    espn_fixtures_received: 0,
    espn_global_scoreboard_queried: false,
    espn_global_fixtures_received: 0,
    espn_leagues_requested: [],
    espn_fixtures_by_league: {},
    espn_failed_leagues: [],
    unmapped_competitions: 0,
    unmapped_competition_labels: [],
    d1_match_candidates_checked: 0,
    ambiguous_d1_match_candidates: 0,
    unconfirmed_reasons: {},
    verified_results_saved: 0,
    void_fixtures: 0,
    predictions_settled: 0,
    coupons_settled: 0,
    predictions_found: 0,
    pending_predictions_seen: 0,
    rejected_pending_predictions_ignored: 0,
    unsupported_pending_predictions: 0,
    unsupported_pending_market_selections: {},
    coupon_legs_found: 0,
    pending_coupon_legs_seen: 0,
    coupon_leg_snapshot_settlements: 0,
    coupons_examined: 0,
    coupon_reconciliation_sweep_examined: couponSweep.examined,
    coupon_reconciliation_sweep_settled: couponSweep.settled,
    coupon_reconciliation_sweep_errors: couponSweep.errors,
    stored_highlightly_observations_found: 0,
    stored_highlightly_confirmations: 0,
    stored_dual_source_results_reused: 0,
    provider_errors: [],
  };

  // Reuse a previously persisted result only when its source label proves two
  // distinct feeds already agreed. This completes interrupted settlements
  // without asking flaky free feeds to reconfirm the same saved score.
  stage = "STORED_DUAL_SOURCE_RESULT_READ";
  const storedResults = await getD1ReusableStoredResults(db, due);
  const storedReusedMatchIds = new Set<string>();
  for (const match of due) {
    const stored = storedResults.get(storedD1VerifiedResultKey(match.owner_id, match.id));
    if (!stored || stored.owner_id !== match.owner_id) continue;
    const synthetic: PublicScoreFixture = {
      source: "TheSportsDB",
      external_match_id: "stored-dual-source:" + match.external_id,
      fixture_id: "stored-dual-source:" + match.external_id,
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: Number(stored.home_score),
      away_score: Number(stored.away_score),
    };
    const processed = await processMatchResult(db, stores, match, synthetic, nowIso, stored.source, resultScopeByMatchId.get(match.id) ?? "europe");
    storedReusedMatchIds.add(match.id);
    summary.stored_dual_source_results_reused = Number(summary.stored_dual_source_results_reused) + 1;
    addProcessedD1MatchSummary(summary, processed);
  }

  const matchesNeedingProviderCheck = due.filter((match) => !storedReusedMatchIds.has(match.id));
  const storedHighlightlyResults = new Map<string, PublicScoreFixture>();
  try {
    const loadedHighlightlyResults = await getD1FreshHighlightlyResults(
      db,
      matchesNeedingProviderCheck,
      now,
    );
    for (const [matchId, fixture] of loadedHighlightlyResults) {
      storedHighlightlyResults.set(matchId, fixture);
    }
    summary.stored_highlightly_observations_found = storedHighlightlyResults.size;
  } catch (error) {
    // The independently persisted feed is an optional confirmation path.
    // Its unavailability must not block the existing strict provider checks.
    summary.provider_errors!.push(
      "Highlightly stored observations: " +
      (error instanceof Error ? error.message : "read_failed"),
    );
  }
  const dueById = new Map(matchesNeedingProviderCheck.map((match) => [match.id, match]));
  const priorityCouponIds = new Set([...oldestCouponMatchIds, ...oldestGlobalCouponMatchIds]);
  const priorityCouponMatches = [...priorityCouponIds].flatMap((id) => {
    const match = dueById.get(id);
    return match ? [match] : [];
  });
  const byDate = new Map<string, DueMatch[]>();
  for (const match of matchesNeedingProviderCheck) {
    const date = brusselsDay(match.kickoff_at);
    const list = byDate.get(date) ?? [];
    list.push(match);
    byDate.set(date, list);
  }
  // Keep active coupon dates ahead of background dates, but rotate both queues
  // so an unmatchable old fixture cannot permanently starve later result dates.
  const priorityCouponDates = [...new Set(priorityCouponMatches.map((match) => brusselsDay(match.kickoff_at)))];
  const priorityCouponMatchIds = priorityCouponMatches.map((match) => match.id);
  const dates = selectFairD1ResultDates(
    [...byDate.keys()],
    priorityCouponDates,
    rotationSlot,
    MAX_DATE_REQUESTS_PER_RUN,
  );
  const sportScoreMatches = matchesNeedingProviderCheck.filter((match) =>
    dates.includes(brusselsDay(match.kickoff_at))
  );
  stage = "SPORTSCORE_PROVIDER_FETCH";
  const sportScoreSnapshot = await fetchSportScoreResults(sportScoreMatches);
  summary.sportscore_widget_queried = sportScoreSnapshot.widgetQueried;
  summary.sportscore_widget_fixtures_received = sportScoreSnapshot.widgetFixturesReceived;
  summary.provider_errors!.push(
    ...sportScoreSnapshot.errors.filter((error) => error.startsWith("SportScore live widget:")),
  );

  if (matchesNeedingProviderCheck.length === 0) {
    summary.reason = "ALL_DUE_MATCHES_REPLAYED_FROM_STORED_DUAL_SOURCE_RESULTS";
    console.log("[moneyball-d1-results-sync]", JSON.stringify(summary));
    return summary;
  }

  // OpenMatchday publishes one daily CSV per competition. Keep the bounded
  // eight-file budget, but spend it on the oldest coupon-linked competitions
  // first; use rotation only for overflow and general background coverage.
  stage = "OPENMATCHDAY_PROVIDER_FETCH";
  const openMatchday = await fetchOpenMatchdayResults(
    due,
    rotationSlot,
    8,
    fetch,
    priorityCouponMatches,
  );
  summary.openmatchday_competitions_queried = openMatchday.competitionsQueried;
  summary.openmatchday_fixtures_received = openMatchday.fixtures.length;
  summary.provider_errors!.push(...openMatchday.errors);

  // One shared D1 circuit breaker coordinates the results scheduler with the
  // 15-minute archive importer. A previous 429 pauses both API-Football paths,
  // but independent public result feeds continue to be fetched and verified.
  stage = "API_FOOTBALL_COOLDOWN_READ";
  const apiFootballCooldown = await readD1ApiFootballCircuitBreaker(db, now);
  if (apiFootballCooldown.diagnostic_code) {
    summary.api_football_cooldown_diagnostic = apiFootballCooldown.diagnostic_code;
  }
  if (apiFootballCooldown.diagnostic_detail) {
    summary.api_football_cooldown_diagnostic_detail = apiFootballCooldown.diagnostic_detail;
  }
  if (apiFootballCooldown.blocked) {
    summary.api_football_cooldown_until = apiFootballCooldown.blocked_until;
    summary.api_football_cooldown_source = apiFootballCooldown.source;
    summary.provider_errors!.push(
      "API-Football paused by shared cooldown until " +
      String(apiFootballCooldown.blocked_until ?? "unknown") +
      " (" + String(apiFootballCooldown.failure_code ?? "RATE_LIMIT") + ")",
    );
  }
  let apiFootballRateLimitedThisRun = false;
  const apiFootballCooldownMs = getD1ApiFootballResultCooldownMs(
    summary.api_football_transport ?? "not_configured",
  );
  let theSportsDbQueriesRemaining = D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED
    ? MAX_THESPORTSDB_QUERIES_PER_RUN
    : 0;
  const theSportsDbCooldown = await readD1TheSportsDbCircuitBreaker(db, now);
  let theSportsDbFailureCount = theSportsDbCooldown.failure_count;
  let theSportsDbRateLimitedThisRun =
    !D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED || theSportsDbCooldown.blocked;
  summary.the_sports_db_cooldown_count = theSportsDbFailureCount;
  summary.the_sports_db_cooldown_until = theSportsDbCooldown.blocked_until;
  if (theSportsDbCooldown.blocked && D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED) {
    summary.the_sports_db_rate_limited = true;
    summary.provider_errors!.push(
      "TheSportsDB paused by durable rate-limit cooldown until " +
      String(theSportsDbCooldown.blocked_until ?? "unknown"),
    );
  }
  for (const date of dates) {
    const matches = byDate.get(date) ?? [];
    // Paid API-Football Pro is preferred, but never trust one source alone.
    // Once a limit is observed, skip the rest of the date requests this run.
    const skipApiFootball = shouldSkipD1ApiFootballRequest(
      apiFootballCooldown.blocked,
      apiFootballRateLimitedThisRun,
    );
    const apiFootball = skipApiFootball
      ? null
      : await fetchD1ApiFootballResults(env, date);
    if (apiFootball) {
      summary.api_football_requests = Number(summary.api_football_requests ?? 0) + (apiFootball.configured ? 1 : 0);
      summary.api_football_fixtures_received = Number(summary.api_football_fixtures_received ?? 0) + apiFootball.fixtures.length;
      summary.api_football_remaining_per_minute = apiFootball.remaining_per_minute;
      summary.api_football_http_status = apiFootball.http_status;
      summary.api_football_remaining_daily = apiFootball.remaining_daily;
      if (apiFootball.error) {
        summary.provider_errors!.push("API-Football " + date + ": " + apiFootball.error);
        if (shouldPauseD1ApiFootballAfterError(apiFootball.error)) {
          apiFootballRateLimitedThisRun = true;
          summary.api_football_cooldown_source = "current_results_sync_rate_limit";
          summary.api_football_cooldown_transport = summary.api_football_transport ?? "not_configured";
          summary.api_football_cooldown_until = new Date(
            now.getTime() + apiFootballCooldownMs,
          ).toISOString();
          const cooldownRecorded = await recordD1ApiFootballRateLimitDuringRun(
            db,
            now,
            apiFootballCooldownMs,
          );
          if (!cooldownRecorded) {
            summary.provider_errors!.push("API-Football cooldown marker could not be persisted during active results sync.");
          }
        }
      }
    } else {
      summary.api_football_requests_skipped = Number(summary.api_football_requests_skipped ?? 0) + 1;
    }
    const publicFeeds = await fetchPublicFeedsForDate(env, date, matches, rotationSlot, sportScoreSnapshot);
    summary.public_feed_dates_requested = Number(summary.public_feed_dates_requested) + 1;
    summary.provider_dates_requested = Number(summary.provider_dates_requested) + 1;
    summary.provider_errors!.push(...publicFeeds.errors);
    if (publicFeeds.footballDataOrg.configured) {
      summary.football_data_org_requests = Number(summary.football_data_org_requests ?? 0) + 1;
    }
    summary.football_data_org_fixtures_received = Number(summary.football_data_org_fixtures_received ?? 0) + publicFeeds.footballDataOrg.fixtures.length;
    summary.footynomad_fixture_candidates = Number(summary.footynomad_fixture_candidates) + publicFeeds.footyNomad.length;
    summary.espn_leagues_queried = Number(summary.espn_leagues_queried) + publicFeeds.espnLeaguesQueried;
    summary.espn_fixtures_received = Number(summary.espn_fixtures_received) + publicFeeds.espn.length;
    summary.espn_global_scoreboard_queried = true;
    summary.espn_global_fixtures_received = Number(summary.espn_global_fixtures_received ?? 0) + publicFeeds.espnGlobalFixturesReceived;
    summary.espn_leagues_requested = [...new Set([...(summary.espn_leagues_requested ?? []), ...publicFeeds.espnLeaguesRequested])];
    const fixtureCounts = summary.espn_fixtures_by_league ?? {};
    for (const [league, count] of Object.entries(publicFeeds.espnFixturesByLeague)) {
      fixtureCounts[league] = Number(fixtureCounts[league] ?? 0) + count;
    }
    summary.espn_fixtures_by_league = fixtureCounts;
    summary.espn_failed_leagues = [...new Set([...(summary.espn_failed_leagues ?? []), ...publicFeeds.espnFailedLeagues])];
    summary.openligadb_leagues_queried = [...new Set([...(summary.openligadb_leagues_queried ?? []), ...publicFeeds.openLigaDb.leaguesQueried])];
    summary.openligadb_fixtures_received = Number(summary.openligadb_fixtures_received ?? 0) + publicFeeds.openLigaDb.fixtures.length;
    summary.sportscore_dates_queried = [...new Set([
      ...(summary.sportscore_dates_queried ?? []),
      ...publicFeeds.sportScore.datesQueried,
    ])];
    summary.sportscore_fixtures_received = Number(summary.sportscore_fixtures_received ?? 0) + publicFeeds.sportScore.fixtures.length;
    summary.sportscore_widget_queried = sportScoreSnapshot.widgetQueried;
    summary.sportscore_widget_fixtures_received = sportScoreSnapshot.widgetFixturesReceived;
    summary.provider_errors!.push(...publicFeeds.openLigaDb.errors);
    summary.unmapped_competitions = Number(summary.unmapped_competitions) + publicFeeds.unmappedCompetitions;
    summary.unmapped_competition_labels = [...new Set([...(summary.unmapped_competition_labels ?? []), ...publicFeeds.unmappedCompetitionLabels])];
    for (const match of prioritizeD1CouponLinkedMatches(matches, priorityCouponMatchIds)) {
      const normalizedHome = normalizeResultTeam(match.home_team);
      const normalizedAway = normalizeResultTeam(match.away_team);
      const matchKickoff = Date.parse(match.kickoff_at);
      const duplicateD1Matches = matches.filter((candidate) =>
        candidate.owner_id === match.owner_id &&
        normalizeResultTeam(candidate.home_team) === normalizedHome &&
        normalizeResultTeam(candidate.away_team) === normalizedAway &&
        Number.isFinite(matchKickoff) &&
        Math.abs(Date.parse(candidate.kickoff_at) - matchKickoff) <= 6 * 60 * 60 * 1000,
      );
      if (duplicateD1Matches.length !== 1) {
        summary.ambiguous_d1_match_candidates = Number(summary.ambiguous_d1_match_candidates) + 1;
        continue;
      }
      summary.d1_match_candidates_checked = Number(summary.d1_match_candidates_checked) + 1;
      const check = checkPublicResultConfirmation(match, publicFeeds.footyNomad, publicFeeds.espn);
      const exactApiFixtures = getExactD1ApiFootballFixture(match, apiFootball?.fixtures ?? []);
      let confirmed = null as ReturnType<typeof confirmPublicResult>;
      let confirmedBy = "FootyNomad+ESPN";
      let additionalFailure: string | null = null;

      // Prefer the paid API-Football observation, but never trust a single
      // provider alone. Confirm it against a second independent source.
      if (exactApiFixtures.length > 1) {
        additionalFailure = "API_FOOTBALL_MATCH_NOT_UNIQUE";
      } else if (exactApiFixtures.length === 1) {
        const apiObservation = exactApiFixtures[0]!;
        const apiIsTerminal = ["FT", "AET", "PEN", "AWD", "WO", "PST", "CANC", "ABD"].includes(
          String(apiObservation.status_short).toUpperCase(),
        );
        const storedHighlightly = storedHighlightlyResults.get(match.id);
        const independentFeeds = [
          publicFeeds.footyNomad,
          publicFeeds.espn,
          publicFeeds.footballDataOrg.fixtures,
          publicFeeds.openLigaDb.fixtures,
          openMatchday.fixtures,
          publicFeeds.sportScore.fixtures,
          storedHighlightly ? [storedHighlightly] : [],
        ];
        for (const feed of independentFeeds) {
          const selectedIndependent = selectIndependentResultForMatch(
            match,
            feed,
            feed === openMatchday.fixtures,
          );
          if (selectedIndependent.failure) {
            additionalFailure = selectedIndependent.failure;
            break;
          }
          const independentFixture = selectedIndependent.fixture;
          if (!independentFixture) continue;
          const independentIsTerminal = ["finished", "void"].includes(
            classifyPublicFixtureStatus(independentFixture.status_short),
          );
          if (!apiIsTerminal || !independentIsTerminal) continue;
          const apiConfirmation = confirmPublicResult(match, exactApiFixtures, [independentFixture]);
          if (apiConfirmation) {
            confirmed = apiConfirmation;
            confirmedBy = "API-Football+" + independentFixture.source;
            summary.api_football_confirmations = Number(summary.api_football_confirmations ?? 0) + 1;
            if (independentFixture.source === "Highlightly") {
              summary.stored_highlightly_confirmations = Number(summary.stored_highlightly_confirmations ?? 0) + 1;
            }
            if (independentFixture.source === "FootballDataOrg") {
              summary.football_data_org_confirmations = Number(summary.football_data_org_confirmations ?? 0) + 1;
            }
            if (independentFixture.source === "SportScore") {
              summary.sportscore_confirmations = Number(summary.sportscore_confirmations ?? 0) + 1;
            }
            break;
          }
          // Two terminal observations disagree. Never overwrite this with a
          // different pair; wait for an unambiguous authoritative confirmation.
          additionalFailure = "API_FOOTBALL_INDEPENDENT_SCORE_OR_STATUS_MISMATCH";
          break;
        }
      }

      if (!confirmed && !additionalFailure) {
        confirmed = check.result;
        confirmedBy = "FootyNomad+ESPN";
      }

      // Use alternate providers only when at least one original feed is missing.
      // Exact-source disagreement, ambiguity or incomplete final data is never
      // overridden by another provider. When both original feeds are missing,
      // the separate Highlightly-plus-alternate path below still requires two sources.
      const primaryFallbackFeed = check.failure === "FOOTYNOMAD_MATCH_MISSING"
        ? publicFeeds.espn
        : publicFeeds.footyNomad;
      if (
        !confirmed &&
        !additionalFailure &&
        (check.failure === "FOOTYNOMAD_MATCH_MISSING" || check.failure === "ESPN_MATCH_MISSING") &&
        getExactPublicFixtures(match, primaryFallbackFeed).length === 1
      ) {
        const primary = primaryFallbackFeed;
        const primaryMatches = getExactPublicFixtures(match, primary);
          const footballDataMatches = getExactPublicFixtures(match, publicFeeds.footballDataOrg.fixtures);
          if (footballDataMatches.length > 0) {
            const footballDataConfirmation = confirmPublicResult(match, primaryMatches, footballDataMatches);
            if (footballDataConfirmation) {
              confirmed = footballDataConfirmation;
              confirmedBy = primaryMatches[0]!.source + "+FootballDataOrg";
              summary.football_data_org_confirmations = Number(summary.football_data_org_confirmations ?? 0) + 1;
            } else {
              additionalFailure = footballDataMatches.length > 1
                ? "FOOTBALL_DATA_ORG_MATCH_NOT_UNIQUE"
                : "FOOTBALL_DATA_ORG_NOT_CONFIRMED";
            }
          }
          const openLigaMatches = getExactPublicFixtures(match, publicFeeds.openLigaDb.fixtures);
          if (!confirmed && !additionalFailure) {
          if (openLigaMatches.length > 0) {
            const openLigaConfirmation = confirmPublicResult(match, primaryMatches, openLigaMatches);
            if (openLigaConfirmation) {
              confirmed = openLigaConfirmation;
              confirmedBy = check.failure === "FOOTYNOMAD_MATCH_MISSING"
                ? "ESPN+OpenLigaDB"
                : "FootyNomad+OpenLigaDB";
              summary.openligadb_confirmations = Number(summary.openligadb_confirmations ?? 0) + 1;
            } else {
              // An exact OpenLigaDB fixture exists but disagrees or is not final.
              // Do not bypass that observation with a third provider.
              additionalFailure = openLigaMatches.length > 1
                ? "OPENLIGADB_MATCH_NOT_UNIQUE"
                : "OPENLIGADB_NOT_CONFIRMED";
            }
          } else {
            const openMatchdayMatches = getExactPublicFixtures(match, openMatchday.fixtures);
            if (openMatchdayMatches.length > 0) {
              const selectedOpenMatchday = selectOpenMatchdayObservation(openMatchdayMatches);
              if (selectedOpenMatchday.fixture) {
                const openMatchdayConfirmation = confirmPublicResult(
                  match,
                  primaryMatches,
                  [selectedOpenMatchday.fixture],
                );
                if (openMatchdayConfirmation) {
                  confirmed = openMatchdayConfirmation;
                  confirmedBy = primaryMatches[0]!.source + "+" + selectedOpenMatchday.fixture.source;
                  summary.openmatchday_confirmations = Number(summary.openmatchday_confirmations ?? 0) + 1;
                } else {
                  additionalFailure = "OPENMATCHDAY_NOT_CONFIRMED";
                }
              } else {
                additionalFailure = selectedOpenMatchday.failure ?? "OPENMATCHDAY_NOT_CONFIRMED";
              }
            } else {
              const sportScoreMatches = getExactPublicFixtures(match, publicFeeds.sportScore.fixtures);
              if (sportScoreMatches.length > 0) {
                if (sportScoreMatches.length !== 1) {
                  additionalFailure = "SPORTSCORE_MATCH_NOT_UNIQUE";
                } else {
                  const sportScoreConfirmation = confirmPublicResult(match, primaryMatches, sportScoreMatches);
                  if (sportScoreConfirmation) {
                    confirmed = sportScoreConfirmation;
                    confirmedBy = primaryMatches[0]!.source + "+SportScore";
                    summary.sportscore_confirmations = Number(summary.sportscore_confirmations ?? 0) + 1;
                  } else {
                    additionalFailure = "SPORTSCORE_NOT_CONFIRMED";
                  }
                }
              } else {
              // Highlightly observations were already matched to this canonical
              // fixture and persisted independently. Use one only when exactly
              // one original public feed is missing and it agrees on final state
              // and score. Existing disagreements never reach this fallback.
              const storedHighlightly = storedHighlightlyResults.get(match.id);
              const highlightlyMatches = storedHighlightly
                ? getExactPublicFixtures(match, [storedHighlightly])
                : [];
              if (highlightlyMatches.length > 0) {
                const highlightlyConfirmation = confirmPublicResult(
                  match,
                  primaryMatches,
                  highlightlyMatches,
                );
                if (highlightlyConfirmation) {
                  confirmed = highlightlyConfirmation;
                  confirmedBy = primaryMatches[0]!.source + "+Highlightly";
                  summary.stored_highlightly_confirmations = Number(summary.stored_highlightly_confirmations ?? 0) + 1;
                } else {
                  additionalFailure = "HIGHLIGHTLY_NOT_CONFIRMED";
                }
              } else if (shouldRequestD1TheSportsDb(theSportsDbQueriesRemaining, theSportsDbRateLimitedThisRun)) {
                theSportsDbQueriesRemaining -= 1;
                summary.the_sports_db_queries = Number(summary.the_sports_db_queries ?? 0) + 1;
                try {
                  const sportsDbFixtures = await fetchTheSportsDbResult(match, date);
                  theSportsDbFailureCount = 0;
                  summary.the_sports_db_cooldown_count = 0;
                  summary.the_sports_db_cooldown_until = null;
                  summary.the_sports_db_fixtures_received = Number(summary.the_sports_db_fixtures_received ?? 0) + sportsDbFixtures.length;
                  const exactSportsDbFixtures = getExactPublicFixtures(match, sportsDbFixtures);
                  const sportsDbConfirmation = confirmPublicResult(match, primaryMatches, exactSportsDbFixtures);
                  if (sportsDbConfirmation) {
                    confirmed = sportsDbConfirmation;
                    confirmedBy = check.failure === "FOOTYNOMAD_MATCH_MISSING"
                      ? "ESPN+TheSportsDB"
                      : "FootyNomad+TheSportsDB";
                    summary.the_sports_db_confirmations = Number(summary.the_sports_db_confirmations ?? 0) + 1;
                  } else {
                    additionalFailure = exactSportsDbFixtures.length > 1
                      ? "THESPORTSDB_MATCH_NOT_UNIQUE"
                      : exactSportsDbFixtures.length === 0
                        ? "THESPORTSDB_MATCH_MISSING"
                        : "THESPORTSDB_NOT_CONFIRMED";
                  }
                } catch (error) {
                  additionalFailure = "THESPORTSDB_REQUEST_FAILED";
                  if (isD1TheSportsDbRateLimitError(error)) {
                    theSportsDbRateLimitedThisRun = true;
                    summary.the_sports_db_rate_limited = true;
                    theSportsDbFailureCount += 1;
                    const cooldownUntil = new Date(
                      now.getTime() + nextD1TheSportsDbCooldownMs(theSportsDbFailureCount),
                    ).toISOString();
                    summary.the_sports_db_cooldown_count = theSportsDbFailureCount;
                    summary.the_sports_db_cooldown_until = cooldownUntil;
                  }
                  summary.provider_errors!.push(
                    "TheSportsDB " + match.external_id + ": " +
                    (error instanceof Error ? error.message : "request_failed"),
                  );
                }
              } else if (theSportsDbRateLimitedThisRun) {
                if (D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED) {
                  summary.the_sports_db_requests_skipped_after_rate_limit = Number(summary.the_sports_db_requests_skipped_after_rate_limit ?? 0) + 1;
                  additionalFailure = "THESPORTSDB_RATE_LIMITED_REST_OF_RUN";
                } else {
                  additionalFailure = "THESPORTSDB_FREE_SHARED_KEY_PAUSED";
                }
              } else {
                additionalFailure = "THESPORTSDB_QUERY_LIMIT_REACHED";
              }
            }
            }
          }
          }
        } else if (
          check.failure === "FOOTYNOMAD_MATCH_MISSING" &&
          getExactPublicFixtures(match, publicFeeds.espn).length === 0 &&
          !storedHighlightlyResults.has(match.id)
        ) {
          // Both primary public feeds are missing. Confirm only by a pair of
          // distinct, exact alternate providers; one free feed alone is never enough.
          const alternatePair = confirmD1IndependentAlternatePair(match, [
            { fixtures: publicFeeds.footballDataOrg.fixtures },
            { fixtures: publicFeeds.openLigaDb.fixtures },
            { fixtures: openMatchday.fixtures, allowOpenMatchdayConsensus: true },
            { fixtures: publicFeeds.sportScore.fixtures },
          ]);
          if (alternatePair.result) {
            confirmed = alternatePair.result;
            confirmedBy = alternatePair.confirmedBy ?? "independent-alternates";
            if (confirmedBy.includes("FootballDataOrg")) {
              summary.football_data_org_confirmations = Number(summary.football_data_org_confirmations ?? 0) + 1;
            }
            if (confirmedBy.includes("OpenLigaDB")) {
              summary.openligadb_confirmations = Number(summary.openligadb_confirmations ?? 0) + 1;
            }
            if (confirmedBy.includes("OpenMatchday")) {
              summary.openmatchday_confirmations = Number(summary.openmatchday_confirmations ?? 0) + 1;
            }
            if (confirmedBy.includes("SportScore")) {
              summary.sportscore_confirmations = Number(summary.sportscore_confirmations ?? 0) + 1;
            }
          } else if (alternatePair.failure) {
            additionalFailure = alternatePair.failure;
          }
        } else if (storedHighlightlyResults.has(match.id)) {
            // Both FootyNomad and ESPN may be missing the exact fixture. In that
            // case, pair the saved Highlightly observation with one exact
            // independent alternate (OpenLigaDB, OpenMatchday, then TheSportsDB).
            // Any exact-source conflict blocks the fallback; Highlightly alone
            // is never enough to write a verified result.
            const storedHighlightly = storedHighlightlyResults.get(match.id) ?? null;
            const alternateConfirmation = confirmD1StoredHighlightlyWithAlternates(
              match,
              storedHighlightly,
              [
                { fixtures: publicFeeds.footballDataOrg.fixtures },
                { fixtures: publicFeeds.openLigaDb.fixtures },
                { fixtures: openMatchday.fixtures, allowOpenMatchdayConsensus: true },
                { fixtures: publicFeeds.sportScore.fixtures },
              ],
            );
            if (alternateConfirmation.result) {
              confirmed = alternateConfirmation.result;
              confirmedBy = alternateConfirmation.confirmedBy ?? "Highlightly+independent";
              summary.stored_highlightly_confirmations =
                Number(summary.stored_highlightly_confirmations ?? 0) + 1;
              if (confirmedBy.startsWith("FootballDataOrg+")) {
                summary.football_data_org_confirmations = Number(summary.football_data_org_confirmations ?? 0) + 1;
              } else if (confirmedBy.startsWith("OpenLigaDB+")) {
                summary.openligadb_confirmations = Number(summary.openligadb_confirmations ?? 0) + 1;
              } else if (confirmedBy.startsWith("SportScore+")) {
                summary.sportscore_confirmations = Number(summary.sportscore_confirmations ?? 0) + 1;
              } else {
                summary.openmatchday_confirmations = Number(summary.openmatchday_confirmations ?? 0) + 1;
              }
            } else if (alternateConfirmation.failure) {
              additionalFailure = alternateConfirmation.failure;
            } else if (shouldRequestD1TheSportsDb(theSportsDbQueriesRemaining, theSportsDbRateLimitedThisRun)) {
              theSportsDbQueriesRemaining -= 1;
              summary.the_sports_db_queries = Number(summary.the_sports_db_queries ?? 0) + 1;
              try {
                const sportsDbFixtures = await fetchTheSportsDbResult(match, date);
                  theSportsDbFailureCount = 0;
                  summary.the_sports_db_cooldown_count = 0;
                  summary.the_sports_db_cooldown_until = null;
                summary.the_sports_db_fixtures_received = Number(summary.the_sports_db_fixtures_received ?? 0) + sportsDbFixtures.length;
                const sportsDbConfirmation = confirmD1StoredHighlightlyWithAlternates(
                  match,
                  storedHighlightly,
                  [{ fixtures: sportsDbFixtures }],
                );
                if (sportsDbConfirmation.result) {
                  confirmed = sportsDbConfirmation.result;
                  confirmedBy = sportsDbConfirmation.confirmedBy ?? "TheSportsDB+Highlightly";
                  summary.the_sports_db_confirmations = Number(summary.the_sports_db_confirmations ?? 0) + 1;
                  summary.stored_highlightly_confirmations = Number(summary.stored_highlightly_confirmations ?? 0) + 1;
                } else {
                  additionalFailure = sportsDbConfirmation.failure ?? "HIGHLIGHTLY_ALTERNATE_MATCH_MISSING";
                }
              } catch (error) {
                additionalFailure = "THESPORTSDB_REQUEST_FAILED";
                if (isD1TheSportsDbRateLimitError(error)) {
                    theSportsDbRateLimitedThisRun = true;
                    summary.the_sports_db_rate_limited = true;
                    theSportsDbFailureCount += 1;
                    const cooldownUntil = new Date(
                      now.getTime() + nextD1TheSportsDbCooldownMs(theSportsDbFailureCount),
                    ).toISOString();
                    summary.the_sports_db_cooldown_count = theSportsDbFailureCount;
                    summary.the_sports_db_cooldown_until = cooldownUntil;
                  }
                summary.provider_errors!.push(
                  "TheSportsDB " + match.external_id + ": " +
                  (error instanceof Error ? error.message : "request_failed"),
                );
              }
            } else if (theSportsDbRateLimitedThisRun) {
              if (D1_THESPORTSDB_FREE_SHARED_KEY_ENABLED) {
                summary.the_sports_db_requests_skipped_after_rate_limit = Number(summary.the_sports_db_requests_skipped_after_rate_limit ?? 0) + 1;
                additionalFailure = "THESPORTSDB_RATE_LIMITED_REST_OF_RUN";
              } else {
                additionalFailure = "THESPORTSDB_FREE_SHARED_KEY_PAUSED";
              }
            } else {
              additionalFailure = "THESPORTSDB_QUERY_LIMIT_REACHED";
            }
        }

      if (!confirmed) {
        const reason = additionalFailure ?? check.failure ?? "UNKNOWN_CONFIRMATION_FAILURE";
        const counts = summary.unconfirmed_reasons ?? {};
        counts[reason] = Number(counts[reason] ?? 0) + 1;
        summary.unconfirmed_reasons = counts;
        continue;
      }

      summary.dual_source_confirmations = Number(summary.dual_source_confirmations) + 1;
      const synthetic: PublicScoreFixture = {
        source: "TheSportsDB",
        external_match_id: "verified:" + match.external_id,
        fixture_id: "verified:" + match.external_id,
        status_short: confirmed.status === "void" ? confirmed.void_status : "FT",
        kickoff_at: match.kickoff_at,
        home_team: match.home_team,
        away_team: match.away_team,
        home_score: confirmed.status === "finished" ? confirmed.home : null,
        away_score: confirmed.status === "finished" ? confirmed.away : null,
      };
      const processed = await processMatchResult(db, stores, match, synthetic, nowIso, confirmedBy, resultScopeByMatchId.get(match.id) ?? "europe");
      addProcessedD1MatchSummary(summary, processed);
    }
  }
  console.log("[moneyball-d1-results-sync]", JSON.stringify(summary));
  return summary;
  } catch (error) {
    const stageError = createD1ResultSyncStageError(stage, error);
    console.error("[moneyball-d1-results-sync] stage failed", JSON.stringify({ stage, detail: stageError.message }));
    throw stageError;
  }
}
