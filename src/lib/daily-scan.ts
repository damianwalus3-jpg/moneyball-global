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

export interface DailyScanIdentity {
  scan_date?: unknown;
  source?: unknown;
  europe_scan_completed_today?: unknown;
}

/**
 * Run the daily browser scan when today's record is absent or was created by
 * the legacy/incomplete fixture source. This lets a newly deployed full scan
 * replace the same-day FootyNomad run once, without repeated scans.
 */
export function shouldRunEuropeDailyScan(
  latest: DailyScanIdentity | null | undefined,
  today: string,
): boolean {
  if (latest?.europe_scan_completed_today === true ||
      String(latest?.europe_scan_completed_today ?? "").toLowerCase() === "true") return false;
  return String(latest?.scan_date ?? "") !== today ||
    String(latest?.source ?? "") !== EUROPE_DAILY_SCAN_SOURCE;
}


/**
 * Run coupon validation when pagination is complete, or when the D1 store
 * already contains fresh provider quotes from an earlier completed scan.
 * The coupon API revalidates exact quote identity, freshness and every policy
 * gate; this only avoids blocking that safe attempt on a failed new page fetch.
 * An explicitly incomplete requested team-history batch remains a hard block.
 */
export function canGenerateAutomaticCouponsAfterScan(input: {
  oddsComplete?: boolean | null | undefined;
  historyComplete?: boolean | null | undefined;
  freshBookmakerQuotes?: number | null | undefined;
}): boolean {
  const hasFreshStoredQuotes =
    typeof input.freshBookmakerQuotes === "number" &&
    Number.isSafeInteger(input.freshBookmakerQuotes) &&
    input.freshBookmakerQuotes > 0;
  return input.historyComplete !== false &&
    (input.oddsComplete !== false || hasFreshStoredQuotes);
}
