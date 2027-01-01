import { sameFixtureCompetitionScope, teamNamesMatch } from "./api-football-team-matching";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
  isEligibleDomesticSeniorLeague,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

export const ODDSPAPI_BASE_URL = "https://api.oddspapi.io/v4";
export const ODDSPAPI_BELGIAN_BOOKMAKER = "bwin.be";

const GLOBAL_G3_BOOKMAKER_PRIORITY = [
  "pinnacle",
  "bet365",
  "1xbet",
  "betfair",
  "betano",
  "marathonbet",
  "dafabet",
  "sbo",
  "unibet.com",
  "unibet",
  "williamhill",
] as const;

/**
 * Pick up to three worldwide books from the exact free-plan account allowlist.
 * OddsPapi's free historical endpoint accepts at most three bookmakers per call.
 * Prefer globally available books; Belgian-only slugs are fallback-only, never
 * first-choice. The returned slugs are always a subset of the account access.
 */
export function rankGlobalG3HistoricalBookmakers(available: readonly string[]): string[] {
  const normalized = [...new Set(available
    .map(value => String(value ?? "").trim().toLowerCase())
    // OddsPapi uses slugs such as "pinnacle+30"; keep the suffix because it
    // identifies the exact provider book variant returned by /account.
    .filter(value => /^[a-z0-9][a-z0-9.+_-]{0,80}$/.test(value)))];
  const priorityIndex = new Map<string, number>(
    GLOBAL_G3_BOOKMAKER_PRIORITY.map((slug, index) => [slug, index]),
  );
  const priorityFor = (slug: string): number => {
    const exact = priorityIndex.get(slug);
    if (exact != null) return exact;
    // A provider margin suffix (e.g. "pinnacle+30") still belongs to the
    // underlying priority bookmaker, but the original slug is preserved.
    const base = slug.split("+", 1)[0] ?? slug;
    return priorityIndex.get(base) ?? Number.MAX_SAFE_INTEGER;
  };
  return normalized.sort((left, right) => {
    const leftPriority = priorityFor(left);
    const rightPriority = priorityFor(right);
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    const leftBelgian = left.endsWith(".be") ? 1 : 0;
    const rightBelgian = right.endsWith(".be") ? 1 : 0;
    return leftBelgian - rightBelgian || left.localeCompare(right);
  }).slice(0, 3);
}


export interface OddsPapiAccountAccess {
  subscription_id: string;
  /** Null/zero is the explicit free plan; paid subscriptions are never used by Moneyball. */
  subscription_price: number | null;
  is_free_plan: boolean;
  request_limit: number;
  request_count: number;
  bookmaker_slugs: string[];
  sport_ids: number[];
}

/**
 * Select the explicitly current active subscription and require its real quota
 * and bookmaker access list. Missing account fields must never trigger guessed
 * defaults that could overspend the provider plan.
 */
/**
 * Return only a safe diagnostic code for a rejected /account response.
 * Never return subscription IDs, bookmaker lists, API keys, or raw provider data.
 */
export function getOddsPapiAccountAccessFailure(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "ODDSPAPI_ACCOUNT_RESPONSE_INVALID";
  }
  const account = value as Record<string, unknown>;
  if (!Array.isArray(account["subscriptions"])) {
    return "ODDSPAPI_ACCOUNT_SUBSCRIPTIONS_MISSING";
  }
  const subscriptions = account["subscriptions"].filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
  const active = subscriptions.filter(item => item["is_active"] === true);
  if (!active.length) return "ODDSPAPI_NO_ACTIVE_SUBSCRIPTION";

  const currentId = String(account["current_subscription_id"] ?? "").trim();
  let selected: Record<string, unknown> | undefined;
  if (currentId) {
    selected = active.find(item => String(item["subscription_id"] ?? "").trim() === currentId);
    if (!selected) return "ODDSPAPI_CURRENT_SUBSCRIPTION_NOT_ACTIVE";
  } else {
    if (active.length !== 1) return "ODDSPAPI_AMBIGUOUS_ACTIVE_SUBSCRIPTIONS";
    selected = active[0];
  }
  if (!selected) return "ODDSPAPI_ACTIVE_SUBSCRIPTION_NOT_SELECTED";
  const subscriptionId = String(selected["subscription_id"] ?? currentId).trim();
  if (!subscriptionId) return "ODDSPAPI_SUBSCRIPTION_ID_MISSING";

  const price = selected["price"];
  if (price !== null && (typeof price !== "number" || !Number.isFinite(price) || price < 0)) {
    return "ODDSPAPI_SUBSCRIPTION_PRICE_UNVERIFIED";
  }

  const requestLimit = selected["request_limit"];
  const requestCount = selected["request_count"];
  // OddsPapi v4 documents both fields as JSON numbers. Keep the validation
  // strict, but expose a safe reason code so the customer can tell which field
  // is unavailable without logging the account response or quota values.
  if (requestLimit === undefined || requestLimit === null) {
    return "ODDSPAPI_REQUEST_LIMIT_MISSING";
  }
  if (typeof requestLimit !== "number") {
    return "ODDSPAPI_REQUEST_LIMIT_NOT_NUMBER";
  }
  if (!Number.isSafeInteger(requestLimit) || requestLimit <= 0) {
    return "ODDSPAPI_REQUEST_LIMIT_INVALID";
  }
  if (requestCount === undefined || requestCount === null) {
    return "ODDSPAPI_REQUEST_COUNT_MISSING";
  }
  if (typeof requestCount !== "number") {
    return "ODDSPAPI_REQUEST_COUNT_NOT_NUMBER";
  }
  if (!Number.isSafeInteger(requestCount) || requestCount < 0) {
    return "ODDSPAPI_REQUEST_COUNT_INVALID";
  }
  if (requestCount > requestLimit) {
    return "ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT";
  }

  const bookmakers = selected["bookmakers"];
  if (!bookmakers || typeof bookmakers !== "object" || Array.isArray(bookmakers) ||
      !Object.keys(bookmakers as Record<string, unknown>).some(slug => slug.trim())) {
    return "ODDSPAPI_BOOKMAKER_ACCESS_MISSING";
  }

  const sportIds = Array.isArray(selected["sport_ids"])
    ? selected["sport_ids"].map(Number).filter(item => Number.isSafeInteger(item) && item > 0)
    : [];
  if (!sportIds.includes(10)) return "ODDSPAPI_SOCCER_ACCESS_NOT_INCLUDED";
  return null;
}

export function resolveOddsPapiAccountAccess(value: unknown): OddsPapiAccountAccess | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const account = value as Record<string, unknown>;
  const subscriptions = Array.isArray(account["subscriptions"])
    ? account["subscriptions"].filter((item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : [];
  const active = subscriptions.filter(item => item["is_active"] === true);
  if (!active.length) return null;

  const currentId = String(account["current_subscription_id"] ?? "").trim();
  let selected: Record<string, unknown> | undefined;
  if (currentId) {
    selected = active.find(item => String(item["subscription_id"] ?? "").trim() === currentId);
    if (!selected) return null;
  } else {
    // Without a current id, only a single active subscription is unambiguous.
    if (active.length !== 1) return null;
    selected = active[0];
  }
  if (!selected) return null;

  const subscriptionId = String(selected["subscription_id"] ?? currentId).trim();
  if (!subscriptionId) return null;
  const rawPrice = selected["price"];
  if (rawPrice !== null &&
      (typeof rawPrice !== "number" || !Number.isFinite(rawPrice) || rawPrice < 0)) return null;
  const subscriptionPrice = rawPrice as number | null;
  const requestLimit = selected["request_limit"];
  const requestCount = selected["request_count"];
  if (typeof requestLimit !== "number" || !Number.isSafeInteger(requestLimit) || requestLimit <= 0 ||
      typeof requestCount !== "number" || !Number.isSafeInteger(requestCount) ||
      requestCount < 0 || requestCount > requestLimit) return null;

  const bookmakers = selected["bookmakers"];
  if (!bookmakers || typeof bookmakers !== "object" || Array.isArray(bookmakers)) return null;
  const bookmakerSlugs = Object.keys(bookmakers as Record<string, unknown>)
    .map(slug => slug.trim())
    .filter(Boolean);
  if (!bookmakerSlugs.length) return null;
  const sportIds = Array.isArray(selected["sport_ids"])
    ? selected["sport_ids"].map(Number).filter(value => Number.isSafeInteger(value) && value > 0)
    : [];
  if (!sportIds.includes(10)) return null;

  return {
    subscription_id: subscriptionId,
    subscription_price: subscriptionPrice,
    is_free_plan: subscriptionPrice === null || subscriptionPrice === 0,
    request_limit: requestLimit,
    request_count: requestCount,
    bookmaker_slugs: bookmakerSlugs,
    sport_ids: sportIds,
  };
}


/**
 * Extract the machine-readable provider code from OddsPapi's documented
 * nested { error: { code, message, details } } response shape.
 */
export function oddsPapiErrorDetail(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "ODDSPAPI_PROVIDER_ERROR";
  }
  const body = value as Record<string, unknown>;
  const nested = body["error"] && typeof body["error"] === "object" &&
    !Array.isArray(body["error"])
    ? body["error"] as Record<string, unknown>
    : null;
  const fields = [
    nested?.["code"],
    nested?.["message"],
    nested?.["details"],
    typeof body["error"] === "string" ? body["error"] : null,
    body["message"],
  ];
  const detail = fields
    .map(item => String(item ?? "").trim())
    .filter(Boolean)
    .join(": ");
  return detail || "ODDSPAPI_PROVIDER_ERROR";
}

/**
 * Read OddsPapi's documented retryMs value from a nested RATE_LIMITED error.
 * Monthly REQUEST_LIMIT_EXCEEDED responses are not transient and return null.
 */
export function oddsPapiRateLimitRetryMs(value: unknown): number | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const nested = body["error"] && typeof body["error"] === "object" &&
    !Array.isArray(body["error"])
    ? body["error"] as Record<string, unknown>
    : null;
  if (String(nested?.["code"] ?? "") !== "RATE_LIMITED") return null;
  const retryMs = Number(nested?.["retryMs"]);
  if (!Number.isSafeInteger(retryMs) || retryMs < 0 || retryMs > 120_000) return null;
  return retryMs;
}

/** Redact OddsPapi credentials from provider/network errors before they enter logs or API diagnostics. */
export function redactOddsPapiSecret(value: unknown, apiKey: string): string {
  let message = String(value ?? "ODDSPAPI_PROVIDER_ERROR");
  const secret = apiKey.trim();
  if (secret) {
    for (const candidate of new Set([secret, encodeURIComponent(secret)])) {
      if (candidate) message = message.split(candidate).join("[REDACTED]");
    }
  }
  return message.replace(/(^|[?&\s])apiKey=[^&\s"'<>]+/gi, "$1apiKey=[REDACTED]");
}

/**
 * The historical-odds endpoint is unmetered, but the GLOBAL importer needs
 * one quota-metered market catalogue call plus one /fixtures discovery call
 * for each <10-day date window. A 2026 calendar year needs at most 42 such
 * calls. Keep 80 requests unavailable to live odds scans while G3 is pending.
 */
export const ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE = 80;

/**
 * Calculate the app-call ceiling after calls made elsewhere and a protected
 * reserve. The default retains the historical 10% safety reserve. Live odds
 * scans pass the larger G3 reserve; the historical discovery importer passes
 * zero so it can consume the quota intentionally reserved for it.
 */
export function calculateOddsPapiMonthlyAppRequestLimit(
  providerLimit: unknown,
  providerRequestCount: unknown,
  locallyTrackedCalls: unknown,
  protectedReserveRequests?: number,
  locallyTrackedAtProviderSnapshot?: number,
): number {
  const snapshotLocalCalls = locallyTrackedAtProviderSnapshot ?? locallyTrackedCalls;
  if (typeof providerLimit !== "number" || !Number.isSafeInteger(providerLimit) || providerLimit <= 0 ||
      typeof providerRequestCount !== "number" || !Number.isSafeInteger(providerRequestCount) ||
      providerRequestCount < 0 || providerRequestCount > providerLimit ||
      typeof locallyTrackedCalls !== "number" || !Number.isSafeInteger(locallyTrackedCalls) ||
      locallyTrackedCalls < 0 ||
      typeof snapshotLocalCalls !== "number" || !Number.isSafeInteger(snapshotLocalCalls) ||
      snapshotLocalCalls < 0 || snapshotLocalCalls > locallyTrackedCalls ||
      snapshotLocalCalls > providerRequestCount ||
      (protectedReserveRequests !== undefined &&
        (typeof protectedReserveRequests !== "number" ||
          !Number.isSafeInteger(protectedReserveRequests) ||
          protectedReserveRequests < 0))) return 0;

  // providerRequestCount is read once from /account and may be stale during a
  // multi-request scan. Compare it with the local call count captured at that
  // same instant, not with the increasing live counter, so external usage is
  // held constant for every reservation made during this scan.
  const callsUsedElsewhere = Math.max(0, providerRequestCount - snapshotLocalCalls);
  const protectedReserve = protectedReserveRequests === undefined
    ? Math.max(1, Math.ceil(providerLimit * 0.1))
    : Math.min(providerLimit, protectedReserveRequests);
  return Math.max(0, providerLimit - callsUsedElsewhere - protectedReserve);
}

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


/** Only API fixtures explicitly marked as soccer with available bookmaker prices are eligible for the odds fallback. */
export function hasOddsPapiSoccerFixtureOdds(value: Record<string, unknown>): boolean {
  return value["sportId"] === 10 && value["hasOdds"] === true;
}

/**
 * Apply the same approved product boundary to OddsPapi's world fixture catalogue
 * as the app's primary fixture feed. The provider catalogue is worldwide; the
 * selected Moneyball scope decides which subset can be joined to app fixtures.
 */
export function isOddsPapiSoccerFixtureInAppScope(
  value: Record<string, unknown>,
  scanScope: "europe" | "global",
): boolean {
  if (!hasOddsPapiSoccerFixtureOdds(value)) return false;
  const country = String(value["categoryName"] ?? "").trim();
  const competition = String(value["tournamentName"] ?? "").trim();
  const home = String(value["participant1Name"] ?? "").trim();
  const away = String(value["participant2Name"] ?? "").trim();
  if (!country || !competition || !home || !away || home === away) return false;
  if (isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
      isWomensTeam(home + " " + away + " " + competition)) return false;

  if (scanScope === "global") {
    // Includes approved non-European domestic leagues/cups and explicitly
    // allow-listed non-European continental club competitions; Egypt remains
    // excluded by the shared GLOBAL policy.
    return !isGeographicEuropeCountry(country) &&
      isEligibleApiFootballGlobalTargetCompetition(
        country,
        competition,
        getGlobalCompetitionTypeFromName(competition),
      );
  }
  return isGeographicEuropeCountry(country) &&
    isEligibleDomesticSeniorLeague(country, competition);
}

export interface OddsPapiMatchIdentity {
  home_team: string;
  away_team: string;
  country: string | null;
  competition: string | null;
  kickoff_at: string;
}

/**
 * Bind an OddsPapi fixture to a Moneyball fixture only when ordered teams,
 * explicit country + competition, pre-match status and near-identical UTC
 * kickoff all agree. Ambiguous metadata is not a match.
 */
export function oddsPapiFixtureMatchesApp(
  fixture: Record<string, unknown>,
  match: OddsPapiMatchIdentity,
  nowMs = Date.now(),
  maxKickoffDifferenceMs = 30 * 60 * 1000,
): boolean {
  const providerHome = fixture["participant1Name"];
  const providerAway = fixture["participant2Name"];
  const homeKey = oddsPapiTeamKey(match.home_team);
  const awayKey = oddsPapiTeamKey(match.away_team);
  const sameHome = Boolean(homeKey) &&
    (homeKey === oddsPapiTeamKey(providerHome) || teamNamesMatch(match.home_team, providerHome));
  const sameAway = Boolean(awayKey) &&
    (awayKey === oddsPapiTeamKey(providerAway) || teamNamesMatch(match.away_team, providerAway));
  if (!sameHome || !sameAway) return false;
  if (!sameFixtureCompetitionScope(match, fixture["categoryName"], fixture["tournamentName"])) return false;

  if (!Number.isFinite(nowMs) || !Number.isFinite(maxKickoffDifferenceMs) ||
      maxKickoffDifferenceMs < 0) return false;
  const start = Date.parse(String(fixture["startTime"] ?? ""));
  const kickoff = Date.parse(match.kickoff_at);
  if (!Number.isFinite(start) || !Number.isFinite(kickoff) ||
      start <= nowMs || Math.abs(start - kickoff) > maxKickoffDifferenceMs) return false;

  const rawStatusId = fixture["statusId"];
  if ((typeof rawStatusId !== "number" && typeof rawStatusId !== "string") ||
      String(rawStatusId).trim() === "") return false;
  const statusId = Number(rawStatusId);
  return Number.isSafeInteger(statusId) && statusId === 0;
}

/** Only supported standard full-time soccer markets are admitted from the catalogue. */
const ODDSPAPI_STANDARD_SOCCER_MARKET_TYPES = new Set([
  "1x2",
  "doublechance",
  "bothteamsscore",
  "totals",
]);

function normalizeOddsPapiMarketType(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function isOddsPapiStandardSoccerMarket(value: Record<string, unknown>): boolean {
  const marketType = normalizeOddsPapiMarketType(value["marketType"]);
  const rawHandicap = value["handicap"];
  const hasNoHandicap = rawHandicap == null || String(rawHandicap).trim() === "" ||
    (Number.isFinite(Number(rawHandicap)) && Number(rawHandicap) === 0);
  return value["sportId"] === 10 &&
    value["playerProp"] === false &&
    String(value["period"] ?? "").trim().toLowerCase() === "fulltime" &&
    ODDSPAPI_STANDARD_SOCCER_MARKET_TYPES.has(marketType) &&
    (marketType === "totals" || hasNoHandicap);
}

export function mapOddsPapiSelection(
  market: Record<string, unknown>,
  outcomeName: string,
): { market: "1X2" | "DOUBLE_CHANCE" | "GOALS"; selection: string } | null {
  const rawMarketType = String(market["marketType"] ?? "").trim();
  const hasMarketType = rawMarketType.length > 0;
  const type = normalizeOddsPapiMarketType(rawMarketType);
  const name = String(market["marketName"] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const outcome = outcomeName.toLowerCase().trim().replace(/\s+/g, " ");
  const period = normalizeOddsPapiMarketType(market["period"]);
  if (period !== "fulltime") return null;

  // If the provider supplies a canonical marketType, it takes precedence over
  // translated labels. Name-only compatibility is allowed only when the type
  // is genuinely absent, never when a different market type is present.
  if (type === "1x2" || (!hasMarketType &&
      (name === "full time result" || name === "full-time result" || name === "match winner"))) {
    const selection = ["1", "home", "home win", "home team"].includes(outcome)
      ? "1"
      : ["x", "draw", "the draw", "tie"].includes(outcome)
        ? "X"
        : ["2", "away", "away win", "away team"].includes(outcome)
          ? "2"
          : null;
    return selection ? { market: "1X2", selection } : null;
  }

  if (type === "doublechance" || (!hasMarketType && name === "double chance")) {
    const compact = outcome.replace(/[^a-z0-9]+/g, "");
    const selection = ["1x", "homedraw", "homeordraw"].includes(compact)
      ? "1X"
      : ["x2", "drawaway", "draworaway"].includes(compact)
        ? "X2"
        : ["12", "homeaway", "homeoraway"].includes(compact)
          ? "12"
          : null;
    return selection ? { market: "DOUBLE_CHANCE", selection } : null;
  }

  if (type === "bothteamsscore" || (!hasMarketType &&
      (name === "both teams to score" || name === "btts"))) {
    return ["yes", "both teams to score yes"].includes(outcome)
      ? { market: "GOALS", selection: "BTTS_YES" }
      : ["no", "both teams to score no"].includes(outcome)
        ? { market: "GOALS", selection: "BTTS_NO" }
        : null;
  }

  // Only "totals" is match-goals. Corners, bookings, shots and team totals
  // are distinct canonical markets even when their outcomes say Over/Under.
  if (type === "totals" || (!hasMarketType &&
      (name === "total goals" || name === "over under" || name === "over under full time"))) {
    const outcomeMatch = outcome.match(/^(over|under)(?:\s+([0-9]+(?:[.,][0-9]+)?))?$/);
    if (!outcomeMatch) return null;
    const direction = outcomeMatch[1] === "over" ? "OVER" : "UNDER";
    const outcomeLine = outcomeMatch[2]?.replace(",", ".");
    const rawHandicap = market["handicap"];
    const handicapLine = rawHandicap == null || String(rawHandicap).trim() === ""
      ? null
      : /^\d+(?:[.,]\d+)?$/.test(String(rawHandicap).trim())
        ? String(rawHandicap).trim().replace(",", ".")
        : null;
    if (rawHandicap != null && handicapLine == null) return null;
    if (outcomeLine && handicapLine && outcomeLine !== handicapLine) return null;
    const line = handicapLine ?? outcomeLine ?? "";
    return ["1.5", "2.5", "3.5"].includes(line)
      ? { market: "GOALS", selection: direction + "_" + line }
      : null;
  }

  return null;
}

/** Revalidate persisted OddsPapi cache rows against the source market metadata. */
export function isOddsPapiStoredQuoteMappingValid(
  rawQuote: unknown,
  mappedMarket: unknown,
  mappedSelection: unknown,
): boolean {
  if (typeof rawQuote !== "string" || !rawQuote.trim()) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(rawQuote); } catch { return false; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const raw = parsed as Record<string, unknown>;
  const market = raw["market"];
  if (!market || typeof market !== "object" || Array.isArray(market)) return false;
  const marketRecord = market as Record<string, unknown>;
  if (!isOddsPapiStandardSoccerMarket(marketRecord)) return false;

  const type = normalizeOddsPapiMarketType(marketRecord["marketType"]);
  const normalizedMarket = String(mappedMarket ?? "").trim().toUpperCase();
  const normalizedSelection = String(mappedSelection ?? "").trim().toUpperCase();
  const expectedType = normalizedMarket === "1X2" ? "1x2"
    : normalizedMarket === "DOUBLE_CHANCE" ? "doublechance"
    : normalizedMarket === "GOALS" && normalizedSelection.startsWith("BTTS_") ? "bothteamsscore"
    : normalizedMarket === "GOALS" && /^(OVER|UNDER)_/.test(normalizedSelection) ? "totals"
    : "";
  if (!expectedType || type !== expectedType) return false;

  const rawHandicap = marketRecord["handicap"];
  const hasNoHandicap = rawHandicap == null || String(rawHandicap).trim() === "" ||
    (Number.isFinite(Number(rawHandicap)) && Number(rawHandicap) === 0);
  const validSelection = expectedType === "1x2"
    ? ["1", "X", "2"].includes(normalizedSelection)
    : expectedType === "doublechance"
      ? ["1X", "X2", "12"].includes(normalizedSelection)
      : expectedType === "bothteamsscore"
        ? ["BTTS_YES", "BTTS_NO"].includes(normalizedSelection)
        : /^(OVER|UNDER)_(1\.5|2\.5|3\.5)$/.test(normalizedSelection);
  if (!validSelection || (expectedType !== "totals" && !hasNoHandicap)) return false;

  const outcome = raw["outcome"];
  const outcomeName = outcome && typeof outcome === "object" && !Array.isArray(outcome)
    ? (outcome as Record<string, unknown>)["outcomeName"] : null;
  if (typeof outcomeName !== "string" || !outcomeName.trim()) {
    if (expectedType !== "totals") return true;
    const line = Number(String(rawHandicap ?? "").trim().replace(",", "."));
    const expectedLine = Number(normalizedSelection.split("_")[1]);
    return Number.isFinite(line) && line === expectedLine;
  }
  const remapped = mapOddsPapiSelection(marketRecord, outcomeName);
  return remapped?.market === normalizedMarket && remapped.selection === normalizedSelection;
}

/**
 * OddsPapi changedAt/bookmakerChangedAt describe the last price movement.
 * Its freshness documentation explicitly says an old timestamp is not stale
 * while bookmakerIsActive, marketActive and price.active are all true.
 * Validate the timestamp's shape and clock direction only; use the live active
 * flags plus our just-captured snapshot time for quote freshness.
 */
export function isValidOddsPapiChangedAt(value: unknown, now = Date.now()): boolean {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp <= now;
}
