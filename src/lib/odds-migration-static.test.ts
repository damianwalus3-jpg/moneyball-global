import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  "supabase/migrations/20261217120000_accept_any_named_bookmaker_odds.sql",
  "utf8",
);

const count = (needle: string) => migration.split(needle).length - 1;

describe("all-bookmaker Supabase odds migration", () => {
  it("defines each quote validator and provider trigger helper exactly once", () => {
    expect(count("CREATE OR REPLACE FUNCTION public.moneyball_prediction_has_fresh_confirmed_odds(")).toBe(1);
    expect(count("CREATE OR REPLACE FUNCTION public.moneyball_provider_quote_is_fresh(")).toBe(1);
    expect(migration.indexOf("DO $all_bookmaker_odds_assertions$")).toBeGreaterThan(
      migration.indexOf("CREATE OR REPLACE FUNCTION public.moneyball_prediction_has_fresh_confirmed_odds("),
    );
    expect(count("CREATE OR REPLACE FUNCTION public.apply_latest_provider_odds_to_prediction()")).toBe(1);
    expect(count("CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_matching_predictions()")).toBe(1);
    expect(count("CREATE OR REPLACE FUNCTION public.apply_provider_odds_to_predictions()")).toBe(1);
  });

  it("replaces the live legacy unique key with one bookmaker-specific unique key", () => {
    expect(count("DROP CONSTRAINT IF EXISTS provider_odds_provider_provider_fixture_id_market_group_id__key")).toBe(1);
    expect(count("ADD CONSTRAINT provider_odds_bookmaker_quote_unique")).toBe(1);
    expect(migration).toContain("UNIQUE (provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id)");
  });

  it("watches bookmaker and all provider timestamps on quote updates", () => {
    expect(count("CREATE TRIGGER trg_apply_provider_odds_to_matching_predictions")).toBe(1);
    expect(count("CREATE TRIGGER trg_apply_provider_odds_to_predictions")).toBe(1);
    expect(migration).toContain("UPDATE OF odds,bookmaker,provider,provider_fixture_id,provider_polled_at,");
    expect(migration).toContain("price_timestamp,captured_at,suspended,phase,mapped_market,mapped_selection");
  });

  it("requires captured, poll and provider price timestamps for API quotes", () => {
    expect(migration).toContain("p_captured_at IS NOT NULL AND p_captured_at<=p_now AND p_captured_at>=p_now-interval '6 hours'");
    expect(migration).toContain("p_provider_polled_at IS NOT NULL AND p_provider_polled_at<=p_now AND p_provider_polled_at>=p_now-interval '6 hours'");
    expect(migration).toContain("p_price_timestamp IS NOT NULL AND p_price_timestamp<=p_now AND p_price_timestamp>=p_now-interval '6 hours'");
    expect(migration).toContain("'odds_provider_polled_at',(v_now-interval '7 hours')::text");
    expect(migration).toContain("'odds_price_timestamp',(v_now-interval '7 hours')::text");
    expect(migration).toContain("'odds_provider_polled_at',now()::text");
    expect(migration).toContain("'odds_price_timestamp',now()::text");
    expect(migration).toContain(") IS NOT TRUE THEN RAISE EXCEPTION 'A locked first quote must remain usable");
  });

  it("validates manual source URLs and does not add a storage-heavy index", () => {
    expect(migration).toContain("!~* '^https?://[^[:space:]]+$' THEN");
    expect(migration).not.toContain("provider_odds_owner_fixture_market_fresh_idx");
    expect(count("CREATE INDEX")).toBe(0);
  });
});
