import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";

export type MoneyballMatchScope = "europe" | "global";

export function isMoneyballMatchInScope(input: {
  country?: unknown;
  competition?: unknown;
  scanSource?: unknown;
  hasGlobalAnalysisPrediction?: boolean;
}, scope: MoneyballMatchScope): boolean {
  const scanIsGlobal = String(input.scanSource ?? "").includes("Global Beta");
  const isGlobal = scanIsGlobal || input.hasGlobalAnalysisPrediction === true;
  if (scope === "global") return isGlobal;

  // Fixtures are shared across scopes; their latest scan source can change.
  // Use the canonical M49 geographic boundary and explicit UEFA exception.
  return isGeographicEuropeCountry(input.country) ||
    /\buefa\b/i.test(String(input.competition ?? ""));
}

export const EUROPE_DAILY_SCAN_SOURCE = "API-Football Europe + D1 Poisson";

/**
 * A completed today's scan has already rebuilt its predictions using verified
 * D1 history, the shared Europe archive and committed quotes. Do not immediately
 * rerun that expensive evidence refresh before coupon selection. Keep the
 * refresh enabled for later evidence changes; JUTRO and GLOBAL never use it.
 */
export function shouldRefreshEuropeanCouponEvidence(input: {
  refreshEnabled?: boolean;
  scope: "europe" | "global";
  scanRunId: string | null;
  bootstrapG6?: boolean;
  targetDate: string;
  today: string;
}): boolean {
  return input.refreshEnabled === true &&
    input.scope === "europe" &&
    Boolean(input.scanRunId) &&
    input.bootstrapG6 !== true &&
    input.targetDate === input.today;
}

export interface DailyScanIdentity {
  scan_date?: unknown;
  source?: unknown;
  europe_scan_completed_today?: unknown;
  europe_scan_today?: {
    started_at?: unknown;
    completed_at?: unknown;
    status?: unknown;
  } | null;
}

/** EUROPA refreshes fixtures and bookmaker odds every thirty minutes while its page is active. */
export const EUROPE_DAILY_SCAN_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
export const EUROPE_DAILY_SCAN_STALE_STARTED_MS = 10 * 60 * 1000;

/**
 * Keep the page clock running whenever an active scan can become due without
 * another user interaction. EUROPA today needs this for its 10-minute stale-run
 * lease and 30-minute refresh; GLOBAL keeps its existing active-page cadence.
 */
export function shouldKeepDailyScanClockActive(input: {
  scope: MoneyballMatchScope;
  dayMode: "today" | "tomorrow";
  oddsContinuationPending: boolean;
}): boolean {
  // EUROPA has no page-entry or timer-driven provider work. Its scan and
  // history requests are exclusively user initiated; only GLOBAL keeps its
  // existing active-page scheduling clock.
  return input.oddsContinuationPending || input.scope === "global";
}

/**
 * Run the initial full EUROPA scan when today's record is absent/legacy, then
 * refresh the active browser view at the same conservative three-hour cadence
 * as GLOBAL. Failed or still-started runs require an explicit manual retry.
 * A Worker termination may occur after provider pages were fetched; the D1
 * client replays its saved IndexedDB payload on that action without spending
 * API-Football quota again. Old payloads with only europe_scan_completed_today
 * retain their once-daily behavior to avoid accidental repeated scans.
 */
export function shouldRunEuropeDailyScan(
  latest: DailyScanIdentity | null | undefined,
  today: string,
  nowMs = Date.now(),
): boolean {
  const scanDate = String(latest?.scan_date ?? "");
  const source = String(latest?.source ?? "");
  const europeScan = latest?.europe_scan_today;
  // The latest overall scan may belong to GLOBAL. The nested EUROPA identity
  // is the authoritative cadence clock for this scope and must not be reset
  // merely because another scope completed more recently.
  if (europeScan) {
    const status = String(europeScan.status ?? "").trim().toLowerCase();
    const startedAt = Date.parse(String(europeScan.started_at ?? ""));
    if (status === "started" || status === "failed" || status === "partial") {
      // Do not automatically call the provider again after an interrupted or
      // failed scan. The user must explicitly retry; runD1DailyScan replays
      // its staged provider payload without making duplicate API requests.
      return false;
    }
    if (status === "completed") {
      const completedAt = Date.parse(String(europeScan.completed_at ?? ""));
      const lastRunAt = Number.isFinite(completedAt) ? completedAt : startedAt;
      if (!Number.isFinite(lastRunAt)) return false;
      return nowMs - lastRunAt >= EUROPE_DAILY_SCAN_REFRESH_INTERVAL_MS;
    }
    return false;
  }
  if (latest?.europe_scan_completed_today === true ||
      String(latest?.europe_scan_completed_today ?? "").toLowerCase() === "true") return false;
  return scanDate !== today || source !== EUROPE_DAILY_SCAN_SOURCE;
}


/**
 * Run coupon validation when pagination is complete, or when the D1 store
 * already contains fresh provider quotes from an earlier completed scan.
 * The coupon API revalidates exact quote identity, freshness and every policy
 * gate; this only avoids blocking that safe attempt on a failed new page fetch.
 * An explicitly incomplete requested team-history batch remains a hard block by default.
 * GLOBAL's browser history lookup is only a supplement: each GLOBAL prediction
 * already carries its own verified same-country history counts and is checked
 * independently before coupon planning. Pass historyRequired=false for that scope.
 */
export function canGenerateAutomaticCouponsAfterScan(input: {
  oddsComplete?: boolean | null | undefined;
  historyComplete?: boolean | null | undefined;
  /** Defaults to true; false only when this history request is an optional supplement. */
  historyRequired?: boolean | null | undefined;
  freshBookmakerQuotes?: number | null | undefined;
  /** EUROPA may write a separate no-stake statistical coupon sample without waiting for bookmaker pagination. */
  allowStatisticalCouponsWithoutOdds?: boolean | null | undefined;
}): boolean {
  const hasFreshStoredQuotes =
    typeof input.freshBookmakerQuotes === "number" &&
    Number.isSafeInteger(input.freshBookmakerQuotes) &&
    input.freshBookmakerQuotes > 0;
  const requiredHistoryIsIncomplete = input.historyRequired !== false && input.historyComplete === false;
  const oddsGatePasses = input.allowStatisticalCouponsWithoutOdds === true ||
    input.oddsComplete !== false || hasFreshStoredQuotes;
  return !requiredHistoryIsIncomplete && oddsGatePasses;
}


/**
 * GLOBAL can continue on the independent server-side PropLine feed when the
 * local API-Football key is absent or its browser quota cursor is blocked.
 * EUROPA deliberately does not use this fallback and keeps its existing gate.
 */
export function shouldUseIndependentGlobalOdds(input: {
  localApiKeySaved: boolean;
  apiFootballQuotaBlocked: boolean;
}): boolean {
  // A local browser key may still use the phone's own egress when the
  // Worker-side shared-IP cooldown is active. Without a local key, prefer the
  // configured Worker API-Football key whenever its shared breaker is clear;
  // the D1 client selects PropLine only when that breaker is active.
  return !input.localApiKeySaved && input.apiFootballQuotaBlocked;
}

/** API-Football pre-match odds are refreshed every three hours; keep the active GLOBAL view on that cadence. */
export const GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000;
export const GLOBAL_DAILY_SCAN_STALE_STARTED_MS = 10 * 60 * 1000;

export interface GlobalDailyScanIdentity {
  global_scan_today?: {
    started_at?: unknown;
    completed_at?: unknown;
    status?: unknown;
  } | null;
}

/**
 * Refresh GLOBAL only while its scope is active in the signed-in browser.
 * A missing same-day GLOBAL scan is due immediately. Running scans get a
 * ten-minute lease before the browser may retry/resume; completed or failed
 * scans are refreshed at the provider's three-hour odds cadence.
 */
export function shouldRunGlobalDailyScan(
  latest: GlobalDailyScanIdentity | null | undefined,
  nowMs = Date.now(),
): boolean {
  const scan = latest?.global_scan_today;
  if (!scan) return true;

  const status = String(scan.status ?? "").trim().toLowerCase();
  const startedAt = Date.parse(String(scan.started_at ?? ""));
  if (status === "started") {
    return !Number.isFinite(startedAt) || nowMs - startedAt >= GLOBAL_DAILY_SCAN_STALE_STARTED_MS;
  }

  const completedAt = Date.parse(String(scan.completed_at ?? ""));
  const lastRunAt = Number.isFinite(completedAt) ? completedAt : startedAt;
  if (!Number.isFinite(lastRunAt)) return true;
  return nowMs - lastRunAt >= GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS;
}
