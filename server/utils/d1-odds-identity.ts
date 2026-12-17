/**
 * Stable quote identity for provider odds in D1.
 * Re-scanning the same bookmaker/fixture/market/selection refreshes one row
 * instead of appending another duplicate snapshot. Bookmaker is part of the
 * key so two operators can quote the same event/selection independently.
 */
export async function stableOddsQuoteId(input: {
  provider: string;
  fixtureId: string;
  bookmaker: string;
  marketGroupId: string;
  marketId: string;
  mappedMarket: string;
  mappedSelection: string;
}): Promise<string> {
  const identity = JSON.stringify([
    input.provider.trim().toLowerCase(),
    input.fixtureId.trim(),
    input.bookmaker.trim().toLowerCase(),
    input.marketGroupId.trim(),
    input.marketId.trim(),
    input.mappedMarket.trim().toUpperCase(),
    input.mappedSelection.trim().toUpperCase(),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
