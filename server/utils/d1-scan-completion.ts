export interface D1ScanCompletion {
  oddsComplete: boolean;
  historyComplete: boolean;
  oddsPagesFetched: number | null;
  oddsPagesTotal: number | null;
  analysisOnly: boolean;
  automaticCouponGenerationReady: boolean;
}

/**
 * The scan_runs table predates browser odds pagination and records its detail
 * in the durable notes field. Parse that authoritative audit text. For EUROPA,
 * pagination completeness remains an audit/recovery signal: the coupon planner
 * must still inspect any exact immutable prematch observations already stored
 * in D1. The authoritative coupon writer independently revalidates the exact
 * price, market, selection, calibrated probability, EV and verified history.
 * GLOBAL retains its separate previous readiness policy.
 */
export function readD1ScanCompletion(
  notesValue: unknown,
  statusValue: unknown,
  scope: "europe" | "global" = "global",
): D1ScanCompletion {
  const notes = String(notesValue ?? "");
  const status = String(statusValue ?? "").trim().toLowerCase();
  const analysisOnly = notes.includes("SCAN_MODE=GLOBAL_BETA_ANALYSIS_ONLY");
  const oddsMatch = notes.match(/kursy strony:\s*(\d+)\s*\/\s*(\d+)\s*\((pełne|częściowo)\)/i);
  const oddsPagesFetched = oddsMatch ? Number(oddsMatch[1]) : null;
  const oddsPagesTotal = oddsMatch ? Number(oddsMatch[2]) : null;
  const oddsComplete = !oddsMatch || (
    oddsMatch[3]?.toLocaleLowerCase("pl-PL") === "pełne" &&
    Number.isSafeInteger(oddsPagesFetched) &&
    Number.isSafeInteger(oddsPagesTotal) &&
    oddsPagesFetched === oddsPagesTotal
  );
  const historyMatch = notes.match(/history_complete\s*=\s*(true|false)/i);
  const historyComplete = !historyMatch || historyMatch[1]?.toLowerCase() === "true";
  return {
    oddsComplete,
    historyComplete,
    oddsPagesFetched,
    oddsPagesTotal,
    analysisOnly,
    // EUROPA checks already-stored prematch observations even when new odds
    // pagination is partial. GLOBAL's prior readiness gate is unchanged.
    automaticCouponGenerationReady: !analysisOnly && status === "completed" &&
      (scope === "europe" || oddsComplete),
  };
}

/**
 * Validate the browser's odds-page completion claim. A missing flag, invalid
 * counters, a page-count mismatch or a zero-page result for a non-empty slate
 * must fail closed; otherwise a partial scan could be mistaken for full odds
 * coverage and permanently save false missing-price rejections.
 */
export function hasCompleteOddsPagination(input: {
  complete: unknown;
  pagesFetched: unknown;
  pagesTotal: unknown;
  eligibleFixtures: unknown;
}): boolean {
  const fetched = input.pagesFetched;
  const total = input.pagesTotal;
  const fixtures = input.eligibleFixtures;
  if (input.complete !== true ||
      typeof fetched !== "number" || !Number.isSafeInteger(fetched) || fetched < 0 ||
      typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 ||
      typeof fixtures !== "number" || !Number.isSafeInteger(fixtures) || fixtures < 0 ||
      fetched !== total) return false;
  return total > 0 || fixtures === 0;
}
