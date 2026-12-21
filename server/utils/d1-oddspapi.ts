export const ODDSPAPI_BASE_URL = "https://api.oddspapi.io/v4";
export const ODDSPAPI_BELGIAN_BOOKMAKER = "bwin.be";
export const BELGIAN_PREMATCH_ODDS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function isOddsPapiKeyConfigured(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function oddsPapiRequestUrl(path: string, apiKey: string): string {
  const key = apiKey.trim();
  if (!key) throw new Error("ODDSPAPI_API_KEY_NOT_CONFIGURED");
  const url = new URL(ODDSPAPI_BASE_URL + path);
  url.searchParams.set("apiKey", key);
  return url.toString();
}

export function oddsPapiTeamKey(value: unknown): string {
  const key = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|club)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  const aliases: Record<string, string> = {
    "bayern munchen": "bayern munich",
    cologne: "koln",
    "fc cologne": "koln",
    "estac troyes": "troyes",
    "le havre ac": "le havre",
    "athletic bilbao": "athletic",
  };
  return aliases[key] ?? key;
}

export function mapOddsPapiSelection(
  market: Record<string, unknown>,
  outcomeName: string,
): { market: "1X2" | "DOUBLE_CHANCE" | "GOALS"; selection: string } | null {
  const type = String(market["marketType"] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const name = String(market["marketName"] ?? "").toLowerCase();
  const outcome = outcomeName.toLowerCase().trim().replace(/\s+/g, " ");

  if (type === "1x2" || name.includes("full time result") || name === "match winner") {
    const selection = ["1", "home", "home win"].includes(outcome)
      ? "1"
      : ["x", "draw", "the draw"].includes(outcome)
        ? "X"
        : ["2", "away", "away win"].includes(outcome)
          ? "2"
          : null;
    return selection ? { market: "1X2", selection } : null;
  }

  if (type.includes("double") || name.includes("double chance")) {
    const compact = outcome.replace(/\s+/g, "");
    const selection = ["1x", "homedraw", "homeordraw"].includes(compact)
      ? "1X"
      : ["x2", "drawaway", "draworaway"].includes(compact)
        ? "X2"
        : ["12", "homeaway", "homeoraway"].includes(compact)
          ? "12"
          : null;
    return selection ? { market: "DOUBLE_CHANCE", selection } : null;
  }

  if (name.includes("both teams to score") || name === "btts" || type === "btts") {
    return ["yes", "both teams to score yes"].includes(outcome)
      ? { market: "GOALS", selection: "BTTS_YES" }
      : ["no", "both teams to score no"].includes(outcome)
        ? { market: "GOALS", selection: "BTTS_NO" }
        : null;
  }

  if (type.includes("total") || name.includes("over under") || name.includes("total goals")) {
    const rawHandicap = String(market["handicap"] ?? outcome).replace(",", ".");
    const lineMatch = rawHandicap.match(/[0-9]+(?:\.[0-9]+)?/);
    const line = lineMatch?.[0] ?? "";
    const direction = outcome.startsWith("over")
      ? "OVER"
      : outcome.startsWith("under")
        ? "UNDER"
        : null;
    return direction && ["1.5", "2.5", "3.5"].includes(line)
      ? { market: "GOALS", selection: direction + "_" + line }
      : null;
  }

  return null;
}

export function isFreshOddsPapiTimestamp(
  value: unknown,
  now = Date.now(),
  maxAgeMs = BELGIAN_PREMATCH_ODDS_MAX_AGE_MS,
): boolean {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= maxAgeMs;
}
