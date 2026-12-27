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

/**
 * Immutable first-observed pre-match quote identity for the private GLOBAL G3
 * research archive. Price/time are deliberately excluded: the first accepted
 * (owner, fixture, bookmaker, market, selection) snapshot wins permanently.
 */
export async function stableGlobalPrematchQuoteSnapshotId(input: {
  ownerId: string;
  matchId: string;
  provider: string;
  fixtureId: string;
  bookmaker: string;
  marketGroupId: string;
  marketId: string;
  mappedMarket: string;
  mappedSelection: string;
}): Promise<string> {
  const required = [
    input.ownerId,
    input.matchId,
    input.provider,
    input.fixtureId,
    input.bookmaker,
    input.marketGroupId,
    input.marketId,
    input.mappedMarket,
    input.mappedSelection,
  ];
  if (required.some(value => !String(value ?? "").trim())) {
    throw new Error("GLOBAL_PREMATCH_QUOTE_SNAPSHOT_IDENTITY_INCOMPLETE");
  }
  const identity = JSON.stringify([
    input.ownerId.trim(),
    input.matchId.trim(),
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
