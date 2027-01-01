import {
  compareProviderQuotes,
  compareProviderQuoteRecency,
  isFreshConfirmedProviderQuote,
  selectLatestFreshProviderQuote,
  selectGlobalProviderQuoteForMinimumExpectedValue,
  selectProviderQuoteForMinimumExpectedValue,
  isFreshConfirmedManualQuote,
} from "./provider-odds-validation.ts";

const now = Date.parse("2026-11-18T08:00:00.000Z");
const fresh = {
  odds: 2.1, bookmaker: "Bwin Belgium", provider: "API-Football",
  phase: "prematch", suspended: false, mapped_market: "1X2", mapped_selection: "1",
  captured_at: "2026-11-18T07:30:00.000Z",
  price_timestamp: "2026-11-18T07:29:00.000Z",
  provider_polled_at: "2026-11-18T07:30:00.000Z",
};

Deno.test("accepts fresh confirmed pre-match odds from any named bookmaker", () => {
  if (!isFreshConfirmedProviderQuote(fresh, now)) throw new Error("Fresh Bwin quote should be accepted.");
  if (!isFreshConfirmedProviderQuote({ ...fresh, bookmaker: "Bet365" }, now)) throw new Error("Bet365 quote should be accepted.");
  if (!isFreshConfirmedProviderQuote({ ...fresh, bookmaker: "Pinnacle" }, now)) throw new Error("Pinnacle quote should be accepted.");
  if (isFreshConfirmedProviderQuote({ ...fresh, bookmaker: "" }, now)) throw new Error("Quote without bookmaker identity must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, phase: "inplay" }, now)) throw new Error("In-play quote must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, suspended: true }, now)) throw new Error("Suspended quote must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, odds: 1 }, now)) throw new Error("Invalid price must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, odds: "Infinity" }, now)) throw new Error("Non-finite price must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, captured_at: "2026-11-18T01:00:00.000Z" }, now)) throw new Error("Stale quote must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, captured_at: "2026-11-18T08:01:00.000Z" }, now)) throw new Error("Future capture must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, provider: "TipsAudit fair market" }, now)) throw new Error("Fair-market source must not be treated as payout odds.");
  if (isFreshConfirmedProviderQuote({ ...fresh, mapped_market: null }, now)) throw new Error("Unmapped market must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, price_timestamp: undefined }, now)) throw new Error("Missing price timestamp must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, provider_polled_at: undefined }, now)) throw new Error("Missing provider poll timestamp must be rejected.");
});

Deno.test("accepts an old OddsPapi price-change time when the active quote was just captured", () => {
  const quietOddsPapiQuote = {
    ...fresh,
    provider: "OddsPapi",
    captured_at: "2026-11-18T07:59:30.000Z",
    provider_polled_at: "2026-11-18T07:59:30.000Z",
    price_timestamp: "2026-11-15T07:00:00.000Z",
  };
  if (!isFreshConfirmedProviderQuote(quietOddsPapiQuote, now)) {
    throw new Error("An unchanged but currently active OddsPapi price must remain usable.");
  }
  if (isFreshConfirmedProviderQuote({
    ...quietOddsPapiQuote,
    captured_at: "2026-11-18T01:00:00.000Z",
  }, now)) {
    throw new Error("A stale OddsPapi snapshot must still be rejected.");
  }
  if (isFreshConfirmedProviderQuote({
    ...quietOddsPapiQuote,
    price_timestamp: "2026-11-18T08:01:00.000Z",
  }, now)) {
    throw new Error("A future last-change timestamp must be rejected.");
  }
});

Deno.test("continues to require a six-hour price timestamp for API-Football quotes", () => {
  if (isFreshConfirmedProviderQuote({
    ...fresh,
    price_timestamp: "2026-11-18T01:00:00.000Z",
  }, now)) {
    throw new Error("An old API-Football quote timestamp must still be rejected.");
  }
});

Deno.test("prefers Bwin over a newer non-Belgian quote while the Bwin price remains fresh", () => {
  const olderBwin = { ...fresh, bookmaker: "Bwin Belgium", captured_at: "2026-11-18T07:20:00.000Z" };
  const newerBet365 = { ...fresh, bookmaker: "Bet365", captured_at: "2026-11-18T07:45:00.000Z" };
  if (!(compareProviderQuotes(olderBwin, newerBet365) < 0)) {
    throw new Error("A fresh Bwin quote must outrank a newer non-Belgian quote.");
  }
});

Deno.test("prefers configured Belgian alternatives over other fallback bookmakers", () => {
  const unibet = { ...fresh, bookmaker: "Unibet", captured_at: "2026-11-18T07:20:00.000Z" };
  const newerPinnacle = { ...fresh, bookmaker: "Pinnacle", captured_at: "2026-11-18T07:45:00.000Z" };
  if (!(compareProviderQuotes(unibet, newerPinnacle) < 0)) {
    throw new Error("A named Belgian alternative must outrank a non-Belgian fallback.");
  }
});

Deno.test("classifies Belgian-licensed Betano as a Belgian bookmaker alternative", () => {
  const betano = { ...fresh, bookmaker: "Betano", captured_at: "2026-11-18T07:20:00.000Z" };
  const newerPinnacle = { ...fresh, bookmaker: "Pinnacle", captured_at: "2026-11-18T07:45:00.000Z" };
  if (!(compareProviderQuotes(betano, newerPinnacle) < 0)) {
    throw new Error("Betano Belgium must outrank a generic fallback bookmaker.");
  }
});

Deno.test("uses the freshest quote and then the highest price within the same bookmaker tier", () => {
  const olderBwin = { ...fresh, bookmaker: "Bwin", odds: 2.0, captured_at: "2026-11-18T07:20:00.000Z" };
  const newerBwin = { ...fresh, bookmaker: "Bwin Belgium", odds: 2.05, captured_at: "2026-11-18T07:45:00.000Z" };
  const sameTimeBetterPrice = { ...newerBwin, odds: 2.15 };
  if (!(compareProviderQuotes(newerBwin, olderBwin) < 0)) {
    throw new Error("Freshness must decide between quotes in the same tier.");
  }
  if (!(compareProviderQuotes(sameTimeBetterPrice, newerBwin) < 0)) {
    throw new Error("The higher executable price must win when timestamps tie.");
  }
});

Deno.test("selects the best qualifying EV across all bookmakers, not only Belgian books", () => {
  const bwin = { ...fresh, bookmaker: "Bwin Belgium", odds: 1.4 };
  const unibet = { ...fresh, bookmaker: "Unibet", odds: 1.5 };
  const pinnacle = { ...fresh, bookmaker: "Pinnacle", odds: 1.8 };
  const selected = selectProviderQuoteForMinimumExpectedValue(
    [bwin, pinnacle, unibet],
    70,
    0.03,
    now,
  );
  if (selected?.bookmaker !== "Pinnacle") {
    throw new Error("The best qualifying Pinnacle price should be selected across all bookmakers.");
  }
});

Deno.test("does not let Bwin priority hide a better qualifying price from another bookmaker", () => {
  const bwin = { ...fresh, bookmaker: "Bwin Belgium", odds: 1.6 };
  const unibet = { ...fresh, bookmaker: "Unibet", odds: 1.9 };
  const selected = selectProviderQuoteForMinimumExpectedValue([unibet, bwin], 70, 0.03, now);
  if (selected?.bookmaker !== "Unibet") {
    throw new Error("The higher qualifying Unibet price must win even when Bwin also clears +3% EV.");
  }
});

Deno.test("uses the highest qualifying EV across multiple bookmakers", () => {
  const lower = { ...fresh, bookmaker: "Unibet", odds: 1.5, captured_at: "2026-11-18T07:20:00.000Z" };
  const higher = { ...fresh, bookmaker: "Ladbrokes", odds: 1.6, captured_at: "2026-11-18T07:20:00.000Z" };
  const selected = selectProviderQuoteForMinimumExpectedValue([lower, higher], 70, 0.03, now);
  if (selected?.bookmaker !== "Ladbrokes") {
    throw new Error("Choose the highest qualifying EV, regardless of bookmaker tier.");
  }
});

Deno.test("GLOBAL picks the best EV across every named bookmaker without Belgian preference tie-breaks", () => {
  const olderBwin = {
    ...fresh,
    bookmaker: "Bwin Belgium",
    odds: 1.8,
    captured_at: "2026-11-18T07:20:00.000Z",
  };
  const newerPinnacle = {
    ...fresh,
    bookmaker: "Pinnacle",
    odds: 1.8,
    captured_at: "2026-11-18T07:45:00.000Z",
  };
  const selected = selectGlobalProviderQuoteForMinimumExpectedValue(
    [olderBwin, newerPinnacle],
    70,
    0.03,
    now,
  );
  if (selected?.bookmaker !== "Pinnacle") {
    throw new Error("GLOBAL must not apply Belgian bookmaker priority when EV ties.");
  }
});

Deno.test("returns the highest-EV fresh quote when no provider meets EV so the caller can reject transparently", () => {
  const bwin = { ...fresh, bookmaker: "Bwin", odds: 1.2 };
  const unibet = { ...fresh, bookmaker: "Unibet", odds: 1.25 };
  const selected = selectProviderQuoteForMinimumExpectedValue([unibet, bwin], 70, 0.03, now);
  if (selected?.bookmaker !== "Unibet") {
    throw new Error("When no price clears EV, retain the highest-EV quote for explicit rejection.");
  }
});

Deno.test("manual payout quotes accept any named bookmaker with valid confirmation and timestamp", () => {
  const manual = {
    odds_source: "manual", odds_bookmaker: "Bwin",
    odds_captured_at: "2026-11-18T07:30:00.000Z",
    odds_phase: "prematch", odds_status: "CONFIRMED",
    odds_suspended: false, odds_source_url: "https://www.bwin.com/",
  };
  if (!isFreshConfirmedManualQuote(2.1, manual, now)) throw new Error("Fresh manual quote should be accepted.");
  if (!isFreshConfirmedManualQuote(2.1, { ...manual, odds_bookmaker: "Bet365" }, now)) throw new Error("Bet365 manual quote should be accepted.");
  if (isFreshConfirmedManualQuote(2.1, { ...manual, odds_bookmaker: "" }, now)) throw new Error("Manual quote without bookmaker identity must be rejected.");
  if (isFreshConfirmedManualQuote(2.1, { ...manual, odds_source_url: "javascript:alert(1)" }, now)) throw new Error("Invalid URL must be rejected.");
  if (isFreshConfirmedManualQuote(2.1, { ...manual, odds_captured_at: "2026-11-18T01:00:00.000Z" }, now)) throw new Error("Stale manual quote must be rejected.");
  if (isFreshConfirmedManualQuote(2.1, { ...manual, odds_phase: "inplay" }, now)) throw new Error("In-play manual quote must be rejected.");
  if (isFreshConfirmedManualQuote(2.1, { ...manual, odds_status: "SUSPENDED" }, now)) throw new Error("Unconfirmed manual quote must be rejected.");
});


Deno.test("EUROPA selects the latest fresh quote across all bookmakers before applying EV gates", () => {
  const olderBwin = {
    ...fresh,
    id: "older-bwin",
    bookmaker: "Bwin Belgium",
    odds: 1.75,
    captured_at: "2026-11-18T07:20:00.000Z",
    provider_polled_at: "2026-11-18T07:19:00.000Z",
    price_timestamp: "2026-11-18T07:18:00.000Z",
  };
  const newerUnibet = {
    ...fresh,
    id: "newer-unibet",
    bookmaker: "Unibet",
    odds: 1.30,
    captured_at: "2026-11-18T07:45:00.000Z",
    provider_polled_at: "2026-11-18T07:44:00.000Z",
    price_timestamp: "2026-11-18T07:43:00.000Z",
  };
  const selected = selectLatestFreshProviderQuote([olderBwin, newerUnibet], now);
  if (selected?.id !== "newer-unibet") {
    throw new Error("The latest fresh Unibet observation must win even when the older Bwin price has higher EV.");
  }
});

Deno.test("latest-quote selection uses a stable neutral ID tie-break, not bookmaker preference", () => {
  const bwin = {
    ...fresh,
    id: "z-bwin",
    bookmaker: "Bwin Belgium",
    captured_at: "2026-11-18T07:45:00.000Z",
    provider_polled_at: "2026-11-18T07:45:00.000Z",
    price_timestamp: "2026-11-18T07:44:00.000Z",
  };
  const unibet = {
    ...bwin,
    id: "a-unibet",
    bookmaker: "Unibet",
  };
  if (!(compareProviderQuoteRecency(unibet, bwin) < 0)) {
    throw new Error("Exact timestamp ties must use a stable neutral identity tie-break, never bookmaker brand.");
  }
  if (selectLatestFreshProviderQuote([bwin, unibet], now)?.id !== "a-unibet") {
    throw new Error("The neutral deterministic tie-break must also be used by the selector.");
  }
});
