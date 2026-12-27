import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  "cloudflare/migrations/0028_global_prematch_quote_snapshots.sql",
  "utf8",
);

describe("immutable GLOBAL pre-match quote archive migration", () => {
  it("creates an owner-scoped, market/selection-keyed append-only table", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS global_prematch_quote_snapshots");
    expect(migration).toContain("owner_id TEXT NOT NULL");
    expect(migration).toContain("match_id TEXT NOT NULL");
    expect(migration).toContain("provider_fixture_id TEXT NOT NULL");
    expect(migration).toContain("UNIQUE (");
    expect(migration).toContain("mapped_market TEXT NOT NULL CHECK (mapped_market = '1X2')");
    expect(migration).toContain("mapped_selection TEXT NOT NULL CHECK (mapped_selection IN ('1', 'X', '2'))");
    expect(migration).toContain("global_prematch_quote_snapshots_owner_match_idx");
  });

  it("backfills only source-proven PropLine quotes observed before kickoff", () => {
    expect(migration).toContain("p.provider='PropLine'");
    expect(migration).toContain("json_valid(p.raw_quote)=1");
    expect(migration).toContain("json_extract(p.raw_quote,'$.source')='PropLine free soccer odds API'");
    expect(migration).toContain("json_extract(p.raw_quote,'$.source_url')='https://prop-line.com/soccer-odds-api'");
    expect(migration).toContain("json_extract(p.raw_quote,'$.source_timestamps.outcome.last_seen_at')");
    expect(migration).toContain("julianday(p.provider_polled_at)<=julianday(m.kickoff_at)");
    expect(migration).toContain("julianday(p.captured_at)<=julianday(m.kickoff_at)");
    expect(migration).toContain("julianday(p.price_timestamp)<=julianday(m.kickoff_at)");
    expect(migration).toContain("julianday(p.price_timestamp)>=julianday(m.kickoff_at,'-14 days')");
    expect(migration).toContain("json_set(p.raw_quote,'$.fixture_scope','global')");
    expect(migration).toContain("lower(trim(m.country))<>'egypt'");
    expect(migration).not.toContain("UPDATE provider_odds");
    expect(migration).not.toContain("DELETE FROM provider_odds");
  });

  it("prevents updates and deletes from rewriting the first archived quote", () => {
    expect(migration).toContain("global_prematch_quote_snapshots_no_update");
    expect(migration).toContain("GLOBAL_PREMATCH_QUOTE_SNAPSHOT_IMMUTABLE");
    expect(migration).toContain("global_prematch_quote_snapshots_no_delete");
    expect(migration).toContain("BEFORE UPDATE ON global_prematch_quote_snapshots");
    expect(migration).toContain("BEFORE DELETE ON global_prematch_quote_snapshots");
  });
});
