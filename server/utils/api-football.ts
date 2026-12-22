export type ApiFootballFailureCode =
  | "AUTHENTICATION_ERROR"
  | "RATE_LIMIT"
  | "PLAN_ACCESS"
  | "INVALID_REQUEST"
  | "PROVIDER_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "PROVIDER_ERROR";

export interface ApiFootballFailure {
  code: ApiFootballFailureCode;
  message: string;
  http_status: number | null;
}

function errorText(errors: unknown): string {
  if (typeof errors === "string") return errors.toLowerCase();
  try {
    return JSON.stringify(errors ?? "").toLowerCase();
  } catch {
    return "";
  }
}

/** Maps provider responses to safe, user-facing diagnostics. Never returns raw provider text or credentials. */
export function classifyApiFootballFailure(httpStatus: number | null, errors?: unknown): ApiFootballFailure {
  const text = errorText(errors);

  if (httpStatus === 429 || /rate.?limit|too many requests|quota|requests.*(limit|exceed)|limit.*requests|firewall|abnormal traffic|ip.*(block|limit)|blocked/.test(text)) {
    return {
      code: "RATE_LIMIT",
      message: "API-Football zgłosiło limit zapytań lub blokadę ochronną. W środowiskach serverless współdzielony adres IP może mieć znaczenie. Nie ponawiaj skanu; sprawdź limity i panel dostawcy.",
      http_status: httpStatus,
    };
  }
  if (/subscription|plan|endpoint.*(access|available|allowed)|not allowed|access.*denied|inactive/.test(text)) {
    return {
      code: "PLAN_ACCESS",
      message: "Klucz został rozpoznany, ale konto lub pakiet nie ma aktywnego dostępu do tego endpointu.",
      http_status: httpStatus,
    };
  }
  if (httpStatus === 401 || httpStatus === 403 || /invalid.?api.?key|unauthori[sz]ed|invalid token|api.?key.*(invalid|missing)|token.*(invalid|missing)/.test(text)) {
    return {
      code: "AUTHENTICATION_ERROR",
      message: "API-Football odrzuciło klucz. Sprawdź sekret API_FOOTBALL_KEY w produkcyjnym Workerze.",
      http_status: httpStatus,
    };
  }
  if (httpStatus === 400 || /invalid parameter|invalid date|timezone|parameter/.test(text)) {
    return {
      code: "INVALID_REQUEST",
      message: "API-Football odrzuciło parametry zapytania. Sprawdź datę, strefę czasową i paginację.",
      http_status: httpStatus,
    };
  }
  if (httpStatus != null && httpStatus >= 500) {
    return {
      code: "PROVIDER_UNAVAILABLE",
      message: "Serwer API-Football chwilowo nie odpowiada poprawnie. To nie potwierdza błędu klucza.",
      http_status: httpStatus,
    };
  }
  return {
    code: "PROVIDER_ERROR",
    message: "API-Football zwróciło błąd, którego nie można bezpiecznie sklasyfikować. Sprawdź szczegóły w panelu konta dostawcy.",
    http_status: httpStatus,
  };
}

export function classifyApiFootballNetworkFailure(): ApiFootballFailure {
  return {
    code: "NETWORK_ERROR",
    message: "Worker nie połączył się z API-Football. Możliwy jest timeout lub blokada połączenia wychodzącego.",
    http_status: null,
  };
}

/** Reads the documented API-SPORTS per-minute remaining quota response header. */
export function readRateLimitRemaining(headers: Headers): number | null {
  const value = headers.get("X-RateLimit-Remaining");
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}


/** Extracts a short, redacted provider diagnostic suitable for shared application status. */
export function safeApiFootballErrorDetail(errors: unknown, httpStatus: number | null): string | null {
  if (errors == null || errors === "" || errors === false) {
    return httpStatus == null ? null : "HTTP " + httpStatus;
  }
  const parts: string[] = [];
  const append = (value: unknown, key = "") => {
    if (parts.join(" ").length >= 300) return;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      const text = String(value).replace(/[\r\n\t]+/g, " ").trim();
      if (text) parts.push((key ? key + ": " : "") + text);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 5)) append(item, key);
      return;
    }
    if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value as Record<string, unknown>).slice(0, 8)) {
        if (/api.?key|token|authorization|secret|password/i.test(name)) {
          parts.push(name + ": [redacted]");
        } else {
          append(item, name);
        }
      }
    }
  };
  append(errors);
  let detail = parts.join("; ");
  detail = detail
    .replace(/(bearer\s+)[a-z0-9._~+\/-]+/gi, "$1[redacted]")
    .replace(/((?:api[-_ ]?key|token|authorization|secret|password)\s*[:=]\s*)[^;, ]+/gi, "$1[redacted]")
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  if (!detail) detail = "Provider returned an error without a readable message.";
  return (httpStatus == null ? "" : "HTTP " + httpStatus + " — ") + detail;
}

export interface ApiFootballTransportConfig {
  apiKey: string;
  proxyUrl?: string | undefined;
  proxyToken?: string | undefined;
}

/**
 * Sends API-Football GET requests through a dedicated-egress relay when configured.
 * The relay owns the API key; the Worker authenticates to it with a separate token.
 * Direct Cloudflare egress remains a fallback until the relay is configured.
 */
export function isSupportedApiFootballRequestPath(pathAndQuery: string): boolean {
  if (typeof pathAndQuery !== "string" ||
      !pathAndQuery.startsWith("/") ||
      pathAndQuery.startsWith("//") ||
      pathAndQuery.includes("#")) return false;

  const fixtureStatisticsPrefix = "/fixtures/statistics";
  if (pathAndQuery.startsWith(fixtureStatisticsPrefix)) {
    try {
      const url = new URL(pathAndQuery, "https://api-football.invalid");
      const keys = [...url.searchParams.keys()];
      const fixtureId = Number(url.searchParams.get("fixture") ?? "");
      return url.pathname === fixtureStatisticsPrefix && keys.length === 1 &&
        keys[0] === "fixture" && Number.isSafeInteger(fixtureId) && fixtureId > 0;
    } catch {
      return false;
    }
  }

  const queryIndex = pathAndQuery.indexOf("?");
  const pathname = queryIndex < 0 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);
  if (pathname === "/leagues") {
    try {
      const url = new URL(pathAndQuery, "https://api-football.invalid");
      const keys = [...url.searchParams.keys()];
      const season = Number(url.searchParams.get("season") ?? "");
      return keys.length === 1 && keys[0] === "season" &&
        Number.isInteger(season) && season >= 1900 && season <= 2200;
    } catch {
      return false;
    }
  }
  return new Set(["/status", "/odds", "/fixtures", "/standings"]).has(pathname);
}

export async function fetchApiFootball(
  config: ApiFootballTransportConfig,
  pathAndQuery: string,
  timeoutMs = 20_000,
): Promise<Response> {
  if (!isSupportedApiFootballRequestPath(pathAndQuery)) {
    throw new Error("Unsupported API-Football endpoint.");
  }

  const signal = AbortSignal.timeout(timeoutMs);
  if (config.proxyUrl) {
    if (!config.proxyToken || config.proxyToken.length < 32) {
      throw new Error("API-Football proxy token is not configured securely.");
    }
    const base = new URL(config.proxyUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
      throw new Error("API-Football proxy URL must be a clean HTTPS origin.");
    }
    const target = new URL("/v1" + pathAndQuery, base.origin);
    return fetch(target, {
      method: "GET",
      headers: { authorization: "Bearer " + config.proxyToken },
      signal,
    });
  }

  if (!config.apiKey) throw new Error("API-Football API key is not configured.");
  return fetch("https://v3.football.api-sports.io" + pathAndQuery, {
    method: "GET",
    headers: { "x-apisports-key": config.apiKey },
    signal,
  });
}
