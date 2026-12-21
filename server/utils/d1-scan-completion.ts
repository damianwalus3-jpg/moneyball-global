export interface D1ScanCompletion {
  oddsComplete: boolean;
  historyComplete: boolean;
  oddsPagesFetched: number | null;
  oddsPagesTotal: number | null;
  automaticCouponGenerationReady: boolean;
}

/**
 * The scan_runs table predates browser odds pagination and records its detail
 * in the durable notes field. Parse that authoritative audit text so a client
 * cannot start coupon generation while the local browser is still fetching
 * pages or while a requested history batch is incomplete.
 */
export function readD1ScanCompletion(
  notesValue: unknown,
  statusValue: unknown,
): D1ScanCompletion {
  const notes = String(notesValue ?? "");
  const status = String(statusValue ?? "").trim().toLowerCase();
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
    automaticCouponGenerationReady: status === "completed" && oddsComplete && historyComplete,
  };
}
