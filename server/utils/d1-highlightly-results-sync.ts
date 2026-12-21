import {
  classifyPublicFixtureStatus,
  parseFootyNomadResultsForMatches,
  normalizePublicResultTeam,
  type PublicScoreFixture,
} from "./d1-results-public-feeds";
import { buildD1OldestPendingCouponMatchesQuery, getD1MatchesByPendingIds, getD1PendingResultMatchIds, getStores, processMatchResult, type D1DueMatch } from "./d1-automatic-results-sync";
import { assertD1BatchSucceeded, getD1PendingResultCutoffIso, getRotatingBatchOffset, type D1ResultMatchIdentity } from "./d1-results-settlement";
import { partitionD1ResultMatches } from "./d1-result-match-scope";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

type DueMatch = D1DueMatch;

const HIGHLIGHTLY_GENERAL_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The broad Highlightly queue stays within seven days, but saved active-coupon
 * legs remain eligible for the full 180-day settlement window.
 */
export function getD1HighlightlyCandidateWindows(now: Date): {
  generalFromIso: string;
  couponFromIso: string;
} {
  return {
    generalFromIso: new Date(now.getTime() - HIGHLIGHTLY_GENERAL_LOOKBACK_MS).toISOString(),
    couponFromIso: getD1PendingResultCutoffIso(now),
  };
}

export function mergeD1HighlightlyCandidates<T extends { id: string; kickoff_at: string }>(
  recentRows: T[],
  pendingRows: T[],
  couponPendingRows: T[],
): T[] {
  const byId = new Map<string, T>();
  for (const row of [...recentRows, ...pendingRows, ...couponPendingRows]) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) =>
    b.kickoff_at.localeCompare(a.kickoff_at) || a.id.localeCompare(b.id)
  );
}

interface HighlightlyMatch {
  id?: string | number;
  date?: string;
  homeTeam?: { name?: string };
  awayTeam?: { name?: string };
  state?: { description?: string; score?: { current?: string; penalties?: string } };
}

interface HighlightlyEnvelope {
  data?: unknown;
  pagination?: { totalCount?: number; offset?: number; limit?: number };
  plan?: { tier?: string; message?: string };
}

interface HighlightlyFetchResult {
  matches: unknown;
  totalCount: number;
  pagesFetched: number;
}

const HIGHLIGHTLY_PAGE_SIZE = 100;
// The Worker runs this sync 48 times/day. Two pages per run cap usage at 96 requests/day.
const HIGHLIGHTLY_MAX_PAGES_PER_RUN = 2;

export interface HighlightlyScoreMatch {
  fixture_id: string;
  status_short: string;
  kickoff_at: string | null;
  home_team: string;
  away_team: string;
  home_score: number | null;
  away_score: number | null;
  source: "Highlightly";
  external_match_id: string;
}

function brusselsDay(value: string | Date | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function parseScore(value: unknown): { home: number; away: number } | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})\s*[-:]\s*(\d{1,2})$/);
  if (!match) return null;
  const home = Number(match[1]);
  const away = Number(match[2]);
  return Number.isSafeInteger(home) && Number.isSafeInteger(away) ? { home, away } : null;
}

function statusCode(value: unknown): string {
  const status = String(value ?? "").trim().toLowerCase();
  if (["finished", "full time", "ft"].includes(status)) return "FT";
  if (status.includes("finished after penalties") || status.includes("after penalties")) return "PEN";
  if (status.includes("finished after extra time") || status.includes("after extra time")) return "AET";
  if (status.includes("postpon")) return "PST";
  if (status.includes("cancel")) return "CANC";
  if (status.includes("abandon")) return "ABD";
  if (status.includes("first half")) return "1H";
  if (status.includes("second half")) return "2H";
  if (status.includes("half time")) return "HT";
  if (status.includes("extra time")) return "ET";
  if (status.includes("penalt")) return "P";
  if (status.includes("progress") || status.includes("live")) return "LIVE";
  if (status.includes("suspend")) return "SUSP";
  return "NS";
}

export interface HighlightlyMatchDiagnostics {
  provider_events_received: number;
  provider_events_parsed_for_date: number;
  provider_invalid_events: number;
  d1_candidates_for_date: number;
  candidate_team_pairs_found: number;
  candidate_kickoff_matches: number;
  candidate_no_team_match: number;
  candidate_kickoff_mismatch: number;
  candidate_ambiguous_matches: number;
  matched_fixtures: number;
}

export interface HighlightlyMatchInspection {
  matches: HighlightlyScoreMatch[];
  diagnostics: HighlightlyMatchDiagnostics;
}

/** Diagnostic-only similarity score; never used to accept or settle a fixture. */
export function getHighlightlyDiagnosticTeamSimilarity(left: unknown, right: unknown): number {
  const normalizedLeft = normalizePublicResultTeam(left);
  const normalizedRight = normalizePublicResultTeam(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 1;
  if (normalizedLeft.replace(/\s+/g, "") === normalizedRight.replace(/\\s+/g, "")) return 1;
  const leftTokens = new Set(normalizedLeft.split(" "));
  const rightTokens = new Set(normalizedRight.split(" "));
  const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return shared / Math.max(leftTokens.size, rightTokens.size);
}

export interface HighlightlyTeamPairSample {
  candidate_home_team?: string;
  candidate_away_team?: string;
  home_team: string;
  away_team: string;
  normalized_home: string;
  normalized_away: string;
  kickoff_at?: string;
  kickoff_delta_minutes?: number;
  home_name_similarity?: number;
  away_name_similarity?: number;
  team_pair_similarity?: number;
}


export function selectD1HighlightlyResultDate(
  dates: string[],
  couponDates: string[],
  rotationSlot: number,
): string | null {
  const availableDates = [...new Set(dates
    .map((date) => String(date).trim())
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))]
    .sort((a, b) => a.localeCompare(b));
  if (availableDates.length === 0) return null;

  const available = new Set(availableDates);
  // SQL supplies coupon dates in oldest-coupon order. Preserve that order,
  // while dropping duplicates and dates outside the current eligible batch.
  const priorityDates = [...new Set(couponDates
    .map((date) => String(date).trim())
    .filter((date) => available.has(date)))];
  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  if (priorityDates.length === 0) return availableDates[slot % availableDates.length] ?? null;

  const backgroundDates = availableDates.filter((date) => !priorityDates.includes(date));
  if (backgroundDates.length === 0) return priorityDates[slot % priorityDates.length] ?? null;

  // Half of Highlightly's existing 30-minute request slots are reserved for
  // coupon dates; the other half preserve coverage of the remaining dates.
  const cycle = Math.floor(slot / 2);
  if (slot % 2 === 0) return priorityDates[cycle % priorityDates.length] ?? null;
  return backgroundDates[cycle % backgroundDates.length] ?? null;
}

/** Parse provider events and explain where exact D1 fixture matching fails. */
export function inspectHighlightlyMatches(
  payload: unknown,
  date: string,
  matches: D1ResultMatchIdentity[],
): HighlightlyMatchInspection {
  const rawData = payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as HighlightlyEnvelope).data
    : null;
  const data = Array.isArray(rawData) ? rawData : [];
  const parsed: HighlightlyScoreMatch[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const event = raw as HighlightlyMatch;
    const id = String(event.id ?? "");
    const home = String(event.homeTeam?.name ?? "").trim();
    const away = String(event.awayTeam?.name ?? "").trim();
    const kickoff = typeof event.date === "string" ? event.date : null;
    if (!id || !home || !away || !kickoff || brusselsDay(kickoff) !== date) continue;
    const status = statusCode(event.state?.description);
    const score = parseScore(event.state?.score?.current);
    parsed.push({
      fixture_id: id,
      external_match_id: id,
      source: "Highlightly",
      status_short: status,
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: score?.home ?? null,
      away_score: score?.away ?? null,
    });
  }

  const candidates = matches.filter((candidate) => brusselsDay(candidate.kickoff_at) === date);
  const diagnostics: HighlightlyMatchDiagnostics = {
    provider_events_received: data.length,
    provider_events_parsed_for_date: parsed.length,
    provider_invalid_events: data.length - parsed.length,
    d1_candidates_for_date: candidates.length,
    candidate_team_pairs_found: 0,
    candidate_kickoff_matches: 0,
    candidate_no_team_match: 0,
    candidate_kickoff_mismatch: 0,
    candidate_ambiguous_matches: 0,
    matched_fixtures: 0,
  };

  const output: HighlightlyScoreMatch[] = [];
  const outputFixtureIds = new Set<string>();
  const sameTeams = (candidate: D1ResultMatchIdentity, feed: HighlightlyScoreMatch) =>
    normalizePublicResultTeam(candidate.home_team) === normalizePublicResultTeam(feed.home_team) &&
    normalizePublicResultTeam(candidate.away_team) === normalizePublicResultTeam(feed.away_team);
  const withinKickoffWindow = (candidate: D1ResultMatchIdentity, feed: HighlightlyScoreMatch) => {
    const a = Date.parse(String(candidate.kickoff_at ?? ""));
    const b = Date.parse(String(feed.kickoff_at ?? ""));
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 6 * 60 * 60 * 1000;
  };

  for (const candidate of candidates) {
    const teamMatches = parsed.filter((fixture) => sameTeams(candidate, fixture));
    if (teamMatches.length === 0) {
      diagnostics.candidate_no_team_match += 1;
      continue;
    }
    diagnostics.candidate_team_pairs_found += 1;
    const kickoffMatches = teamMatches.filter((fixture) => withinKickoffWindow(candidate, fixture));
    if (kickoffMatches.length === 0) {
      diagnostics.candidate_kickoff_mismatch += 1;
      continue;
    }
    diagnostics.candidate_kickoff_matches += 1;
    if (kickoffMatches.length !== 1) {
      diagnostics.candidate_ambiguous_matches += 1;
      continue;
    }
    const selected = kickoffMatches[0]!;
    const duplicateD1Matches = candidates.filter((other) =>
      (!candidate.owner_id || !other.owner_id || candidate.owner_id === other.owner_id) &&
      sameTeams(other, selected) && withinKickoffWindow(other, selected)
    );
    if (duplicateD1Matches.length !== 1) {
      diagnostics.candidate_ambiguous_matches += 1;
      continue;
    }
    if (!outputFixtureIds.has(selected.fixture_id)) {
      output.push(selected);
      outputFixtureIds.add(selected.fixture_id);
    }
  }

  diagnostics.matched_fixtures = output.length;
  return { matches: output, diagnostics };
}

/** Backwards-compatible strict parser used by the settlement pipeline. */
export function parseHighlightlyMatches(
  payload: unknown,
  date: string,
  matches: D1ResultMatchIdentity[],
): HighlightlyScoreMatch[] {
  return inspectHighlightlyMatches(payload, date, matches).matches;
}
function confirmIndependentPair(
  match: DueMatch,
  footy: PublicScoreFixture[],
  highlightly: HighlightlyScoreMatch[],
): PublicScoreFixture | null {
  const exact = (fixture: { home_team: string; away_team: string; kickoff_at: string | null }): boolean => {
    if (normalizePublicResultTeam(match.home_team) !== normalizePublicResultTeam(fixture.home_team)) return false;
    if (normalizePublicResultTeam(match.away_team) !== normalizePublicResultTeam(fixture.away_team)) return false;
    const a = Date.parse(match.kickoff_at);
    const b = Date.parse(String(fixture.kickoff_at ?? ""));
    return brusselsDay(match.kickoff_at) === brusselsDay(fixture.kickoff_at) &&
      Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 6 * 60 * 60 * 1000;
  };
  const f = footy.filter(exact);
  const h = highlightly.filter(exact);
  if (f.length !== 1 || h.length !== 1) return null;
  const left = f[0]!;
  const right = h[0]!;
  const leftState = classifyPublicFixtureStatus(left.status_short);
  const rightState = classifyPublicFixtureStatus(right.status_short);
  if (leftState !== rightState) return null;
  if (leftState === "finished") {
    if (left.home_score == null || left.away_score == null ||
        right.home_score == null || right.away_score == null ||
        left.home_score !== right.home_score || left.away_score !== right.away_score) return null;
    return {
      ...right,
      status_short: right.status_short,
      home_score: right.home_score,
      away_score: right.away_score,
    };
  }
  if (leftState === "void" && left.status_short === right.status_short) return right;
  return null;
}

export async function fetchHighlightly(
  date: string,
  apiKey: string,
  fetcher: typeof fetch = fetch,
): Promise<HighlightlyFetchResult> {
  const allMatches: unknown[] = [];
  let totalCount: number | null = null;
  let offset = 0;
  let pagesFetched = 0;

  while (totalCount === null || offset < totalCount) {
    if (pagesFetched >= HIGHLIGHTLY_MAX_PAGES_PER_RUN) {
      throw new Error(
        "HIGHLIGHTLY_PAGE_BUDGET_EXCEEDED:" +
        HIGHLIGHTLY_MAX_PAGES_PER_RUN * HIGHLIGHTLY_PAGE_SIZE +
        "/" + String(totalCount),
      );
    }

    const url = new URL("https://soccer.highlightly.net/matches");
    url.searchParams.set("date", date);
    url.searchParams.set("timezone", "Europe/Brussels");
    url.searchParams.set("limit", String(HIGHLIGHTLY_PAGE_SIZE));
    url.searchParams.set("offset", String(offset));

    const response = await fetcher(url, {
      headers: { "x-rapidapi-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error("Highlightly HTTP " + response.status);

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Highlightly invalid JSON envelope");
    }
    const envelope = payload as HighlightlyEnvelope;
    if (!Array.isArray(envelope.data) || !envelope.pagination) {
      throw new Error("Highlightly invalid paginated envelope");
    }

    const pageTotal = Number(envelope.pagination.totalCount);
    const pageOffset = Number(envelope.pagination.offset);
    const pageLimit = Number(envelope.pagination.limit);
    if (!Number.isSafeInteger(pageTotal) || pageTotal < 0 ||
        !Number.isSafeInteger(pageOffset) || pageOffset !== offset ||
        !Number.isSafeInteger(pageLimit) || pageLimit <= 0 ||
        pageLimit > HIGHLIGHTLY_PAGE_SIZE) {
      throw new Error("Highlightly invalid pagination metadata");
    }
    if (totalCount !== null && pageTotal !== totalCount) {
      throw new Error("HIGHLIGHTLY_PAGINATION_TOTAL_CHANGED");
    }
    totalCount = pageTotal;

    allMatches.push(...envelope.data);
    pagesFetched += 1;

    if (allMatches.length >= totalCount) break;
    if (envelope.data.length === 0) {
      throw new Error("HIGHLIGHTLY_PAGINATION_NO_PROGRESS:" + offset);
    }

    const remainingHeader = response.headers.get("x-ratelimit-requests-remaining");
    if (remainingHeader !== null) {
      const remaining = Number(remainingHeader);
      if (!Number.isSafeInteger(remaining) || remaining < 0) {
        throw new Error("HIGHLIGHTLY_INVALID_RATE_LIMIT_HEADER");
      }
      if (remaining < 1) {
        throw new Error("HIGHLIGHTLY_DAILY_QUOTA_EXHAUSTED_BEFORE_OFFSET:" + (offset + pageLimit));
      }
    }

    offset = pageOffset + pageLimit;
  }

  return {
    matches: {
      data: allMatches,
      pagination: {
        totalCount: totalCount ?? 0,
        offset: 0,
        limit: HIGHLIGHTLY_PAGE_SIZE,
      },
    },
    totalCount: totalCount ?? 0,
    pagesFetched,
  };
}

export interface HighlightlySyncSummary {
  ok: boolean;
  reason?: string;
  due_matches?: number;
  provider_dates_requested?: number;
  provider_pages_fetched?: number;
  provider_matches_available?: number;
  coupon_pending_matches_loaded?: number;
  coupon_priority_dates_available?: number;
  provider_date_selected?: string | null;
  selected_date_is_coupon_priority?: boolean;
  coupon_matches_selected_date?: number;
  provider_events_parsed_for_date?: number;
  provider_invalid_events?: number;
  d1_candidates_for_date?: number;
  candidate_team_pairs_found?: number;
  candidate_kickoff_matches?: number;
  candidate_no_team_match?: number;
  candidate_kickoff_mismatch?: number;
  candidate_ambiguous_matches?: number;
  d1_team_pair_samples?: HighlightlyTeamPairSample[];
  provider_team_pair_samples?: HighlightlyTeamPairSample[];
  matched_fixtures?: number;
  verified_results_saved?: number;
  void_fixtures?: number;
  predictions_settled?: number;
  coupons_settled?: number;
  predictions_found?: number;
  pending_predictions_seen?: number;
  rejected_pending_predictions_ignored?: number;
  unsupported_pending_predictions?: number;
  unsupported_pending_market_selections?: Record<string, number>;
  coupon_leg_snapshot_settlements?: number;
  coupon_legs_found?: number;
  pending_coupon_legs_seen?: number;
  coupons_examined?: number;
  provider_errors?: string[];
}

async function writeRun(
  db: D1DatabaseBinding,
  runId: string,
  scheduledAt: string,
  status: string,
  summary: HighlightlySyncSummary,
): Promise<void> {
  const result = await db.prepare(
    "UPDATE moneyball_highlightly_sync_runs SET completed_at = ?, status = ?, due_matches = ?, " +
    "provider_dates_requested = ?, matched_fixtures = ?, verified_results_saved = ?, provider_errors = ?, summary = ? WHERE id = ?",
  ).bind(
    new Date().toISOString(),
    status,
    Number(summary.due_matches ?? 0),
    Number(summary.provider_dates_requested ?? 0),
    Number(summary.matched_fixtures ?? 0),
    Number(summary.verified_results_saved ?? 0),
    JSON.stringify(summary.provider_errors ?? []),
    JSON.stringify(summary),
    runId,
  ).run();
  if (!result.success) throw new Error("HIGHLIGHTLY_RUN_COMPLETION_WRITE_FAILED");
  await db.prepare("DELETE FROM moneyball_highlightly_sync_runs WHERE scheduled_at < ?")
    .bind(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()).run();
  const observationsCleanup = await db.prepare("DELETE FROM moneyball_highlightly_observations WHERE observed_at < ?")
    .bind(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()).run();
  if (!observationsCleanup.success) throw new Error("HIGHLIGHTLY_OBSERVATION_CLEANUP_FAILED");
}

export async function runD1HighlightlyResultsSync(
  env: D1WorkerEnv,
  now = new Date(),
): Promise<HighlightlySyncSummary> {
  const db = env.DB;
  if (!db) return { ok: false, reason: "D1_BINDING_UNAVAILABLE" };
  const apiKey = String(env.HIGHLIGHTLY_API_KEY ?? "").trim();
  if (!apiKey) return { ok: false, reason: "HIGHLIGHTLY_API_KEY_NOT_CONFIGURED" };

  const nowIso = now.toISOString();
  const candidateWindows = getD1HighlightlyCandidateWindows(now);
  const fromIso = candidateWindows.generalFromIso;
  const rotationSlot = Math.floor(now.getTime() / (30 * 60 * 1000));
  const stores = getStores(env);
  const pendingMatchIds = await getD1PendingResultMatchIds(db, stores, rotationSlot);
  const oldestCouponQuery = buildD1OldestPendingCouponMatchesQuery(400);
  const oldestCouponRows = await db.prepare(oldestCouponQuery.sql)
    .bind(...oldestCouponQuery.bindings).all<{ match_id: string }>();
  const oldestCouponMatchIds = (oldestCouponRows.results ?? [])
    .map((row) => row.match_id).filter(Boolean);
  // Coupon legs are durable obligations. Re-load only active-coupon linked
  // fixtures with the main 180-day settlement lookback, even when older than
  // the seven-day general Highlightly window.
  const couponPendingRows = oldestCouponMatchIds.length
    ? await getD1MatchesByPendingIds(db, oldestCouponMatchIds, nowIso, candidateWindows.couponFromIso)
    : [];
  const duePredicate =
    "source = 'API-Football' AND external_id GLOB '[0-9]*' " +
    "AND kickoff_at <= ? AND kickoff_at >= ? " +
    "AND lower(status) NOT IN ('postponed','cancelled','abandoned') AND NOT EXISTS (" +
    "SELECT 1 FROM match_results mr WHERE mr.owner_id = matches.owner_id " +
    "AND mr.match_id = matches.id AND mr.verified = 1)";
  const dueCount = await db.prepare(
    "SELECT COUNT(*) AS count FROM matches WHERE " + duePredicate,
  ).bind(nowIso, fromIso).first<{ count: number }>();
  const totalDue = Number(dueCount?.count ?? 0);
  const dueOffset = getRotatingBatchOffset(totalDue, rotationSlot, 400);
  const rows = totalDue > 0
    ? await db.prepare(
      "SELECT id, owner_id, external_id, source, home_team, away_team, kickoff_at, status, country, competition, league, gender " +
      "FROM matches WHERE " + duePredicate +
      " ORDER BY kickoff_at DESC, id ASC LIMIT 400 OFFSET ?",
    ).bind(nowIso, fromIso, dueOffset).all<DueMatch>()
    : { results: [] as DueMatch[] };
  const pendingRows = pendingMatchIds.length
    ? await getD1MatchesByPendingIds(db, pendingMatchIds, nowIso, fromIso)
    : [];
  const candidates = mergeD1HighlightlyCandidates(
    rows.results ?? [],
    pendingRows,
    couponPendingRows,
  );
  if (candidates.length === 0) {
    return {
      ok: true, reason: "NO_DUE_EUROPEAN_MATCHES", due_matches: 0,
      coupon_pending_matches_loaded: couponPendingRows.length,
      coupon_priority_dates_available: 0,
    };
  }
  const scoped = partitionD1ResultMatches(candidates);
  const due = scoped.eligible;
  if (!due.length) return {
    ok: true, reason: "NO_DUE_EUROPEAN_MATCHES", due_matches: 0,
    coupon_pending_matches_loaded: couponPendingRows.length,
    coupon_priority_dates_available: 0,
  };

  const dueById = new Map(due.map((match) => [match.id, match]));
  const priorityCouponDates = [...new Set(oldestCouponMatchIds.flatMap((id) => {
    const match = dueById.get(id);
    const date = match ? brusselsDay(match.kickoff_at) : null;
    return date ? [date] : [];
  }))];

  const byDate = new Map<string, DueMatch[]>();
  for (const match of due) {
    const date = brusselsDay(match.kickoff_at);
    if (!date) continue;
    const list = byDate.get(date) ?? [];
    list.push(match);
    byDate.set(date, list);
  }
  const dates = [...byDate.keys()].sort();
  if (!dates.length) return { ok: true, reason: "NO_DUE_MATCH_DATES", due_matches: due.length };
  // At most two pages per 30-minute run keeps the 100/day free tier within 96 requests/day.
  // Reserve alternating slots for the oldest active coupon dates so newer fixtures
  // cannot continuously outrank a saved coupon that still needs a result.
  const date = selectD1HighlightlyResultDate(dates, priorityCouponDates, rotationSlot);
  if (!date) return { ok: true, reason: "NO_DUE_MATCH_DATES", due_matches: due.length };
  const matches = byDate.get(date) ?? [];
  const summary: HighlightlySyncSummary = {
    ok: true, due_matches: due.length, provider_dates_requested: 1,
    coupon_pending_matches_loaded: couponPendingRows.length,
    coupon_priority_dates_available: priorityCouponDates.length,
    provider_date_selected: date,
    selected_date_is_coupon_priority: priorityCouponDates.includes(date),
    coupon_matches_selected_date: matches.filter((match) => oldestCouponMatchIds.includes(match.id)).length,
    provider_pages_fetched: 0, provider_matches_available: 0,
    matched_fixtures: 0, verified_results_saved: 0, void_fixtures: 0,
    predictions_settled: 0, coupons_settled: 0,
    predictions_found: 0, pending_predictions_seen: 0, rejected_pending_predictions_ignored: 0, unsupported_pending_predictions: 0,
    unsupported_pending_market_selections: {}, coupon_leg_snapshot_settlements: 0,
    coupon_legs_found: 0, pending_coupon_legs_seen: 0, coupons_examined: 0, provider_errors: [],
  };
  try {
    const [feedResponse, highlightlyResponse] = await Promise.all([
      fetch("https://footynomad.com/fixtures/" + date, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; MoneyballGlobal/2.0)", Accept: "text/html" },
        signal: AbortSignal.timeout(10_000),
      }),
      fetchHighlightly(date, apiKey),
    ]);
    if (!feedResponse.ok) throw new Error("FootyNomad HTTP " + feedResponse.status);
    summary.provider_pages_fetched = highlightlyResponse.pagesFetched;
    summary.provider_matches_available = highlightlyResponse.totalCount;
    const footy = parseFootyNomadResultsForMatches(await feedResponse.text(), date, matches);
    const highlightlyInspection = inspectHighlightlyMatches(highlightlyResponse.matches, date, matches);
    const highlightly = highlightlyInspection.matches;
    summary.provider_events_parsed_for_date = highlightlyInspection.diagnostics.provider_events_parsed_for_date;
    summary.provider_invalid_events = highlightlyInspection.diagnostics.provider_invalid_events;
    summary.d1_candidates_for_date = highlightlyInspection.diagnostics.d1_candidates_for_date;
    summary.candidate_team_pairs_found = highlightlyInspection.diagnostics.candidate_team_pairs_found;
    summary.candidate_kickoff_matches = highlightlyInspection.diagnostics.candidate_kickoff_matches;
    summary.candidate_no_team_match = highlightlyInspection.diagnostics.candidate_no_team_match;
    summary.candidate_kickoff_mismatch = highlightlyInspection.diagnostics.candidate_kickoff_mismatch;
    summary.candidate_ambiguous_matches = highlightlyInspection.diagnostics.candidate_ambiguous_matches;
    summary.d1_team_pair_samples = matches
      .filter((match) => brusselsDay(match.kickoff_at) === date)
      .slice(0, 5)
      .map((match) => ({
        home_team: match.home_team,
        away_team: match.away_team,
        normalized_home: normalizePublicResultTeam(match.home_team),
        normalized_away: normalizePublicResultTeam(match.away_team),
      }));
    const providerData = highlightlyResponse.matches as { data?: unknown[] };
    const providerTeamPairs = (Array.isArray(providerData?.data) ? providerData.data : [])
      .flatMap((raw) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
        const event = raw as HighlightlyMatch;
        const home = String(event.homeTeam?.name ?? "").trim();
        const away = String(event.awayTeam?.name ?? "").trim();
        const kickoff = typeof event.date === "string" ? event.date : "";
        if (!home || !away || !kickoff || brusselsDay(kickoff) !== date) return [];
        return [{
          home_team: home,
          away_team: away,
          normalized_home: normalizePublicResultTeam(home),
          normalized_away: normalizePublicResultTeam(away),
          kickoff_at: kickoff,
        }];
      });
    // For each queued Moneyball fixture, retain the three provider events closest
    // to its kickoff. This makes name mismatches diagnosable without accepting
    // fuzzy matches for settlement.
    summary.provider_team_pair_samples = matches
      .filter((match) => brusselsDay(match.kickoff_at) === date)
      .slice(0, 5)
      .flatMap((candidate) => {
        const candidateKickoff = Date.parse(candidate.kickoff_at);
        if (!Number.isFinite(candidateKickoff)) return [];
        return providerTeamPairs
          .map((provider) => ({
            ...provider,
            candidate_home_team: candidate.home_team,
            candidate_away_team: candidate.away_team,
            kickoff_delta_minutes: Math.round(Math.abs(Date.parse(provider.kickoff_at) - candidateKickoff) / 60_000),
            home_name_similarity: getHighlightlyDiagnosticTeamSimilarity(candidate.home_team, provider.home_team),
            away_name_similarity: getHighlightlyDiagnosticTeamSimilarity(candidate.away_team, provider.away_team),
            team_pair_similarity:
              getHighlightlyDiagnosticTeamSimilarity(candidate.home_team, provider.home_team) +
              getHighlightlyDiagnosticTeamSimilarity(candidate.away_team, provider.away_team),
          }))
          .sort((a, b) =>
            b.team_pair_similarity! - a.team_pair_similarity! ||
            a.kickoff_delta_minutes! - b.kickoff_delta_minutes!
          )
          .slice(0, 3);
      });
    const observedAt = new Date().toISOString();
    const observationStatements = [];
    for (const match of matches) {
      const exactObservations = highlightly.filter((fixture) =>
        normalizePublicResultTeam(match.home_team) === normalizePublicResultTeam(fixture.home_team) &&
        normalizePublicResultTeam(match.away_team) === normalizePublicResultTeam(fixture.away_team) &&
        brusselsDay(match.kickoff_at) === brusselsDay(fixture.kickoff_at) &&
        Math.abs(Date.parse(match.kickoff_at) - Date.parse(String(fixture.kickoff_at ?? ""))) <= 6 * 60 * 60 * 1000,
      );
      if (exactObservations.length !== 1) continue;
      const observation = exactObservations[0]!;
      observationStatements.push(db.prepare(
        "INSERT INTO moneyball_highlightly_observations " +
        "(id, match_id, owner_id, highlightly_match_id, status_short, home_score, away_score, kickoff_at, observed_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(owner_id, match_id, highlightly_match_id) DO UPDATE SET " +
        "status_short = excluded.status_short, home_score = excluded.home_score, " +
        "away_score = excluded.away_score, kickoff_at = excluded.kickoff_at, observed_at = excluded.observed_at",
      ).bind(
        crypto.randomUUID(), match.id, match.owner_id, observation.fixture_id,
        observation.status_short, observation.home_score, observation.away_score,
        observation.kickoff_at, observedAt,
      ));
    }
    for (let offset = 0; offset < observationStatements.length; offset += 40) {
      const batch = await db.batch(observationStatements.slice(offset, offset + 40));
      assertD1BatchSucceeded(batch, "Highlightly observation persistence");
    }
    summary.matched_fixtures = observationStatements.length;
    for (const match of matches) {
      const matchRows = matches.filter((candidate) =>
        candidate.owner_id === match.owner_id &&
        normalizePublicResultTeam(candidate.home_team) === normalizePublicResultTeam(match.home_team) &&
        normalizePublicResultTeam(candidate.away_team) === normalizePublicResultTeam(match.away_team) &&
        Math.abs(Date.parse(candidate.kickoff_at) - Date.parse(match.kickoff_at)) <= 6 * 60 * 60 * 1000,
      );
      if (matchRows.length !== 1) continue;
      const confirmed = confirmIndependentPair(match, footy, highlightly);
      if (!confirmed) continue;
      const processed = await processMatchResult(db, stores, match, confirmed, nowIso, "FootyNomad+Highlightly");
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
      summary.coupon_leg_snapshot_settlements = Number(summary.coupon_leg_snapshot_settlements) + processed.couponLegSnapshotSettlements;
      summary.coupon_legs_found = Number(summary.coupon_legs_found) + processed.couponLegsFound;
      summary.pending_coupon_legs_seen = Number(summary.pending_coupon_legs_seen) + processed.pendingCouponLegsBefore;
      summary.coupons_examined = Number(summary.coupons_examined) + processed.couponsExamined;
    }
  } catch (error) {
    summary.ok = false;
    summary.provider_errors!.push(error instanceof Error ? error.message : "HIGHLIGHTLY_SYNC_FAILED");
  }
  return summary;
}

export async function handleD1HighlightlyScheduledResults(
  controller: { scheduledTime: number; cron: string },
  rawEnv: unknown,
): Promise<void> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("HIGHLIGHTLY_D1_BINDING_UNAVAILABLE");
  const scheduledAt = new Date(controller.scheduledTime).toISOString();
  const runId = crypto.randomUUID();
  const started = await db.prepare(
    "INSERT INTO moneyball_highlightly_sync_runs (id, scheduled_at, status, provider_errors, summary) VALUES (?, ?, 'running', '[]', ?)",
  ).bind(runId, scheduledAt, JSON.stringify({ phase: "started", cron: controller.cron })).run();
  if (!started.success) throw new Error("HIGHLIGHTLY_RUN_START_WRITE_FAILED");

  let summary: HighlightlySyncSummary;
  try {
    summary = await runD1HighlightlyResultsSync(env, new Date());
  } catch (error) {
    summary = { ok: false, reason: error instanceof Error ? error.message : "UNKNOWN_ERROR" };
  }
  const status = summary.ok ? (summary.provider_errors?.length ? "partial" : "success")
    : summary.reason === "HIGHLIGHTLY_API_KEY_NOT_CONFIGURED" ? "waiting_for_secret" : "blocked";
  await writeRun(db, runId, scheduledAt, status, summary);
  console.log("[moneyball-highlightly-results-sync]", JSON.stringify({ runId, status, scheduledAt, ...summary }));
}
