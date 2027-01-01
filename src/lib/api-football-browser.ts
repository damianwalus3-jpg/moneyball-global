import { getGlobalCompetitionTypeFromName, isEligibleApiFootballGlobalTargetCompetition, isEligibleApiFootballSeniorCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isEuropeanFootballCountry } from "../../supabase/functions/_shared/geographic-europe";
import { validateApiFootballPaginationPage } from "./api-football-pagination";

import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { hasSupportedApiFootballMarketQuote } from "./api-football-odds-mapping";

const STORAGE_KEY = "moneyball.apiFootball.browserKey.v1";
const API_BASE = "https://v3.football.api-sports.io";
const MAX_ODDS_PAGES = 100;
// Fetch the complete provider odds pagination in one user-triggered scan.
// The account's confirmed per-minute/daily quota and the hard 100-page ceiling
// still bound requests; an interrupted or quota-limited scan keeps its cursor.
const MAX_ODDS_PAGES_PER_SCAN = MAX_ODDS_PAGES;
const MAX_TEAM_HISTORY_REQUESTS_PER_SCAN = 60;
// Keep optional EUROPA history enrichment from blocking the primary mobile scan.
// A partial batch is persisted per team and continued on the next explicit scan.
const EUROPEAN_HISTORY_ENRICHMENT_TIME_BUDGET_MS = 45_000;
const EUROPEAN_HISTORY_PROVIDER_REQUEST_TIMEOUT_MS = 12_000;
// Sequential API requests are paced by the plan returned from /status.
const MAX_FIXTURES = 5000;
const LEAGUE_CATALOG_CACHE_PREFIX = "moneyball.apiFootball.leagueCatalog.v3.";
const LEAGUE_CATALOG_TTL_MS = 12 * 60 * 60 * 1000;
const LEAGUE_CATALOG_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const BOOKMAKER_CATALOG_CACHE_KEY = "moneyball.apiFootball.bookmakers.v1";
const BOOKMAKER_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const BOOKMAKER_CATALOG_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const API_FOOTBALL_ACCOUNT_CACHE_KEY = "moneyball.apiFootball.accountStatus.v1";
const API_FOOTBALL_ACCOUNT_TTL_MS = 45 * 1000;
const API_FOOTBALL_ODDS_CURSOR_KEY = "moneyball.apiFootball.oddsCursor.v1";
const API_FOOTBALL_GLOBAL_ODDS_CURSOR_KEY = "moneyball.apiFootball.globalOddsCursor.v1";
const API_FOOTBALL_EUROPE_TOMORROW_ODDS_CURSOR_KEY = "moneyball.apiFootball.europeTomorrowOddsCursor.v1";
const API_FOOTBALL_FIXTURE_ODDS_PROBE_KEY = "moneyball.apiFootball.fixtureOddsProbe.v1";
const EUROPEAN_HISTORY_CONTINUATION_KEY = "moneyball.europe.historyContinuation.v1";
// Retry missing/stale fixture prices on subsequent scans; the prior 3h cooldown
// allowed a full refresh cycle to pass while qualified EUROPA candidates stayed unpriced.
const API_FOOTBALL_FIXTURE_ODDS_PROBE_COOLDOWN_MS = 15 * 60 * 1000;
const API_FOOTBALL_FIXTURE_ODDS_PROBE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Probe every missing/stale EUROPA fixture that fits the verified provider
// minute/day budget. The quota guard below, not an arbitrary 30-match cap,
// controls requests; this lets a normal full European slate be covered in one scan.
const MAX_FIXTURE_ODDS_PROBES_PER_SCAN = 100;
const MAX_GLOBAL_FIXTURE_ODDS_PROBES_PER_SCAN = 25;
const MAX_GLOBAL_ODDS_PAGES_PER_SCAN = 10;
// Never use a stale six-hour-old line as a decision quote; proposal retention
// remains available when no sufficiently fresh bookmaker quote exists.
// Scope quote freshness independently: EUROPA requires a newer line while
// GLOBAL keeps its existing six-hour policy unchanged.
const MAX_FRESH_EUROPE_BOOKMAKER_ODDS_AGE_MS = 3 * 60 * 60 * 1000;
const MAX_FRESH_GLOBAL_BOOKMAKER_ODDS_AGE_MS = 6 * 60 * 60 * 1000;
const API_FOOTBALL_PREDICTION_CACHE_PREFIX = "moneyball.apiFootball.prediction.v1.";
const API_FOOTBALL_PREDICTION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_API_FOOTBALL_PREDICTIONS_PER_SCAN = 8;

export interface BrowserOddsError {
  code: "RATE_LIMIT" | "AUTHENTICATION_ERROR" | "PLAN_ACCESS" | "PROVIDER_ERROR" | "NETWORK_ERROR" | "INVALID_RESPONSE" | "PAGINATION_LIMIT";
  message: string;
  http_status: number | null;
}

export interface ApiFootballAccountStatus {
  plan: string | null;
  subscription_active: boolean | null;
  requests_current: number | null;
  requests_limit_day: number | null;
  requests_remaining: number | null;
  requests_per_minute_remaining: number | null;
}

export interface ApiFootballBookmakerQuery {
  id: number | null;
  name: string;
  status: "returned" | "empty" | "error" | "not_in_catalog" | "skipped_quota";
  fixtures: number;
  pages_fetched: number;
  pages_total: number;
  error?: BrowserOddsError;
}

export interface ApiFootballOddsCoverage {
  covered: number;
  not_covered: number;
  unknown: number;
  leagues: Array<{ league_id: string; name: string; country: string; season: number | null; odds_available: boolean | null }>;
}

export interface ApiFootballFixtureOddsProbeStats {
  candidates: number;
  attempted: number;
  returned: number;
  empty: number;
  bookmaker_rows: number;
  pages_fetched: number;
  pages_total: number;
  skipped_cooldown: number;
  skipped_quota: number;
  deferred_for_pagination: number;
  error?: BrowserOddsError;
}

export interface ApiFootballPredictionSnapshot {
  fixture_id: number;
  status: "available" | "no_data";
  captured_at: string;
  winner_id: number | null;
  winner_name: string | null;
  winner_comment: string | null;
  home_percent: number | null;
  draw_percent: number | null;
  away_percent: number | null;
  win_or_draw: boolean | null;
  under_over: string | null;
  home_goals: string | null;
  away_goals: string | null;
  advice: string | null;
}

export interface ApiFootballPredictionStats {
  upcoming_fixtures_considered: number;
  forecasts_available: number;
  no_data: number;
  requests_made: number;
  cache_hits: number;
  fixtures_pending: number;
  complete: boolean;
  error?: BrowserOddsError;
}

interface ApiFootballOddsCursor {
  date: string;
  nextPage: number;
  pagesTotal: number;
  pagesFetched: number;
}

function oddsCursorStorageKey(scope: ApiFootballScanScope = "europe"): string {
  if (scope === "global") return API_FOOTBALL_GLOBAL_ODDS_CURSOR_KEY;
  if (scope === "europe_tomorrow") return API_FOOTBALL_EUROPE_TOMORROW_ODDS_CURSOR_KEY;
  return API_FOOTBALL_ODDS_CURSOR_KEY;
}

function readApiFootballOddsCursor(scope: ApiFootballScanScope = "europe"): ApiFootballOddsCursor | null {
  const raw = readStorageItem(oddsCursorStorageKey(scope));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ApiFootballOddsCursor;
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)
      || !Number.isSafeInteger(value.nextPage) || value.nextPage < 2
      || !Number.isSafeInteger(value.pagesTotal) || value.pagesTotal < value.nextPage
      || !Number.isSafeInteger(value.pagesFetched) || value.pagesFetched < 1
      || value.nextPage !== value.pagesFetched + 1) return null;
    return value;
  } catch {
    return null;
  }
}

/** GLOBAL team-history lookups use their own provider quota check and must
 * never be disabled by an unfinished EUROPE bookmaker-odds page cursor. */
export function shouldRequestGlobalTeamHistory(
  scanScope: ApiFootballScanScope,
  apiKeyAvailable: boolean,
  historyEnabled: boolean,
): boolean {
  return scanScope === "global" && apiKeyAvailable && historyEnabled;
}

export interface BrowserApiFootballOddsContinuationState {
  pending: boolean;
  nextPage: number | null;
  pagesTotal: number | null;
  blockedReason: "DAILY_LIMIT" | "MINUTE_LIMIT" | null;
}

/** Describe saved odds pagination and known quota blocks without discarding its cursor. */
export function getBrowserApiFootballOddsContinuationState(
  date = brusselsDateKey(),
  nowMs = Date.now(),
  scope: ApiFootballScanScope = "europe",
): BrowserApiFootballOddsContinuationState {
  const cursor = readApiFootballOddsCursor(scope);
  if (!cursor || cursor.date !== date || cursor.nextPage > cursor.pagesTotal) {
    return { pending: false, nextPage: null, pagesTotal: null, blockedReason: null };
  }

  const cached = readCachedApiFootballAccountStatus();
  const cachedDate = cached ? brusselsDateKey(new Date(cached.cachedAt)) : null;
  const dailyLimitReached = cachedDate === date && cached?.value.requests_remaining === 0;
  if (dailyLimitReached) {
    return {
      pending: true,
      nextPage: cursor.nextPage,
      pagesTotal: cursor.pagesTotal,
      blockedReason: "DAILY_LIMIT",
    };
  }

  const minuteLimitRetryAt = cached?.value.requests_per_minute_remaining === 0
    ? cached.cachedAt + 65_000
    : 0;
  const minuteLimitActive = cachedDate === date && minuteLimitRetryAt > nowMs;
  return {
    pending: true,
    nextPage: cursor.nextPage,
    pagesTotal: cursor.pagesTotal,
    blockedReason: minuteLimitActive ? "MINUTE_LIMIT" : null,
  };
}

/** Backwards-compatible boolean helper for existing consumers. */
export function hasPendingBrowserApiFootballOdds(date = brusselsDateKey(), scope: ApiFootballScanScope = "europe"): boolean {
  return getBrowserApiFootballOddsContinuationState(date, Date.now(), scope).pending;
}

function writeApiFootballOddsCursor(value: ApiFootballOddsCursor | null, scope: ApiFootballScanScope = "europe"): void {
  try {
    const target = storage();
    if (!target) return;
    const storageKey = oddsCursorStorageKey(scope);
    if (value) target.setItem(storageKey, JSON.stringify(value));
    else target.removeItem(storageKey);
  } catch {
    // A blocked/full localStorage cannot stop odds scanning; that scan may need to restart at page 1.
  }
}

interface FixtureOddsProbeCache {
  version: 1;
  attemptedAt: Record<string, number>;
}

function readFixtureOddsProbeCache(nowMs = Date.now()): FixtureOddsProbeCache {
  const raw = readStorageItem(API_FOOTBALL_FIXTURE_ODDS_PROBE_KEY);
  if (!raw) return { version: 1, attemptedAt: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<FixtureOddsProbeCache>;
    if (parsed.version !== 1 || !parsed.attemptedAt || typeof parsed.attemptedAt !== "object") {
      return { version: 1, attemptedAt: {} };
    }
    const attemptedAt: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed.attemptedAt)) {
      if (/^\d{4}-\d{2}-\d{2}:\d+$/.test(key) &&
          typeof value === "number" && Number.isFinite(value) &&
          value <= nowMs && nowMs - value < API_FOOTBALL_FIXTURE_ODDS_PROBE_CACHE_MAX_AGE_MS) {
        attemptedAt[key] = value;
      }
    }
    return { version: 1, attemptedAt };
  } catch {
    return { version: 1, attemptedAt: {} };
  }
}

function hasRecentFixtureOddsProbe(date: string, fixtureId: number, nowMs = Date.now()): boolean {
  const attemptedAt = readFixtureOddsProbeCache(nowMs).attemptedAt[date + ":" + fixtureId];
  return attemptedAt != null && nowMs - attemptedAt < API_FOOTBALL_FIXTURE_ODDS_PROBE_COOLDOWN_MS;
}

function markFixtureOddsProbeAttempt(date: string, fixtureId: number, nowMs = Date.now()): void {
  try {
    const target = storage();
    if (!target) return;
    const cache = readFixtureOddsProbeCache(nowMs);
    cache.attemptedAt[date + ":" + fixtureId] = nowMs;
    cache.attemptedAt = Object.fromEntries(
      Object.entries(cache.attemptedAt).sort((left, right) => right[1] - left[1]).slice(0, 500),
    );
    target.setItem(API_FOOTBALL_FIXTURE_ODDS_PROBE_KEY, JSON.stringify(cache));
  } catch {
    // Quota enforcement remains authoritative when local browser storage is unavailable.
  }
}

/** Keep the browser cursor aligned with the last odds pages actually committed to D1. */
export function snapshotBrowserApiFootballOddsCursor(scope: ApiFootballScanScope = "europe"): ApiFootballOddsCursor | null {
  return readApiFootballOddsCursor(scope);
}

export function restoreBrowserApiFootballOddsCursor(cursor: ApiFootballOddsCursor | null, scope: ApiFootballScanScope = "europe"): void {
  writeApiFootballOddsCursor(cursor, scope);
}

/**
 * A browser fetch can advance localStorage before D1 accepts the scan. If the
 * last committed D1 scan is partial and the local cursor is ahead, rewind to
 * the server-confirmed page so those odds are fetched and persisted again.
 */
export function reconcileBrowserApiFootballOddsCursor(input: {
  date: string;
  status: string;
  notes: string | null;
  scope?: ApiFootballScanScope;
}): boolean {
  if (input.status !== "completed" || !input.notes?.includes("API-Football: checked_partial")) return false;
  const persisted = input.notes.match(/kursy strony:\s*(\d+)\s*\/\s*(\d+)\s*\(częściowo\)/i);
  if (!persisted) return false;
  const pagesFetched = Number(persisted[1]);
  const pagesTotal = Number(persisted[2]);
  if (!Number.isInteger(pagesFetched) || pagesFetched < 1 ||
      !Number.isInteger(pagesTotal) || pagesTotal <= pagesFetched) return false;
  const scope = input.scope ?? "europe";
  const current = readApiFootballOddsCursor(scope);
  if (!current || current.date !== input.date || current.pagesFetched <= pagesFetched) return false;
  writeApiFootballOddsCursor({
    date: input.date,
    nextPage: pagesFetched + 1,
    pagesTotal,
    pagesFetched,
  }, scope);
  return true;
}

export interface BrowserOddsInput {
  api_football_source: "browser";
  api_football_date: string;
  api_football_scan_scope: ApiFootballScanScope;
  api_football_fixture_source: "api-football";
  api_football_fixtures: Array<Record<string, unknown>>;
  api_football_fixtures_total: number;
  api_football_fixtures_eligible: number;
  api_football_filter_diagnostics: { reasons: Record<string, number>; samples: Array<{ country: string; competition: string; type: string; home: string; away: string; league_id: string; season: number | null; reason: string }>; catalog_seasons: number[]; catalog_cache_hits: number; stale_catalog_seasons: number[]; catalog_pages_fetched: number; catalog_pages_total: number };
  api_football_odds: Array<Record<string, unknown>>;
  api_football_odds_fixture_probes?: ApiFootballFixtureOddsProbeStats;
  api_football_predictions?: ApiFootballPredictionSnapshot[];
  api_football_prediction_stats?: ApiFootballPredictionStats;
  api_football_history?: Array<Record<string, unknown>>;
  api_football_history_stats?: {
    teams_total: number;
    teams_requested: number;
    requests_made: number;
    teams_pending: number;
    fixtures_received: number;
    cached_teams: number;
    teams_with_minimum_history: number;
    teams_with_short_history: number;
    short_history_samples: Array<{ team_id: string; team: string; country: string; competition: string; matches: number; next_season: number | null }>;
    history_ready: boolean;
    complete: boolean;
    error?: BrowserOddsError;
    server_imported_history?: boolean;
    server_imported_fixtures_received?: number;
    server_imported_eligible_fixtures?: number;
    server_imported_results_saved?: number;
    server_imported_fixtures_skipped?: number;
    server_imported_persistence_warnings?: Array<{
      external_fixture_id: string;
      stage: "MATCHES" | "RESULTS";
      code: string;
      statement_offset?: number;
      detail?: string;
    }>;
  };
  api_football_bookmakers_catalog: Array<{ id: number; name: string }>;
  api_football_bookmakers_catalog_total: number;
  api_football_bookmakers_catalog_status: "fresh" | "cached" | "stale" | "unavailable" | "not_checked";
  api_football_bookmakers_catalog_error?: BrowserOddsError;
  api_football_bookmaker_queries?: ApiFootballBookmakerQuery[];
  api_football_account?: ApiFootballAccountStatus | null;
  api_football_account_error?: BrowserOddsError;
  api_football_odds_coverage?: ApiFootballOddsCoverage;
  api_football_error?: BrowserOddsError;
  api_football_fixture_error?: BrowserOddsError;
  api_football_odds_pages_fetched: number;
  api_football_odds_pages_total: number;
  api_football_odds_complete: boolean;
}

interface ProviderPayload {
  errors?: unknown;
  response?: unknown;
  paging?: { current?: unknown; total?: unknown };
}

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage; } catch { return null; }
}

/** Storage reads can throw in restricted Android WebViews / standalone contexts. */
function readStorageItem(key: string): string | null {
  const target = storage();
  if (!target) return null;
  try { return target.getItem(key); } catch { return null; }
}

export function readBrowserApiFootballKey(): string {
  return readStorageItem(STORAGE_KEY)?.trim() ?? "";
}

export function saveBrowserApiFootballKey(value: string): void {
  const key = value.trim();
  if (key.length < 20 || key.length > 256) {
    throw new Error("Klucz API-Football ma nieprawidłową długość.");
  }
  const target = storage();
  if (!target) throw new Error("Pamięć tej przeglądarki jest niedostępna.");
  const previousKey = target.getItem(STORAGE_KEY)?.trim() ?? "";
  if (previousKey && previousKey !== key) {
    target.removeItem(API_FOOTBALL_ODDS_CURSOR_KEY);
    target.removeItem(API_FOOTBALL_GLOBAL_ODDS_CURSOR_KEY);
    target.removeItem(API_FOOTBALL_EUROPE_TOMORROW_ODDS_CURSOR_KEY);
  }
  target.setItem(STORAGE_KEY, key);
}

export function clearBrowserApiFootballKey(): void {
  storage()?.removeItem(STORAGE_KEY);
}

export function brusselsDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Persist a same-day marker so an interrupted EUROPA history batch resumes after navigation/reload. */
export function hasPendingEuropeanHistoryContinuation(date = brusselsDateKey()): boolean {
  return readStorageItem(EUROPEAN_HISTORY_CONTINUATION_KEY) === date;
}

export function markEuropeanHistoryContinuation(date = brusselsDateKey()): void {
  try {
    storage()?.setItem(EUROPEAN_HISTORY_CONTINUATION_KEY, date);
  } catch {
    // The D1 archive and server-side coupon gates remain authoritative if local storage is unavailable.
  }
}

export function clearEuropeanHistoryContinuation(date = brusselsDateKey()): void {
  const target = storage();
  if (target?.getItem(EUROPEAN_HISTORY_CONTINUATION_KEY) === date) {
    target.removeItem(EUROPEAN_HISTORY_CONTINUATION_KEY);
  }
}

function hasProviderErrors(errors: unknown): boolean {
  if (errors == null || errors === false || errors === "") return false;
  if (Array.isArray(errors)) return errors.length > 0;
  if (typeof errors === "object") return Object.keys(errors as Record<string, unknown>).length > 0;
  return Boolean(String(errors).trim());
}

function classifyProviderError(status: number | null, errors: unknown): BrowserOddsError {
  let text = "";
  try { text = typeof errors === "string" ? errors.toLowerCase() : JSON.stringify(errors ?? "").toLowerCase(); }
  catch { text = ""; }

  if (status === 429 || /rate.?limit|too many requests|quota|firewall|abnormal traffic|blocked|ip.*limit/.test(text)) {
    return {
      code: "RATE_LIMIT",
      message: "API-Football zablokowało żądanie z bieżącego łącza internetowego. Nie ponawiaj skanu.",
      http_status: status,
    };
  }
  if (/subscription|plan|endpoint.*(access|available|allowed)|not allowed/.test(text)) {
    return {
      code: "PLAN_ACCESS",
      message: "Konto API-Football nie ma dostępu do tego endpointu lub pakiet wymaga sprawdzenia.",
      http_status: status,
    };
  }
  if (status === 401 || status === 403 || /invalid.?api.?key|unauthori[sz]ed|invalid token/.test(text)) {
    return {
      code: "AUTHENTICATION_ERROR",
      message: "API-Football odrzuciło klucz zapisany w tej przeglądarce.",
      http_status: status,
    };
  }
  return {
    code: "PROVIDER_ERROR",
    message: "API-Football zwróciło błąd podczas pobierania danych. Klucz nie jest wysyłany do MONEYBALL.",
    http_status: status,
  };
}

function providerError(error: unknown): BrowserOddsError {
  const diagnostic = (error as Error & { diagnostic?: BrowserOddsError })?.diagnostic;
  if (diagnostic) return diagnostic;
  if (error instanceof Error && ["INVALID_API_RESPONSE", "EMPTY_LEAGUE_CATALOG", "INVALID_LEAGUE_CATALOG", "FIXTURE_RESPONSE_LIMIT"].includes(error.message)) {
    return { code: "INVALID_RESPONSE", message: "API-Football zwróciło nieprawidłową odpowiedź.", http_status: null };
  }
  return {
    code: "NETWORK_ERROR",
    message: "Przeglądarka nie połączyła się z API-Football. Sprawdź internet; klucz nie został wysłany do MONEYBALL.",
    http_status: null,
  };
}

const API_FOOTBALL_TRANSIENT_RETRY_DELAY_MS = 350;

/**
 * API-Football reads are idempotent GETs. Retry at most once for a network
 * timeout/fetch failure or an HTTP 5xx gateway response. Never retry quota,
 * authentication, plan-access or provider-declared business errors.
 */
async function requestProviderPayload(key: string, path: string, timeoutMs = 25_000): Promise<ProviderPayload> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(API_BASE + path, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: { "x-apisports-key": key },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const retryableNetworkFailure = error instanceof TypeError ||
        (error instanceof Error && (error.name === "TimeoutError" || error.name === "NetworkError"));
      if (attempt === 0 && retryableNetworkFailure) {
        await new Promise(resolve => setTimeout(resolve, API_FOOTBALL_TRANSIENT_RETRY_DELAY_MS));
        continue;
      }
      throw error;
    }

    if (response.status === 204) return { errors: [], response: [] };
    const payload: unknown = await response.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      if (attempt === 0 && response.status >= 500) {
        await new Promise(resolve => setTimeout(resolve, API_FOOTBALL_TRANSIENT_RETRY_DELAY_MS));
        continue;
      }
      throw new Error("INVALID_API_RESPONSE");
    }

    const body = payload as ProviderPayload;
    if (!response.ok || hasProviderErrors(body.errors)) {
      // Only HTTP 5xx is considered transient. API-declared RATE_LIMIT,
      // invalid-key and plan-access errors are returned immediately.
      if (attempt === 0 && response.status >= 500) {
        await new Promise(resolve => setTimeout(resolve, API_FOOTBALL_TRANSIENT_RETRY_DELAY_MS));
        continue;
      }
      const failure = new Error("API_FOOTBALL_PROVIDER_ERROR");
      Object.assign(failure, { diagnostic: classifyProviderError(response.status, body.errors) });
      throw failure;
    }
    if (!Array.isArray(body.response)) throw new Error("INVALID_API_RESPONSE");
    return body;
  }
  throw new Error("API_FOOTBALL_TRANSIENT_RETRY_EXHAUSTED");
}

export type ApiFootballScanScope = "europe" | "global" | "europe_tomorrow";

type FixtureFilterReason =
  | "eligible"
  | "missing_metadata"
  | "missing_league_catalog"
  | "invalid_league_catalog"
  | "non_europe_country"
  | "non_global_competition"
  | "cup"
  | "excluded_competition"
  | "excluded_team"
  | "women";

interface ApiFootballLeagueMetadata {
  id: string;
  name: string;
  country: string;
  type: string;
  odds_coverage: boolean | null;
}

interface CachedLeagueCatalog {
  cachedAt: number;
  pagesTotal: number;
  entries: Record<string, ApiFootballLeagueMetadata>;
}

interface LeagueCatalogLoad {
  entries: Map<string, ApiFootballLeagueMetadata>;
  cacheHit: boolean;
  stale: boolean;
  pagesFetched: number;
  pagesTotal: number;
}

interface BookmakerCatalogEntry {
  id: number;
  name: string;
}

interface CachedBookmakerCatalog {
  cachedAt: number;
  entries: BookmakerCatalogEntry[];
}

interface BookmakerCatalogLoad {
  entries: BookmakerCatalogEntry[];
  total: number;
  status: "fresh" | "cached" | "stale" | "unavailable" | "not_checked";
  error?: BrowserOddsError;
}


function readLeagueCatalogCache(season: number): CachedLeagueCatalog | null {
  const raw = readStorageItem(LEAGUE_CATALOG_CACHE_PREFIX + season);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as CachedLeagueCatalog;
    if (!value || typeof value.cachedAt !== "number" || !Number.isSafeInteger(value.pagesTotal) || value.pagesTotal < 1 || !value.entries || typeof value.entries !== "object") return null;
    const entries: Record<string, ApiFootballLeagueMetadata> = {};
    for (const [id, candidate] of Object.entries(value.entries)) {
      if (!candidate || typeof candidate !== "object") continue;
      const metadata = candidate as Partial<ApiFootballLeagueMetadata>;
      if (metadata.id !== id || typeof metadata.name !== "string" || !metadata.name ||
          typeof metadata.country !== "string" || !metadata.country ||
          (metadata.type !== "league" && metadata.type !== "cup")) continue;
      entries[id] = {
        id,
        name: metadata.name,
        country: metadata.country,
        type: metadata.type,
        odds_coverage: typeof metadata.odds_coverage === "boolean" ? metadata.odds_coverage : null,
      };
    }
    if (Object.keys(entries).length === 0) return null;
    return { cachedAt: value.cachedAt, pagesTotal: value.pagesTotal, entries };
  } catch {
    return null;
  }
}

function toLeagueMetadata(value: unknown, season: number): ApiFootballLeagueMetadata | null {
  if (!asFixtureRecord(value)) return null;
  const league = value["league"] as Record<string, unknown> | undefined;
  const country = value["country"] as Record<string, unknown> | undefined;
  const id = String(league?.["id"] ?? "").trim();
  const name = String(league?.["name"] ?? "").trim();
  const countryName = String(country?.["name"] ?? "").trim();
  const type = String(league?.["type"] ?? "").trim().toLowerCase();
  if (!id || !name || !countryName || (type !== "league" && type !== "cup")) return null;
  const seasons = Array.isArray(value["seasons"]) ? value["seasons"] as unknown[] : [];
  const selectedSeason = seasons.find((entry) =>
    asFixtureRecord(entry) && Number(entry["year"]) === season,
  );
  const seasonalCoverage = asFixtureRecord(selectedSeason) && asFixtureRecord(selectedSeason["coverage"])
    ? selectedSeason["coverage"]
    : null;
  const generalCoverage = asFixtureRecord(value["coverage"]) ? value["coverage"] : null;
  const oddsCoverageValue = seasonalCoverage?.["odds"] ?? generalCoverage?.["odds"];
  const odds_coverage = typeof oddsCoverageValue === "boolean" ? oddsCoverageValue : null;
  return { id, name, country: countryName, type, odds_coverage };
}

async function fetchLeagueCatalog(key: string, season: number): Promise<LeagueCatalogLoad> {
  const cached = readLeagueCatalogCache(season);
  const age = cached ? Date.now() - cached.cachedAt : Number.POSITIVE_INFINITY;
  if (cached && age >= 0 && age < LEAGUE_CATALOG_TTL_MS) {
    return {
      entries: new Map(Object.entries(cached.entries)),
      cacheHit: true,
      stale: false,
      pagesFetched: 0,
      pagesTotal: 1,
    };
  }

  try {
    // API-Football /leagues?season=... returns the full filtered catalogue
    // in one response. It does NOT support a page query parameter; only
    // endpoints documented as paginated (for example /odds) should use one.
    const body = await requestProviderPayload(
      key,
      "/leagues?season=" + encodeURIComponent(String(season)),
    );
    const records = (body.response as unknown[]).filter(asFixtureRecord);
    if (records.length === 0) throw new Error("EMPTY_LEAGUE_CATALOG");
    const entries = new Map<string, ApiFootballLeagueMetadata>();
    for (const record of records) {
      const metadata = toLeagueMetadata(record, season);
      if (metadata) entries.set(metadata.id, metadata);
    }
    if (entries.size === 0) throw new Error("INVALID_LEAGUE_CATALOG");

    const stored: CachedLeagueCatalog = {
      cachedAt: Date.now(),
      pagesTotal: 1,
      entries: Object.fromEntries(entries),
    };
    try {
      storage()?.setItem(LEAGUE_CATALOG_CACHE_PREFIX + season, JSON.stringify(stored));
    } catch {
      // The scan remains correct even if device storage is full or unavailable.
    }
    return { entries, cacheHit: false, stale: false, pagesFetched: 1, pagesTotal: 1 };
  } catch (error) {
    // A recent complete catalogue is a safe temporary fallback when API-Football
    // is rate-limited; never infer type from an absent or incomplete catalogue.
    if (cached && age >= 0 && age < LEAGUE_CATALOG_STALE_MAX_MS) {
      return {
        entries: new Map(Object.entries(cached.entries)),
        cacheHit: true,
        stale: true,
        pagesFetched: 0,
        pagesTotal: 1,
      };
    }
    throw error;
  }
}
function fixtureSeason(item: Record<string, unknown>, fallbackYear: number): number {
  const league = item["league"] as Record<string, unknown> | undefined;
  const value = Number(league?.["season"]);
  return Number.isInteger(value) && value >= 1900 && value <= fallbackYear + 2 ? value : fallbackYear;
}

function leagueMetadataForFixture(
  item: Record<string, unknown>,
  catalogs: Map<string, ApiFootballLeagueMetadata>,
): ApiFootballLeagueMetadata | null {
  const league = item["league"] as Record<string, unknown> | undefined;
  const id = String(league?.["id"] ?? "").trim();
  return id ? catalogs.get(id) ?? null : null;
}

function fixtureFilterReason(
  item: Record<string, unknown>,
  catalogs: Map<string, ApiFootballLeagueMetadata>,
  scanScope: ApiFootballScanScope = "europe",
): FixtureFilterReason {
  const teams = item["teams"] as Record<string, unknown> | undefined;
  const home = teams?.["home"] as Record<string, unknown> | undefined;
  const away = teams?.["away"] as Record<string, unknown> | undefined;
  const homeName = String(home?.["name"] ?? "");
  const awayName = String(away?.["name"] ?? "");
  if (!homeName || !awayName) return "missing_metadata";

  const rawLeague = item["league"] as Record<string, unknown> | undefined;
  const leagueId = String(rawLeague?.["id"] ?? "").trim();
  if (!leagueId) return "missing_metadata";
  const metadata = leagueMetadataForFixture(item, catalogs);
  if (!metadata) return "missing_league_catalog";
  if (!metadata.country || !metadata.name || !metadata.type) return "invalid_league_catalog";
  if (scanScope === "global") {
    if (isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName)) return "excluded_team";
    if (isWomensTeam(homeName + " " + awayName + " " + metadata.name)) return "women";
  }
  const eligible = scanScope === "global"
    ? isEligibleApiFootballGlobalTargetCompetition(metadata.country, metadata.name, metadata.type)
    : isEligibleApiFootballSeniorCompetition(metadata.country, metadata.name, metadata.type);
  if (!eligible) return scanScope === "global" ? "non_global_competition" : "non_europe_country";
  if (scanScope !== "global") {
    if (isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName)) return "excluded_team";
    if (isWomensTeam(homeName + " " + awayName + " " + metadata.name)) return "women";
  }
  return "eligible";
}

function collectFixtureFilterDiagnostics(
  all: Array<Record<string, unknown>>,
  catalogs: Map<string, ApiFootballLeagueMetadata>,
  catalogSeasons: number[],
  catalogCacheHits: number,
  staleCatalogSeasons: number[],
  catalogPagesFetched = 0,
  catalogPagesTotal = 0,
  scanScope: ApiFootballScanScope = "europe",
) {
  const reasons: Record<string, number> = {
    eligible: 0, missing_metadata: 0, missing_league_catalog: 0, invalid_league_catalog: 0,
    non_europe_country: 0, non_global_competition: 0, cup: 0, excluded_competition: 0, excluded_team: 0, women: 0,
  };
  const samples: Array<{ country: string; competition: string; type: string; home: string; away: string; league_id: string; season: number | null; reason: string }> = [];
  for (const item of all) {
    const reason = fixtureFilterReason(item, catalogs, scanScope);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (reason !== "eligible" && samples.length < 12) {
      const rawLeague = item["league"] as Record<string, unknown> | undefined;
      const teams = item["teams"] as Record<string, unknown> | undefined;
      const home = teams?.["home"] as Record<string, unknown> | undefined;
      const away = teams?.["away"] as Record<string, unknown> | undefined;
      const metadata = leagueMetadataForFixture(item, catalogs);
      samples.push({
        country: metadata?.country ?? String(rawLeague?.["country"] ?? ""),
        competition: metadata?.name ?? String(rawLeague?.["name"] ?? ""),
        type: metadata?.type ?? String(rawLeague?.["type"] ?? ""),
        home: String(home?.["name"] ?? ""),
        away: String(away?.["name"] ?? ""),
        league_id: String(rawLeague?.["id"] ?? ""),
        season: rawLeague?.["season"] == null || !Number.isInteger(Number(rawLeague["season"])) ? null : Number(rawLeague["season"]),
        reason,
      });
    }
  }
  return { reasons, samples, catalog_seasons: catalogSeasons, catalog_cache_hits: catalogCacheHits, stale_catalog_seasons: staleCatalogSeasons, catalog_pages_fetched: catalogPagesFetched, catalog_pages_total: catalogPagesTotal };
}

function asFixtureRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizedBookmakerName(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function readBookmakerCatalogCache(): CachedBookmakerCatalog | null {
  const raw = readStorageItem(BOOKMAKER_CATALOG_CACHE_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as CachedBookmakerCatalog;
    if (!value || !Number.isFinite(value.cachedAt) || !Array.isArray(value.entries)) return null;
    const entries = value.entries.filter((entry): entry is BookmakerCatalogEntry =>
      Boolean(entry) && Number.isSafeInteger(entry.id) && entry.id > 0 &&
      typeof entry.name === "string" && entry.name.trim().length > 0,
    ).map((entry) => ({ id: entry.id, name: entry.name.trim() }));
    return { cachedAt: value.cachedAt, entries };
  } catch {
    return null;
  }
}

async function fetchBookmakerCatalog(
  key: string,
  refreshWhenMissing: boolean,
): Promise<BookmakerCatalogLoad> {
  const cached = readBookmakerCatalogCache();
  const age = cached ? Date.now() - cached.cachedAt : Number.POSITIVE_INFINITY;
  if (cached && age >= 0 && age < BOOKMAKER_CATALOG_TTL_MS) {
    return { entries: cached.entries, total: cached.entries.length, status: "cached" };
  }
  if (!refreshWhenMissing) {
    if (cached && age >= 0 && age < BOOKMAKER_CATALOG_STALE_MAX_MS) {
      return { entries: cached.entries, total: cached.entries.length, status: "stale" };
    }
    return { entries: [], total: 0, status: "not_checked" };
  }

  try {
    const body = await requestProviderPayload(key, "/odds/bookmakers");
    const entries = (body.response as unknown[]).filter(asFixtureRecord).flatMap((record) => {
      const id = Number(record["id"]);
      const name = String(record["name"] ?? "").trim();
      return Number.isSafeInteger(id) && id > 0 && name ? [{ id, name }] : [];
    });
    const stored: CachedBookmakerCatalog = { cachedAt: Date.now(), entries };
    try {
      storage()?.setItem(BOOKMAKER_CATALOG_CACHE_KEY, JSON.stringify(stored));
    } catch {
      // The scan can proceed without a persistent reference catalogue.
    }
    return { entries, total: entries.length, status: "fresh" };
  } catch (error) {
    if (cached && age >= 0 && age < BOOKMAKER_CATALOG_STALE_MAX_MS) {
      return {
        entries: cached.entries,
        total: cached.entries.length,
        status: "stale",
        error: providerError(error),
      };
    }
    return { entries: [], total: 0, status: "unavailable", error: providerError(error) };
  }
}

function readCachedApiFootballAccountStatus(): { cachedAt: number; value: ApiFootballAccountStatus } | null {
  const raw = readStorageItem(API_FOOTBALL_ACCOUNT_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { cachedAt?: unknown; value?: unknown };
    if (typeof parsed.cachedAt !== "number" || !Number.isFinite(parsed.cachedAt) || !asFixtureRecord(parsed.value)) return null;
    const value = parsed.value;
    const numberOrNull = (candidate: unknown) => candidate == null || candidate === "" ? null : Number.isFinite(Number(candidate)) ? Number(candidate) : null;
    return {
      cachedAt: Number(parsed.cachedAt),
      value: {
        plan: typeof value["plan"] === "string" ? value["plan"] : null,
        subscription_active: typeof value["subscription_active"] === "boolean" ? value["subscription_active"] : null,
        requests_current: numberOrNull(value["requests_current"]),
        requests_limit_day: numberOrNull(value["requests_limit_day"]),
        requests_remaining: numberOrNull(value["requests_remaining"]),
        requests_per_minute_remaining: numberOrNull(value["requests_per_minute_remaining"]),
      },
    };
  } catch {
    return null;
  }
}

/** Returns only plan/quota fields. Account name, email and other PII are never stored or sent to MONEYBALL. */
/** Resolve API-Football quotas from /status JSON first, then its documented response headers. */
export function parseApiFootballQuotaStatus(
  requests: Record<string, unknown> | null,
  getHeader: (name: string) => string | null,
): Pick<ApiFootballAccountStatus,
  "requests_current" | "requests_limit_day" | "requests_remaining" | "requests_per_minute_remaining"
> {
  const numeric = (value: unknown): number | null => {
    if (value == null || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  const header = (name: string): number | null => numeric(getHeader(name));
  const bodyCurrent = numeric(requests?.["current"]);
  const bodyLimit = numeric(requests?.["limit_day"]);
  const dailyLimit = bodyLimit ?? header("x-ratelimit-requests-limit");
  const dailyRemaining = dailyLimit != null && bodyCurrent != null
    ? Math.max(0, dailyLimit - bodyCurrent)
    : header("x-ratelimit-requests-remaining");
  const current = bodyCurrent ?? (
    dailyLimit != null && dailyRemaining != null
      ? Math.max(0, dailyLimit - dailyRemaining)
      : null
  );
  return {
    requests_current: current,
    requests_limit_day: dailyLimit,
    requests_remaining: dailyRemaining,
    requests_per_minute_remaining: header("X-RateLimit-Remaining"),
  };
}

async function fetchApiFootballAccountStatus(
  key: string,
  forceRefresh = false,
): Promise<{ value: ApiFootballAccountStatus; cacheHit: boolean }> {
  const cached = readCachedApiFootballAccountStatus();
  if (!forceRefresh && cached && Date.now() >= cached.cachedAt && Date.now() - cached.cachedAt < API_FOOTBALL_ACCOUNT_TTL_MS) {
    return { value: cached.value, cacheHit: true };
  }

  const response = await fetch(API_BASE + "/status", {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: { "x-apisports-key": key },
    signal: AbortSignal.timeout(15_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || !asFixtureRecord(payload)) throw new Error("INVALID_API_RESPONSE");
  const body = payload as ProviderPayload;
  if (!response.ok || hasProviderErrors(body.errors)) {
    const failure = new Error("API_FOOTBALL_PROVIDER_ERROR");
    Object.assign(failure, { diagnostic: classifyProviderError(response.status, body.errors) });
    throw failure;
  }
  if (!asFixtureRecord(body.response)) throw new Error("INVALID_API_RESPONSE");
  const subscription = asFixtureRecord(body.response["subscription"]) ? body.response["subscription"] : null;
  const requests = asFixtureRecord(body.response["requests"]) ? body.response["requests"] : null;
  if (!subscription) throw new Error("INVALID_API_RESPONSE");

  const quota = parseApiFootballQuotaStatus(requests, (name) => response.headers.get(name));
  const value: ApiFootballAccountStatus = {
    plan: subscription["plan"] == null ? null : String(subscription["plan"]),
    subscription_active: typeof subscription["active"] === "boolean" ? subscription["active"] : null,
    ...quota,
  };
  try {
    storage()?.setItem(API_FOOTBALL_ACCOUNT_CACHE_KEY, JSON.stringify({ cachedAt: Date.now(), value }));
  } catch {
    // Account diagnostics are optional; odds discovery can proceed without local caching.
  }
  return { value, cacheHit: false };
}

/**
 * Fetch a bounded set of recent G3 odds directly from this device's network.
 * The API key remains in localStorage and is never sent to the Moneyball Worker.
 * This path is useful when Cloudflare's shared egress is cooling down.
 */
export interface BrowserApiFootballHistoryPayload {
  external_id: string;
  payload: unknown;
}

export interface BrowserApiFootballHistoryBatch {
  items: BrowserApiFootballHistoryPayload[];
  requests_made: number;
  daily_requests_remaining: number | null;
  error: BrowserOddsError | null;
}

export async function fetchBrowserApiFootballHistoryBatch(
  fixtureIds: string[],
  key = readBrowserApiFootballKey(),
): Promise<BrowserApiFootballHistoryBatch> {
  if (!key) throw new Error("Zapisz klucz API-Football na tym urządzeniu.");
  const uniqueIds = [...new Set(fixtureIds.map(value => String(value).trim()).filter(value => /^\d+$/.test(value)))];
  if (!uniqueIds.length) {
    return { items: [], requests_made: 0, daily_requests_remaining: null, error: null };
  }

  const account = (await fetchApiFootballAccountStatus(key, true)).value;
  if (account.subscription_active !== true ||
      account.requests_remaining == null ||
      account.requests_limit_day == null) {
    return {
      items: [],
      requests_made: 0,
      daily_requests_remaining: account.requests_remaining,
      error: {
        code: "PLAN_ACCESS",
        message: "Nie można potwierdzić aktywnej subskrypcji i dziennego limitu API-Football. Import został wstrzymany.",
        http_status: null,
      },
    };
  }

  const dailyReserve = Math.max(100, Math.ceil(account.requests_limit_day * 0.1));
  const dailyBudget = Math.max(0, account.requests_remaining - dailyReserve);
  const minuteBudget = account.requests_per_minute_remaining == null
    ? MAX_FIXTURE_ODDS_PROBES_PER_SCAN
    : Math.max(0, account.requests_per_minute_remaining - 5);
  const requestBudget = Math.min(
    MAX_FIXTURE_ODDS_PROBES_PER_SCAN,
    uniqueIds.length,
    dailyBudget,
    minuteBudget,
  );
  if (requestBudget <= 0) {
    return {
      items: [],
      requests_made: 0,
      daily_requests_remaining: account.requests_remaining,
      error: {
        code: "RATE_LIMIT",
        message: "Importer chroni co najmniej 100 zapytań lub 10% dziennego limitu oraz rezerwę minutową. Brak bezpiecznego budżetu na kolejne zapytania.",
        http_status: null,
      },
    };
  }

  const requestIntervalMs = getApiFootballRequestIntervalMs(account.plan);
  const items: BrowserApiFootballHistoryPayload[] = [];
  let error: BrowserOddsError | null = null;
  let requestsMade = 0;
  for (const externalId of uniqueIds.slice(0, requestBudget)) {
    try {
      const response = await fetch(API_BASE + "/odds?fixture=" + encodeURIComponent(externalId), {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: { "x-apisports-key": key },
        signal: AbortSignal.timeout(25_000),
      });
      const payload: unknown = response.status === 204
        ? { errors: [], response: [] }
        : await response.json().catch(() => null);
      if (!payload || !asFixtureRecord(payload)) {
        error = { code: "INVALID_RESPONSE", message: "API-Football zwróciło nieprawidłową odpowiedź dla historii kursów.", http_status: response.status };
        break;
      }
      const body = payload as ProviderPayload;
      if (!response.ok || hasProviderErrors(body.errors)) {
        error = classifyProviderError(response.status, body.errors);
        break;
      }
      if (!Array.isArray(body.response)) {
        error = { code: "INVALID_RESPONSE", message: "API-Football nie zwróciło listy kursów.", http_status: response.status };
        break;
      }
      requestsMade += 1;
      items.push({ external_id: externalId, payload: body });
      const minuteHeader = response.headers.get("X-RateLimit-Remaining");
      const minuteRemaining = minuteHeader == null ? null : Number(minuteHeader);
      if (minuteRemaining != null && Number.isFinite(minuteRemaining) && minuteRemaining <= 5) break;
      if (items.length < requestBudget) {
        await new Promise<void>(resolve => setTimeout(resolve, requestIntervalMs));
      }
    } catch (caught) {
      error = providerError(caught);
      break;
    }
  }

  return {
    items,
    requests_made: requestsMade,
    daily_requests_remaining: Math.max(0, account.requests_remaining - requestsMade),
    error,
  };
}

async function fetchAllBookmakerOdds(
  key: string,
  date: string,
  account: ApiFootballAccountStatus | null,
  fixtures: Array<Record<string, unknown>>,
  scanScope: ApiFootballScanScope = "europe",
): Promise<{
  odds: Array<Record<string, unknown>>;
  queries: ApiFootballBookmakerQuery[];
  pagesFetched: number;
  pagesTotal: number;
  requestsMade: number;
  complete: boolean;
  fixtureProbes: ApiFootballFixtureOddsProbeStats;
  error?: BrowserOddsError;
}> {
  const requestIntervalMs = getApiFootballRequestIntervalMs(account?.plan ?? null);
  const odds: Array<Record<string, unknown>> = [];
  const fixtureProbes: ApiFootballFixtureOddsProbeStats = {
    candidates: 0, attempted: 0, returned: 0, empty: 0, bookmaker_rows: 0,
    pages_fetched: 0, pages_total: 0, skipped_cooldown: 0, skipped_quota: 0,
    deferred_for_pagination: 0,
  };
  const savedCursor = readApiFootballOddsCursor(scanScope);
  const startPage = savedCursor?.date === date ? savedCursor.nextPage : 1;
  let pagesFetched = savedCursor?.date === date ? savedCursor.pagesFetched : 0;
  let pagesTotal = savedCursor?.date === date ? savedCursor.pagesTotal : 0;
  let expectedPagesTotal: number | null = savedCursor?.date === date ? savedCursor.pagesTotal : null;
  let complete = false;
  let firstError: BrowserOddsError | undefined;
  let requestsMade = 0;
  const hasQuota = Boolean(account && (
    account.requests_remaining != null || account.requests_per_minute_remaining != null
  ));
  const requestBudget = hasQuota
    ? Math.max(0, Math.min(
        account!.requests_remaining ?? MAX_ODDS_PAGES,
        account!.requests_per_minute_remaining ?? MAX_ODDS_PAGES,
        MAX_ODDS_PAGES,
      ))
    : 0;

  const skipped = (error: BrowserOddsError): ApiFootballBookmakerQuery[] => [{
    id: null,
    name: "Wszyscy bukmacherzy",
    status: "skipped_quota",
    fixtures: 0,
    pages_fetched: 0,
    pages_total: 0,
    error,
  }];

  if (account?.subscription_active === false) {
    const error: BrowserOddsError = {
      code: "PLAN_ACCESS",
      message: "Subskrypcja API-Football jest nieaktywna; zapytania o kursy zostały pominięte.",
      http_status: null,
    };
    return { odds, queries: skipped(error), pagesFetched, pagesTotal: 0, requestsMade, complete: false, fixtureProbes, error };
  }
  if (!account || !hasQuota) {
    const error: BrowserOddsError = {
      code: "PROVIDER_ERROR",
      message: "Nie udało się potwierdzić planu i limitów API-Football. Dla ochrony klucza zapytania o kursy zostały wstrzymane.",
      http_status: null,
    };
    return { odds, queries: skipped(error), pagesFetched, pagesTotal: 0, requestsMade, complete: false, fixtureProbes, error };
  }
  if (requestBudget <= 0) {
    const error: BrowserOddsError = {
      code: "RATE_LIMIT",
      message: "Dzienny lub minutowy limit API-Football został wyczerpany; zapytania o kursy nie zostały ponowione.",
      http_status: null,
    };
    return { odds, queries: skipped(error), pagesFetched, pagesTotal: 0, requestsMade, complete: false, fixtureProbes, error };
  }

  let fixtureCount = 0;
  let queryError: BrowserOddsError | undefined;
  let remaining = requestBudget;
  const pageBudgetThisScan = Math.min(
    requestBudget,
    scanScope === "global" ? MAX_GLOBAL_ODDS_PAGES_PER_SCAN : MAX_ODDS_PAGES_PER_SCAN,
  );
  const lastPageThisScan = startPage + pageBudgetThisScan - 1;
  try {
    for (let page = startPage; page <= lastPageThisScan; page += 1) {
      if (remaining <= 0) break;
      if (requestsMade > 0) await new Promise<void>((resolve) => setTimeout(resolve, requestIntervalMs));
      requestsMade += 1;
      const body = await requestProviderPayload(
        key,
        "/odds?date=" + encodeURIComponent(date) +
          "&timezone=" + encodeURIComponent("Europe/Brussels") +
          "&page=" + page,
      );
      remaining -= 1;
      const pagination = validateApiFootballPaginationPage({
        requestedPage: page,
        reportedTotal: body.paging?.total,
        expectedTotal: expectedPagesTotal,
      });
      if (!pagination.ok) {
        // A changed/missing page count invalidates the saved continuation cursor.
        // Start from page one on the next attempt; never label a partial page set complete.
        writeApiFootballOddsCursor(null, scanScope);
        pagesTotal = 0;
        throw new Error("INVALID_API_RESPONSE");
      }
      expectedPagesTotal = pagination.total;
      pagesTotal = pagination.total;
      const records = (body.response as unknown[]).filter(asFixtureRecord);
      const compact = records.map((record) => compactOddsFixture(record))
        .filter((record) => Array.isArray(record["bookmakers"]) && (record["bookmakers"] as unknown[]).length > 0);
      fixtureCount += compact.length;
      odds.push(...compact);
      pagesFetched += 1;
      if (page >= pagesTotal) {
        complete = true;
        writeApiFootballOddsCursor(null, scanScope);
        break;
      }
      writeApiFootballOddsCursor({
        date,
        nextPage: page + 1,
        pagesTotal,
        pagesFetched,
      }, scanScope);
    }
  } catch (error) {
    queryError = providerError(error);
    firstError = queryError;
    complete = false;
  }

  if (complete) {
    const probed = await fetchFixtureOddsProbes(
      key, date, fixtures, odds, account, remaining, requestsMade,
      scanScope === "global" ? MAX_GLOBAL_FIXTURE_ODDS_PROBES_PER_SCAN : MAX_FIXTURE_ODDS_PROBES_PER_SCAN,
      getApiFootballRequestIntervalMs(account?.plan ?? null),
      scanScope,
    );
    Object.assign(fixtureProbes, probed.stats);
    requestsMade += probed.requestsMade;
    odds.push(...probed.odds);
  } else if (scanScope === "global" && !queryError) {
    // GLOBAL fixture-specific quotes do not depend on completing every page
    // of today's /odds feed. Continue bounded ID probes using spare quota.
    const probed = await fetchFixtureOddsProbes(
      key, date, fixtures, odds, account, remaining, requestsMade,
      MAX_GLOBAL_FIXTURE_ODDS_PROBES_PER_SCAN,
      getGlobalTeamHistoryRequestIntervalMs(account.plan),
      scanScope,
    );
    Object.assign(fixtureProbes, probed.stats);
    requestsMade += probed.requestsMade;
    odds.push(...probed.odds);
  } else {
    fixtureProbes.candidates = getFixtureOddsProbeCandidates(fixtures, odds, Date.now(), scanScope).length;
    fixtureProbes.deferred_for_pagination = fixtureProbes.candidates;
  }

  const query: ApiFootballBookmakerQuery = {
    id: null,
    name: "Wszyscy bukmacherzy",
    status: queryError ? "error" : fixtureCount > 0 ? "returned" : "empty",
    fixtures: fixtureCount,
    pages_fetched: pagesFetched,
    pages_total: pagesTotal,
    ...(queryError ? { error: queryError } : {}),
  };
  return {
    odds: mergeOddsPayloadsByFixture(odds),
    queries: [query],
    pagesFetched,
    pagesTotal,
    requestsMade,
    complete,
    fixtureProbes,
    ...(firstError ? { error: firstError } : {}),
  };
}

// v4 invalidates v3 terminal-short entries that treated provider season 2024 as out of range.
const TEAM_HISTORY_CACHE_PREFIX = "moneyball.apiFootball.teamHistory.v4.";
const GLOBAL_TEAM_HISTORY_CACHE_PREFIX = "moneyball.apiFootball.globalTeamHistory.v5.";
const TEAM_HISTORY_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const EUROPEAN_SHORT_HISTORY_CACHE_TTL_MS = 60 * 60 * 1000;
const GLOBAL_SHORT_HISTORY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EUROPEAN_TEAM_SEASONS_CACHE_PREFIX = "moneyball.apiFootball.teamSeasons.v1.";
const EUROPEAN_TEAM_SEASONS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const EUROPEAN_TEAM_HISTORY_START_AT = "2025-01-01T00:00:00.000Z";
const MAX_EUROPEAN_HISTORY_SEASON_FALLBACKS = 2;
// API-Football supports up to 99 recent fixtures per team. EUROPA filters
// cups and non-senior competitions after retrieval, so a 30-fixture window
// can leave fewer than the required ten league results for cup-heavy teams.
// A wider response uses the same one request per team and does not raise quota.
const EUROPE_TEAM_HISTORY_MATCHES_PER_TEAM = 99;
const MAX_GLOBAL_TEAM_HISTORY_REQUESTS_PER_SCAN = 100;
const GLOBAL_TEAM_HISTORY_START_AT = "2024-01-01T00:00:00.000Z";

/** Global fallback history uses the approved 2024+ window; cache v4 invalidates narrower 2025-only entries. */
export function isEligibleGlobalTeamHistoryTimestamp(kickoffAtMs: number, nowMs = Date.now()): boolean {
  return Number.isFinite(kickoffAtMs) && Number.isFinite(nowMs) &&
    kickoffAtMs >= Date.parse(GLOBAL_TEAM_HISTORY_START_AT) && kickoffAtMs < nowMs;
}
// One provider call per team, widened to the documented 99-result maximum so
// filtering out unrelated/unsupported competitions does not leave a team below
// the ten-match evidence floor when more eligible results are already available.
const GLOBAL_TEAM_HISTORY_MATCHES_PER_TEAM = 99;
/** Returns the season immediately before the newest provider season for a team.
 * The initial /fixtures?team&last=99 read already covers the newest season. */
export function getEuropeanTeamHistoryFallbackStartSeason(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  const seasons = value
    .map(item => Number(item))
    .filter(season => Number.isSafeInteger(season) && season >= 2024 && season <= 2100)
    .sort((left, right) => right - left);
  return seasons.length ? seasons[0]! - 1 : null;
}

/** Keep the provider's recommended per-team season lookup to at most one call per day. */
export function readCachedEuropeanTeamSeasons(teamId: number, nowMs = Date.now()): number[] | null {
  if (!Number.isSafeInteger(teamId) || teamId <= 0 || !Number.isFinite(nowMs)) return null;
  const raw = readStorageItem(EUROPEAN_TEAM_SEASONS_CACHE_PREFIX + String(teamId));
  if (!raw) return null;
  try {
    const cached = JSON.parse(raw) as { cachedAt?: unknown; seasons?: unknown };
    if (typeof cached.cachedAt !== "number" || !Number.isFinite(cached.cachedAt) ||
        nowMs < cached.cachedAt || nowMs - cached.cachedAt >= EUROPEAN_TEAM_SEASONS_CACHE_TTL_MS ||
        !Array.isArray(cached.seasons)) return null;
    return cached.seasons
      .map(value => Number(value))
      .filter(season => Number.isSafeInteger(season) && season >= 2024 && season <= 2100)
      .sort((left, right) => left - right);
  } catch {
    return null;
  }
}

function cacheEuropeanTeamSeasons(teamId: number, seasons: number[], nowMs = Date.now()): void {
  if (!Number.isSafeInteger(teamId) || teamId <= 0 || !Number.isFinite(nowMs)) return;
  try {
    storage()?.setItem(EUROPEAN_TEAM_SEASONS_CACHE_PREFIX + String(teamId), JSON.stringify({
      cachedAt: nowMs,
      seasons: [...new Set(seasons)].filter(season =>
        Number.isSafeInteger(season) && season >= 2024 && season <= 2100,
      ).sort((left, right) => left - right),
    }));
  } catch {
    // A blocked browser cache only means the next scan may repeat the small lookup.
  }
}


const GLOBAL_GENERIC_HISTORY_COUNTRIES = new Set([
  "world", "international", "international clubs", "europe", "uefa", "unknown",
  "asia", "africa", "north america", "south america", "central america",
  "oceania", "caribbean", "caf", "afc", "concacaf", "ofc",
]);

/** Use the same country aliases for target fixtures and API-Football history rows. */
function normalizeGlobalHistoryCountry(value: unknown): string {
  const key = String(value ?? "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const aliases: Record<string, string> = {
    "usa": "united states",
    "u s a": "united states",
    "united states of america": "united states",
    "turkiye": "turkey",
    "czechia": "czech republic",
    "bosnia and herzegovina": "bosnia herzegovina",
    "republic of ireland": "ireland",
    "fyrom": "north macedonia",
    "macedonia": "north macedonia",
    "republic of moldova": "moldova",
  };
  return aliases[key] ?? key;
}

/** Only future NS fixtures and same-day TBD fixtures need team-history requests. */
export function isGlobalHistoryTargetFixture(value: unknown, nowMs = Date.now()): boolean {
  if (!asFixtureRecord(value) || !Number.isFinite(nowMs)) return false;
  const fixture = asFixtureRecord(value["fixture"]) ? value["fixture"] as Record<string, unknown> : {};
  const statusValue = asFixtureRecord(fixture["status"]) ? fixture["status"] as Record<string, unknown> : {};
  const status = String(statusValue["short"] ?? "").trim().toUpperCase();
  const kickoff = Date.parse(String(fixture["date"] ?? ""));
  if (!Number.isFinite(kickoff)) return false;
  if (status === "NS") return kickoff > nowMs;
  if (status !== "TBD") return false;

  const dateInBrussels = (valueMs: number) => new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(valueMs));
  return dateInBrussels(kickoff) >= dateInBrussels(nowMs);
}

/**
 * Explicit fallback only: reserve calls for paginated odds, then spend any
 * remaining confirmed quota on per-team history. Normal scans use persistent
 * shared D1 history and do not call this lookup path.
 */
export function calculateTeamHistoryRequestBudget(availableRequests: number, missingTeams: number): number {
  const available = Number.isFinite(availableRequests) ? Math.max(0, Math.floor(availableRequests)) : 0;
  const missing = Number.isFinite(missingTeams) ? Math.max(0, Math.floor(missingTeams)) : 0;
  if (available === 0 || missing === 0) return 0;
  const reserveForOdds = Math.min(MAX_ODDS_PAGES, Math.max(1, Math.ceil(available / 3)));
  return Math.min(MAX_TEAM_HISTORY_REQUESTS_PER_SCAN, missing, Math.max(0, available - reserveForOdds));
}

/**
 * Global Beta history lookups are explicitly user-triggered, never automatic.
 * Require a confirmed daily quota and honor the live per-minute header. The
 * 100-call batch is paced at <=2 requests/second (below Pro's documented
 * 5 requests/second), keeping mobile-browser requests bounded.
 */
/** Conservative interval for sequential calls sharing one API-Football subscription. */
export function hasEuropeanHistoryEnrichmentTimeBudget(startedAtMs: number, nowMs = Date.now()): boolean {
  return Number.isFinite(startedAtMs) && Number.isFinite(nowMs) &&
    nowMs >= startedAtMs && nowMs - startedAtMs < EUROPEAN_HISTORY_ENRICHMENT_TIME_BUDGET_MS;
}

export function getApiFootballRequestIntervalMs(plan: string | null): number {
  const normalized = String(plan ?? "").trim().toLowerCase();
  // API-Football documents 300 requests/minute (5/second) for Pro.
  // 500ms caps this client's sequential paid-plan requests at 120/minute,
  // leaving headroom for the Worker archive, result sync and other app tasks.
  if (["pro", "ultra", "mega"].some((name) => normalized === name || normalized.startsWith(name + " "))) {
    return 500;
  }
  // Free is documented at 10/minute; unknown plans fail closed at <=8/minute.
  return 7_500;
}

/** Backwards-compatible name for the existing GLOBAL history interval helper. */
export function getGlobalTeamHistoryRequestIntervalMs(plan: string | null): number {
  return getApiFootballRequestIntervalMs(plan);
}

export function calculateGlobalTeamHistoryRequestBudget(
  dailyRemaining: number | null,
  perMinuteRemaining: number | null,
  missingTeams: number,
  plan: string | null = null,
): number {
  if (dailyRemaining == null || !Number.isFinite(dailyRemaining)) return 0;
  const daily = Math.max(0, Math.floor(dailyRemaining));
  const normalizedPlan = String(plan ?? "").trim().toLowerCase();
  const paidPlan = ["pro", "ultra", "mega"].some((name) =>
    normalizedPlan === name || normalizedPlan.startsWith(name + " "),
  );
  const minute = perMinuteRemaining == null
    ? (paidPlan ? MAX_GLOBAL_TEAM_HISTORY_REQUESTS_PER_SCAN : 8)
    : Number.isFinite(perMinuteRemaining) ? Math.max(0, Math.floor(perMinuteRemaining)) : 0;
  const missing = Number.isFinite(missingTeams) ? Math.max(0, Math.floor(missingTeams)) : 0;
  return Math.min(MAX_GLOBAL_TEAM_HISTORY_REQUESTS_PER_SCAN, daily, minute, missing);
}

/** Distinguish an exhausted, verified provider quota from missing quota metadata. */
export function getGlobalTeamHistoryBudgetBlockError(
  account: ApiFootballAccountStatus | null,
): BrowserOddsError {
  if (account?.subscription_active === false) {
    return {
      code: "PLAN_ACCESS",
      message: "Subskrypcja API-Football jest nieaktywna. Nie wysłano zapytań historii.",
      http_status: null,
    };
  }
  if (!account || account.subscription_active !== true ||
      account.requests_remaining == null || !Number.isFinite(account.requests_remaining)) {
    return {
      code: "PROVIDER_ERROR",
      message: "Nie udało się potwierdzić statusu aktywnej subskrypcji lub pozostałego limitu dziennego API-Football. Nie wysłano zapytań historii; to nie jest potwierdzenie wyczerpania limitu.",
      http_status: null,
    };
  }
  if (account.requests_remaining <= 0 ||
      (account.requests_per_minute_remaining != null &&
       Number.isFinite(account.requests_per_minute_remaining) &&
       account.requests_per_minute_remaining <= 0)) {
    return {
      code: "RATE_LIMIT",
      message: "Potwierdzony dzienny lub minutowy limit API-Football jest wyczerpany. Nie wysłano zapytań historii.",
      http_status: null,
    };
  }
  return {
    code: "PROVIDER_ERROR",
    message: "Nie udało się ustalić dostępnego budżetu zapytań historii API-Football. Nie wysłano zapytań.",
    http_status: null,
  };
}

/**
 * Keep optional EUROPA history enrichment limited to fixtures that are still
 * genuinely pre-match. The API's same-day fixture feed also contains finished,
 * live and postponed fixtures; querying each of those teams again wastes
 * provider quota and creates unnecessary D1 history writes during the scan.
 */
export function filterUpcomingEuropeanHistoryFixtures(
  fixtures: Array<Record<string, unknown>>,
  nowMs = Date.now(),
): Array<Record<string, unknown>> {
  const today = brusselsDateKey(new Date(nowMs));
  return fixtures.filter((item) => {
    const fixture = asFixtureRecord(item["fixture"]) ? item["fixture"] as Record<string, unknown> : {};
    const status = asFixtureRecord(fixture["status"]) ? fixture["status"] as Record<string, unknown> : {};
    const statusShort = String(status["short"] ?? "").trim().toUpperCase();
    const kickoffAt = Date.parse(String(fixture["date"] ?? ""));
    if (!Number.isFinite(kickoffAt)) return false;
    if (statusShort === "NS") return kickoffAt > nowMs;
    if (statusShort === "TBD") return brusselsDateKey(new Date(kickoffAt)) >= today;
    return false;
  });
}

async function fetchRecentTeamHistory(
  key: string,
  fixtures: Array<Record<string, unknown>>,
  account: ApiFootballAccountStatus | null,
  scanScope: ApiFootballScanScope = "europe",
): Promise<{
  rows: Array<Record<string, unknown>>;
  stats: {
    teams_total: number;
    teams_requested: number;
    requests_made: number;
    teams_pending: number;
    fixtures_received: number;
    cached_teams: number;
    teams_with_minimum_history: number;
    teams_with_short_history: number;
    short_history_samples: Array<{ team_id: string; team: string; country: string; competition: string; matches: number; next_season: number | null }>;
    history_ready: boolean;
    complete: boolean;
    request_budget: number;
    request_interval_ms: number;
    account_plan: string | null;
    daily_quota_limit: number | null;
    daily_quota_remaining: number | null;
    minute_quota_remaining: number | null;
    error?: BrowserOddsError;
  };
  requestsUsed: number;
}> {
  type TeamHistoryLookup = {
    teamId: number;
    teamName: string;
    country: string;
    countryKey: string;
    competition: string;
    genericCountry: boolean;
    leagueId: number | null;
    season: number | null;
    leagueType: string;
    cacheKey: string;
  };
  type TeamHistoryWork = {
    lookup: TeamHistoryLookup;
    rows: Map<string, Record<string, unknown>>;
    needsRecent: boolean;
    needsSeasonDiscovery: boolean;
    nextSeason: number | null;
  };
  const lookups = new Map<string, TeamHistoryLookup>();
  for (const item of fixtures) {
    const teams = asFixtureRecord(item["teams"]) ? item["teams"] as Record<string, unknown> : {};
    const league = asFixtureRecord(item["league"]) ? item["league"] as Record<string, unknown> : {};
    const leagueIdValue = Number(league["id"]);
    const seasonValue = Number(league["season"]);
    const leagueId = scanScope === "global" && Number.isSafeInteger(leagueIdValue) && leagueIdValue > 0
      ? leagueIdValue : null;
    const season = Number.isSafeInteger(seasonValue) && seasonValue >= 2025 ? seasonValue : null;
    // The upcoming fixture is enriched from /leagues, whose metadata contains
    // the official type. The /fixtures history response itself may omit type,
    // so preserve this trusted classification for validating returned rows.
    const country = String(league["country"] ?? "").trim();
    const countryKey = normalizeGlobalHistoryCountry(country);
    const competition = String(league["name"] ?? "").trim();
    const genericCountry = GLOBAL_GENERIC_HISTORY_COUNTRIES.has(countryKey);
    const rawLeagueType = String(league["type"] ?? "").trim();
    const leagueType = scanScope === "global"
      ? rawLeagueType
        ? rawLeagueType.toLowerCase() === "cup" ? "Cup" : "League"
        : getGlobalCompetitionTypeFromName(competition)
      : "League";
    // Domestic team history is intentionally country-wide: a club's league,
    // domestic cup and previous top-two division results all contribute form.
    // Non-domestic targets (World/UEFA/CAF etc.) stay on the exact tournament.
    if (scanScope === "global" &&
        (!countryKey || !competition || (genericCountry && (leagueId == null || season == null)))) continue;
    for (const side of ["home", "away"]) {
      const team = asFixtureRecord(teams[side]) ? teams[side] as Record<string, unknown> : {};
      const id = Number(team["id"]);
      const name = String(team["name"] ?? "").trim();
      if (!Number.isSafeInteger(id) || id <= 0 || !name) continue;
      const cacheKey = scanScope === "global"
        ? genericCountry
          ? String(id) + ".exact." + countryKey.replace(/\s+/g, "-") + "." + String(leagueId) + "." + String(season)
          : String(id) + ".country." + countryKey.replace(/\s+/g, "-")
        : String(id);
      lookups.set(cacheKey, {
        teamId: id, teamName: name, country, countryKey, competition, genericCountry,
        leagueId, season, leagueType, cacheKey,
      });
    }
  }

  const rows = new Map<string, Record<string, unknown>>();
  let requested = 0;
  let teamsRequested = 0;
  let received = 0;
  let cached = 0;
  let requestsUsed = 0;
  let teamsWithMinimumHistory = 0;
  let teamsWithShortHistory = 0;
  const shortHistorySamples: Array<{ team_id: string; team: string; country: string; competition: string; matches: number; next_season: number | null }> = [];
  let error: BrowserOddsError | undefined;
  const missing: TeamHistoryWork[] = [];

  for (const lookup of lookups.values()) {
    const cachePrefix = scanScope === "global" ? GLOBAL_TEAM_HISTORY_CACHE_PREFIX : TEAM_HISTORY_CACHE_PREFIX;
    const raw = readStorageItem(cachePrefix + lookup.cacheKey);
    let parsedCache: Record<string, unknown> | null = null;
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      const parsedRows = parsed && Array.isArray(parsed["rows"]) ? parsed["rows"] as unknown[] : [];
      const shortEuropeSample = scanScope === "europe" && parsedRows.length < 10;
      const shortGlobalSample = scanScope === "global" && parsedRows.length < 10;
      const cacheTtlMs = shortEuropeSample
        ? EUROPEAN_SHORT_HISTORY_CACHE_TTL_MS
        : shortGlobalSample
          ? GLOBAL_SHORT_HISTORY_CACHE_TTL_MS
          : TEAM_HISTORY_CACHE_TTL_MS;
      if (parsed && typeof parsed.cachedAt === "number" &&
          Date.now() - parsed.cachedAt >= 0 &&
          Date.now() - parsed.cachedAt < cacheTtlMs &&
          Array.isArray(parsed["rows"])) parsedCache = parsed as Record<string, unknown>;
    } catch {
      // Ignore invalid or incomplete local cache entries.
    }

    if (parsedCache && (scanScope === "global" || parsedCache["complete"] === true)) {
      cached++;
      const cachedHistoryRows = parsedCache["rows"] as Record<string, unknown>[];
      const uniqueCachedHistoryRows = new Map<string, Record<string, unknown>>();
      for (const row of cachedHistoryRows) {
        const fixtureId = String(row["external_id"] ?? "").trim();
        if (fixtureId) uniqueCachedHistoryRows.set(fixtureId, row);
      }
      if (uniqueCachedHistoryRows.size >= 10) {
        teamsWithMinimumHistory++;
      } else {
        teamsWithShortHistory++;
        if (shortHistorySamples.length < 50) {
          const nextSeasonValue = Number(parsedCache["nextSeason"]);
          shortHistorySamples.push({
            team_id: String(lookup.teamId),
            team: lookup.teamName,
            country: lookup.country,
            competition: lookup.competition,
            matches: uniqueCachedHistoryRows.size,
            next_season: Number.isSafeInteger(nextSeasonValue) ? nextSeasonValue : null,
          });
        }
      }
      for (const [fixtureId, row] of uniqueCachedHistoryRows) rows.set(fixtureId, row);
      continue;
    }

    const cachedRows = parsedCache && scanScope === "europe" && parsedCache["complete"] === false
      ? parsedCache["rows"] as Record<string, unknown>[]
      : [];
    const partialRows = new Map<string, Record<string, unknown>>();
    for (const row of cachedRows) {
      const fixtureId = String(row["external_id"] ?? "");
      if (fixtureId) {
        partialRows.set(fixtureId, row);
        rows.set(fixtureId, row);
      }
    }
    const cachedNextSeason = Number(parsedCache?.["nextSeason"]);
    const needsRecent = !parsedCache || parsedCache["needsRecent"] === true ||
      !Number.isSafeInteger(cachedNextSeason);
    missing.push({
      lookup,
      rows: partialRows,
      needsRecent,
      needsSeasonDiscovery: lookup.season == null && (
        !parsedCache || parsedCache["needsSeasonDiscovery"] !== false
      ),
      nextSeason: needsRecent
        ? null
        : cachedNextSeason,
    });
  }

  // Every API call, including season-specific continuation calls, consumes
  // the same confirmed quota and shares the existing reserve for odds pages.
  const dailyAvailable = account?.requests_remaining ?? null;
  const minuteAvailable = account?.requests_per_minute_remaining ?? null;
  const available = dailyAvailable == null && minuteAvailable == null
    ? 0
    : Math.min(dailyAvailable ?? MAX_TEAM_HISTORY_REQUESTS_PER_SCAN + MAX_ODDS_PAGES,
        minuteAvailable ?? MAX_TEAM_HISTORY_REQUESTS_PER_SCAN + MAX_ODDS_PAGES);
  const globalSubscriptionVerified = scanScope !== "global" || account?.subscription_active === true;
  const requestSlots = scanScope === "global"
    ? missing.length
    : missing.reduce((total, work) => {
        const cachedSeasons = work.lookup.season == null
          ? readCachedEuropeanTeamSeasons(work.lookup.teamId)
          : null;
        const needsDiscoveryRequest = work.needsSeasonDiscovery && cachedSeasons == null;
        const nextFallbackSeason = work.needsSeasonDiscovery
          ? cachedSeasons == null
            ? null
            : getEuropeanTeamHistoryFallbackStartSeason(cachedSeasons)
          : work.needsRecent && work.lookup.season != null
            ? work.lookup.season - 1
            : work.nextSeason;
        const fallbackRequests = nextFallbackSeason == null
          ? (needsDiscoveryRequest ? MAX_EUROPEAN_HISTORY_SEASON_FALLBACKS : 0)
          : Math.min(
              MAX_EUROPEAN_HISTORY_SEASON_FALLBACKS,
              Math.max(0, nextFallbackSeason - 2024 + 1),
            );
        return total + (work.needsRecent ? 1 : 0) +
          (needsDiscoveryRequest ? 1 : 0) + fallbackRequests;
      }, 0);
  const budget = scanScope === "global"
    ? globalSubscriptionVerified
      ? calculateGlobalTeamHistoryRequestBudget(dailyAvailable, minuteAvailable, missing.length, account?.plan ?? null)
      : 0
    : calculateTeamHistoryRequestBudget(available, requestSlots);
  const requestIntervalMs = getApiFootballRequestIntervalMs(account?.plan ?? null);
  if (missing.length > 0 && budget === 0 && !error) {
    error = scanScope === "global"
      ? getGlobalTeamHistoryBudgetBlockError(account)
      : {
        code: account?.subscription_active === false ? "PLAN_ACCESS" : account ? "RATE_LIMIT" : "PROVIDER_ERROR",
        message: "Nie potwierdzono limitu API-Football; nie wysłano zapytań historii.",
        http_status: null,
      };
  }

  const persistEuropeWork = (work: TeamHistoryWork, complete: boolean): void => {
    try {
      storage()?.setItem(TEAM_HISTORY_CACHE_PREFIX + work.lookup.cacheKey, JSON.stringify({
        cachedAt: Date.now(),
        rows: [...work.rows.values()],
        complete,
        needsRecent: work.needsRecent,
        needsSeasonDiscovery: work.needsSeasonDiscovery,
        nextSeason: work.nextSeason,
      }));
    } catch {
      // A blocked/full localStorage cannot stop the scan; this team will be retried.
    }
  };

  const parseHistoryResponse = (
    rawResponse: unknown[],
    lookup: TeamHistoryLookup,
    requestedSeason: number | null,
  ): Array<Record<string, unknown>> => {
    const accepted: Array<Record<string, unknown>> = [];
    for (const raw of rawResponse) {
      if (!asFixtureRecord(raw)) continue;
      const fixture: Record<string, unknown> = asFixtureRecord(raw["fixture"]) ? raw["fixture"] as Record<string, unknown> : {};
      const league: Record<string, unknown> = asFixtureRecord(raw["league"]) ? raw["league"] as Record<string, unknown> : {};
      const sides: Record<string, unknown> = asFixtureRecord(raw["teams"]) ? raw["teams"] as Record<string, unknown> : {};
      const homeTeam = asFixtureRecord(sides["home"]) ? sides["home"] as Record<string, unknown> : {};
      const awayTeam = asFixtureRecord(sides["away"]) ? sides["away"] as Record<string, unknown> : {};
      const home = String(homeTeam["name"] ?? "").trim();
      const away = String(awayTeam["name"] ?? "").trim();
      const goals: Record<string, unknown> = asFixtureRecord(raw["goals"]) ? raw["goals"] as Record<string, unknown> : {};
      const status = asFixtureRecord(fixture["status"]) ? String((fixture["status"] as Record<string, unknown>)["short"] ?? "") : "";
      const kickoff = new Date(String(fixture["date"] ?? ""));
      const country = String(league["country"] ?? "").trim();
      const competition = String(league["name"] ?? "").trim();
      const externalId = String(fixture["id"] ?? "").trim();
      const homeScore = Number(goals["home"]);
      const awayScore = Number(goals["away"]);
      const homeId = Number(homeTeam["id"]);
      const awayId = Number(awayTeam["id"]);
      const requestedTeamParticipates = homeId === lookup.teamId || awayId === lookup.teamId;
      const rowCountryKey = normalizeGlobalHistoryCountry(country);
      const sameCountry = rowCountryKey === lookup.countryKey;
      const providerSeason = Number(league["season"]);
      const sameRequestedSeason = requestedSeason == null ||
        !Number.isSafeInteger(providerSeason) || providerSeason === requestedSeason;
      const rawHistoryLeagueType = String(league["type"] ?? "").trim();
      const leagueType = scanScope === "global"
        ? rawHistoryLeagueType
          ? rawHistoryLeagueType.toLowerCase() === "cup" ? "Cup" : "League"
          : getGlobalCompetitionTypeFromName(competition)
        : rawHistoryLeagueType || lookup.leagueType || "League";
      const sameRequestedCompetition = scanScope !== "global" || !lookup.genericCountry ||
        (Number(league["id"]) === lookup.leagueId &&
          providerSeason === lookup.season &&
          competition.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() ===
            lookup.competition.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
      const eligibleCompetition = scanScope === "global"
        ? isEligibleApiFootballGlobalTargetCompetition(country, competition, leagueType)
        : isEuropeanFootballCountry(country) &&
          isEligibleApiFootballSeniorCompetition(country, competition, leagueType);
      const historyStartAt = scanScope === "global"
        ? Date.parse(GLOBAL_TEAM_HISTORY_START_AT)
        : Date.parse(EUROPEAN_TEAM_HISTORY_START_AT);
      if (!externalId || !home || !away || !country || !competition ||
          !requestedTeamParticipates || !sameCountry || !sameRequestedSeason || !sameRequestedCompetition ||
          !Number.isFinite(kickoff.getTime()) || kickoff.getTime() >= Date.now() ||
          kickoff.getTime() < historyStartAt ||
          (scanScope === "global" && !isEligibleGlobalTeamHistoryTimestamp(kickoff.getTime())) ||
          !["FT", "AET", "PEN"].includes(status) ||
          !Number.isInteger(homeScore) || homeScore < 0 ||
          !Number.isInteger(awayScore) || awayScore < 0 ||
          !eligibleCompetition || isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
          isWomensTeam(home + " " + away + " " + competition)) continue;

      accepted.push({
        external_id: externalId,
        team_id: String(lookup.teamId),
        competition,
        league_type: leagueType,
        country,
        home_team: home,
        away_team: away,
        kickoff_at: kickoff.toISOString(),
        home_score: homeScore,
        away_score: awayScore,
      });
    }
    return accepted;
  };

  let pendingTeams = 0;
  let stopAfterProviderError = false;
  let stopAfterTimeBudget = false;
  const historyBatchStartedAt = Date.now();
  const waitForHistoryRequestSlot = async (): Promise<boolean> => {
    if (scanScope === "europe" && !hasEuropeanHistoryEnrichmentTimeBudget(historyBatchStartedAt)) {
      stopAfterTimeBudget = true;
      return false;
    }
    if (requested > 0) await new Promise<void>((resolve) => setTimeout(resolve, requestIntervalMs));
    if (scanScope === "europe" && !hasEuropeanHistoryEnrichmentTimeBudget(historyBatchStartedAt)) {
      stopAfterTimeBudget = true;
      return false;
    }
    return true;
  };
  for (let index = 0; index < missing.length; index += 1) {
    const work = missing[index]!;
    if (stopAfterProviderError || stopAfterTimeBudget || requested >= budget) {
      if (scanScope === "europe" && work.rows.size >= 10) {
        teamsWithMinimumHistory++;
        for (const row of work.rows.values()) rows.set(String(row["external_id"]), row);
        persistEuropeWork(work, true);
      } else {
        pendingTeams += 1;
        if (scanScope === "europe") persistEuropeWork(work, false);
      }
      continue;
    }

    const lookup = work.lookup;
    let teamRequestStarted = false;
    const noteTeamRequest = (): void => {
      if (!teamRequestStarted) {
        teamsRequested += 1;
        teamRequestStarted = true;
      }
    };
    try {
      if (work.needsRecent && await waitForHistoryRequestSlot()) {
        noteTeamRequest();
        requested++;
        requestsUsed++;
        const recentPath = scanScope === "global"
          ? "/fixtures?team=" + encodeURIComponent(String(lookup.teamId)) +
            (lookup.genericCountry
              ? "&league=" + encodeURIComponent(String(lookup.leagueId)) +
                "&season=" + encodeURIComponent(String(lookup.season))
              : "") +
            "&last=" + GLOBAL_TEAM_HISTORY_MATCHES_PER_TEAM +
            "&timezone=" + encodeURIComponent("Europe/Brussels")
          : "/fixtures?team=" + encodeURIComponent(String(lookup.teamId)) +
            "&last=" + EUROPE_TEAM_HISTORY_MATCHES_PER_TEAM +
            "&timezone=" + encodeURIComponent("Europe/Brussels");
        const body = await requestProviderPayload(
          key,
          recentPath,
          scanScope === "europe" ? EUROPEAN_HISTORY_PROVIDER_REQUEST_TIMEOUT_MS : undefined,
        );
        const accepted = parseHistoryResponse(body.response as unknown[], lookup, null);
        received += (body.response as unknown[]).length;
        for (const row of accepted) work.rows.set(String(row["external_id"]), row);
        work.needsRecent = false;
        work.nextSeason = scanScope === "europe" && lookup.season != null
          ? lookup.season - 1
          : null;
      }

      if (scanScope === "europe" && !stopAfterTimeBudget && work.needsSeasonDiscovery && work.rows.size < 10) {
        const cachedSeasons = readCachedEuropeanTeamSeasons(lookup.teamId);
        if (cachedSeasons) {
          work.nextSeason = getEuropeanTeamHistoryFallbackStartSeason(cachedSeasons);
          work.needsSeasonDiscovery = false;
        } else if (requested < budget && await waitForHistoryRequestSlot()) {
          noteTeamRequest();
          requested++;
          requestsUsed++;
          const seasonsBody = await requestProviderPayload(
            key,
            "/teams/seasons?team=" + encodeURIComponent(String(lookup.teamId)),
            EUROPEAN_HISTORY_PROVIDER_REQUEST_TIMEOUT_MS,
          );
          const availableSeasons = Array.isArray(seasonsBody.response)
            ? seasonsBody.response.map(value => Number(value))
                .filter(season => Number.isSafeInteger(season) && season >= 2024 && season <= 2100)
            : [];
          cacheEuropeanTeamSeasons(lookup.teamId, availableSeasons);
          work.nextSeason = getEuropeanTeamHistoryFallbackStartSeason(availableSeasons);
          work.needsSeasonDiscovery = false;
        }
      }

      if (scanScope === "europe") {
        let fallbacks = 0;
        while (work.rows.size < 10 && work.nextSeason != null &&
            work.nextSeason >= 2024 &&
            fallbacks < MAX_EUROPEAN_HISTORY_SEASON_FALLBACKS &&
            requested < budget && !stopAfterTimeBudget) {
          const season = work.nextSeason;
          if (!(await waitForHistoryRequestSlot())) break;
          noteTeamRequest();
          requested++;
          requestsUsed++;
          const seasonPath = "/fixtures?team=" + encodeURIComponent(String(lookup.teamId)) +
            "&season=" + encodeURIComponent(String(season)) +
            "&from=2025-01-01" +
            "&timezone=" + encodeURIComponent("Europe/Brussels");
          const body = await requestProviderPayload(key, seasonPath, EUROPEAN_HISTORY_PROVIDER_REQUEST_TIMEOUT_MS);
          const accepted = parseHistoryResponse(body.response as unknown[], lookup, season);
          received += (body.response as unknown[]).length;
          for (const row of accepted) work.rows.set(String(row["external_id"]), row);
          work.nextSeason = season - 1;
          fallbacks++;
        }
      }

      const complete = scanScope === "global" ||
        work.rows.size >= 10 ||
        (!work.needsSeasonDiscovery && (
          work.nextSeason == null ||
          work.nextSeason < 2024
        ));
      if (work.rows.size >= 10) {
        teamsWithMinimumHistory++;
      } else if (complete) {
        teamsWithShortHistory++;
        if (shortHistorySamples.length < 50) {
          shortHistorySamples.push({
            team_id: String(lookup.teamId),
            team: lookup.teamName,
            country: lookup.country,
            competition: lookup.competition,
            matches: work.rows.size,
            next_season: work.nextSeason,
          });
        }
      }
      if (scanScope === "global") {
        for (const row of work.rows.values()) rows.set(String(row["external_id"]), row);
        try {
          storage()?.setItem(GLOBAL_TEAM_HISTORY_CACHE_PREFIX + lookup.cacheKey, JSON.stringify({
            cachedAt: Date.now(), rows: [...work.rows.values()],
          }));
        } catch {
          // A blocked/full localStorage cannot stop the scan; this team/competition will be retried.
        }
      } else {
        for (const row of work.rows.values()) rows.set(String(row["external_id"]), row);
        persistEuropeWork(work, complete);
        if (!complete) pendingTeams += 1;
      }
    } catch (caught) {
      error = providerError(caught);
      stopAfterProviderError = true;
      if (scanScope === "europe" && !work.needsRecent) persistEuropeWork(work, false);
      pendingTeams += 1;
    }
  }

  return {
    rows: [...rows.values()],
    stats: {
      teams_total: lookups.size,
      teams_requested: teamsRequested,
      requests_made: requested,
      teams_pending: pendingTeams,
      fixtures_received: received,
      cached_teams: cached,
      teams_with_minimum_history: teamsWithMinimumHistory,
      teams_with_short_history: teamsWithShortHistory,
      short_history_samples: shortHistorySamples,
      history_ready: pendingTeams === 0 && !error && teamsWithShortHistory === 0 && teamsWithMinimumHistory === lookups.size,
      complete: pendingTeams === 0 && !error,
      request_budget: budget,
      request_interval_ms: requestIntervalMs,
      account_plan: account?.plan ?? null,
      daily_quota_limit: account?.requests_limit_day ?? null,
      daily_quota_remaining: dailyAvailable,
      minute_quota_remaining: minuteAvailable,
      ...(error ? { error } : {}),
    },
    requestsUsed,
  };
}
/**
 * Keep a small, independent API-Football forecast shadow for fixtures with
 * fresh bookmaker data. The provider recommends one non-live prediction call
 * per fixture per day; local cache and a strict quota reserve enforce that.
 */
export function calculateApiFootballPredictionRequestBudget(
  dailyRemaining: number | null,
  perMinuteRemaining: number | null,
  requestsUsedSinceStatus: number,
  missingFixtures: number,
): number {
  const daily = dailyRemaining == null || !Number.isFinite(dailyRemaining)
    ? 0 : Math.max(0, Math.floor(dailyRemaining));
  const perMinute = perMinuteRemaining == null || !Number.isFinite(perMinuteRemaining)
    ? 0 : Math.max(0, Math.floor(perMinuteRemaining));
  const used = Number.isFinite(requestsUsedSinceStatus)
    ? Math.max(0, Math.floor(requestsUsedSinceStatus)) : 0;
  const missing = Number.isFinite(missingFixtures)
    ? Math.max(0, Math.floor(missingFixtures)) : 0;
  if (daily === 0 || perMinute === 0 || missing === 0) return 0;
  // Odds are fetched first. Keep five daily calls and one per-minute call
  // untouched for provider retries/other account operations.
  return Math.min(
    MAX_API_FOOTBALL_PREDICTIONS_PER_SCAN,
    missing,
    Math.max(0, daily - used - 5),
    Math.max(0, perMinute - used - 1),
  );
}

function parseProviderPercent(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(String(value).replace("%", "").trim());
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100
    ? Math.round(parsed * 10) / 10
    : null;
}

function readCachedFixturePrediction(fixtureId: number): ApiFootballPredictionSnapshot | null {
  const raw = readStorageItem(API_FOOTBALL_PREDICTION_CACHE_PREFIX + fixtureId);
  if (!raw) return null;
  try {
    const cached = JSON.parse(raw) as { cachedAt?: unknown; snapshot?: unknown };
    if (typeof cached.cachedAt !== "number" || !Number.isFinite(cached.cachedAt) ||
        Date.now() < cached.cachedAt || Date.now() - cached.cachedAt >= API_FOOTBALL_PREDICTION_CACHE_TTL_MS ||
        !asFixtureRecord(cached.snapshot)) return null;
    const value = cached.snapshot;
    if (Number(value["fixture_id"]) !== fixtureId ||
        !["available", "no_data"].includes(String(value["status"]))) return null;
    return value as unknown as ApiFootballPredictionSnapshot;
  } catch {
    return null;
  }
}

async function fetchApiFootballFixturePredictions(
  key: string,
  fixtures: Array<Record<string, unknown>>,
  account: ApiFootballAccountStatus | null,
  requestsUsedSinceStatus: number,
): Promise<{ snapshots: ApiFootballPredictionSnapshot[]; stats: ApiFootballPredictionStats }> {
  // The provider prediction endpoint is independent of bookmaker odds. Fetch
  // predictions for eligible upcoming fixtures even when no bookmaker price
  // is returned; the prediction model must not be hidden behind odds coverage.
  const upcoming = fixtures.flatMap((item) => {
    const fixture = asFixtureRecord(item["fixture"]) ? item["fixture"] : {};
    const id = Number(fixture["id"]);
    const kickoff = Date.parse(String(fixture["date"] ?? ""));
    const status = asFixtureRecord(fixture["status"]) ? String(fixture["status"]["short"] ?? "") : "";
    if (!Number.isSafeInteger(id) || id <= 0 ||
        !Number.isFinite(kickoff) || kickoff <= Date.now() ||
        !["NS", "TBD"].includes(status)) return [];
    return [{ id, kickoff }];
  }).sort((a, b) => a.kickoff - b.kickoff);

  const requestIntervalMs = getApiFootballRequestIntervalMs(account?.plan ?? null);
  const snapshots = new Map<number, ApiFootballPredictionSnapshot>();
  let cacheHits = 0;
  for (const item of upcoming) {
    const cached = readCachedFixturePrediction(item.id);
    if (!cached) continue;
    snapshots.set(item.id, cached);
    cacheHits++;
  }

  const missing = upcoming.filter((item) => !snapshots.has(item.id));
  const budget = account
    ? calculateApiFootballPredictionRequestBudget(
        account.requests_remaining,
        account.requests_per_minute_remaining,
        requestsUsedSinceStatus,
        missing.length,
      )
    : 0;
  let requestsMade = 0;
  let error: BrowserOddsError | undefined;

  for (const item of missing.slice(0, budget)) {
    if (requestsMade > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, requestIntervalMs));
    }
    requestsMade++;
    try {
      const body = await requestProviderPayload(key, "/predictions?fixture=" + encodeURIComponent(String(item.id)));
      const response = (body.response as unknown[]).filter(asFixtureRecord);
      const record = response[0] ?? {};
      const prediction = asFixtureRecord(record["predictions"]) ? record["predictions"] : {};
      const winner = asFixtureRecord(prediction["winner"]) ? prediction["winner"] : {};
      const goals = asFixtureRecord(prediction["goals"]) ? prediction["goals"] : {};
      const percent = asFixtureRecord(prediction["percent"]) ? prediction["percent"] : {};
      const homePercent = parseProviderPercent(percent["home"]);
      const drawPercent = parseProviderPercent(percent["draw"]);
      const awayPercent = parseProviderPercent(percent["away"]);
      const snapshot: ApiFootballPredictionSnapshot = {
        fixture_id: item.id,
        status: homePercent != null || drawPercent != null || awayPercent != null ? "available" : "no_data",
        captured_at: new Date().toISOString(),
        winner_id: Number.isSafeInteger(Number(winner["id"])) ? Number(winner["id"]) : null,
        winner_name: typeof winner["name"] === "string" ? winner["name"].slice(0, 100) : null,
        winner_comment: typeof winner["comment"] === "string" ? winner["comment"].slice(0, 160) : null,
        home_percent: homePercent,
        draw_percent: drawPercent,
        away_percent: awayPercent,
        win_or_draw: typeof prediction["win_or_draw"] === "boolean" ? prediction["win_or_draw"] : null,
        under_over: typeof prediction["under_over"] === "string" ? prediction["under_over"].slice(0, 20) : null,
        home_goals: typeof goals["home"] === "string" ? goals["home"].slice(0, 20) : null,
        away_goals: typeof goals["away"] === "string" ? goals["away"].slice(0, 20) : null,
        advice: typeof prediction["advice"] === "string" ? prediction["advice"].slice(0, 240) : null,
      };
      snapshots.set(item.id, snapshot);
      try {
        storage()?.setItem(API_FOOTBALL_PREDICTION_CACHE_PREFIX + item.id,
          JSON.stringify({ cachedAt: Date.now(), snapshot }));
      } catch {
        // Cache is best effort; server-side capture still uses this response.
      }
    } catch (caught) {
      error = providerError(caught);
      break;
    }
  }

  const rows = [...snapshots.values()];
  const forecastAvailable = rows.filter((row) => row.status === "available").length;
  const noData = rows.filter((row) => row.status === "no_data").length;
  const pending = Math.max(0, upcoming.length - rows.length);
  return {
    snapshots: rows,
    stats: {
      upcoming_fixtures_considered: upcoming.length,
      forecasts_available: forecastAvailable,
      no_data: noData,
      requests_made: requestsMade,
      cache_hits: cacheHits,
      fixtures_pending: pending,
      complete: pending === 0 && !error,
      ...(error ? { error } : {}),
    },
  };
}

function collectOddsCoverage(fixtures: Array<Record<string, unknown>>): ApiFootballOddsCoverage {
  const unique = new Map<string, ApiFootballOddsCoverage["leagues"][number]>();
  for (const item of fixtures) {
    const league = asFixtureRecord(item["league"]) ? item["league"] : {};
    const id = String(league["id"] ?? "");
    if (!id) continue;
    const value = league["odds_coverage"];
    const oddsAvailable = typeof value === "boolean" ? value : null;
    const seasonValue = Number(league["season"]);
    unique.set(id, {
      league_id: id,
      name: String(league["name"] ?? ""),
      country: String(league["country"] ?? ""),
      season: Number.isInteger(seasonValue) ? seasonValue : null,
      odds_available: oddsAvailable,
    });
  }
  const leagues = [...unique.values()];
  return {
    covered: leagues.filter((league) => league.odds_available === true).length,
    not_covered: leagues.filter((league) => league.odds_available === false).length,
    unknown: leagues.filter((league) => league.odds_available === null).length,
    leagues,
  };
}

function compactOddsFixture(item: Record<string, unknown>, onlyBookmakerId?: number): Record<string, unknown> {
  const fixture = item["fixture"] as Record<string, unknown> | undefined;
  const teams = item["teams"] as Record<string, unknown> | undefined;
  const home = teams?.["home"] as Record<string, unknown> | undefined;
  const away = teams?.["away"] as Record<string, unknown> | undefined;
  const bookmakers = Array.isArray(item["bookmakers"]) ? item["bookmakers"] as unknown[] : [];
  const selectedBookmakers = bookmakers.filter((value) => {
    if (!asFixtureRecord(value)) return false;
    return onlyBookmakerId == null || Number(value["id"]) === onlyBookmakerId;
  });
  return {
    fixture: {
      id: fixture?.["id"] ?? null,
      date: fixture?.["date"] ?? null,
    },
    teams: {
      home: { name: home?.["name"] ?? "" },
      away: { name: away?.["name"] ?? "" },
    },
    update: item["update"] ?? null,
    bookmakers: selectedBookmakers.filter(asFixtureRecord).map((book) => ({
      id: book["id"] ?? null,
      name: book["name"] ?? "",
      bets: (Array.isArray(book["bets"]) ? book["bets"] as unknown[] : [])
        .filter(asFixtureRecord).map((bet) => ({
          id: bet["id"] ?? null,
          name: bet["name"] ?? "",
          values: (Array.isArray(bet["values"]) ? bet["values"] as unknown[] : [])
            .filter(asFixtureRecord).map((value) => ({
              value: value["value"] ?? "",
              odd: value["odd"] ?? null,
            })),
        })),
    })),
  };
}

function getFixtureOddsProbeCandidates(
  fixtures: Array<Record<string, unknown>>,
  existingOdds: Array<Record<string, unknown>>,
  nowMs = Date.now(),
  scanScope: ApiFootballScanScope = "europe",
): Array<{ id: number; date: string }> {
  // Consider only the newest provider update for each fixture. Some pages can
  // split equal-timestamp bookmaker groups, so combine market presence only
  // within that exact update snapshot.
  const existingByFixture = new Map<string, {
    updateMs: number | null;
    hasBookmakers: boolean;
    hasSupportedMarketQuote: boolean;
  }>();
  for (const item of existingOdds) {
    const fixture = asFixtureRecord(item["fixture"]) ? item["fixture"] : {};
    const id = String(fixture["id"] ?? "");
    if (!id) continue;
    const parsedUpdate = Date.parse(String(item["update"] ?? ""));
    const incomingUpdate = Number.isFinite(parsedUpdate) ? parsedUpdate : null;
    const bookmakers = Array.isArray(item["bookmakers"]) ? item["bookmakers"] as unknown[] : [];
    const incomingHasBookmakers = bookmakers.length > 0;
    const incomingHasSupportedQuote = hasSupportedApiFootballMarketQuote(item);
    const current = existingByFixture.get(id);
    if (!current || (incomingUpdate != null &&
        (current.updateMs == null || incomingUpdate > current.updateMs))) {
      existingByFixture.set(id, {
        updateMs: incomingUpdate,
        hasBookmakers: incomingHasBookmakers,
        hasSupportedMarketQuote: incomingHasSupportedQuote,
      });
    } else if (incomingUpdate === current.updateMs) {
      current.hasBookmakers ||= incomingHasBookmakers;
      current.hasSupportedMarketQuote ||= incomingHasSupportedQuote;
    }
  }

  return fixtures.flatMap((item) => {
    const fixture = asFixtureRecord(item["fixture"]) ? item["fixture"] : {};
    const league = asFixtureRecord(item["league"]) ? item["league"] : {};
    const id = Number(fixture["id"]);
    const kickoff = Date.parse(String(fixture["date"] ?? ""));
    const status = asFixtureRecord(fixture["status"]) ? String(fixture["status"]["short"] ?? "") : "";
    if (!Number.isSafeInteger(id) || id <= 0 ||
        league["odds_coverage"] === false ||
        !Number.isFinite(kickoff) || kickoff <= nowMs ||
        !["NS", "TBD"].includes(status)) return [];
    const existing = existingByFixture.get(String(id));
    const update = existing?.updateMs ?? null;
    const hasUsableOdds = scanScope !== "global"
      ? existing?.hasSupportedMarketQuote === true
      : existing?.hasBookmakers === true;
    const fresh = hasUsableOdds && update != null &&
      update <= nowMs && nowMs - update <= (
        scanScope === "global"
          ? MAX_FRESH_GLOBAL_BOOKMAKER_ODDS_AGE_MS
          : MAX_FRESH_EUROPE_BOOKMAKER_ODDS_AGE_MS
      );
    if (fresh) return [];
    return [{ id, date: String(fixture["date"] ?? "") }];
  });
}

function mergeOddsPayloadsByFixture(
  payloads: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byFixture = new Map<string, Record<string, unknown>>();
  for (const item of payloads) {
    const fixture = asFixtureRecord(item["fixture"]) ? item["fixture"] : {};
    const id = String(fixture["id"] ?? "");
    if (!id) {
      byFixture.set("unkeyed:" + byFixture.size, item);
      continue;
    }
    const current = byFixture.get(id);
    if (!current) {
      byFixture.set(id, item);
      continue;
    }
    const currentUpdate = Date.parse(String(current["update"] ?? ""));
    const incomingUpdate = Date.parse(String(item["update"] ?? ""));
    const currentHasTimestamp = Number.isFinite(currentUpdate);
    const incomingHasTimestamp = Number.isFinite(incomingUpdate);

    // Never combine bookmaker groups from different update snapshots: that
    // would incorrectly stamp an older bookmaker price with a newer update.
    if (incomingHasTimestamp && (!currentHasTimestamp || incomingUpdate > currentUpdate)) {
      byFixture.set(id, item);
      continue;
    }
    if (currentHasTimestamp && (!incomingHasTimestamp || currentUpdate > incomingUpdate)) {
      continue;
    }

    // Only same-timestamp (or both untimestamped) duplicate records can be
    // combined without changing the freshness meaning of any quote.
    const currentBooks = Array.isArray(current["bookmakers"]) ? current["bookmakers"] as Array<Record<string, unknown>> : [];
    const incomingBooks = Array.isArray(item["bookmakers"]) ? item["bookmakers"] as Array<Record<string, unknown>> : [];
    const books = new Map<string, Record<string, unknown>>();
    for (const book of currentBooks) books.set(String(book["id"] ?? book["name"] ?? ""), book);
    for (const book of incomingBooks) {
      const key = String(book["id"] ?? book["name"] ?? "");
      if (!books.has(key)) books.set(key, book);
    }
    byFixture.set(id, {
      ...current,
      bookmakers: [...books.values()],
    });
  }
  return [...byFixture.values()];
}

async function fetchFixtureOddsProbes(
  key: string,
  date: string,
  fixtures: Array<Record<string, unknown>>,
  existingOdds: Array<Record<string, unknown>>,
  account: ApiFootballAccountStatus,
  remainingRequests: number,
  requestsAlreadyMade: number,
  maxProbes = MAX_FIXTURE_ODDS_PROBES_PER_SCAN,
  requestIntervalMs = getApiFootballRequestIntervalMs(account.plan),
  scanScope: ApiFootballScanScope = "europe",
): Promise<{
  odds: Array<Record<string, unknown>>;
  requestsMade: number;
  stats: ApiFootballFixtureOddsProbeStats;
}> {
  const nowMs = Date.now();
  const candidates = getFixtureOddsProbeCandidates(fixtures, existingOdds, nowMs, scanScope);
  const stats: ApiFootballFixtureOddsProbeStats = {
    candidates: candidates.length, attempted: 0, returned: 0, empty: 0,
    bookmaker_rows: 0, pages_fetched: 0, pages_total: 0,
    skipped_cooldown: 0, skipped_quota: 0, deferred_for_pagination: 0,
  };
  const odds: Array<Record<string, unknown>> = [];
  const eligible: typeof candidates = [];
  for (const candidate of candidates) {
    if (hasRecentFixtureOddsProbe(candidate.date.slice(0, 10), candidate.id, nowMs)) stats.skipped_cooldown++;
    else eligible.push(candidate);
  }

  const dailyRemaining = account.requests_remaining;
  const perMinuteRemaining = account.requests_per_minute_remaining ??
    (["pro", "ultra", "mega"].some(plan => String(account.plan ?? "").trim().toLowerCase().startsWith(plan))
      ? MAX_GLOBAL_TEAM_HISTORY_REQUESTS_PER_SCAN
      : 8);
  const dailyBudget = dailyRemaining == null
    ? 0
    : Math.max(0, dailyRemaining - requestsAlreadyMade - 5);
  const minuteBudget = Math.max(0, perMinuteRemaining - requestsAlreadyMade - 1);
  const probeBudget = Math.min(
    maxProbes,
    Math.max(0, remainingRequests - 1),
    dailyBudget,
    minuteBudget,
  );
  stats.skipped_quota = Math.max(0, eligible.length - probeBudget);
  let requestsMade = 0;

  for (const candidate of eligible.slice(0, probeBudget)) {
    markFixtureOddsProbeAttempt(candidate.date.slice(0, 10), candidate.id);
    stats.attempted++;
    let fixtureFound = false;
    let page = 1;
    let pagesForFixture = 1;
    let pageCountRecorded = false;
    while (page <= pagesForFixture && requestsMade < probeBudget && remainingRequests > 1) {
      if (requestsAlreadyMade + requestsMade > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, requestIntervalMs));
      }
      requestsMade++;
      stats.pages_fetched++;
      const path = "/odds?fixture=" + candidate.id +
        "&timezone=" + encodeURIComponent("Europe/Brussels") +
        "&page=" + page;
      try {
        const body = await requestProviderPayload(key, path);
        remainingRequests--;
        const records = (body.response as unknown[]).filter(asFixtureRecord);
        const matching = records.filter((record) => {
          const fixture = asFixtureRecord(record["fixture"]) ? record["fixture"] : {};
          return Number(fixture["id"]) === candidate.id;
        });
        if (matching.length > 0) fixtureFound = true;
        const compact = matching.map((record) => compactOddsFixture(record))
          .filter((record) => Array.isArray(record["bookmakers"]) && (record["bookmakers"] as unknown[]).length > 0);
        stats.bookmaker_rows += compact.length;
        odds.push(...compact);
        const total = Number(body.paging?.total ?? page);
        pagesForFixture = Number.isFinite(total) ? Math.max(page, Math.floor(total)) : page;
        if (!pageCountRecorded) {
          stats.pages_total += pagesForFixture;
          pageCountRecorded = true;
        }
        page++;
      } catch (error) {
        stats.error = providerError(error);
        stats.skipped_quota = Math.max(stats.skipped_quota, eligible.length - stats.attempted);
        return { odds, requestsMade, stats };
      }
    }
    if (fixtureFound) stats.returned++;
    else stats.empty++;
    if (page <= pagesForFixture) {
      stats.deferred_for_pagination += 1;
      stats.skipped_quota = Math.max(stats.skipped_quota, eligible.length - stats.attempted);
      break;
    }
  }
  return { odds, requestsMade, stats };
}

export function buildApiFootballFixtureWindowRequestPath(
  date: string,
  scanScope: ApiFootballScanScope,
): string {
  if (scanScope === "global") {
    // Match the exact same Brussels calendar day as EUROPA; only geography differs.
    return "/fixtures?date=" + encodeURIComponent(date) +
      "&timezone=" + encodeURIComponent("Europe/Brussels");
  }
  return "/fixtures?date=" + encodeURIComponent(date) +
    "&timezone=" + encodeURIComponent("Europe/Brussels");
}

async function fetchDayFixtures(key: string, date: string, scanScope: ApiFootballScanScope = "europe"): Promise<{
  fixtures: Array<Record<string, unknown>>;
  total: number;
  filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics>;
  catalogError?: BrowserOddsError;
}> {
  const body = await requestProviderPayload(
    key,
    buildApiFootballFixtureWindowRequestPath(date, scanScope),
  );
  const all = (body.response as unknown[]).filter(asFixtureRecord);
  if (all.length > MAX_FIXTURES) throw new Error("FIXTURE_RESPONSE_LIMIT");
  if (all.length === 0) {
    const emptyCatalogs = new Map<string, ApiFootballLeagueMetadata>();
    return {
      fixtures: [],
      total: 0,
      filterDiagnostics: collectFixtureFilterDiagnostics([], emptyCatalogs, [], 0, []),
    };
  }

  const fallbackYear = Number(date.slice(0, 4));
  const seasons = [...new Set(all.map((item) => fixtureSeason(item, fallbackYear)))].sort((a, b) => a - b);
  const catalogs = new Map<string, ApiFootballLeagueMetadata>();
  const cacheHits = { value: 0 };
  const catalogPagesFetched = { value: 0 };
  const catalogPagesTotal = { value: 0 };
  const staleSeasons: number[] = [];
  let catalogFailure: BrowserOddsError | undefined;
  // Do not discard the entire European fixture slate because one season's
  // league catalogue is unavailable. Keep scanning the remaining seasons;
  // fixtures from the failed season are explicitly counted as missing_catalog.
  // fetchLeagueCatalog already uses a bounded stale-cache fallback when possible.
  for (const season of seasons) {
    try {
      const loaded = await fetchLeagueCatalog(key, season);
      if (loaded.cacheHit) cacheHits.value += 1;
      catalogPagesFetched.value += loaded.pagesFetched;
      catalogPagesTotal.value += loaded.pagesTotal;
      if (loaded.stale) staleSeasons.push(season);
      for (const [id, metadata] of loaded.entries) catalogs.set(id, metadata);
    } catch (error) {
      catalogFailure ??= providerError(error);
      // Continue with other seasons. The filter diagnostics below will expose
      // fixtures from this season as missing_league_catalog, with league IDs.
    }
  }

  const eligible = all.filter((item) => fixtureFilterReason(item, catalogs, scanScope) === "eligible");
  const fixtures = eligible.map((item) => {
    const rawLeague = item["league"] as Record<string, unknown>;
    const metadata = leagueMetadataForFixture(item, catalogs)!;
    return {
      ...item,
      league: {
        ...rawLeague,
        id: Number(rawLeague["id"]),
        name: metadata.name,
        country: metadata.country,
        type: metadata.type,
        odds_coverage: metadata.odds_coverage,
      },
    };
  });
  const filterDiagnostics = collectFixtureFilterDiagnostics(all, catalogs, seasons, cacheHits.value, staleSeasons, catalogPagesFetched.value, catalogPagesTotal.value, scanScope);
  return {
    fixtures,
    total: all.length,
    filterDiagnostics,
    // Preserve the actionable provider error when no season catalogue loaded.
    // If at least one season succeeded, continue with its partial fixture coverage.
    ...(catalogs.size === 0 && catalogFailure ? { catalogError: catalogFailure } : {}),
  };
}

/**
 * Fetches today's European senior fixtures and pre-match odds. Shared D1 is
 * the default source for past results; includeBrowserHistory opts into a
 * quota-consuming per-team API fallback. API keys stay only in this browser.
 */
export async function prepareBrowserApiFootballScanInput(
  date = brusselsDateKey(),
  key = readBrowserApiFootballKey(),
  includeBrowserHistory = false,
  scanScope: ApiFootballScanScope = "europe",
): Promise<BrowserOddsInput> {
  if (!key) throw new Error("Zapisz swój klucz API-Football w polu na stronie Mecze.");

  let fixtureData: { fixtures: Array<Record<string, unknown>>; total: number; filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics>; catalogError?: BrowserOddsError };
  try {
    fixtureData = await fetchDayFixtures(key, date, scanScope);
  } catch (error) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: scanScope,
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: { reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0, stale_catalog_seasons: [], catalog_pages_fetched: 0, catalog_pages_total: 0 },
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_fixture_error: providerError(error),
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: false,
    };
  }

  if (fixtureData.catalogError) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: scanScope,
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_fixture_error: fixtureData.catalogError,
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: false,
    };
  }

  if (fixtureData.fixtures.length === 0) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: scanScope,
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: true,
    };
  }

  if (scanScope === "global") {
    // GLOBAL uses the same quota-checked all-bookmaker odds feed as EUROPA,
    // but reads/writes its own durable pagination cursor. Reserve odds quota
    // first so optional per-team history cannot starve the coupon-price scan.
    let account: ApiFootballAccountStatus | null = null;
    let accountError: BrowserOddsError | undefined;
    try {
      const resumeOddsPages = readApiFootballOddsCursor("global")?.date === date;
      account = (await fetchApiFootballAccountStatus(key, resumeOddsPages || includeBrowserHistory)).value;
    } catch (error) {
      accountError = providerError(error);
    }

    const bookmakerCatalog = await fetchBookmakerCatalog(key, false);
    const odds = await fetchAllBookmakerOdds(key, date, account, fixtureData.fixtures, "global");
    let history: Awaited<ReturnType<typeof fetchRecentTeamHistory>> | null = null;
    if (includeBrowserHistory) {
      const historyTargets = fixtureData.fixtures.filter((fixture) => isGlobalHistoryTargetFixture(fixture));
      const historyAccount = account ? {
        ...account,
        requests_remaining: account.requests_remaining == null
          ? null : Math.max(0, account.requests_remaining - odds.requestsMade),
        requests_per_minute_remaining: account.requests_per_minute_remaining == null
          ? null : Math.max(0, account.requests_per_minute_remaining - odds.requestsMade),
      } : null;
      if (historyAccount && historyTargets.length > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, getApiFootballRequestIntervalMs(historyAccount.plan)));
      }
      history = await fetchRecentTeamHistory(key, historyTargets, historyAccount, "global");
      if (accountError) {
        history.stats.complete = false;
        history.stats.error = accountError;
      }
    }

    // Global forecasts remain analytical observations. The independent coupon
    // writer (and the G3/G4/G6 activation gates) decides whether any prediction
    // can become a GLOBAL betting selection; never request /predictions here.
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: "global",
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: odds.odds,
      api_football_odds_fixture_probes: odds.fixtureProbes,
      ...(history ? { api_football_history: history.rows, api_football_history_stats: history.stats } : {}),
      api_football_bookmakers_catalog: bookmakerCatalog.entries,
      api_football_bookmakers_catalog_total: bookmakerCatalog.total,
      api_football_bookmakers_catalog_status: bookmakerCatalog.status,
      ...(bookmakerCatalog.error ? { api_football_bookmakers_catalog_error: bookmakerCatalog.error } : {}),
      api_football_bookmaker_queries: odds.queries,
      api_football_odds_coverage: collectOddsCoverage(fixtureData.fixtures),
      api_football_account: account,
      ...(accountError ? { api_football_account_error: accountError } : {}),
      api_football_odds_pages_fetched: odds.pagesFetched,
      api_football_odds_pages_total: odds.pagesTotal,
      api_football_odds_complete: odds.complete,
      ...(odds.error ? { api_football_error: odds.error } : {}),
    };
  }

  try {
    let account: ApiFootballAccountStatus | null = null;
    let accountError: BrowserOddsError | undefined;
    try {
      const resumeOddsPages = readApiFootballOddsCursor("europe")?.date === date;
      account = (await fetchApiFootballAccountStatus(key, resumeOddsPages)).value;
    } catch (error) {
      accountError = providerError(error);
    }

    // The odds response already contains each bookmaker's display name and ID.
    // Reuse a cached catalogue only as a name fallback; do not spend a scarce
    // provider request refreshing a catalogue that is not needed to fetch odds.
    const bookmakerCatalog = await fetchBookmakerCatalog(key, false);
    // Historical form comes from the persistent shared D1 archive by default.
    // Browser lookups are optional and only enrich future scheduled/TBD fixtures; live and finished same-day events are excluded.
    const historyTargets = filterUpcomingEuropeanHistoryFixtures(fixtureData.fixtures);
    const history = includeBrowserHistory
      ? await fetchRecentTeamHistory(key, historyTargets, account ?? { plan: null, subscription_active: null, requests_current: null, requests_limit_day: null, requests_remaining: null, requests_per_minute_remaining: null })
      : null;
    const historyRequestsUsed = history?.requestsUsed ?? 0;
    const oddsAccount = account ? { ...account, requests_remaining: account.requests_remaining == null ? null : Math.max(0, account.requests_remaining - historyRequestsUsed), requests_per_minute_remaining: account.requests_per_minute_remaining == null ? null : Math.max(0, account.requests_per_minute_remaining - historyRequestsUsed) } : null;
    const odds = await fetchAllBookmakerOdds(key, date, oddsAccount, fixtureData.fixtures, "europe");
    const predictionRequestsUsed = historyRequestsUsed + odds.requestsMade;
    const providerPredictions = await fetchApiFootballFixturePredictions(
      key, fixtureData.fixtures, account,
      predictionRequestsUsed,
    );

    const oddsCoverage = collectOddsCoverage(fixtureData.fixtures);
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: scanScope,
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: odds.odds,
      api_football_odds_fixture_probes: odds.fixtureProbes,
      api_football_predictions: providerPredictions.snapshots,
      api_football_prediction_stats: providerPredictions.stats,
      ...(history ? { api_football_history: history.rows, api_football_history_stats: history.stats } : {}),
      api_football_bookmakers_catalog: bookmakerCatalog.entries,
      api_football_bookmakers_catalog_total: bookmakerCatalog.total,
      api_football_bookmakers_catalog_status: bookmakerCatalog.status,
      ...(bookmakerCatalog.error ? { api_football_bookmakers_catalog_error: bookmakerCatalog.error } : {}),
      api_football_bookmaker_queries: odds.queries,
      api_football_odds_coverage: oddsCoverage,
      api_football_account: account,
      ...(accountError ? { api_football_account_error: accountError } : {}),
      api_football_odds_pages_fetched: odds.pagesFetched,
      api_football_odds_pages_total: odds.pagesTotal,
      api_football_odds_complete: odds.complete,
      ...(odds.error ? { api_football_error: odds.error } : {}),
    };
  } catch (error) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_scan_scope: scanScope,
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: [],
      api_football_bookmakers_catalog: [],
      api_football_bookmakers_catalog_total: 0,
      api_football_bookmakers_catalog_status: "not_checked",
      api_football_error: providerError(error),
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: false,
    };
  }
}
