import { isEligibleApiFootballDomesticSeniorLeague } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

const STORAGE_KEY = "moneyball.apiFootball.browserKey.v1";
const API_BASE = "https://v3.football.api-sports.io";
const MAX_ODDS_PAGES = 100;
const MAX_FIXTURES = 5000;

export interface BrowserOddsError {
  code: "RATE_LIMIT" | "AUTHENTICATION_ERROR" | "PLAN_ACCESS" | "PROVIDER_ERROR" | "NETWORK_ERROR" | "INVALID_RESPONSE" | "PAGINATION_LIMIT";
  message: string;
  http_status: number | null;
}

export interface BrowserOddsInput {
  api_football_source: "browser";
  api_football_date: string;
  api_football_fixture_source: "api-football";
  api_football_fixtures: Array<Record<string, unknown>>;
  api_football_fixtures_total: number;
  api_football_fixtures_eligible: number;
  api_football_filter_diagnostics: { reasons: Record<string, number>; samples: Array<{ country: string; competition: string; type: string; home: string; away: string; reason: string }> };
  api_football_odds: Array<Record<string, unknown>>;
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
  if (error instanceof Error && error.message === "INVALID_API_RESPONSE") {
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

type FixtureFilterReason = "eligible" | "missing_metadata" | "non_europe_country" | "not_league_type" | "excluded_competition" | "excluded_team" | "women";

function fixtureFilterReason(item: Record<string, unknown>): FixtureFilterReason {
  const league = item["league"] as Record<string, unknown> | undefined;
  const teams = item["teams"] as Record<string, unknown> | undefined;
  const home = teams?.["home"] as Record<string, unknown> | undefined;
  const away = teams?.["away"] as Record<string, unknown> | undefined;
  const country = String(league?.["country"] ?? "");
  const competition = String(league?.["name"] ?? "");
  const type = String(league?.["type"] ?? "").trim().toLowerCase();
  const homeName = String(home?.["name"] ?? "");
  const awayName = String(away?.["name"] ?? "");
  if (!country || !competition || !homeName || !awayName) return "missing_metadata";
  if (!isGeographicEuropeCountry(country)) return "non_europe_country";
  if (type !== "league") return "not_league_type";
  if (!isEligibleApiFootballDomesticSeniorLeague(country, competition, type)) return "excluded_competition";
  if (isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName)) return "excluded_team";
  if (isWomensTeam(homeName + " " + awayName + " " + competition)) return "women";
  return "eligible";
}

function collectFixtureFilterDiagnostics(all: Array<Record<string, unknown>>) {
  const reasons: Record<string, number> = {
    eligible: 0, missing_metadata: 0, non_europe_country: 0,
    not_league_type: 0, excluded_competition: 0, excluded_team: 0, women: 0,
  };
  const samples: Array<{ country: string; competition: string; type: string; home: string; away: string; reason: string }> = [];
  for (const item of all) {
    const reason = fixtureFilterReason(item);
    reasons[reason] += 1;
    if (reason !== "eligible" && samples.length < 12) {
      const league = item["league"] as Record<string, unknown> | undefined;
      const teams = item["teams"] as Record<string, unknown> | undefined;
      const home = teams?.["home"] as Record<string, unknown> | undefined;
      const away = teams?.["away"] as Record<string, unknown> | undefined;
      samples.push({
        country: String(league?.["country"] ?? ""),
        competition: String(league?.["name"] ?? ""),
        type: String(league?.["type"] ?? ""),
        home: String(home?.["name"] ?? ""),
        away: String(away?.["name"] ?? ""),
        reason,
      });
    }
  }
  return { reasons, samples };
}

function isEligibleEuropeanSeniorFixture(item: Record<string, unknown>): boolean {
  return fixtureFilterReason(item) === "eligible";
}

function asFixtureRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function compactOddsFixture(item: Record<string, unknown>): Record<string, unknown> {
  const fixture = item["fixture"] as Record<string, unknown> | undefined;
  const teams = item["teams"] as Record<string, unknown> | undefined;
  const home = teams?.["home"] as Record<string, unknown> | undefined;
  const away = teams?.["away"] as Record<string, unknown> | undefined;
  const bookmakers = Array.isArray(item["bookmakers"]) ? item["bookmakers"] as unknown[] : [];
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
    bookmakers: bookmakers.filter(asFixtureRecord).map((book) => ({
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

async function fetchDayFixtures(key: string, date: string): Promise<{ fixtures: Array<Record<string, unknown>>; total: number; filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics> }> {
  const body = await requestProviderPayload(
    key,
    "/fixtures?date=" + encodeURIComponent(date) + "&timezone=" + encodeURIComponent("Europe/Brussels"),
  );
  const all = (body.response as unknown[]).filter(asFixtureRecord);
  const fixtures = all.filter(isEligibleEuropeanSeniorFixture);
  if (all.length > MAX_FIXTURES) {
    throw new Error("FIXTURE_RESPONSE_LIMIT");
  }
  return { fixtures, total: all.length, filterDiagnostics: collectFixtureFilterDiagnostics(all) };
}

async function fetchAllDayOdds(
  key: string,
  date: string,
): Promise<{ odds: Array<Record<string, unknown>>; pagesFetched: number; pagesTotal: number; complete: boolean }> {
  const odds: Array<Record<string, unknown>> = [];
  let pagesFetched = 0;
  let pagesTotal = 1;

  for (let page = 1; page <= MAX_ODDS_PAGES; page += 1) {
    const body = await requestProviderPayload(
      key,
      "/odds?date=" + encodeURIComponent(date) +
        "&timezone=" + encodeURIComponent("Europe/Brussels") + "&page=" + page,
    );
    const records = (body.response as unknown[]).filter(asFixtureRecord);
    odds.push(...records.map(compactOddsFixture));
    pagesFetched = page;
    const total = Number(body.paging?.total ?? page);
    pagesTotal = Number.isFinite(total) ? Math.max(page, Math.floor(total)) : page;
    if (page >= pagesTotal) {
      return { odds, pagesFetched, pagesTotal, complete: true };
    }
  }

  return { odds, pagesFetched, pagesTotal, complete: false };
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

  let fixtureData: { fixtures: Array<Record<string, unknown>>; total: number; filterDiagnostics: ReturnType<typeof collectFixtureFilterDiagnostics> };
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
      api_football_filter_diagnostics: { reasons: {}, samples: [] },
      api_football_odds: [],
      api_football_fixture_error: providerError(error),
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
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: true,
    };
  }

  try {
    const odds = await fetchAllDayOdds(key, date);
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_filter_diagnostics: fixtureData.filterDiagnostics,
      api_football_odds: odds.odds,
      api_football_odds_pages_fetched: odds.pagesFetched,
      api_football_odds_pages_total: odds.pagesTotal,
      api_football_odds_complete: odds.complete,
      ...(odds.complete ? {} : {
        api_football_error: {
          code: "PAGINATION_LIMIT" as const,
          message: "API-Football ma więcej stron kursów niż limit jednego skanu. Pobrano część kursów; raport oznaczy pokrycie jako niepełne.",
          http_status: null,
        },
      }),
    };
  } catch (error) {
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_fixture_source: "api-football",
      api_football_fixtures: fixtureData.fixtures,
      api_football_fixtures_total: fixtureData.total,
      api_football_fixtures_eligible: fixtureData.fixtures.length,
      api_football_odds: [],
      api_football_error: providerError(error),
      api_football_odds_pages_fetched: 0,
      api_football_odds_pages_total: 0,
      api_football_odds_complete: false,
    };
  }
}
