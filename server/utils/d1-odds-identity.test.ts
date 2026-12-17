import { describe, expect, it } from "vitest";
import { stableOddsQuoteId } from "./d1-odds-identity";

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
