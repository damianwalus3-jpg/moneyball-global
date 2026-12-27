import { describe, expect, it } from "vitest";
import { stableGlobalPrematchQuoteSnapshotId, stableOddsQuoteId } from "./d1-odds-identity";

const base = {
  provider: "API-Football",
  fixtureId: "12345",
  bookmaker: "Bet365",
  marketGroupId: "1",
  marketId: "1",
  mappedMarket: "1X2",
  mappedSelection: "1",
};

describe("stable provider odds identity", () => {
  it("returns the same identity when the same quote is rescanned", async () => {
    expect(await stableOddsQuoteId(base)).toBe(await stableOddsQuoteId({ ...base }));
  });

  it("keeps otherwise identical selections from different bookmakers separate", async () => {
    expect(await stableOddsQuoteId(base)).not.toBe(
      await stableOddsQuoteId({ ...base, bookmaker: "Pinnacle" }),
    );
  });

  it("keeps different selections and markets separate", async () => {
    const first = await stableOddsQuoteId(base);
    expect(await stableOddsQuoteId({ ...base, mappedSelection: "X" })).not.toBe(first);
    expect(await stableOddsQuoteId({ ...base, mappedMarket: "GOALS", mappedSelection: "OVER_2.5" })).not.toBe(first);
  });

  it("normalizes provider and bookmaker case but retains fixture/market identity", async () => {
    expect(await stableOddsQuoteId(base)).toBe(
      await stableOddsQuoteId({ ...base, provider: "api-football", bookmaker: "bet365" }),
    );
  });
});

const snapshotBase = {
  ownerId: "owner-1",
  matchId: "match-1",
  provider: "PropLine",
  fixtureId: "provider-event-1",
  bookmaker: "Pinnacle",
  marketGroupId: "h2h",
  marketId: "h2h",
  mappedMarket: "1X2",
  mappedSelection: "1",
};

describe("immutable GLOBAL pre-match quote snapshot identity", () => {
  it("is deterministic and owner/fixture/bookmaker/market/selection scoped", async () => {
    const first = await stableGlobalPrematchQuoteSnapshotId(snapshotBase);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase })).toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, ownerId: "owner-2" })).not.toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, matchId: "match-2" })).not.toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, fixtureId: "provider-event-2" })).not.toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, bookmaker: "Bet365" })).not.toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, mappedSelection: "X" })).not.toBe(first);
    expect(await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, mappedMarket: "GOALS" })).not.toBe(first);
  });

  it("normalizes provider/bookmaker case but never aliases empty identity fields", async () => {
    expect(await stableGlobalPrematchQuoteSnapshotId(snapshotBase)).toBe(
      await stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, provider: "propline", bookmaker: "pinnacle" }),
    );
    await expect(stableGlobalPrematchQuoteSnapshotId({ ...snapshotBase, matchId: " " }))
      .rejects.toThrow("GLOBAL_PREMATCH_QUOTE_SNAPSHOT_IDENTITY_INCOMPLETE");
  });
});

