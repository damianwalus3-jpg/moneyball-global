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
