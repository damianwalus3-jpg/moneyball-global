import {
  compareProviderQuotes,
  isFreshConfirmedProviderQuote,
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
  if (isFreshConfirmedProviderQuote({ ...fresh, captured_at: "2026-11-18T01:00:00.000Z" }, now)) throw new Error("Stale quote must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, captured_at: "2026-11-18T08:01:00.000Z" }, now)) throw new Error("Future capture must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, provider: "TipsAudit fair market" }, now)) throw new Error("Fair-market source must not be treated as payout odds.");
  if (isFreshConfirmedProviderQuote({ ...fresh, mapped_market: null }, now)) throw new Error("Unmapped market must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, price_timestamp: undefined }, now)) throw new Error("Missing price timestamp must be rejected.");
  if (isFreshConfirmedProviderQuote({ ...fresh, provider_polled_at: undefined }, now)) throw new Error("Missing provider poll timestamp must be rejected.");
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
