import {
  isFreshConfirmedManualQuote,
  isFreshConfirmedProviderQuote,
} from "../../supabase/functions/_shared/provider-odds-validation";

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

export interface CurrentDecisionQuoteSnapshotOption {
  id: string;
  odds: number;
  provider: string;
  bookmaker: string;
  phase: string;
  suspended: boolean;
  mapped_market: string;
  mapped_selection: string;
  captured_at: string;
  provider_polled_at: string;
  price_timestamp: string;
}

/**
 * Build a new scan-decision quote snapshot without mutating the prediction's
 * immutable first-confirmed odds lock. This is used for both new and frozen
 * predictions so a repeat scan can refresh coupon-eligible evidence.
 */
export function buildDecisionQuoteSnapshotCoverage(
  quote: CurrentDecisionQuoteSnapshotOption | null,
  options: readonly CurrentDecisionQuoteSnapshotOption[],
  decidedAt: string,
  market: string,
  selection: string,
): Record<string, unknown> {
  if (!quote) {
    return {
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_decided_at: null,
      decision_quote_market: market,
      decision_quote_selection: selection,
      decision_quote_options_complete: false,
      decision_quote_options: [],
      decision_quote_odds: null,
      decision_quote_source: null,
      decision_quote_bookmaker: null,
      decision_quote_id: null,
      decision_quote_captured_at: null,
      decision_quote_provider_polled_at: null,
      decision_quote_price_timestamp: null,
      decision_quote_phase: null,
      decision_quote_suspended: null,
    };
  }
  return {
    decision_quote_status: "FRESH_CONFIRMED",
    decision_quote_decided_at: decidedAt,
    decision_quote_market: market,
    decision_quote_selection: selection,
    decision_quote_options_complete: options.length <= 30,
    decision_quote_options: options.slice(0, 30).map((option) => ({
      id: option.id,
      odds: Number(option.odds),
      provider: option.provider,
      bookmaker: option.bookmaker,
      phase: option.phase,
      suspended: option.suspended,
      mapped_market: option.mapped_market,
      mapped_selection: option.mapped_selection,
      captured_at: option.captured_at,
      provider_polled_at: option.provider_polled_at,
      price_timestamp: option.price_timestamp,
    })),
    decision_quote_odds: Number(quote.odds),
    decision_quote_source: quote.provider,
    decision_quote_bookmaker: quote.bookmaker,
    decision_quote_id: quote.id,
    decision_quote_captured_at: quote.captured_at,
    decision_quote_provider_polled_at: quote.provider_polled_at,
    decision_quote_price_timestamp: quote.price_timestamp,
    decision_quote_phase: quote.phase,
    decision_quote_suspended: quote.suspended,
  };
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

/**
 * A frozen quote remains immutable audit evidence forever, but it can support
 * a new approval decision only while the original provider observation is
 * currently fresh. OddsPapi's last-change timestamp may be old if the active
 * quote has just been polled; the shared validator handles that provider rule.
 */
export function isFrozenPredictionQuoteFresh(
  row: ExistingPredictionQuote,
  nowMs = Date.now(),
): boolean {
  const frozen = asFrozenPredictionQuote(row, nowMs);
  if (!frozen) return false;
  const coverage = parseCoverage(row.data_coverage);
  if (!coverage) return false;

  if (frozen.odds_source.toLowerCase() === "manual") {
    return isFreshConfirmedManualQuote(frozen.odds, coverage, nowMs);
  }

  return isFreshConfirmedProviderQuote({
    odds: frozen.odds,
    bookmaker: frozen.odds_bookmaker,
    provider: frozen.odds_source,
    phase: coverage["odds_phase"],
    suspended: coverage["odds_suspended"] === true ||
      String(coverage["odds_suspended"] ?? "").toLowerCase() === "true",
    mapped_market: frozen.market,
    mapped_selection: frozen.selection,
    captured_at: frozen.odds_captured_at,
    provider_polled_at: coverage["odds_provider_polled_at"],
    price_timestamp: coverage["odds_price_timestamp"],
  }, nowMs);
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


/** A pending rejected model row may be re-evaluated; approved or settled rows stay immutable. */
export function isPendingRejectedPrediction(row: ExistingPredictionQuote): boolean {
  const verdict = String(row.verdict ?? "").trim().toUpperCase();
  return (verdict === "ODRZUCONY" || verdict === "") &&
    String(row.settlement_status ?? "pending").trim().toLowerCase() === "pending" &&
    !(row.verified === true || Number(row.verified) === 1);
}

/**
 * Return the latest still-pending rejected forecast that has no valid frozen
 * bookmaker quote. A later scan must refresh this row with its current model
 * probability, history coverage and rejection reason (or upgrade it when a
 * valid quote arrives), rather than suppressing new analysis or duplicating it.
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
      isPendingRejectedPrediction(row),
    )
    .sort(compareCreatedAt);
  return candidates[candidates.length - 1] ?? null;
}

/** In a partial odds scan, a missing quote may simply be on a later page. */
export function shouldDeferUnpricedPredictionUntilOddsComplete(
  oddsPaginationComplete: boolean,
  quoteAvailable: boolean,
): boolean {
  return !oddsPaginationComplete && !quoteAvailable;
}
