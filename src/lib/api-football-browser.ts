import { isEligibleApiFootballDomesticSeniorLeague } from "../../supabase/functions/_shared/domestic-league-scope";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

const STORAGE_KEY = "moneyball.apiFootball.browserKey.v1";
const API_BASE = "https://v3.football.api-sports.io";
const MAX_ODDS_PAGES = 100;
const MAX_FIXTURES = 5000;
const LEAGUE_CATALOG_CACHE_PREFIX = "moneyball.apiFootball.leagueCatalog.v1.";
const LEAGUE_CATALOG_TTL_MS = 12 * 60 * 60 * 1000;
const LEAGUE_CATALOG_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SEASON_CATALOGS_PER_SCAN = 4;
const BOOKMAKER_CATALOG_CACHE_KEY = "moneyball.apiFootball.bookmakers.v1";
const BOOKMAKER_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const BOOKMAKER_CATALOG_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const API_FOOTBALL_ACCOUNT_CACHE_KEY = "moneyball.apiFootball.accountStatus.v1";
const API_FOOTBALL_ACCOUNT_TTL_MS = 5 * 60 * 1000;
const TARGET_BOOKMAKERS = ["bwin", "unibet", "ladbrokes", "circus", "betfirst"];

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

export interface BrowserOddsInput {
  api_football_source: "browser";
  api_football_date: string;
  api_football_fixture_source: "api-football";
  api_football_fixtures: Array<Record<string, unknown>>;
  api_football_fixtures_total: number;
  api_football_fixtures_eligible: number;
  api_football_filter_diagnostics: { reasons: Record<string, number>; samples: Array<{ country: string; competition: string; type: string; home: string; away: string; league_id: string; season: number | null; reason: string }>; catalog_seasons: number[]; catalog_cache_hits: number; stale_catalog_seasons: number[] };
  api_football_odds: Array<Record<string, unknown>>;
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

export function readBrowserApiFootballKey(): string {
  return storage()?.getItem(STORAGE_KEY)?.trim() ?? "";
}

export function saveBrowserApiFootballKey(value: string): void {
  const key = value.trim();
  if (key.length < 20 || key.length > 256) {
    throw new Error("Klucz API-Football ma nieprawidłową długość.");
  }
  const target = storage();
  if (!target) throw new Error("Pamięć tej przeglądarki jest niedostępna.");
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
  if (error instanceof Error && ["INVALID_API_RESPONSE", "EMPTY_LEAGUE_CATALOG", "INVALID_LEAGUE_CATALOG", "FIXTURE_RESPONSE_LIMIT", "TOO_MANY_FIXTURE_SEASONS"].includes(error.message)) {
    return { code: "INVALID_RESPONSE", message: "API-Football zwróciło nieprawidłową odpowiedź.", http_status: null };
  }
  return {
    code: "NETWORK_ERROR",
    message: "Przeglądarka nie połączyła się z API-Football. Sprawdź internet; klucz nie został wysłany do MONEYBALL.",
    http_status: null,
  };
}

async function requestProviderPayload(key: string, path: string): Promise<ProviderPayload> {
  const response = await fetch(API_BASE + path, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: { "x-apisports-key": key },
    signal: AbortSignal.timeout(25_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object") throw new Error("INVALID_API_RESPONSE");
  const body = payload as ProviderPayload;
  if (!response.ok || hasProviderErrors(body.errors)) {
    const failure = new Error("API_FOOTBALL_PROVIDER_ERROR");
    Object.assign(failure, { diagnostic: classifyProviderError(response.status, body.errors) });
    throw failure;
  }
  if (!Array.isArray(body.response)) throw new Error("INVALID_API_RESPONSE");
  return body;
}

type FixtureFilterReason =
  | "eligible"
  | "missing_metadata"
  | "missing_league_catalog"
  | "invalid_league_catalog"
  | "non_europe_country"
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
  entries: Record<string, ApiFootballLeagueMetadata>;
}

interface LeagueCatalogLoad {
  entries: Map<string, ApiFootballLeagueMetadata>;
  cacheHit: boolean;
  stale: boolean;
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
  const raw = storage()?.getItem(LEAGUE_CATALOG_CACHE_PREFIX + season);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as CachedLeagueCatalog;
    if (!value || typeof value.cachedAt !== "number" || !value.entries || typeof value.entries !== "object") return null;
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
    return { cachedAt: value.cachedAt, entries };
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
    return { entries: new Map(Object.entries(cached.entries)), cacheHit: true, stale: false };
  }

  try {
    // The /fixtures payload does not provide authoritative league type metadata.
    // /leagues is the source of truth for league.id -> type/country/name.
    const body = await requestProviderPayload(key, "/leagues?season=" + encodeURIComponent(String(season)));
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
      entries: Object.fromEntries(entries),
    };
    try {
      storage()?.setItem(LEAGUE_CATALOG_CACHE_PREFIX + season, JSON.stringify(stored));
    } catch {
      // The scan remains correct even if device storage is full or unavailable.
    }
    return { entries, cacheHit: false, stale: false };
  } catch (error) {
    // A recent cached catalogue is safe as a temporary fallback when API-Football
    // is rate-limited; never infer type from a fixture's absent field or name.
    if (cached && age >= 0 && age < LEAGUE_CATALOG_STALE_MAX_MS) {
      return { entries: new Map(Object.entries(cached.entries)), cacheHit: true, stale: true };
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
  if (!isGeographicEuropeCountry(metadata.country)) return "non_europe_country";
  if (metadata.type !== "league") return "cup";
  if (!isEligibleApiFootballDomesticSeniorLeague(metadata.country, metadata.name, metadata.type)) return "excluded_competition";
  if (isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName)) return "excluded_team";
  if (isWomensTeam(homeName + " " + awayName + " " + metadata.name)) return "women";
  return "eligible";
}

function collectFixtureFilterDiagnostics(
  all: Array<Record<string, unknown>>,
  catalogs: Map<string, ApiFootballLeagueMetadata>,
  catalogSeasons: number[],
  catalogCacheHits: number,
  staleCatalogSeasons: number[],
) {
  const reasons: Record<string, number> = {
    eligible: 0, missing_metadata: 0, missing_league_catalog: 0, invalid_league_catalog: 0,
    non_europe_country: 0, cup: 0, excluded_competition: 0, excluded_team: 0, women: 0,
  };
  const samples: Array<{ country: string; competition: string; type: string; home: string; away: string; league_id: string; season: number | null; reason: string }> = [];
  for (const item of all) {
    const reason = fixtureFilterReason(item, catalogs);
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
  return { reasons, samples, catalog_seasons: catalogSeasons, catalog_cache_hits: catalogCacheHits, stale_catalog_seasons: staleCatalogSeasons };
}

function asFixtureRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizedBookmakerName(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function readBookmakerCatalogCache(): CachedBookmakerCatalog | null {
  const raw = storage()?.getItem(BOOKMAKER_CATALOG_CACHE_KEY);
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
  const raw = storage()?.getItem(API_FOOTBALL_ACCOUNT_CACHE_KEY);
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
async function fetchApiFootballAccountStatus(
  key: string,
): Promise<{ value: ApiFootballAccountStatus; cacheHit: boolean }> {
  const cached = readCachedApiFootballAccountStatus();
  if (cached && Date.now() >= cached.cachedAt && Date.now() - cached.cachedAt < API_FOOTBALL_ACCOUNT_TTL_MS) {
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

  const current = requests?.["current"] == null ? Number.NaN : Number(requests["current"]);
  const limit = requests?.["limit_day"] == null ? Number.NaN : Number(requests["limit_day"]);
  const minuteRemainingRaw = response.headers.get("X-RateLimit-Remaining");
  const minuteRemaining = minuteRemainingRaw == null ? Number.NaN : Number(minuteRemainingRaw);
  const value: ApiFootballAccountStatus = {
    plan: subscription["plan"] == null ? null : String(subscription["plan"]),
    subscription_active: typeof subscription["active"] === "boolean" ? subscription["active"] : null,
    requests_current: Number.isFinite(current) ? current : null,
    requests_limit_day: Number.isFinite(limit) ? limit : null,
    requests_remaining: Number.isFinite(current) && Number.isFinite(limit) ? Math.max(0, limit - current) : null,
    requests_per_minute_remaining: Number.isFinite(minuteRemaining) ? minuteRemaining : null,
  };
  try {
    storage()?.setItem(API_FOOTBALL_ACCOUNT_CACHE_KEY, JSON.stringify({ cachedAt: Date.now(), value }));
  } catch {
    // Account diagnostics are optional; odds discovery can proceed without local caching.
  }
  return { value, cacheHit: false };
}

async function fetchTargetBookmakerOdds(
  key: string,
  date: string,
  catalog: BookmakerCatalogEntry[],
  account: ApiFootballAccountStatus | null,
): Promise<{
  odds: Array<Record<string, unknown>>;
  queries: ApiFootballBookmakerQuery[];
  pagesFetched: number;
  pagesTotal: number;
  complete: boolean;
  error?: BrowserOddsError;
}> {
  const odds: Array<Record<string, unknown>> = [];
  const queries: ApiFootballBookmakerQuery[] = [];
  const targets = TARGET_BOOKMAKERS.map((target) => {
    const entry = catalog.find((candidate) => normalizedBookmakerName(candidate.name).includes(target));
    return { target, entry: entry ?? null };
  });
  let pagesFetched = 0;
  let pagesTotal = 0;
  let complete = true;
  let firstError: BrowserOddsError | undefined;
  let requestBudget = account && (account.requests_remaining != null || account.requests_per_minute_remaining != null)
    ? Math.max(0, Math.min(
        account.requests_remaining ?? Number.POSITIVE_INFINITY,
        account.requests_per_minute_remaining ?? TARGET_BOOKMAKERS.length,
      ))
    : 0;

  if (account?.subscription_active === false) {
    const error: BrowserOddsError = {
      code: "PLAN_ACCESS",
      message: "Subskrypcja API-Football jest nieaktywna; zapytania o kursy zostały pominięte.",
      http_status: null,
    };
    return {
      odds, queries: targets.map(({ target, entry }) => ({ id: entry?.id ?? null, name: entry?.name ?? target, status: "skipped_quota", fixtures: 0, pages_fetched: 0, pages_total: 0, error })),
      pagesFetched, pagesTotal, complete: false, error,
    };
  }
  if (!account) {
    const error: BrowserOddsError = {
      code: "PROVIDER_ERROR",
      message: "Nie udało się potwierdzić planu i limitów API-Football. Dla ochrony klucza zapytania bukmacherskie zostały wstrzymane.",
      http_status: null,
    };
    return {
      odds, queries: targets.map(({ target, entry }) => ({ id: entry?.id ?? null, name: entry?.name ?? target, status: "skipped_quota", fixtures: 0, pages_fetched: 0, pages_total: 0, error })),
      pagesFetched, pagesTotal, complete: false, error,
    };
  }
  if (requestBudget <= 0) {
    const quotaKnown = account?.requests_remaining != null || account?.requests_per_minute_remaining != null;
    const error: BrowserOddsError = {
      code: quotaKnown ? "RATE_LIMIT" : "INVALID_RESPONSE",
      message: quotaKnown
        ? "Dzienny lub minutowy limit API-Football został wyczerpany; zapytania o kursy nie zostały ponowione."
        : "API-Football nie zwróciło liczników limitu. Dla ochrony klucza zapytania o kursy zostały wstrzymane.",
      http_status: null,
    };
    return {
      odds, queries: targets.map(({ target, entry }) => ({ id: entry?.id ?? null, name: entry?.name ?? target, status: "skipped_quota", fixtures: 0, pages_fetched: 0, pages_total: 0, error })),
      pagesFetched, pagesTotal, complete: false, error,
    };
  }

  for (let targetIndex = 0; targetIndex < targets.length; targetIndex += 1) {
    const { target, entry } = targets[targetIndex]!;
    if (!entry) {
      queries.push({ id: null, name: target, status: "not_in_catalog", fixtures: 0, pages_fetched: 0, pages_total: 0 });
      continue;
    }
    if (requestBudget <= 0) {
      complete = false;
      queries.push({ id: entry.id, name: entry.name, status: "skipped_quota", fixtures: 0, pages_fetched: 0, pages_total: 0 });
      continue;
    }

    let bookmakerFixtures = 0;
    let bookmakerPagesFetched = 0;
    let bookmakerPagesTotal = 1;
    let queryError: BrowserOddsError | undefined;
    try {
      for (let page = 1; page <= MAX_ODDS_PAGES; page += 1) {
        if (requestBudget <= 0) {
          complete = false;
          break;
        }
        const body = await requestProviderPayload(
          key,
          "/odds?date=" + encodeURIComponent(date) +
            "&timezone=" + encodeURIComponent("Europe/Brussels") +
            "&bookmaker=" + encodeURIComponent(String(entry.id)) + "&page=" + page,
        );
        requestBudget -= 1;
        const records = (body.response as unknown[]).filter(asFixtureRecord);
        const compact = records.map((record) => compactOddsFixture(record, entry.id))
          .filter((record) => Array.isArray(record["bookmakers"]) && (record["bookmakers"] as unknown[]).length > 0);
        bookmakerFixtures += compact.length;
        odds.push(...compact);
        bookmakerPagesFetched = page;
        const total = Number(body.paging?.total ?? page);
        bookmakerPagesTotal = Number.isFinite(total) ? Math.max(page, Math.floor(total)) : page;
        if (page >= bookmakerPagesTotal) break;
      }
      if (bookmakerPagesFetched < bookmakerPagesTotal) complete = false;
    } catch (error) {
      queryError = providerError(error);
      firstError ??= queryError;
      complete = false;
    }

    pagesFetched += bookmakerPagesFetched;
    pagesTotal += bookmakerPagesTotal;
    queries.push({
      id: entry.id,
      name: entry.name,
      status: queryError ? "error" : bookmakerFixtures > 0 ? "returned" : "empty",
      fixtures: bookmakerFixtures,
      pages_fetched: bookmakerPagesFetched,
      pages_total: bookmakerPagesTotal,
      ...(queryError ? { error: queryError } : {}),
    });

    if (queryError && ["RATE_LIMIT", "AUTHENTICATION_ERROR", "PLAN_ACCESS"].includes(queryError.code)) {
      for (const remaining of targets.slice(targetIndex + 1)) {
        queries.push({
          id: remaining.entry?.id ?? null,
          name: remaining.entry?.name ?? remaining.target,
          status: "skipped_quota",
          fixtures: 0,
          pages_fetched: 0,
          pages_total: 0,
          error: queryError,
        });
      }
      break;
    }
  }

  return { odds, queries, pagesFetched, pagesTotal, complete, ...(firstError ? { error: firstError } : {}) };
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

async function fetchDayFixtures(key: string, date: string): Promise<{
  fixtures: Array<Record<string, unknown>>;
  total: number;
  filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics>;
  catalogError?: BrowserOddsError;
}> {
  const body = await requestProviderPayload(
    key,
    "/fixtures?date=" + encodeURIComponent(date) + "&timezone=" + encodeURIComponent("Europe/Brussels"),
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
  if (seasons.length > MAX_SEASON_CATALOGS_PER_SCAN) throw new Error("TOO_MANY_FIXTURE_SEASONS");

  const catalogs = new Map<string, ApiFootballLeagueMetadata>();
  const cacheHits = { value: 0 };
  const staleSeasons: number[] = [];
  try {
    // Sequential requests avoid bursting the user's API-Football per-minute quota.
    for (const season of seasons) {
      const loaded = await fetchLeagueCatalog(key, season);
      if (loaded.cacheHit) cacheHits.value += 1;
      if (loaded.stale) staleSeasons.push(season);
      for (const [id, metadata] of loaded.entries) catalogs.set(id, metadata);
    }
  } catch (error) {
    return {
      fixtures: [],
      total: all.length,
      filterDiagnostics: collectFixtureFilterDiagnostics(all, new Map<string, ApiFootballLeagueMetadata>(), seasons, cacheHits.value, staleSeasons),
      catalogError: providerError(error),
    };
  }

  const eligible = all.filter((item) => fixtureFilterReason(item, catalogs) === "eligible");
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
  const filterDiagnostics = collectFixtureFilterDiagnostics(all, catalogs, seasons, cacheHits.value, staleSeasons);
  return { fixtures, total: all.length, filterDiagnostics };
}

/**
 * Fetches the complete daily European senior men's fixture slate first, then
 * paginates all available pre-match odds. API keys stay only in this browser.
 */
export async function prepareBrowserApiFootballScanInput(
  date = brusselsDateKey(),
  key = readBrowserApiFootballKey(),
): Promise<BrowserOddsInput> {
  if (!key) throw new Error("Zapisz swój klucz API-Football w polu na stronie Mecze.");

  let fixtureData: { fixtures: Array<Record<string, unknown>>; total: number; filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics>; catalogError?: BrowserOddsError };
  try {
    fixtureData = await fetchDayFixtures(key, date);
  } catch (error) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_fixture_source: "api-football",
      api_football_fixtures: [],
      api_football_fixtures_total: 0,
      api_football_fixtures_eligible: 0,
      api_football_filter_diagnostics: { reasons: {}, samples: [], catalog_seasons: [], catalog_cache_hits: 0, stale_catalog_seasons: [] },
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

  try {
    let account: ApiFootballAccountStatus | null = null;
    let accountError: BrowserOddsError | undefined;
    try {
      account = (await fetchApiFootballAccountStatus(key)).value;
    } catch (error) {
      accountError = providerError(error);
    }

    const hasConfirmedQuota = account != null
      && (account.requests_remaining != null || account.requests_per_minute_remaining != null);
    const quotaAllowsCatalogueRefresh = hasConfirmedQuota
      && (account.requests_remaining == null || account.requests_remaining > 0)
      && (account.requests_per_minute_remaining == null || account.requests_per_minute_remaining > 0);
    // A reference-catalogue refresh is an API call too. Never fetch it after the
    // account reports exhausted quota; use a validated cache or fail closed.
    const bookmakerCatalog = await fetchBookmakerCatalog(key, !accountError && quotaAllowsCatalogueRefresh);
    const catalogueRequestConsumed = bookmakerCatalog.status === "fresh"
      || bookmakerCatalog.status === "unavailable"
      || (bookmakerCatalog.status === "stale" && Boolean(bookmakerCatalog.error));
    const accountAfterCatalogue = account ? {
      ...account,
      requests_remaining: account.requests_remaining == null ? null
        : Math.max(0, account.requests_remaining - (catalogueRequestConsumed ? 1 : 0)),
      requests_per_minute_remaining: account.requests_per_minute_remaining == null ? null
        : Math.max(0, account.requests_per_minute_remaining - (catalogueRequestConsumed ? 1 : 0)),
    } : null;
    const odds = await fetchTargetBookmakerOdds(key, date, bookmakerCatalog.entries, accountAfterCatalogue);
    const oddsCoverage = collectOddsCoverage(fixtureData.fixtures);
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: odds.odds,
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
