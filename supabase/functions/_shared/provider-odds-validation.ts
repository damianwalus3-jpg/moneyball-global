export type ProviderOddsQuote = {
  odds?: unknown;
  bookmaker?: unknown;
  provider?: unknown;
  phase?: unknown;
  suspended?: unknown;
  mapped_market?: unknown;
  mapped_selection?: unknown;
  captured_at?: unknown;
  price_timestamp?: unknown;
  provider_polled_at?: unknown;
};

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function freshTimestamp(value: unknown, nowMs: number): boolean {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp <= nowMs && nowMs - timestamp <= SIX_HOURS_MS;
}

function hasBookmaker(value: unknown): boolean {
  const name = String(value ?? "").trim();
  return name.length > 0 && !/^(unknown|n\/a|none|null)$/i.test(name);
}

/** Accepts fresh pre-match quotes from any named bookmaker returned by a provider.
 * Market mapping, valid price, unsuspended state and all timestamps remain mandatory.
 */
export function isFreshConfirmedProviderQuote(quote: ProviderOddsQuote, nowMs = Date.now()): boolean {
  const provider = String(quote.provider ?? "").trim();
  const market = String(quote.mapped_market ?? "").trim().toUpperCase();
  const selection = String(quote.mapped_selection ?? "").trim();
  const captured = quote.captured_at;
  const polled = quote.provider_polled_at ?? captured;
  const priced = quote.price_timestamp ?? polled ?? captured;
  return Number(quote.odds) > 1
    && hasBookmaker(quote.bookmaker)
    && provider.length > 0
    && !/(tipsaudit|fair.?market|strikerapi)/i.test(provider)
    && String(quote.phase ?? "").trim().toLowerCase() === "prematch"
    && quote.suspended === false
    && ["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market)
    && selection.length > 0
    && freshTimestamp(captured, nowMs)
    && freshTimestamp(polled, nowMs)
    && freshTimestamp(priced, nowMs);
}

/** Backwards-compatible alias; Belgian-only filtering is intentionally retired. */
export function isFreshConfirmedBelgianProviderQuote(quote: ProviderOddsQuote, nowMs = Date.now()): boolean {
  return isFreshConfirmedProviderQuote(quote, nowMs);
}

/** Most recently captured valid quote wins; bookmaker name is only a stable tie-breaker. */
export function compareProviderQuotes(left: ProviderOddsQuote, right: ProviderOddsQuote): number {
  const leftTime = Date.parse(String(left.captured_at ?? ""));
  const rightTime = Date.parse(String(right.captured_at ?? ""));
  const timeDelta = (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
  if (timeDelta !== 0) return timeDelta;
  return String(left.bookmaker ?? "").localeCompare(String(right.bookmaker ?? ""));
}

/** Backwards-compatible alias for existing consumers. */
export function compareBelgianProviderQuotes(left: ProviderOddsQuote, right: ProviderOddsQuote): number {
  return compareProviderQuotes(left, right);
}

/** Legacy priority helper: all named bookmakers now have equal priority. */
export function belgianBookmakerPriority(value: unknown): number {
  return hasBookmaker(value) ? 0 : Number.MAX_SAFE_INTEGER;
}

export function isFreshConfirmedManualQuote(
  odds: unknown,
  coverage: Record<string, unknown> | null | undefined,
  nowMs = Date.now(),
): boolean {
  const numericOdds = Number(odds);
  if (!coverage || !Number.isFinite(numericOdds) || numericOdds <= 1) return false;
  const source = String(coverage["odds_source"] ?? "").trim().toLowerCase();
  const url = String(coverage["odds_source_url"] ?? "").trim();
  const bookmaker = coverage["odds_bookmaker"];
  const capturedAt = coverage["odds_captured_at"];
  const suspended = coverage["odds_suspended"] === true || String(coverage["odds_suspended"] ?? "").toLowerCase() === "true";
  return source === "manual"
    && hasBookmaker(bookmaker)
    && /^https?:\/\/[^\s]+$/i.test(url)
    && String(coverage["odds_status"] ?? "").toUpperCase() === "CONFIRMED"
    && String(coverage["odds_phase"] ?? "").trim().toLowerCase() === "prematch"
    && !suspended
    && freshTimestamp(capturedAt, nowMs);
}

/** Backwards-compatible alias; manual quotes no longer require a Belgian bookmaker. */
export function isFreshConfirmedManualBelgianQuote(
  odds: unknown,
  coverage: Record<string, unknown> | null | undefined,
  nowMs = Date.now(),
): boolean {
  return isFreshConfirmedManualQuote(odds, coverage, nowMs);
}
