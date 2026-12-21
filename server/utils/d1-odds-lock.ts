export interface ExistingPredictionQuote {
  id: string;
  match_id: string;
  model_version: string | null;
  market: string;
  selection: string;
  odds: number | null;
  created_at: string;
  verdict?: string | null;
  rejection_reason?: string | null;
  settlement_status?: string | null;
  verified?: boolean | number;
  data_coverage: Record<string, unknown> | string | null;
  storage?: "main" | "a" | "b";
}

export interface FrozenPredictionQuote extends ExistingPredictionQuote {
  odds: number;
  odds_source: string;
  odds_bookmaker: string;
  odds_captured_at: string;
  odds_locked_at: string | null;
}


function parseCoverage(value: ExistingPredictionQuote["data_coverage"]): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function asFrozenPredictionQuote(row: ExistingPredictionQuote, nowMs = Date.now()): FrozenPredictionQuote | null {
  const odds = Number(row.odds);
  const coverage = parseCoverage(row.data_coverage);
  if (!coverage || !Number.isFinite(odds) || odds <= 1) return null;

  const source = String(coverage["odds_source"] ?? "").trim();
  const bookmaker = String(coverage["odds_bookmaker"] ?? "").trim();
  const capturedAt = String(coverage["odds_captured_at"] ?? "").trim();
  const capturedMs = Date.parse(capturedAt);
  const polledAt = String(coverage["odds_provider_polled_at"] ?? "").trim();
  const priceAt = String(coverage["odds_price_timestamp"] ?? "").trim();
  const polledMs = Date.parse(polledAt);
  const priceMs = Date.parse(priceAt);
  const manualSource = source.toLowerCase() === "manual";
  const phase = String(coverage["odds_phase"] ?? "").toLowerCase();
  const status = String(coverage["odds_status"] ?? "").toUpperCase();
  const suspended = coverage["odds_suspended"] === true ||
    String(coverage["odds_suspended"] ?? "").toLowerCase() === "true";
  const identifiedBookmaker = Boolean(bookmaker) && !/^(unknown|n\/a|none|null)$/i.test(bookmaker);
  const manualUrl = String(coverage["odds_source_url"] ?? "").trim();
  const validManualUrl = source.toLowerCase() !== "manual" || /^https?:\/\/[^\s]+$/i.test(manualUrl);

  if (!source || /tipsaudit|fair.?market|fair.?odds|strikerapi/i.test(source) ||
      !identifiedBookmaker || !validManualUrl || !Number.isFinite(capturedMs) || capturedMs > nowMs || phase !== "prematch" ||
      status !== "CONFIRMED" || suspended ||
      (!manualSource && (
        !Number.isFinite(polledMs) || polledMs > nowMs ||
        !Number.isFinite(priceMs) || priceMs > nowMs
      ))) {
    return null;
  }

  return {
    ...row,
    odds,
    odds_source: source,
    odds_bookmaker: bookmaker,
    odds_captured_at: capturedAt,
    odds_locked_at: typeof coverage["odds_locked_at"] === "string"
      ? String(coverage["odds_locked_at"])
      : null,
  };
}

function compareCreatedAt(left: ExistingPredictionQuote, right: ExistingPredictionQuote): number {
  const a = Date.parse(left.created_at);
  const b = Date.parse(right.created_at);
  const av = Number.isFinite(a) ? a : Number.MAX_SAFE_INTEGER;
  const bv = Number.isFinite(b) ? b : Number.MAX_SAFE_INTEGER;
  return av - bv || left.id.localeCompare(right.id);
}

/**
 * Return the earliest confirmed bookmaker-price prediction for a match/market/selection.
 * Once the first valid price has been stored on a prediction, later scans must not
 * replace it with a newer provider quote.
 */
export function findFrozenPredictionQuote(
  rows: ExistingPredictionQuote[],
  matchId: string,
  market: string,
  selection: string,
  modelVersion: string,
): FrozenPredictionQuote | null {
  const candidates = rows
    .filter((row) =>
      row.match_id === matchId &&
      row.model_version === modelVersion &&
      row.market.toUpperCase() === market.toUpperCase() &&
      row.selection.toUpperCase() === selection.toUpperCase(),
    )
    .sort(compareCreatedAt);

  for (const row of candidates) {
    const frozen = asFrozenPredictionQuote(row);
    if (frozen) return frozen;
  }
  return null;
}


/**
 * Return a still-pending, rejected forecast whose only blocker was the absence
 * of a fresh quote. When a later scan finally receives a valid price, the
 * caller can update this row instead of creating a second prediction for the
 * same model/match/market/selection.
 */
export function findReusableUnpricedPrediction(
  rows: ExistingPredictionQuote[],
  matchId: string,
  market: string,
  selection: string,
  modelVersion: string,
): ExistingPredictionQuote | null {
  const candidates = rows
    .filter((row) =>
      row.match_id === matchId &&
      row.model_version === modelVersion &&
      row.market.toUpperCase() === market.toUpperCase() &&
      row.selection.toUpperCase() === selection.toUpperCase() &&
      asFrozenPredictionQuote(row) === null &&
      String(row.verdict ?? "").toUpperCase() === "ODRZUCONY" &&
      String(row.rejection_reason ?? "") === "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji." &&
      String(row.settlement_status ?? "pending").toLowerCase() === "pending" &&
      !(row.verified === true || Number(row.verified) === 1),
    )
    .sort(compareCreatedAt);
  return candidates[candidates.length - 1] ?? null;
}

/** Return the newest no-price forecast so repeated scans do not create duplicate rejects. */
export function hasPriorUnpricedPrediction(
  rows: ExistingPredictionQuote[],
  matchId: string,
  market: string,
  selection: string,
  modelVersion: string,
): boolean {
  return rows.some((row) =>
    row.match_id === matchId &&
    row.model_version === modelVersion &&
    row.market.toUpperCase() === market.toUpperCase() &&
    row.selection.toUpperCase() === selection.toUpperCase() &&
    !asFrozenPredictionQuote(row),
  );
}


/** In a partial odds scan, a missing quote may simply be on a later page. */
export function shouldDeferUnpricedPredictionUntilOddsComplete(
  oddsPaginationComplete: boolean,
  quoteAvailable: boolean,
): boolean {
  return !oddsPaginationComplete && !quoteAvailable;
}
