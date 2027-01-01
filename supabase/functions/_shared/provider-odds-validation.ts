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
  id?: unknown;
};

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function freshTimestamp(value: unknown, nowMs: number): boolean {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp <= nowMs && nowMs - timestamp <= SIX_HOURS_MS;
}

function validPastTimestamp(value: unknown, nowMs: number): boolean {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp <= nowMs;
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
  const polled = quote.provider_polled_at;
  const priced = quote.price_timestamp;
  return Number.isFinite(Number(quote.odds))
    && Number(quote.odds) > 1
    && hasBookmaker(quote.bookmaker)
    && provider.length > 0
    && !/(tipsaudit|fair.?market|strikerapi)/i.test(provider)
    && String(quote.phase ?? "").trim().toLowerCase() === "prematch"
    && quote.suspended === false
    && ["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market)
    && selection.length > 0
    && freshTimestamp(captured, nowMs)
    && freshTimestamp(polled, nowMs)
    // OddsPapi price_timestamp is the provider's last price-change time. A
    // quiet but active offer can be older than six hours; the snapshot and poll
    // times prove that this price is present and still offered right now.
    && (provider.toLowerCase() === "oddspapi"
      ? validPastTimestamp(priced, nowMs)
      : freshTimestamp(priced, nowMs));
}

/** Backwards-compatible alias; Belgian-only filtering is intentionally retired. */
export function isFreshConfirmedBelgianProviderQuote(quote: ProviderOddsQuote, nowMs = Date.now()): boolean {
  return isFreshConfirmedProviderQuote(quote, nowMs);
}

/**
 * Moneyball's execution-market priority:
 * 1. Bwin (the primary Belgian bookmaker),
 * 2. named Belgian alternatives configured by the user,
 * 3. other named providers as an explicit fallback.
 *
 * The rank is applied before timestamp because a newer foreign price is not
 * executable by a user who intends to place the coupon at Bwin.
 */
export function bookmakerPreferenceTier(value: unknown): 0 | 1 | 2 {
  const name = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (/\bbwin\b/.test(name)) return 0;
  if (/\b(unibet|ladbrokes|circus|betfirst|betano)\b/.test(name)) return 1;
  return 2;
}

/** Prefer Bwin, then named Belgian alternatives, then fallback books; within a tier prefer fresher and better prices. */
export function compareProviderQuotes(left: ProviderOddsQuote, right: ProviderOddsQuote): number {
  const tierDelta = bookmakerPreferenceTier(left.bookmaker) - bookmakerPreferenceTier(right.bookmaker);
  if (tierDelta !== 0) return tierDelta;
  const leftTime = Date.parse(String(left.captured_at ?? ""));
  const rightTime = Date.parse(String(right.captured_at ?? ""));
  const timeDelta = (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
  if (timeDelta !== 0) return timeDelta;
  const oddsDelta = Number(right.odds ?? 0) - Number(left.odds ?? 0);
  if (Number.isFinite(oddsDelta) && oddsDelta !== 0) return oddsDelta;
  return String(left.bookmaker ?? "").localeCompare(String(right.bookmaker ?? ""));
}

/** Backwards-compatible alias for existing consumers. */
export function compareBelgianProviderQuotes(left: ProviderOddsQuote, right: ProviderOddsQuote): number {
  return compareProviderQuotes(left, right);
}

/**
 * Select the best executable quote using the actual model probability.
 * Compare all named bookmakers by EV first; Bwin and configured Belgian books
 * are only tie-break preferences. This lets coupon legs use different books
 * and prevents a lower preferred-book price hiding a better valid fallback.
 * If no quote clears the gate, return the highest-EV fresh quote so the caller
 * can persist a transparent rejection reason rather than silently dropping it.
 *
 * minimumExpectedValue is decimal EV (0.03 = +3%).
 */
/**
 * GLOBAL does not assume the user can execute at a Belgian sportsbook.
 * Compare every fresh named bookmaker neutrally; choose the maximum EV first,
 * then the newest capture/price snapshot. No regional bookmaker preference is
 * used even as a tie-break. If no quote clears EV, return the best available
 * fresh quote so the scan can record a transparent rejection.
 */
export function selectGlobalProviderQuoteForMinimumExpectedValue<T extends ProviderOddsQuote>(
  rows: readonly T[],
  probabilityPercent: number,
  minimumExpectedValue = 0.03,
  nowMs = Date.now(),
): T | null {
  if (!Number.isFinite(probabilityPercent) || probabilityPercent <= 0 ||
      probabilityPercent > 100 || !Number.isFinite(minimumExpectedValue) ||
      minimumExpectedValue < 0) return null;
  const valid = rows.filter(row => isFreshConfirmedProviderQuote(row, nowMs));
  if (!valid.length) return null;
  const expectedValue = (quote: ProviderOddsQuote) =>
    (probabilityPercent / 100) * Number(quote.odds) - 1;
  const eligible = valid.filter(quote =>
    expectedValue(quote) + Number.EPSILON >= minimumExpectedValue
  );
  const pool = eligible.length ? eligible : valid;
  pool.sort((left, right) => {
    const evDelta = expectedValue(right) - expectedValue(left);
    if (Math.abs(evDelta) > Number.EPSILON) return evDelta;
    const capturedDelta =
      Date.parse(String(right.captured_at ?? "")) -
      Date.parse(String(left.captured_at ?? ""));
    if (Number.isFinite(capturedDelta) && capturedDelta !== 0) return capturedDelta;
    const priceDelta =
      Date.parse(String(right.price_timestamp ?? "")) -
      Date.parse(String(left.price_timestamp ?? ""));
    if (Number.isFinite(priceDelta) && priceDelta !== 0) return priceDelta;
    const oddsDelta = Number(right.odds ?? 0) - Number(left.odds ?? 0);
    if (Number.isFinite(oddsDelta) && oddsDelta !== 0) return oddsDelta;
    const bookDelta = String(left.bookmaker ?? "").localeCompare(String(right.bookmaker ?? ""));
    return bookDelta || String(left.provider ?? "").localeCompare(String(right.provider ?? ""));
  });
  return pool[0] ?? null;
}

export function selectProviderQuoteForMinimumExpectedValue<T extends ProviderOddsQuote>(
  rows: readonly T[],
  probabilityPercent: number,
  minimumExpectedValue = 0.03,
  nowMs = Date.now(),
): T | null {
  if (!Number.isFinite(probabilityPercent) || probabilityPercent <= 0 ||
      probabilityPercent > 100 || !Number.isFinite(minimumExpectedValue) ||
      minimumExpectedValue < 0) return null;
  const valid = rows.filter((row) => isFreshConfirmedProviderQuote(row, nowMs));
  if (!valid.length) return null;
  const expectedValue = (quote: ProviderOddsQuote) =>
    (probabilityPercent / 100) * Number(quote.odds) - 1;
  const eligible = valid.filter((quote) =>
    expectedValue(quote) + Number.EPSILON >= minimumExpectedValue
  );
  const pool = eligible.length ? eligible : valid;
  pool.sort((left, right) => {
    const valueDelta = expectedValue(right) - expectedValue(left);
    if (Math.abs(valueDelta) > Number.EPSILON) return valueDelta;
    return compareProviderQuotes(left, right);
  });
  return pool[0] ?? null;
}

/** Compare quote observation recency without giving any bookmaker a brand preference. */
export function compareProviderQuoteRecency(left: ProviderOddsQuote, right: ProviderOddsQuote): number {
  const timestamp = (value: unknown) => {
    const parsed = Date.parse(String(value ?? ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return timestamp(right.provider_polled_at) - timestamp(left.provider_polled_at) ||
    timestamp(right.captured_at) - timestamp(left.captured_at) ||
    timestamp(right.price_timestamp) - timestamp(left.price_timestamp) ||
    String(left.id ?? "").localeCompare(String(right.id ?? "")) ||
    String(left.provider ?? "").localeCompare(String(right.provider ?? "")) ||
    String(left.bookmaker ?? "").localeCompare(String(right.bookmaker ?? ""));
}

/**
 * Select the latest valid, fresh pre-match quote across every named bookmaker.
 * This intentionally selects by recency, not EV or bookmaker identity. The
 * caller must apply its odds-floor and EV gates to this one selected quote;
 * it must not fall back to an older price when the newest quote fails a gate.
 */
export function selectLatestFreshProviderQuote<T extends ProviderOddsQuote>(
  rows: readonly T[],
  nowMs = Date.now(),
): T | null {
  const valid = rows.filter((row) => isFreshConfirmedProviderQuote(row, nowMs));
  valid.sort(compareProviderQuoteRecency);
  return valid[0] ?? null;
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
