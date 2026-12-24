import { describe, expect, it } from "vitest";
import { COLUMNS } from "./schema";

describe("statistics read columns", () => {
  it("includes stored prediction stake and profit/loss fields", () => {
    expect(COLUMNS.predictions).toEqual(expect.arrayContaining(["stake", "potential_return", "profit_loss"]));
  });

  it("includes the canonical coupon-leg match link and immutable quote evidence", () => {
    expect(COLUMNS.coupon_legs).toEqual(expect.arrayContaining([
      "match_id",
      "odds",
      "odds_source",
      "odds_bookmaker",
      "odds_quote_id",
      "odds_captured_at",
      "odds_provider_polled_at",
      "odds_price_timestamp",
      "odds_source_url",
      "odds_snapshot_policy",
    ]));
  });
});
