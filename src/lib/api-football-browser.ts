const STORAGE_KEY = "moneyball.apiFootball.browserKey.v1";
const API_BASE = "https://v3.football.api-sports.io";
const MAX_PAGES = 10;

export interface BrowserOddsError {
  code: "RATE_LIMIT" | "AUTHENTICATION_ERROR" | "PLAN_ACCESS" | "PROVIDER_ERROR" | "NETWORK_ERROR" | "INVALID_RESPONSE";
  message: string;
  http_status: number | null;
}

export interface BrowserOddsInput {
  api_football_source: "browser";
  api_football_date: string;
  api_football_odds: Array<Record<string, unknown>>;
  api_football_error?: BrowserOddsError;
  api_football_pages_fetched: number;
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
      message: "API-Football blokuje żądanie z bieżącego łącza internetowego. Nie ponawiaj skanu; sprawdzimy odpowiedź dostawcy.",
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
      message: "API-Football odrzuciło klucz. Sprawdź zapisany klucz w Moneyball.",
      http_status: status,
    };
  }
  return {
    code: "PROVIDER_ERROR",
    message: "API-Football zwróciło błąd podczas pobierania kursów. Szczegóły klucza nie są przesyłane do serwera Moneyball.",
    http_status: status,
  };
}

async function fetchPage(key: string, date: string, page: number): Promise<{ fixtures: Array<Record<string, unknown>>; totalPages: number }> {
  const url = API_BASE + "/odds?date=" + encodeURIComponent(date) +
    "&timezone=" + encodeURIComponent("Europe/Brussels") + "&page=" + page;
  const response = await fetch(url, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: { "x-apisports-key": key },
    signal: AbortSignal.timeout(25_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object") {
    throw new Error("INVALID_API_RESPONSE");
  }
  const body = payload as { errors?: unknown; response?: unknown; paging?: { total?: unknown } };
  if (!response.ok || hasProviderErrors(body.errors)) {
    const error = classifyProviderError(response.status, body.errors);
    const failure = new Error(error.code);
    Object.assign(failure, { diagnostic: error });
    throw failure;
  }
  if (!Array.isArray(body.response)) {
    throw new Error("INVALID_API_RESPONSE");
  }
  const total = Number(body.paging?.total ?? 1);
  return {
    fixtures: body.response.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item)),
    totalPages: Number.isFinite(total) ? Math.max(1, Math.min(MAX_PAGES, Math.floor(total))) : 1,
  };
}

/**
 * Calls API-Football directly from the signed-in user's browser. The key is
 * never placed in the request body to Moneyball or persisted in its database.
 */
export async function prepareBrowserApiFootballScanInput(
  date = brusselsDateKey(),
  key = readBrowserApiFootballKey(),
): Promise<BrowserOddsInput> {
  if (!key) throw new Error("Zapisz swój klucz API-Football w polu na stronie Mecze.");
  const odds: Array<Record<string, unknown>> = [];
  let pagesFetched = 0;
  try {
    let first: Awaited<ReturnType<typeof fetchPage>>;
    try {
      first = await fetchPage(key, date, 1);
    } catch (error) {
      const diagnostic = (error as Error & { diagnostic?: BrowserOddsError }).diagnostic;
      if (diagnostic) {
        return {
          api_football_source: "browser",
          api_football_date: date,
          api_football_odds: [],
          api_football_error: diagnostic,
          api_football_pages_fetched: 0,
        };
      }
      throw error;
    }
    odds.push(...first.fixtures);
    pagesFetched = 1;
    for (let page = 2; page <= first.totalPages; page += 1) {
      const next = await fetchPage(key, date, page);
      odds.push(...next.fixtures);
      pagesFetched += 1;
    }
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_odds: odds,
      api_football_pages_fetched: pagesFetched,
    };
  } catch (error) {
    const diagnostic = (error as Error & { diagnostic?: BrowserOddsError }).diagnostic;
    return {
      api_football_source: "browser",
      api_football_date: date,
      api_football_odds: [],
      api_football_error: diagnostic ?? {
        code: "NETWORK_ERROR",
        message: "Nie udało się połączyć z API-Football bezpośrednio z telefonu. Sprawdź internet i spróbuj później. Klucz nie został wysłany do Moneyball.",
        http_status: null,
      },
      api_football_pages_fetched: pagesFetched,
    };
  }
}
