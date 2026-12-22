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


/** Do not build coupon packages from a scan whose odds or requested history is incomplete. */
export function canGenerateAutomaticCouponsAfterScan(input: {
  oddsComplete?: boolean | null | undefined;
  historyComplete?: boolean | null | undefined;
}): boolean {
  return input.oddsComplete !== false && input.historyComplete !== false;
}
