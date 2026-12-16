export type ApiFootballFailureCode =
  | "AUTHENTICATION_ERROR"
  | "RATE_LIMIT"
  | "PLAN_ACCESS"
  | "INVALID_REQUEST"
  | "PROVIDER_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "EGRESS_CONFIGURATION"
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
