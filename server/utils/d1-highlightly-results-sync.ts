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

export interface D1HighlightlyCursorDateUtcBounds {
  fromIso: string;
  toIso: string;
}

/**
 * Return a conservative UTC window around one Europe/Brussels calendar day.
 * The two-hour padding covers both CET (UTC+1) and CEST (UTC+2); callers
 * must still filter rows with brusselsDay() before using them.
 */
export function getD1HighlightlyCursorDateUtcBounds(date: string): D1HighlightlyCursorDateUtcBounds | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnightUtc = Date.parse(date + "T00:00:00.000Z");
  if (!Number.isFinite(midnightUtc) || new Date(midnightUtc).toISOString().slice(0, 10) !== date) return null;
  const twoHoursMs = 2 * 60 * 60 * 1000;
  return {
    fromIso: new Date(midnightUtc - twoHoursMs).toISOString(),
    toIso: new Date(midnightUtc + 24 * 60 * 60 * 1000 + twoHoursMs).toISOString(),
  };
}

export interface D1HighlightlyCursorDateQuery {
  sql: string;
  bindings: [string, string, string];
}

/** Re-load the full pending D1 fixture set for a saved cursor date, outside the rotating 400-row batch. */
export function buildD1HighlightlyCursorDateQuery(
  date: string,
  nowIso: string,
): D1HighlightlyCursorDateQuery | null {
  const bounds = getD1HighlightlyCursorDateUtcBounds(date);
  if (!bounds || !Number.isFinite(Date.parse(nowIso))) return null;
  return {
    sql:
      "SELECT id, owner_id, external_id, source, home_team, away_team, kickoff_at, status, country, competition, league, gender " +
      "FROM matches WHERE source = 'API-Football' AND external_id GLOB '[0-9]*' " +
      "AND kickoff_at <= ? AND kickoff_at >= ? AND kickoff_at < ? " +
      "AND lower(status) NOT IN ('postponed','cancelled','abandoned') " +
      "AND NOT EXISTS (SELECT 1 FROM match_results mr WHERE mr.owner_id = matches.owner_id " +
      "AND mr.match_id = matches.id AND mr.verified = 1) " +
      "ORDER BY kickoff_at DESC, id ASC LIMIT 1000",
    bindings: [nowIso, bounds.fromIso, bounds.toIso],
  };
}

export function mergeD1HighlightlyCandidates<T extends { id: string; kickoff_at: string }>(
  recentRows: T[],
  pendingRows: T[],
  couponPendingRows: T[],
  cursorDateRows: T[] = [],
): T[] {
  const byId = new Map<string, T>();
  for (const row of [...recentRows, ...pendingRows, ...couponPendingRows, ...cursorDateRows]) byId.set(row.id, row);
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
  startOffset: number;
  nextOffset: number | null;
  quotaExhausted: boolean;
}

export interface D1HighlightlyPaginationCursor {
  date: string;
  nextOffset: number;
  totalCount: number;
  updatedAt: string;
  notBefore?: string;
}

export const D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET = "highlightly_results_pagination_v1";
const D1_HIGHLIGHTLY_PAGINATION_CURSOR_MAX_AGE_MS = 36 * 60 * 60 * 1000;

export function parseD1HighlightlyPaginationCursor(
  raw: string | null | undefined,
  now = new Date(),
): D1HighlightlyPaginationCursor | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const date = typeof value["date"] === "string" ? value["date"] : "";
    const nextOffset = Number(value["nextOffset"]);
    const totalCount = Number(value["totalCount"]);
    const updatedAt = typeof value["updatedAt"] === "string" ? value["updatedAt"] : "";
    const updatedAtMs = Date.parse(updatedAt);
    const dateValue = new Date(date + "T12:00:00.000Z");
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
      && Number.isFinite(dateValue.getTime())
      && dateValue.toISOString().slice(0, 10) === date;
    const hasNotBefore = Object.prototype.hasOwnProperty.call(value, "notBefore");
    const notBeforeValue = value["notBefore"];
    const notBefore = typeof notBeforeValue === "string" ? notBeforeValue : undefined;
    const notBeforeMs = notBefore ? Date.parse(notBefore) : null;
    if (!validDate || !Number.isSafeInteger(nextOffset) || nextOffset <= 0
      || !Number.isSafeInteger(totalCount)
      || totalCount <= nextOffset || (hasNotBefore && !notBefore)
      || !Number.isFinite(updatedAtMs)
      || updatedAtMs > now.getTime() + 5 * 60 * 1000
      || now.getTime() - updatedAtMs > D1_HIGHLIGHTLY_PAGINATION_CURSOR_MAX_AGE_MS
      || (notBefore && !Number.isFinite(notBeforeMs))) {
      return null;
    }
    return { date, nextOffset, totalCount, updatedAt, ...(notBefore ? { notBefore } : {}) };
  } catch {
    return null;
  }
}

export interface D1HighlightlyRunHealthSummary {
  scheduled_at: string | null;
  completed_at: string | null;
  status: string;
  due_matches: number;
  provider_dates_requested: number;
  provider_date_selected: string | null;
  provider_offset_start: number | null;
  provider_next_offset: number | null;
  provider_has_more_pages: boolean | null;
  provider_cursor_resumed: boolean | null;
  provider_quota_exhausted: boolean | null;
  provider_pages_fetched: number | null;
  provider_matches_available: number | null;
  provider_events_parsed_for_date: number | null;
  cursor_date_matches_loaded: number | null;
  matched_fixtures: number;
  verified_results_saved: number;
  provider_errors_count: number;
}

function safeJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || value.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function safeFiniteInteger(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) ? numeric : null;
}

function safeBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/**
 * Reduce stored Highlightly runs to pagination/throughput counters only.
 * Never return provider samples, team names, scores, IDs, raw errors or raw summary JSON.
 */
export function summarizeD1HighlightlyRunHistory(
  rows: Array<Record<string, unknown>>,
): D1HighlightlyRunHealthSummary[] {
  return rows.map((row) => {
    const summary = safeJsonObject(row["summary"]);
    let providerErrors: unknown[] = [];
    const errorValue = row["provider_errors"] ?? summary["provider_errors"];
    if (typeof errorValue === "string") {
      try {
        const parsed: unknown = JSON.parse(errorValue);
        if (Array.isArray(parsed)) providerErrors = parsed;
      } catch {
        providerErrors = [];
      }
    } else if (Array.isArray(errorValue)) {
      providerErrors = errorValue;
    }
    const numberFrom = (key: string) => safeFiniteInteger(summary[key]);
    const rawStatus = String(row["status"] ?? "unknown").trim().toLowerCase();
    return {
      scheduled_at: typeof row["scheduled_at"] === "string" ? row["scheduled_at"] : null,
      completed_at: typeof row["completed_at"] === "string" ? row["completed_at"] : null,
      status: rawStatus || "unknown",
      due_matches: safeFiniteInteger(row["due_matches"]) ?? 0,
      provider_dates_requested: safeFiniteInteger(row["provider_dates_requested"]) ?? 0,
      provider_date_selected: typeof summary["provider_date_selected"] === "string"
        ? summary["provider_date_selected"]
        : null,
      provider_offset_start: numberFrom("provider_offset_start"),
      provider_next_offset: numberFrom("provider_next_offset"),
      provider_has_more_pages: safeBoolean(summary["provider_has_more_pages"]),
      provider_cursor_resumed: safeBoolean(summary["provider_cursor_resumed"]),
      provider_quota_exhausted: safeBoolean(summary["provider_quota_exhausted"]),
      provider_pages_fetched: numberFrom("provider_pages_fetched"),
      provider_matches_available: numberFrom("provider_matches_available"),
      provider_events_parsed_for_date: numberFrom("provider_events_parsed_for_date"),
      cursor_date_matches_loaded: numberFrom("cursor_date_matches_loaded"),
      matched_fixtures: safeFiniteInteger(row["matched_fixtures"]) ?? 0,
      verified_results_saved: safeFiniteInteger(row["verified_results_saved"]) ?? 0,
      provider_errors_count: providerErrors.length,
    };
  });
}

export type D1HighlightlyPaginationCursorHealth =
  | { status: "none" | "invalid" }
  | {
    status: "valid";
    date: string;
    next_offset: number;
    total_count: number;
    remaining_count: number;
    updated_at: string;
    not_before?: string;
  };

/**
 * Sanitize the durable cursor into safe, read-only health metadata.
 * Never expose the raw import_state row or any match/coupon/user identifiers.
 */
export function summarizeD1HighlightlyPaginationCursor(
  raw: string | null | undefined,
  now = new Date(),
): D1HighlightlyPaginationCursorHealth {
  if (raw == null || raw.trim() === "") return { status: "none" };
  const cursor = parseD1HighlightlyPaginationCursor(raw, now);
  if (!cursor) return { status: "invalid" };
  return {
    status: "valid",
    date: cursor.date,
    next_offset: cursor.nextOffset,
    total_count: cursor.totalCount,
    remaining_count: cursor.totalCount - cursor.nextOffset,
    updated_at: cursor.updatedAt,
    ...(cursor.notBefore ? { not_before: cursor.notBefore } : {}),
  };
}

export async function readD1HighlightlyPaginationCursor(
  db: D1DatabaseBinding,
  now: Date,
): Promise<D1HighlightlyPaginationCursor | null> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset = ? LIMIT 1",
  ).bind(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET).first<{ last_id: string | null }>();
  const cursor = parseD1HighlightlyPaginationCursor(row?.last_id, now);
  if (row?.last_id && !cursor) await clearD1HighlightlyPaginationCursor(db);
  return cursor;
}

export async function saveD1HighlightlyPaginationCursor(
  db: D1DatabaseBinding,
  cursor: D1HighlightlyPaginationCursor,
): Promise<void> {
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,?,?, 'active',?) " +
    "ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,imported_rows=excluded.imported_rows," +
    "expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at",
  ).bind(
    D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET,
    JSON.stringify(cursor),
    cursor.nextOffset,
    cursor.totalCount,
    cursor.updatedAt,
  ).run();
  if (!result.success) throw new Error("HIGHLIGHTLY_PAGINATION_CURSOR_SAVE_FAILED");
}

export async function clearD1HighlightlyPaginationCursor(db: D1DatabaseBinding): Promise<void> {
  const result = await db.prepare(
    "DELETE FROM moneyball_import_state WHERE dataset = ?",
  ).bind(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET).run();
  if (!result.success) throw new Error("HIGHLIGHTLY_PAGINATION_CURSOR_CLEAR_FAILED");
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
  startOffset = 0,
  expectedTotalCount: number | null = null,
): Promise<HighlightlyFetchResult> {
  if (!Number.isSafeInteger(startOffset) || startOffset < 0) {
    throw new Error("HIGHLIGHTLY_INVALID_START_OFFSET");
  }
  if (expectedTotalCount !== null &&
      (!Number.isSafeInteger(expectedTotalCount) || expectedTotalCount <= startOffset)) {
    throw new Error("HIGHLIGHTLY_INVALID_EXPECTED_TOTAL");
  }

  const allMatches: unknown[] = [];
  let totalCount: number | null = expectedTotalCount;
  let offset = startOffset;
  let pagesFetched = 0;
  let quotaExhausted = false;

  while (totalCount === null || offset < totalCount) {
    if (pagesFetched >= HIGHLIGHTLY_MAX_PAGES_PER_RUN) break;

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
        pageLimit > HIGHLIGHTLY_PAGE_SIZE || envelope.data.length > pageLimit) {
      throw new Error("Highlightly invalid pagination metadata");
    }
    if (totalCount !== null && pageTotal !== totalCount) {
      throw new Error("HIGHLIGHTLY_PAGINATION_TOTAL_CHANGED");
    }
    const expectedPageCount = Math.min(pageLimit, Math.max(0, pageTotal - pageOffset));
    if (envelope.data.length !== expectedPageCount) {
      throw new Error("HIGHLIGHTLY_PAGINATION_PAGE_INCOMPLETE");
    }
    totalCount = pageTotal;

    allMatches.push(...envelope.data);
    pagesFetched += 1;

    const nextOffset = pageOffset + pageLimit;
    if (nextOffset >= totalCount) {
      offset = totalCount;
      break;
    }
    if (envelope.data.length === 0) {
      throw new Error("HIGHLIGHTLY_PAGINATION_NO_PROGRESS:" + offset);
    }

    offset = nextOffset;
    const remainingHeader = response.headers.get("x-ratelimit-requests-remaining");
    if (remainingHeader !== null) {
      const remaining = Number(remainingHeader);
      if (!Number.isSafeInteger(remaining) || remaining < 0) {
        throw new Error("HIGHLIGHTLY_INVALID_RATE_LIMIT_HEADER");
      }
      if (remaining < 1) {
        // Preserve the downloaded page and cursor, but do not spend another request.
        quotaExhausted = true;
        break;
      }
    }
  }

  const nextOffset = totalCount !== null && offset < totalCount ? offset : null;
  return {
    matches: {
      data: allMatches,
      pagination: {
        totalCount: totalCount ?? 0,
        offset: startOffset,
        limit: HIGHLIGHTLY_PAGE_SIZE,
      },
    },
    totalCount: totalCount ?? 0,
    pagesFetched,
    startOffset,
    nextOffset,
    quotaExhausted,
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
  provider_offset_start?: number;
  provider_next_offset?: number | null;
  provider_has_more_pages?: boolean;
  provider_cursor_resumed?: boolean;
  cursor_date_matches_loaded?: number;
  provider_quota_exhausted?: boolean;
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
  const storedPaginationCursor = await readD1HighlightlyPaginationCursor(db, now);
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
  const cursorDateQuery = storedPaginationCursor
    ? buildD1HighlightlyCursorDateQuery(storedPaginationCursor.date, nowIso)
    : null;
  const cursorDateRows = cursorDateQuery
    ? await db.prepare(cursorDateQuery.sql).bind(...cursorDateQuery.bindings).all<DueMatch>()
    : { results: [] as DueMatch[] };
  const cursorDateCandidates = (cursorDateRows.results ?? [])
    .filter((match) => brusselsDay(match.kickoff_at) === storedPaginationCursor?.date);
  // A full result set is required before resuming; never settle from a truncated
  // cursor-date slice. Keep the durable cursor for a safe retry on the next run.
  if ((cursorDateRows.results ?? []).length >= 1000) {
    return {
      ok: false,
      reason: "HIGHLIGHTLY_CURSOR_DATE_CANDIDATE_LIMIT_EXCEEDED",
      due_matches: dueCount?.count ?? 0,
      provider_dates_requested: 0,
      provider_errors: ["Saved Highlightly cursor-date query reached its 1000-row safety cap; cursor retained without provider requests."],
    };
  }
  const candidates = mergeD1HighlightlyCandidates(
    rows.results ?? [],
    pendingRows,
    couponPendingRows,
    cursorDateCandidates,
  );
  if (candidates.length === 0) {
    if (storedPaginationCursor) await clearD1HighlightlyPaginationCursor(db);
    return {
      ok: true, reason: "NO_DUE_EUROPEAN_MATCHES", due_matches: 0,
      coupon_pending_matches_loaded: couponPendingRows.length,
      coupon_priority_dates_available: 0,
    };
  }
  const scoped = partitionD1ResultMatches(candidates);
  const due = scoped.eligible;
  if (!due.length) {
    if (storedPaginationCursor) await clearD1HighlightlyPaginationCursor(db);
    return {
      ok: true, reason: "NO_DUE_EUROPEAN_MATCHES", due_matches: 0,
      coupon_pending_matches_loaded: couponPendingRows.length,
      coupon_priority_dates_available: 0,
    };
  }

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
  if (!dates.length) {
    if (storedPaginationCursor) await clearD1HighlightlyPaginationCursor(db);
    return { ok: true, reason: "NO_DUE_MATCH_DATES", due_matches: due.length };
  }
  // At most two pages per 30-minute run keeps the 100/day free tier within 96 requests/day.
  // Reserve alternating slots for the oldest active coupon dates so newer fixtures
  // cannot continuously outrank a saved coupon that still needs a result.
  const resumableCursor = storedPaginationCursor && dates.includes(storedPaginationCursor.date)
    ? storedPaginationCursor
    : null;
  if (storedPaginationCursor && !resumableCursor) await clearD1HighlightlyPaginationCursor(db);
  if (resumableCursor?.notBefore && Date.parse(resumableCursor.notBefore) > now.getTime()) {
    return {
      ok: true,
      reason: "HIGHLIGHTLY_DAILY_QUOTA_BACKOFF",
      due_matches: due.length,
      coupon_pending_matches_loaded: couponPendingRows.length,
      coupon_priority_dates_available: priorityCouponDates.length,
      provider_date_selected: resumableCursor.date,
      provider_offset_start: resumableCursor.nextOffset,
      provider_next_offset: resumableCursor.nextOffset,
      provider_cursor_resumed: false,
      provider_has_more_pages: true,
      provider_quota_exhausted: true,
      provider_errors: ["Highlightly daily quota exhausted; saved date cursor is paused until " + resumableCursor.notBefore],
    };
  }
  const date = resumableCursor?.date ?? selectD1HighlightlyResultDate(dates, priorityCouponDates, rotationSlot);
  if (!date) return { ok: true, reason: "NO_DUE_MATCH_DATES", due_matches: due.length };
  const startOffset = resumableCursor?.nextOffset ?? 0;
  const expectedTotalCount = resumableCursor?.totalCount ?? null;
  const matches = byDate.get(date) ?? [];
  const summary: HighlightlySyncSummary = {
    ok: true, due_matches: due.length, provider_dates_requested: 1,
    coupon_pending_matches_loaded: couponPendingRows.length,
    coupon_priority_dates_available: priorityCouponDates.length,
    provider_date_selected: date,
    selected_date_is_coupon_priority: priorityCouponDates.includes(date),
    coupon_matches_selected_date: matches.filter((match) => oldestCouponMatchIds.includes(match.id)).length,
    provider_offset_start: startOffset,
    provider_cursor_resumed: startOffset > 0,
    cursor_date_matches_loaded: cursorDateCandidates.length,
    provider_pages_fetched: 0, provider_matches_available: 0,
    matched_fixtures: 0, verified_results_saved: 0, void_fixtures: 0,
    predictions_settled: 0, coupons_settled: 0,
    predictions_found: 0, pending_predictions_seen: 0, rejected_pending_predictions_ignored: 0, unsupported_pending_predictions: 0,
    unsupported_pending_market_selections: {}, coupon_leg_snapshot_settlements: 0,
    coupon_legs_found: 0, pending_coupon_legs_seen: 0, coupons_examined: 0, provider_errors: [],
  };
  try {
    let feedResponse: Response;
    let highlightlyResponse: HighlightlyFetchResult;
    try {
      [feedResponse, highlightlyResponse] = await Promise.all([
        fetch("https://footynomad.com/fixtures/" + date, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; MoneyballGlobal/2.0)", Accept: "text/html" },
          signal: AbortSignal.timeout(10_000),
        }),
        fetchHighlightly(date, apiKey, fetch, startOffset, expectedTotalCount),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === "HIGHLIGHTLY_PAGINATION_TOTAL_CHANGED" && resumableCursor) {
        await clearD1HighlightlyPaginationCursor(db);
      }
      throw error;
    }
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

    summary.provider_offset_start = highlightlyResponse.startOffset;
    summary.provider_next_offset = highlightlyResponse.nextOffset;
    summary.provider_has_more_pages = highlightlyResponse.nextOffset !== null;
    summary.provider_quota_exhausted = highlightlyResponse.quotaExhausted;
    if (highlightlyResponse.nextOffset !== null) {
      const cursor: D1HighlightlyPaginationCursor = {
        date,
        nextOffset: highlightlyResponse.nextOffset,
        totalCount: highlightlyResponse.totalCount,
        updatedAt: nowIso,
        ...(highlightlyResponse.quotaExhausted
          ? { notBefore: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString() }
          : {}),
      };
      await saveD1HighlightlyPaginationCursor(db, cursor);
    } else {
      await clearD1HighlightlyPaginationCursor(db);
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
  const status = summary.ok
    ? (summary.provider_errors?.length || summary.provider_has_more_pages ? "partial" : "success")
    : summary.reason === "HIGHLIGHTLY_API_KEY_NOT_CONFIGURED" ? "waiting_for_secret" : "blocked";
  await writeRun(db, runId, scheduledAt, status, summary);
  console.log("[moneyball-highlightly-results-sync]", JSON.stringify({ runId, status, scheduledAt, ...summary }));
}
