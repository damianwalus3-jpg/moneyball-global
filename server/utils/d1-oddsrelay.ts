export const ODDSRELAY_BASE_URL = "https://api.oddsrelay.io";
export const ODDSRELAY_GLOBAL_REGIONS = [
  "global", "gh", "za", "ng", "ke", "tz", "ug", "zm", "mz", "cm",
  "rw", "sn", "cd", "ci", "mw",
] as const;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function firstArray(root: JsonRecord, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = root[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

export function oddsRelayRows(value: unknown, keys: string[] = ["data", "results", "response", "items"]): JsonRecord[] {
  const root = asRecord(value);
  if (!root) return Array.isArray(value) ? value.map(asRecord).filter((row): row is JsonRecord => row !== null) : [];
  const rows = firstArray(root, keys);
  return rows.map(asRecord).filter((row): row is JsonRecord => row !== null);
}

function firstString(row: JsonRecord, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function summarizeOddsRelayRegions(payload: unknown): Array<{ code: string; name: string }> {
  const root = asRecord(payload) ?? {};
  const rows = oddsRelayRows(payload, ["regions", "data", "results", "response"]);
  if (rows.length) {
    return rows.map(row => ({
      code: firstString(row, ["code", "region", "key", "id"]),
      name: firstString(row, ["name", "title", "label"]),
    })).filter(row => /^[a-z]{2,8}$/.test(row.code));
  }
  const regionsObject = asRecord(root["regions"]);
  if (regionsObject) {
    return Object.entries(regionsObject).map(([code, value]) => ({
      code,
      name: firstString(asRecord(value) ?? {}, ["name", "title", "label"]),
    })).filter(row => /^[a-z]{2,8}$/.test(row.code));
  }
  return [];
}

export function summarizeOddsRelaySports(payload: unknown): Array<{ key: string; title: string; group: string; market_count: number }> {
  return oddsRelayRows(payload, ["sports", "data", "results", "response", "items"])
    .map(row => {
      const key = firstString(row, ["key", "sport_key", "sport", "id"]);
      return {
        key,
        title: firstString(row, ["title", "name", "sport_title"]),
        group: firstString(row, ["group", "category", "country"]),
        market_count: Array.isArray(row["markets"]) ? (row["markets"] as unknown[]).length : 0,
      };
    })
    .filter(row => row.key.startsWith("soccer") || /football|soccer/i.test(row.title));
}

function fileDay(row: JsonRecord): string {
  const text = firstString(row, ["day", "date", "file", "filename", "name", "path", "url"]);
  const match = text.match(/(20\d{2}-\d{2}-\d{2})/);
  return match?.[1] ?? "";
}

export function summarizeOddsRelayFiles(payload: unknown): { count: number; earliest_day: string | null; latest_day: string | null } {
  const rows = oddsRelayRows(payload, ["files", "data", "results", "response", "items"]);
  const days = rows.map(fileDay).filter(day => /^20\d{2}-\d{2}-\d{2}$/.test(day)).sort();
  return {
    count: rows.length,
    earliest_day: days[0] ?? null,
    latest_day: days[days.length - 1] ?? null,
  };
}

export function classifyOddsRelayError(status: number): string {
  if (status === 401 || status === 403) return "KEY_OR_PRODUCT_SCOPE_REJECTED";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_REQUEST_FAILED";
}

export async function fetchOddsRelayJson(
  apiKey: string,
  pathAndQuery: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; payload: unknown; error_code: string | null }> {
  if (!apiKey.trim()) return { ok: false, status: 0, payload: null, error_code: "KEY_NOT_CONFIGURED" };
  if (!pathAndQuery.startsWith("/") || pathAndQuery.startsWith("//") || pathAndQuery.includes("#")) {
    return { ok: false, status: 0, payload: null, error_code: "INVALID_PROVIDER_PATH" };
  }
  try {
    const response = await fetcher(ODDSRELAY_BASE_URL + pathAndQuery, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + apiKey.trim(),
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(12_000),
    });
    const payload: unknown = await response.json().catch(() => null);
    return {
      ok: response.ok && payload !== null,
      status: response.status,
      payload,
      error_code: response.ok && payload !== null ? null : classifyOddsRelayError(response.status),
    };
  } catch {
    return { ok: false, status: 0, payload: null, error_code: "NETWORK_OR_TIMEOUT" };
  }
}

export function oddsRelayNextCursor(payload: unknown): string | null {
  const root = asRecord(payload);
  const meta = asRecord(root?.["meta"]);
  const value = meta?.["next_cursor"];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function summarizeOddsRelayUsage(payload: unknown): {
  products: string[];
  region_scope: string[];
  account_status: string;
  plan: string;
  scope_products: string[];
} {
  const root = asRecord(payload) ?? {};
  const key = asRecord(root["key"]) ?? {};
  const scope = asRecord(root["scope"]);
  const scopeProducts = asRecord(scope?.["products"]);
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const account = asRecord(root["account"]) ?? {};
  return {
    products: strings(key["products"]),
    region_scope: strings(key["regions"]).length ? strings(key["regions"]) : strings(root["regions"]),
    account_status: firstString(account, ["status"]),
    plan: firstString(root, ["plan"]),
    scope_products: scopeProducts ? Object.keys(scopeProducts).sort() : [],
  };
}
