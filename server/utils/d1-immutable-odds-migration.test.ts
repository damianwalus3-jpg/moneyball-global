import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const firstLockMigration = readFileSync("cloudflare/migrations/0019_immutable_coupon_odds_snapshots.sql", "utf8");
const sourceUrlMigration = readFileSync("cloudflare/migrations/0020_coupon_odds_source_url_and_immutable_trigger.sql", "utf8");
describe("immutable D1 coupon odds migrations", () => {
  it("locks the first confirmed GLOBAL decision quote", () => {
    expect(firstLockMigration).toContain("predictions_global_decision_quote_immutable");
    expect(firstLockMigration).toContain("GLOBAL_DECISION_QUOTE_IMMUTABLE");
    expect(firstLockMigration).toContain("'$.decision_quote_odds'");
    expect(firstLockMigration).toContain("'$.decision_quote_bookmaker'");
  });
  it("stores coupon-leg quote evidence as immutable fields", () => {
    for (const column of ["odds_source", "odds_bookmaker", "odds_quote_id", "odds_captured_at", "odds_provider_polled_at", "odds_price_timestamp", "odds_snapshot_policy"]) {
      expect(firstLockMigration).toContain("ADD COLUMN " + column);
      expect(firstLockMigration).toContain("NEW." + column + " IS NOT OLD." + column);
    }
    expect(firstLockMigration).toContain("COUPON_ODDS_SNAPSHOT_IMMUTABLE");
  });
  it("adds the source URL without blocking later settlement status changes", () => {
    const start = sourceUrlMigration.indexOf("CREATE TRIGGER IF NOT EXISTS coupon_legs_odds_snapshot_immutable");
    const end = sourceUrlMigration.indexOf("END;", start);
    const trigger = sourceUrlMigration.slice(start, end);
    expect(trigger).toContain("OLD.odds IS NOT NULL");
    expect(trigger).not.toContain("UPDATE OF status");
    expect(trigger).not.toContain("result_status");
    expect(sourceUrlMigration).toContain("ALTER TABLE coupon_legs ADD COLUMN odds_source_url TEXT");
    expect(sourceUrlMigration).toContain("NEW.odds_source_url IS NOT OLD.odds_source_url");
  });
});
