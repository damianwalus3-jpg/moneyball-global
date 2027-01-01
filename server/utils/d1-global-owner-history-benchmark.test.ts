import { describe, expect, it } from "vitest";
import { summarizeTeamForm, type HistoricalMatchRow } from "./d1-prediction-engine";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  buildGlobalOwnerG3Report,
  summarizeGlobalOwnerArchiveFloorEligibility,
  buildGlobalOwnerG3RecencyParameterShadowReport,
  buildGlobalOwnerG3MarketBlendShadowReport,
  buildGlobalOwnerG3ProductionMarketBlendReport,
  buildGlobalOwnerG3DixonColesTemperatureShadowReport,
  buildGlobalOwnerG3EloBlendShadowReport,
  buildGlobalOwnerG3XgBlendShadowReport,
  buildGlobalOwnerG3LeagueBaselineShadowReport,
  buildGlobalOwnerG3DrawCalibrationShadowReport,
  buildGlobalOwnerG3TemperatureShadowReport,
  buildGlobalOwnerHistoryQuery,
  buildGlobalOwnerHistoryPageQuery,
  readGlobalOwnerHistoryRows,
  GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE,
  type ForecastRow,
  readGlobalOwnerArchiveHistoryForBenchmark,
  getGlobalOwnerArchiveHistoryFallbackCode,
  selectGlobalOwnerArchiveHistoryTargets,
  buildGlobalOwnerMarketQuoteQueries,
  buildGlobalOwnerOddsArchiveMatchQueries,
  buildGlobalOwnerOddsMatchCandidateQueries,
  deduplicateGlobalOwnerG3Targets,
  readGlobalOwnerMarketQuoteRows,
  readGlobalOwnerOddsArchiveMatches,
  readGlobalOwnerOddsMatchCandidates,
  resolveGlobalOwnerOddsArchiveLinks,
  resolveGlobalOwnerOddsMatchLinks,
  buildGlobalOwnerMarketProbabilities,
  splitGlobalOwnerHistoryChronologically,
  type GlobalOwnerOddsMatchCandidateRow,
  isEligibleGlobalOwnerHistoryRow,
  selectGlobalOwnerHistoryForTarget,
  GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
} from "./d1-global-owner-history-benchmark";

function row(
  id: string,
  kickoff: string,
  home = "Alpha United",
  away = "Beta Town",
  competition = "Major League Soccer",
  country = "United States",
  homeScore = 2,
  awayScore = 1,
  gender = "men",
) {
  return {
    id,
    home_team: home,
    away_team: away,
    competition,
    country,
    kickoff_at: kickoff,
    home_score: homeScore,
    away_score: awayScore,
    gender,
  };
}


describe("GLOBAL shared archive read fallback classification", () => {
  it("allows owner-history-only diagnostics for transient/resource failures without changing G3 thresholds", () => {
    for (const code of ["D1_RESOURCE_LIMIT", "D1_TIMEOUT", "D1_QUERY_FAILED", "D1_BATCH_INCOMPLETE"]) {
      expect(getGlobalOwnerArchiveHistoryFallbackCode(
        new Error("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:" + code),
      )).toBe(code);
    }
  });

  it("does not suppress schema, syntax, or unrelated archive errors", () => {
    for (const code of ["D1_SCHEMA_OR_SQL", "D1_BIND_VARIABLE_LIMIT", "D1_AUTH_FAILED"]) {
      expect(getGlobalOwnerArchiveHistoryFallbackCode(
        new Error("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:" + code),
      )).toBeNull();
    }
    expect(getGlobalOwnerArchiveHistoryFallbackCode(new Error("network unavailable"))).toBeNull();
  });
});

describe("shared GLOBAL archive read targeting", () => {
  it("shares the exact chronological 60/20/20 G3 split with historical odds importers", () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ id: "fixture-" + index }));
    const split = splitGlobalOwnerHistoryChronologically(rows);
    expect(split.development.map(item => item.id)).toEqual(["fixture-0", "fixture-1", "fixture-2", "fixture-3", "fixture-4", "fixture-5"]);
    expect(split.validation.map(item => item.id)).toEqual(["fixture-6", "fixture-7"]);
    expect(split.holdout.map(item => item.id)).toEqual(["fixture-8", "fixture-9"]);
  });

  it("only requests shared history until both teams have the full 17-match model window", () => {
    const rows = Array.from({ length: 22 }, (_, index) =>
      row(
        "owner-" + index,
        new Date(Date.UTC(2025, 0, 1 + index * 7)).toISOString(),
        "Alpha United",
        "Beta Town",
      ),
    );
    expect(selectGlobalOwnerArchiveHistoryTargets(rows).map(item => item.id))
      .toEqual(Array.from({ length: 17 }, (_, index) => "owner-" + index));
  });

  it("does not count another country or competition as prior team coverage", () => {
    const rows = [
      row("us-1", "2025-01-01T12:00:00.000Z"),
      row("us-2", "2025-01-08T12:00:00.000Z"),
      row("us-3", "2025-01-15T12:00:00.000Z"),
      row("canada-1", "2025-01-22T12:00:00.000Z", "Alpha United", "Beta Town", "Major League Soccer", "Canada"),
      row("other-league-1", "2025-01-29T12:00:00.000Z", "Alpha United", "Beta Town", "Canadian Premier League", "United States"),
      row("us-4", "2025-02-05T12:00:00.000Z"),
    ];
    expect(selectGlobalOwnerArchiveHistoryTargets(rows).map(item => item.id))
      .toContain("us-4");
  });
});


describe("owner-scoped historical prematch market evidence", () => {
  it("paces historical owner odds reads in groups of at most five D1 statements", async () => {
    const batchSizes: number[] = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            return { sql, bindings };
          },
        };
      },
      async batch(statements: Array<{ sql: string; bindings: unknown[] }>) {
        batchSizes.push(statements.length);
        return statements.map((_, index) => ({
          success: true,
          results: [{
            match_id: "fixture-" + index,
            kickoff_at: "2026-01-01T12:00:00.000Z",
            provider: "API-Football",
            bookmaker: "Pinnacle",
            mapped_selection: "1",
            odds: 2,
            phase: "prematch",
            suspended: 0,
            price_timestamp: "2026-01-01T10:00:00.000Z",
          }],
        }));
      },
    } as unknown as D1DatabaseBinding;
    const queries = buildGlobalOwnerMarketQuoteQueries(
      "owner-a",
      Array.from({ length: 841 }, (_, index) => "fixture-" + index),
    );
    const rows = await readGlobalOwnerMarketQuoteRows(db, queries);
    expect(queries).toHaveLength(22);
    expect(batchSizes).toEqual([5, 5, 5, 5, 2]);
    expect(rows).toHaveLength(22);
  });

  it("uses authenticated owner IDs and bounded 40-target batches for exact and reconciled quote lookups", () => {
    const targets = Array.from({ length: 41 }, (_, index) => ({
      id: "history-fixture-" + index,
      external_id: "api-" + index,
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Alpha " + index,
      away_team: "Beta " + index,
      odds_match_ids: index === 0 ? ["odds-match-0"] : [],
    })).concat([{
      id: "history-fixture-0",
      external_id: "api-0",
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Alpha 0",
      away_team: "Beta 0",
      odds_match_ids: ["odds-match-0"],
    }]);
    const queries = buildGlobalOwnerMarketQuoteQueries("owner-a", targets);
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain("FROM json_each(?)");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("CROSS JOIN json_each(t.target_odds_match_ids) odds_match");
    expect(queries[0]?.sql).toContain("o.match_id=odds_match.value");
    expect(queries[0]?.sql).toContain("1 AS matched_via_odds_match_metadata");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_provider_fixture_idx");
    expect(queries[0]?.sql).toContain("global_prematch_quote_snapshots_v2 a INDEXED BY global_prematch_quote_snapshots_v2_owner_match_idx");
    expect(queries[0]?.sql).toContain("a.match_id=t.target_match_id");
    expect(queries[0]?.sql).toContain("a.provider IN ('PropLine','API-Football')");
    expect(queries[0]?.sql).toContain("json_extract(a.raw_quote,'$.source')='API-Football Pro pre-match odds API'");
    expect(queries[0]?.sql).toContain("json_extract(a.raw_quote,'$.fixture_scope')='global'");
    expect(queries[0]?.sql).toContain("a.snapshot_window='FINAL_6H_PREMATCH'");
    expect(queries[0]?.sql).toContain("datetime(a.price_timestamp)>=datetime(t.target_kickoff_at,'-6 hours')");
    expect(queries[0]?.sql).toContain("datetime(a.captured_at)<=datetime(t.target_kickoff_at)");
    expect(queries[0]?.sql).toContain("julianday(json_extract(a.raw_quote,'$.source_timestamps.outcome.last_seen_at'))=julianday(a.price_timestamp)");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("json_array_length(t.target_odds_match_ids)=0");
    expect(queries[0]?.sql).toContain("o.mapped_market='1X2'");
    expect(queries[0]?.sql).toContain("o.phase='prematch' AND o.suspended=0 AND o.odds>1");
    const firstChunk = JSON.parse(queries[0]?.bindings[0] ?? "[]") as Array<{id:string;odds_match_ids:string[]}>;
    expect(firstChunk).toHaveLength(40);
    expect(firstChunk[0]?.odds_match_ids).toEqual(["odds-match-0"]);
    expect(queries[0]?.bindings.slice(1)).toEqual(["owner-a","owner-a","owner-a","owner-a"]);
    expect(queries[1]?.bindings.slice(1)).toEqual(["owner-a","owner-a","owner-a","owner-a"]);
    expect(buildGlobalOwnerMarketQuoteQueries("", ["fixture-1"])).toEqual([]);
  });
  it("uses stable ODDS match metadata for MoviOdds and never treats MoviOdds fixture IDs as API-Football IDs", () => {
    const queries = buildGlobalOwnerMarketQuoteQueries("owner-a", [{
      id: "history-import-internal-id",
      external_id: "987654",
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Arsenal",
      away_team: "Chelsea",
      odds_match_ids: ["canonical-odds-match-id"],
    }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain("o.match_id=odds_match.value");
    expect(queries[0]?.sql).toContain("1 AS matched_via_odds_match_metadata");
    expect(queries[0]?.sql).toContain("o.owner_id=?");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("o.provider IN ('MoviOdds','API-Football')");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("json_array_length(t.target_odds_match_ids)=0");
    expect(queries[0]?.sql).not.toContain("o.provider='MoviOdds' AND o.provider_fixture_id=t.target_external_id");
    const targets = JSON.parse(queries[0]?.bindings[0] ?? "[]") as Array<{id:string;odds_match_ids:string[]}>;
    expect(targets).toEqual([expect.objectContaining({
      id:"history-import-internal-id",
      odds_match_ids:["canonical-odds-match-id"],
    })]);
  });
  it("de-vigs a complete same-bookmaker prematch 1X2 triplet before kickoff", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const timestamp = "2026-10-10T10:00:00.000Z";
    const base = {
      match_id: "fixture-1",
      kickoff_at: kickoff,
      provider: "MoviOdds",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: timestamp,
      provider_polled_at: timestamp,
      captured_at: timestamp,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4 },
    ]);
    const market = result.probabilitiesByFixture.get("fixture-1");
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.rejected_quote_rows).toBe(0);
    expect(market).toBeDefined();
    expect(market?.[0]).toBeCloseTo((1 / 2) / (1 / 2 + 1 / 3 + 1 / 4), 10);
    expect(market?.[1]).toBeCloseTo((1 / 3) / (1 / 2 + 1 / 3 + 1 / 4), 10);
    expect(market?.[2]).toBeCloseTo((1 / 4) / (1 / 2 + 1 / 3 + 1 / 4), 10);
  });

  it("accepts source-timestamped immutable PropLine 1X2 snapshots as pre-match G3 evidence", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const timestamp = "2026-10-10T10:00:00.000Z";
    const base = {
      match_id: "propline-archive-fixture",
      kickoff_at: kickoff,
      provider: "PropLine",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: timestamp,
      provider_polled_at: "2026-10-10T10:00:10.000Z",
      captured_at: "2026-10-10T10:00:10.000Z",
      raw_quote: JSON.stringify({
        source: "PropLine free soccer odds API",
        source_url: "https://prop-line.com/soccer-odds-api",
        fixture_scope: "global",
        evidence_window: "last_6h_before_kickoff",
        archive_policy: "FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
        source_timestamps: { last_seen_at: timestamp, last_change_at: "2026-10-10T09:55:00.000Z" },
      }),
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4 },
    ]);
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.valid_quote_rows).toBe(3);
    expect(result.rejected_quote_rows).toBe(0);
    expect(result.probabilitiesByFixture.has("propline-archive-fixture")).toBe(true);
  });

  it("accepts API-Football Pro 1X2 snapshots with the documented odds update timestamp", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const timestamp = "2026-10-10T10:30:00.000Z";
    const base = {
      match_id: "api-football-archive-fixture",
      kickoff_at: kickoff,
      provider: "API-Football",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: timestamp,
      provider_polled_at: "2026-10-10T10:31:00.000Z",
      captured_at: "2026-10-10T10:31:00.000Z",
      raw_quote: JSON.stringify({
        source: "API-Football Pro pre-match odds API",
        source_url: "https://www.api-football.com/documentation-v3",
        source_endpoint: "GET /odds?date=2026-10-10&timezone=Europe%2FBrussels",
        source_history_window_days: 7,
        timestamp_field: "update",
        price_timestamp: timestamp,
        fixture_scope: "global",
        evidence_window: "last_6h_before_kickoff",
        archive_policy: "FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
      }),
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4 },
    ]);
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.valid_quote_rows).toBe(3);
    expect(result.rejected_quote_rows).toBe(0);
    expect(result.probabilitiesByFixture.has("api-football-archive-fixture")).toBe(true);
  });

  it("accepts a source-verified closing 1X2 triplet without inventing a quote timestamp", () => {
    const raw = JSON.stringify({
      import_method: "manual_user_csv",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "closing-batch-123",
      source_url: "https://footiqo.com/database/leagues/brazil-serie-b/",
    });
    const base = {
      match_id: "closing-fixture",
      kickoff_at: "2025-01-15T17:00:00.000Z",
      provider: "Footiqo CSV export",
      bookmaker: "1xBet",
      phase: "prematch",
      suspended: 0,
      price_timestamp: null,
      provider_polled_at: null,
      captured_at: null,
      raw_quote: raw,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.1 },
      { ...base, mapped_selection: "X", odds: 3.2 },
      { ...base, mapped_selection: "2", odds: 3.8 },
    ]);
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.triplets_accepted_as_verified_closing).toBe(1);
    expect(result.valid_quote_rows).toBe(3);
    expect(result.rejected_quote_rows).toBe(0);
    expect(result.probabilitiesByFixture.has("closing-fixture")).toBe(true);
  });

  it("rejects manual closing rows from an unapproved website even when the import flag is true", () => {
    const raw = JSON.stringify({
      import_method: "manual_user_csv",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "untrusted-closing-batch",
      source_url: "https://example.com/claimed-closing-odds.csv",
    });
    const base = {
      match_id: "untrusted-closing-fixture",
      kickoff_at: "2025-01-15T17:00:00.000Z",
      provider: "Unknown CSV",
      bookmaker: "1xBet",
      phase: "prematch",
      suspended: 0,
      price_timestamp: null,
      provider_polled_at: null,
      captured_at: null,
      raw_quote: raw,
    };
    const rejected = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.1 },
      { ...base, mapped_selection: "X", odds: 3.2 },
      { ...base, mapped_selection: "2", odds: 3.8 },
    ]);
    expect(rejected.complete_bookmaker_triplets).toBe(0);
    expect(rejected.valid_quote_rows).toBe(0);
    expect(rejected.rejected_quote_rows).toBe(3);
  });

  it("rejects all saved FiveDollar Community Egypt quotes after Egypt is removed from GLOBAL", () => {
    const raw = JSON.stringify({
      import_method: "community_api_closing",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "fivedollar-community-eg-7001-bet365-1x2",
      source_url: "https://5dollarfootballapi.com/docs/odds",
      source_endpoint: "GET /v1/fixtures/{id}/odds",
      source_country_pack: "EG",
      provider_fixture_status: "finished",
      odds_stage: "closing",
      bookmaker: "bet365",
    });
    const base = {
      match_id: "legacy-fivedollar-egypt-fixture",
      kickoff_at: "2026-10-25T18:00:00.000Z",
      provider: "5DollarFootballAPI",
      bookmaker: "Bet365",
      phase: "prematch",
      suspended: 0,
      price_timestamp: null,
      provider_polled_at: "2026-12-25T20:00:00.000Z",
      captured_at: "2026-12-25T20:00:00.000Z",
      raw_quote: raw,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 1.55 },
      { ...base, mapped_selection: "X", odds: 4.0 },
      { ...base, mapped_selection: "2", odds: 5.5 },
    ]);
    expect(result.complete_bookmaker_triplets).toBe(0);
    expect(result.triplets_accepted_as_verified_closing).toBe(0);
    expect(result.valid_quote_rows).toBe(0);
    expect(result.rejected_quote_rows).toBe(3);
  });

  it("accepts only the named CC-BY Odds-API.io public closing dataset without fabricating a timestamp", () => {
    const raw = JSON.stringify({
      import_method: "public_dataset_viewer",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "oddsapiio-closing-batch-123",
      source_url: "https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample",
      source_license: "CC-BY-4.0",
      source_dataset_version: "1.1.0",
      source_sport: "Football",
      source_market: "ML",
      source_competition: "England Premier League",
    });
    const base = {
      match_id: "oddsapiio-closing-fixture",
      kickoff_at: "2026-03-15T16:30:00.000Z",
      provider: "Odds-API.io",
      bookmaker: "Bet365",
      phase: "prematch",
      suspended: 0,
      price_timestamp: null,
      provider_polled_at: null,
      captured_at: null,
      raw_quote: raw,
    };
    const accepted = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.1 },
      { ...base, mapped_selection: "X", odds: 3.2 },
      { ...base, mapped_selection: "2", odds: 3.8 },
    ]);
    expect(accepted.complete_bookmaker_triplets).toBe(1);
    expect(accepted.triplets_accepted_as_verified_closing).toBe(1);
    expect(accepted.rejected_quote_rows).toBe(0);
    expect(accepted.probabilitiesByFixture.has("oddsapiio-closing-fixture")).toBe(true);

    const unverified = buildGlobalOwnerMarketProbabilities([
      { ...base, provider: "SomeOtherProvider", mapped_selection: "1", odds: 2.1 },
      { ...base, provider: "SomeOtherProvider", mapped_selection: "X", odds: 3.2 },
      { ...base, provider: "SomeOtherProvider", mapped_selection: "2", odds: 3.8 },
    ]);
    expect(unverified.complete_bookmaker_triplets).toBe(0);
    expect(unverified.rejected_quote_rows).toBe(3);
  });

  it("accepts OddsPapi's last pre-kickoff historical quote even when the final update is older than 14 days", () => {
    const rawFor = (priceTimestamp: string) => JSON.stringify({
      fixtureId: "oddspapi-fixture-123",
      target_match_id: "oddspapi-old-close-fixture",
      target_kickoff_at: "2026-09-10T18:00:00.000Z",
      provider_fixture_start_time: "2026-09-10T18:00:00.000Z",
      provider_fixture_status_id: 2,
      target_result_verified: true,
      target_home_score: 2,
      target_away_score: 1,
      target_result_source: "API-Football",
      import_method: "oddspapi_historical_api",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "oddspapi-closing-batch-123",
      source_url: "https://oddspapi.io/en/docs/get-historical-odds",
      source_endpoint: "GET /v4/historical-odds",
      provider_fixture_status: "finished",
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
      price_timestamp: priceTimestamp,
    });
    const base = {
      match_id: "oddspapi-old-close-fixture",
      provider_fixture_id: "oddspapi-fixture-123",
      kickoff_at: "2026-09-10T18:00:00.000Z",
      provider: "OddsPapi-Historical",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      provider_polled_at: "2026-12-26T12:00:00.000Z",
      captured_at: "2026-12-26T12:00:00.000Z",
    };
    const closeTimes = [
      "2026-08-01T10:00:00.000Z",
      "2026-08-01T10:05:00.000Z",
      "2026-08-01T10:10:00.000Z",
    ];
    const accepted = buildGlobalOwnerMarketProbabilities(
      (["1", "X", "2"] as const).map((mapped_selection, index) => ({
        ...base,
        mapped_selection,
        odds: [2.1, 3.2, 3.8][index]!,
        price_timestamp: closeTimes[index]!,
        raw_quote: rawFor(closeTimes[index]!),
      })),
    );
    expect(accepted.complete_bookmaker_triplets).toBe(1);
    expect(accepted.triplets_accepted_as_verified_closing).toBe(1);
    expect(accepted.valid_quote_rows).toBe(3);
    expect(accepted.rejected_quote_rows).toBe(0);
  });

  it("rejects OddsPapi history unless target, fixture, result and kickoff provenance all match", () => {
    const kickoff = "2026-09-10T18:00:00.000Z";
    const raw = (overrides: Record<string, unknown> = {}) => JSON.stringify({
      fixtureId: "oddspapi-fixture-123",
      target_match_id: "oddspapi-target",
      target_kickoff_at: kickoff,
      provider_fixture_start_time: kickoff,
      provider_fixture_status_id: 2,
      target_result_verified: true,
      target_home_score: 2,
      target_away_score: 1,
      target_result_source: "API-Football",
      import_method: "oddspapi_historical_api",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "closing-123",
      source_url: "https://oddspapi.io/en/docs/get-historical-odds",
      source_endpoint: "GET /v4/historical-odds",
      provider_fixture_status: "finished",
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
      price_timestamp: "2026-08-01T10:00:00.000Z",
      ...overrides,
    });
    const base = {
      match_id: "oddspapi-target",
      provider_fixture_id: "oddspapi-fixture-123",
      kickoff_at: kickoff,
      provider: "OddsPapi-Historical",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: "2026-08-01T10:00:00.000Z",
    };
    const accepted = (metadata: string) => buildGlobalOwnerMarketProbabilities(
      (["1", "X", "2"] as const).map((mapped_selection, index) => ({
        ...base,
        mapped_selection,
        odds: [2.1, 3.2, 3.8][index]!,
        raw_quote: metadata,
      })),
    );
    expect(accepted(raw()).complete_bookmaker_triplets).toBe(1);
    expect(accepted(raw({ fixtureId: "wrong-provider-fixture" })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ target_match_id: "another-target" })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ target_kickoff_at: "2026-09-10T18:01:00.000Z" })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ provider_fixture_start_time: "2026-09-10T22:00:01.000Z" })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ provider_fixture_status_id: 1 })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ target_result_verified: false })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ target_result_source: "" })).complete_bookmaker_triplets).toBe(0);
    expect(accepted(raw({ price_timestamp: "2026-09-10T18:00:00.000Z" })).complete_bookmaker_triplets).toBe(0);
  });

  it("accepts OddsRelay historical closing 1X2 triplets only with exact source proof and pre-kickoff timestamps", () => {
    const rawFor = (closeAt: string, sourceUrl = "https://oddsrelay.io/docs/guides/historical-odds") => JSON.stringify({
      import_method: "oddsrelay_historical_closing_api",
      source_endpoint: "GET /v2/historical/closing",
      source_url: sourceUrl,
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      target_result_verified: true,
      target_match_id: "oddsrelay-old-closing-fixture",
      target_kickoff_at: "2026-12-21T18:00:00.000Z",
      provider_commence_time: "2026-12-21T18:00:00.000Z",
      closing_batch_id: "event-1|2026-12-01T00:00:00.000Z|book|h2h",
      provider_region: "gh",
      provider_event_id: "event-1",
      provider_sport_key: "soccer_ghana_premier_league",
      close_at: closeAt,
    });
    const base = {
      match_id: "oddsrelay-old-closing-fixture",
      kickoff_at: "2026-12-21T18:00:00.000Z",
      provider: "oddsrelay-historical",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      provider_polled_at: "2026-12-29T12:00:00.000Z",
      captured_at: "2026-12-29T12:00:00.000Z",
    };
    const closeTimes = ["2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z", "2026-12-01T10:10:00.000Z"];
    const accepted = buildGlobalOwnerMarketProbabilities(
      (["1", "X", "2"] as const).map((mapped_selection, index) => ({
        ...base,
        mapped_selection,
        odds: [2.1, 3.2, 3.8][index]!,
        price_timestamp: closeTimes[index]!,
        raw_quote: rawFor(closeTimes[index]!),
      })),
    );
    expect(accepted.complete_bookmaker_triplets).toBe(1);
    expect(accepted.triplets_accepted_as_verified_closing).toBe(1);
    expect(accepted.valid_quote_rows).toBe(3);
    expect(accepted.rejected_quote_rows).toBe(0);
    expect(accepted.probabilitiesByFixture.has("oddsrelay-old-closing-fixture")).toBe(true);

    const unverified = buildGlobalOwnerMarketProbabilities(
      (["1", "X", "2"] as const).map((mapped_selection, index) => ({
        ...base,
        mapped_selection,
        odds: [2.1, 3.2, 3.8][index]!,
        price_timestamp: closeTimes[index]!,
        raw_quote: rawFor(closeTimes[index]!, "https://example.com/claimed.csv"),
      })),
    );
    expect(unverified.complete_bookmaker_triplets).toBe(0);
    expect(unverified.rejected_quote_rows).toBe(3);

    const afterKickoffTimes = ["2026-12-21T18:01:00.000Z", "2026-12-21T18:02:00.000Z", "2026-12-21T18:03:00.000Z"];
    const afterKickoff = buildGlobalOwnerMarketProbabilities(
      (["1", "X", "2"] as const).map((mapped_selection, index) => ({
        ...base,
        mapped_selection,
        odds: [2.1, 3.2, 3.8][index]!,
        price_timestamp: afterKickoffTimes[index]!,
        raw_quote: rawFor(afterKickoffTimes[index]!),
      })),
    );
    expect(afterKickoff.complete_bookmaker_triplets).toBe(0);
    expect(afterKickoff.rejected_quote_rows).toBe(3);
  });

  it("rejects OddsPapi historical rows without the documented closing proof", () => {
    const raw = JSON.stringify({
      import_method: "oddspapi_historical_api",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: "oddspapi-closing-batch-123",
      source_url: "https://example.com/odds",
      source_endpoint: "GET /v4/historical-odds",
      provider_fixture_status: "finished",
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
    });
    const base = {
      match_id: "oddspapi-unverified-close-fixture",
      kickoff_at: "2026-09-10T18:00:00.000Z",
      provider: "OddsPapi-Historical",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: "2026-08-01T10:00:00.000Z",
      raw_quote: raw,
    };
    const rejected = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.1 },
      { ...base, mapped_selection: "X", odds: 3.2 },
      { ...base, mapped_selection: "2", odds: 3.8 },
    ]);
    expect(rejected.complete_bookmaker_triplets).toBe(0);
    expect(rejected.rejected_quote_rows).toBe(3);
  });

  it("does not accept an untimestamped 1X2 group without explicit closing proof", () => {
    const raw = JSON.stringify({
      import_method: "manual_user_csv",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: false,
      closing_batch_id: "closing-batch-123",
      source_url: "https://footiqo.com/database/",
    });
    const base = {
      match_id: "unverified-closing-fixture",
      kickoff_at: "2025-01-15T17:00:00.000Z",
      provider: "Unverified CSV",
      bookmaker: "1xBet",
      phase: "prematch",
      suspended: 0,
      price_timestamp: null,
      captured_at: null,
      raw_quote: raw,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.1 },
      { ...base, mapped_selection: "X", odds: 3.2 },
      { ...base, mapped_selection: "2", odds: 3.8 },
    ]);
    expect(result.complete_bookmaker_triplets).toBe(0);
    expect(result.valid_quote_rows).toBe(0);
    expect(result.rejected_quote_rows).toBe(3);
  });

  it("accepts complete G3 triplets from any named provider while keeping providers isolated", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const timestamp = "2026-10-10T10:00:00.000Z";
    const rows = [
      ...(["1", "X", "2"] as const).map((mapped_selection, index) => ({
        match_id: "moviodds-fixture",
        kickoff_at: kickoff,
        provider: "MoviOdds",
        bookmaker: "Pinnacle",
        mapped_selection,
        odds: [2, 3, 4][index]!,
        phase: "prematch",
        suspended: 0,
        price_timestamp: timestamp,
      })),
      ...(["1", "X", "2"] as const).map((mapped_selection, index) => ({
        match_id: "api-football-fixture",
        kickoff_at: kickoff,
        provider: "API-Football",
        bookmaker: "Unibet BE",
        mapped_selection,
        odds: [1.9, 3.2, 4.1][index]!,
        phase: "prematch",
        suspended: 0,
        price_timestamp: timestamp,
      })),
      ...(["1", "X", "2"] as const).map((mapped_selection, index) => ({
        match_id: "independent-archive-fixture",
        kickoff_at: kickoff,
        provider: "Independent-Archive",
        bookmaker: "Bet365",
        mapped_selection,
        odds: [2.1, 3.1, 3.9][index]!,
        phase: "prematch",
        suspended: 0,
        price_timestamp: timestamp,
      })),
      { match_id: "mixed-fixture", kickoff_at: kickoff, provider: "MoviOdds", bookmaker: "Pinnacle", mapped_selection: "1", odds: 2, phase: "prematch", suspended: 0, price_timestamp: timestamp },
      { match_id: "mixed-fixture", kickoff_at: kickoff, provider: "API-Football", bookmaker: "Pinnacle", mapped_selection: "X", odds: 3, phase: "prematch", suspended: 0, price_timestamp: timestamp },
      { match_id: "mixed-fixture", kickoff_at: kickoff, provider: "MoviOdds", bookmaker: "Pinnacle", mapped_selection: "2", odds: 4, phase: "prematch", suspended: 0, price_timestamp: timestamp },
    ];
    const result = buildGlobalOwnerMarketProbabilities(rows);
    expect(result.complete_bookmaker_triplets).toBe(3);
    expect(result.valid_quote_rows).toBe(12);
    expect(result.rejected_quote_rows).toBe(0);
    expect(result.complete_triplets_by_provider).toEqual({
      "api-football": 1,
      "independent-archive": 1,
      "moviodds": 1,
    });
    expect(result.complete_triplets_by_bookmaker).toEqual({
      "bet365": 1,
      "pinnacle": 1,
      "unibet be": 1,
    });
    expect(result.incomplete_groups_missing_1).toBe(1);
    expect(result.incomplete_groups_missing_x).toBe(1);
    expect(result.incomplete_groups_missing_2).toBe(1);
    expect(result.probabilitiesByFixture.has("mixed-fixture")).toBe(false);
  });

  it("accepts historical prematch triplets up to fourteen days before kickoff", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const base = {
      match_id: "fixture-13d",
      kickoff_at: kickoff,
      provider: "API-Football",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
    };
    const acceptedTimestamp = "2026-09-27T12:00:00.000Z";
    const rejectedTimestamp = "2026-09-25T12:00:00.000Z";
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2, price_timestamp: acceptedTimestamp },
      { ...base, mapped_selection: "X", odds: 3, price_timestamp: acceptedTimestamp },
      { ...base, mapped_selection: "2", odds: 4, price_timestamp: acceptedTimestamp },
      { ...base, match_id: "fixture-15d", mapped_selection: "1", odds: 2, price_timestamp: rejectedTimestamp },
      { ...base, match_id: "fixture-15d", mapped_selection: "X", odds: 3, price_timestamp: rejectedTimestamp },
      { ...base, match_id: "fixture-15d", mapped_selection: "2", odds: 4, price_timestamp: rejectedTimestamp },
    ]);
    expect(result.probabilitiesByFixture.has("fixture-13d")).toBe(true);
    expect(result.probabilitiesByFixture.has("fixture-15d")).toBe(false);
    expect(result.complete_bookmaker_triplets).toBe(1);
  });

  it("accepts verified OddsRelay closing 1X2 triplets beyond the fourteen-day live-quote window", () => {
    const kickoff = "2026-12-10T18:00:00.000Z";
    const closeAt = "2026-11-24T17:55:00.000Z";
    const batch = "event-oddsrelay|first-seen|book-a|h2h";
    const base = {
      match_id: "oddsrelay-fixture",
      kickoff_at: kickoff,
      provider: "oddsrelay-historical",
      bookmaker: "Book A",
      phase: "prematch",
      suspended: 0,
      price_timestamp: closeAt,
      provider_polled_at: "2026-12-29T12:00:00.000Z",
      captured_at: "2026-12-29T12:00:00.000Z",
    };
    const raw = JSON.stringify({
      import_method: "oddsrelay_historical_closing_api",
      source_endpoint: "GET /v2/historical/closing",
      source_url: "https://oddsrelay.io/docs/guides/historical-odds",
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      target_result_verified: true,
      target_match_id: "oddsrelay-fixture",
      provider_commence_time: kickoff,
      target_kickoff_at: kickoff,
      provider_region: "gh",
      provider_event_id: "event-oddsrelay",
      provider_sport_key: "soccer_ghana_premier_league",
      close_at: closeAt,
      closing_batch_id: batch,
    });
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2.2, raw_quote: raw },
      { ...base, mapped_selection: "X", odds: 3.1, raw_quote: raw },
      { ...base, mapped_selection: "2", odds: 3.3, raw_quote: raw },
    ]);
    expect(result.probabilitiesByFixture.has("oddsrelay-fixture")).toBe(true);
    expect(result.complete_bookmaker_triplets).toBe(1);

    const unverified = JSON.stringify({
      ...JSON.parse(raw),
      target_result_verified: false,
    });
    const rejected = buildGlobalOwnerMarketProbabilities([
      { ...base, match_id: "unverified", mapped_selection: "1", odds: 2.2, raw_quote: unverified },
      { ...base, match_id: "unverified", mapped_selection: "X", odds: 3.1, raw_quote: unverified },
      { ...base, match_id: "unverified", mapped_selection: "2", odds: 3.3, raw_quote: unverified },
    ]);
    expect(rejected.probabilitiesByFixture.has("unverified")).toBe(false);
  });

  it("reports historical quote coverage separately by chronological G3 split", () => {
    const rows = Array.from({ length: 150 }, (_, index) =>
      row(
        "fixture-" + index,
        new Date(Date.parse("2024-01-01T12:00:00.000Z") + index * 24 * 60 * 60 * 1000).toISOString(),
      )
    );
    const market = new Map<string, [number, number, number]>();
    for (let index = 0; index < 90; index += 1) {
      market.set("fixture-" + index, [0.45, 0.27, 0.28]);
    }
    const report = buildGlobalOwnerG3Report(rows, { marketProbabilitiesByFixture: market });
    expect(report.market_implied_comparison.development_targets_with_quotes).toBe(90);
    expect(report.market_implied_comparison.validation_targets_with_quotes).toBe(0);
    expect(report.market_implied_comparison.holdout_targets_with_quotes).toBe(0);
  });

  it("rejects incomplete, suspended, in-play, stale, future and mixed-time quote sets", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const fresh = "2026-10-10T10:00:00.000Z";
    const base = {
      match_id: "fixture-2",
      kickoff_at: kickoff,
      provider: "API-Football",
      bookmaker: "Betano",
      phase: "prematch",
      suspended: 0,
      price_timestamp: fresh,
      provider_polled_at: fresh,
      captured_at: fresh,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4, price_timestamp: "2026-10-10T11:30:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "1", odds: 2, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "X", odds: 3, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "2", odds: 4, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "live", mapped_selection: "1", odds: 2, phase: "live" },
      { ...base, match_id: "live", mapped_selection: "X", odds: 3, phase: "live" },
      { ...base, match_id: "live", mapped_selection: "2", odds: 4, phase: "live" },
      { ...base, match_id: "suspended", mapped_selection: "1", odds: 2, suspended: 1 },
      { ...base, match_id: "suspended", mapped_selection: "X", odds: 3, suspended: 1 },
      { ...base, match_id: "suspended", mapped_selection: "2", odds: 4, suspended: 1 },
      { ...base, match_id: "future", mapped_selection: "1", odds: 2, price_timestamp: "2026-10-10T13:00:00.000Z" },
      { ...base, match_id: "future", mapped_selection: "X", odds: 3, price_timestamp: "2026-10-10T13:00:00.000Z" },
      { ...base, match_id: "future", mapped_selection: "2", odds: 4, price_timestamp: "2026-10-10T13:00:00.000Z" },
    ]);
    expect(result.probabilitiesByFixture.has("fixture-2")).toBe(false);
    expect(result.probabilitiesByFixture.has("stale")).toBe(false);
    expect(result.probabilitiesByFixture.has("live")).toBe(false);
    expect(result.probabilitiesByFixture.has("suspended")).toBe(false);
    expect(result.probabilitiesByFixture.has("future")).toBe(false);
    expect(result.rejected_quote_rows).toBeGreaterThan(0);
  });
});

describe("owner-scoped historical prematch market evidence", () => {
  it("uses authenticated owner IDs and bounded 40-target batches for exact and reconciled quote lookups", () => {
    const targets = Array.from({ length: 41 }, (_, index) => ({
      id: "history-fixture-" + index,
      external_id: "api-" + index,
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Alpha " + index,
      away_team: "Beta " + index,
      odds_match_ids: index === 0 ? ["odds-match-0"] : [],
    })).concat([{
      id: "history-fixture-0",
      external_id: "api-0",
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Alpha 0",
      away_team: "Beta 0",
      odds_match_ids: ["odds-match-0"],
    }]);
    const queries = buildGlobalOwnerMarketQuoteQueries("owner-a", targets);
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain("FROM json_each(?)");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("CROSS JOIN json_each(t.target_odds_match_ids) odds_match");
    expect(queries[0]?.sql).toContain("o.match_id=odds_match.value");
    expect(queries[0]?.sql).toContain("1 AS matched_via_odds_match_metadata");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_provider_fixture_idx");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("json_array_length(t.target_odds_match_ids)=0");
    expect(queries[0]?.sql).toContain("o.mapped_market='1X2'");
    expect(queries[0]?.sql).toContain("o.phase='prematch' AND o.suspended=0 AND o.odds>1");
    const firstChunk = JSON.parse(queries[0]?.bindings[0] ?? "[]") as Array<{id:string;odds_match_ids:string[]}>;
    expect(firstChunk).toHaveLength(40);
    expect(firstChunk[0]?.odds_match_ids).toEqual(["odds-match-0"]);
    expect(queries[0]?.bindings.slice(1)).toEqual(["owner-a","owner-a","owner-a","owner-a"]);
    expect(queries[1]?.bindings.slice(1)).toEqual(["owner-a","owner-a","owner-a","owner-a"]);
    expect(buildGlobalOwnerMarketQuoteQueries("", ["fixture-1"])).toEqual([]);
  });
  it("uses stable ODDS match metadata for MoviOdds and never treats MoviOdds fixture IDs as API-Football IDs", () => {
    const queries = buildGlobalOwnerMarketQuoteQueries("owner-a", [{
      id: "history-import-internal-id",
      external_id: "987654",
      source: "API-Football-Global-History",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Arsenal",
      away_team: "Chelsea",
      odds_match_ids: ["canonical-odds-match-id"],
    }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain("o.match_id=odds_match.value");
    expect(queries[0]?.sql).toContain("1 AS matched_via_odds_match_metadata");
    expect(queries[0]?.sql).toContain("o.owner_id=?");
    expect(queries[0]?.sql).toContain("provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("o.provider IN ('MoviOdds','API-Football')");
    expect(queries[0]?.sql).toContain("o.provider='API-Football'");
    expect(queries[0]?.sql).not.toContain("json_array_length(t.target_odds_match_ids)=0");
    expect(queries[0]?.sql).not.toContain("o.provider='MoviOdds' AND o.provider_fixture_id=t.target_external_id");
    const targets = JSON.parse(queries[0]?.bindings[0] ?? "[]") as Array<{id:string;odds_match_ids:string[]}>;
    expect(targets).toEqual([expect.objectContaining({
      id:"history-import-internal-id",
      odds_match_ids:["canonical-odds-match-id"],
    })]);
  });
  it("queries owner-scoped ODDS match candidates through the owner/kickoff index in bounded batches", () => {
    const targets = Array.from({length:41},(_,index)=>({
      id:"history-"+index,
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    }));
    const queries = buildGlobalOwnerOddsMatchCandidateQueries("owner-a",targets);
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain("CROSS JOIN matches m INDEXED BY matches_owner_kickoff_idx");
    expect(queries[0]?.sql).toContain("m.owner_id=?");
    expect(queries[0]?.sql).toContain("m.owner_id=?");
    expect(queries[0]?.sql).toContain("m.kickoff_at>=t.target_kickoff_from");
    expect(queries[0]?.sql).toContain("m.kickoff_at<=t.target_kickoff_to");
    expect(queries[0]?.sql).toContain("EXISTS (SELECT 1 FROM (SELECT LOWER(TRIM(o.provider)) AS provider_key");
    expect(queries[0]?.sql).toContain("FROM provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("o.mapped_market='1X2' AND LOWER(TRIM(o.phase))='prematch' AND o.suspended=0 AND o.odds>1 AND o.odds<=1000");
    expect(queries[0]?.sql).toContain("UPPER(TRIM(o.mapped_selection)) IN ('1','X','2')");
    expect(queries[0]?.sql).toContain("GROUP BY LOWER(TRIM(o.provider)),LOWER(TRIM(o.bookmaker))");
    expect(queries[0]?.sql).toContain("HAVING COUNT(DISTINCT UPPER(TRIM(o.mapped_selection)))=3");
    expect(queries[0]?.sql).toContain("julianday(MAX(timestamp_1,timestamp_x,timestamp_2))-julianday(MIN(timestamp_1,timestamp_x,timestamp_2))<=1.0/24.0");
    expect(queries[0]?.sql).toContain("datetime(COALESCE(NULLIF(TRIM(o.price_timestamp),''),NULLIF(TRIM(o.provider_polled_at),''),NULLIF(TRIM(o.captured_at),'')))>=datetime(t.target_kickoff_at,'-14 days')");
    expect(queries[0]?.sql).toContain("json_extract(o.raw_quote,'$.source_endpoint')='GET /v4/historical-odds'");
    expect(queries[0]?.sql).toContain("json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1");
    expect(queries[0]?.sql).toContain("AND datetime(COALESCE(NULLIF(TRIM(o.price_timestamp),''),NULLIF(TRIM(o.provider_polled_at),''),NULLIF(TRIM(o.captured_at),'')))<datetime(t.target_kickoff_at)");
    expect(queries[0]?.sql).toContain("LOWER(TRIM(o.bookmaker)) NOT IN ('unknown','n/a','none','null')");
    expect(queries[0]?.sql).toContain("LOWER(o.provider) NOT LIKE '%tipsaudit%'");
    expect(queries[0]?.sql).toContain("LIMIT 4001");
    const firstChunk = JSON.parse(queries[0]?.bindings[0] ?? "[]") as Array<{kickoff_from:string;kickoff_to:string}>;
    expect(firstChunk).toHaveLength(40);
    expect(Date.parse(firstChunk[0]!.kickoff_from)).toBe(Date.parse("2026-10-10T12:00:00.000Z")-4*60*60*1000);
    expect(Date.parse(firstChunk[0]!.kickoff_to)).toBe(Date.parse("2026-10-10T12:00:00.000Z")+4*60*60*1000);
    expect(queries[0]?.bindings[1]).toBe("owner-a");
    expect(queries[1]?.bindings[1]).toBe("owner-a");
    expect(buildGlobalOwnerOddsMatchCandidateQueries("",targets)).toEqual([]);
    expect(buildGlobalOwnerOddsMatchCandidateQueries("owner-a",[{
      id:"incomplete",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    }])).toEqual([]);
  });

  it("links only one exact country/competition/team/kickoff ODDS match and rejects ambiguous candidates", () => {
    const target = {
      id:"history-1",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    };
    const candidate = (id:string,overrides:{
      odds_country?:string;
      odds_competition?:string;
      odds_home_team?:string;
      odds_away_team?:string;
      odds_kickoff_at?:string;
    }={}):GlobalOwnerOddsMatchCandidateRow => {
      const base:GlobalOwnerOddsMatchCandidateRow = {
        target_match_id:"history-1",
        target_kickoff_at:target.kickoff_at,
        target_country:target.country,
        target_competition:target.competition,
        target_home_team:target.home_team,
        target_away_team:target.away_team,
        odds_match_id:id,
        odds_match_source:"FootyNomad",
        odds_match_external_id:"fixture-abc",
        odds_country:"England",
        odds_competition:"Premier League",
        odds_home_team:"Arsenal FC",
        odds_away_team:"Chelsea FC",
        odds_kickoff_at:"2026-10-10T13:00:00.000Z",
      };
      return {
        ...base,
        odds_country:overrides.odds_country ?? base.odds_country,
        odds_competition:overrides.odds_competition ?? base.odds_competition,
        odds_home_team:overrides.odds_home_team ?? base.odds_home_team,
        odds_away_team:overrides.odds_away_team ?? base.odds_away_team,
        odds_kickoff_at:overrides.odds_kickoff_at ?? base.odds_kickoff_at,
      };
    };
    const linked = resolveGlobalOwnerOddsMatchLinks([target],[ 
      candidate("odds-1"),
      candidate("wrong-country",{odds_country:"Scotland"}),
      candidate("wrong-competition",{odds_competition:"Championship"}),
      candidate("wrong-both",{odds_country:"Scotland",odds_competition:"Championship"}),
      // Unrelated same-time matches must be classified by teams first, not as scope mismatches.
      candidate("wrong-home",{odds_country:"World",odds_competition:"UEFA Nations League",odds_home_team:"Manchester City"}),
      candidate("wrong-away",{odds_country:"Scotland",odds_competition:"Championship",odds_away_team:"Manchester City"}),
      candidate("wrong-time",{odds_kickoff_at:"2026-10-10T17:00:01.000Z"}),
    ]);
    expect(linked.oddsMatchIdsByTarget.get("history-1")).toEqual(["odds-1"]);
    expect(linked.target_matches_linked).toBe(1);
    expect(linked.ambiguous_targets).toBe(0);
    expect(linked.rejected_scope_candidates).toBe(3);
    expect(linked.rejected_country_candidates).toBe(1);
    expect(linked.rejected_competition_candidates).toBe(1);
    expect(linked.rejected_both_scope_candidates).toBe(1);
    expect(linked.scope_mismatch_samples).toEqual([
      expect.objectContaining({target_country:"England",odds_country:"Scotland",target_competition:"Premier League",odds_competition:"Premier League",count:1}),
      expect.objectContaining({target_country:"England",odds_country:"England",target_competition:"Premier League",odds_competition:"Championship",count:1}),
      expect.objectContaining({target_country:"England",odds_country:"Scotland",target_competition:"Premier League",odds_competition:"Championship",count:1}),
    ]);
    expect(linked.rejected_home_team_candidates).toBe(1);
    expect(linked.rejected_away_team_candidates).toBe(1);
    expect(linked.home_team_match_candidates).toBe(6);
    expect(linked.away_team_match_candidates).toBe(6);
    expect(linked.both_team_name_match_candidates).toBe(5);
    expect(linked.team_name_mismatch_samples).toEqual([
      expect.objectContaining({
        target_home_team:"Arsenal",
        odds_home_team:"Manchester City",
        target_away_team:"Chelsea",
        odds_away_team:"Chelsea FC",
        home_team_match:false,
        away_team_match:true,
        home_shared_tokens:[],
        away_shared_tokens:["chelsea"],
        count:1,
      }),
      expect.objectContaining({
        target_home_team:"Arsenal",
        odds_home_team:"Arsenal FC",
        target_away_team:"Chelsea",
        odds_away_team:"Manchester City",
        home_team_match:true,
        away_team_match:false,
        home_shared_tokens:["arsenal"],
        away_shared_tokens:[],
        count:1,
      }),
    ]);
    // The unrelated rows above carry country/competition mismatches too, but
    // are not included in scope mismatch counts because the teams fail first.
    expect(linked.rejected_kickoff_candidates).toBe(1);

    const ambiguous = resolveGlobalOwnerOddsMatchLinks([target],[candidate("odds-1"),candidate("odds-2")]);
    expect(ambiguous.oddsMatchIdsByTarget.has("history-1")).toBe(false);
    expect(ambiguous.ambiguous_targets).toBe(1);
  });

  it("does not reuse one ODDS match ID for multiple history targets", () => {
    const targets = ["history-a","history-b"].map(id=>({
      id,
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    }));
    const candidates = targets.map(target=>({
      target_match_id:target.id,
      target_kickoff_at:target.kickoff_at,
      target_country:target.country,
      target_competition:target.competition,
      target_home_team:target.home_team,
      target_away_team:target.away_team,
      odds_match_id:"same-odds-match",
      odds_match_source:"FootyNomad",
      odds_match_external_id:"provider-id",
      odds_country:"England",
      odds_competition:"Premier League",
      odds_home_team:"Arsenal",
      odds_away_team:"Chelsea",
      odds_kickoff_at:target.kickoff_at,
    }));
    const resolved = resolveGlobalOwnerOddsMatchLinks(targets,candidates);
    expect(resolved.oddsMatchIdsByTarget.size).toBe(0);
    expect(resolved.ambiguous_targets).toBe(2);
  });

  it("batches ODDS match candidate reads in groups of at most 20 D1 statements", async () => {
    const batchSizes:number[]=[];
    const db = {
      prepare(sql:string) {
        return { bind(...bindings:unknown[]) { return {sql,bindings}; } };
      },
      async batch(statements:Array<{sql:string;bindings:unknown[]}>) {
        batchSizes.push(statements.length);
        return statements.map(()=>({success:true,results:[]}));
      },
    } as unknown as D1DatabaseBinding;
    const queries = buildGlobalOwnerOddsMatchCandidateQueries("owner-a",Array.from({length:841},(_,index)=>({
      id:"history-"+index,
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    })));
    const candidateRead = await readGlobalOwnerOddsMatchCandidates(db,queries);
    expect(queries).toHaveLength(22);
    expect(batchSizes).toEqual([20,2]);
    expect(candidateRead.rows).toEqual([]);
    expect(candidateRead.truncated_batches).toBe(0);
  });

  it("fails closed when any ODDS candidate batch reaches its hard row cap", async () => {
    const db = {
      prepare(sql:string) {
        return { bind(...bindings:unknown[]) { return {sql,bindings}; } };
      },
      async batch(statements:Array<{sql:string;bindings:unknown[]}>) {
        return statements.map(()=>({success:true,results:Array.from({length:4001},(_,index)=>({id:"candidate-"+index}))}));
      },
    } as unknown as D1DatabaseBinding;
    const queries = buildGlobalOwnerOddsMatchCandidateQueries("owner-a",[{
      id:"history-1",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    }]);
    const read = await readGlobalOwnerOddsMatchCandidates(db,queries);
    const resolved = resolveGlobalOwnerOddsMatchLinks([],read.rows,read.truncated_batches>0);
    expect(read.rows).toHaveLength(4001);
    expect(read.truncated_batches).toBe(1);
    expect(resolved.candidate_rows_truncated).toBe(true);
    expect(resolved.oddsMatchIdsByTarget.size).toBe(0);
    expect(resolved.home_team_match_candidates).toBe(0);
    expect(resolved.away_team_match_candidates).toBe(0);
    expect(resolved.both_team_name_match_candidates).toBe(0);
    expect(resolved.team_name_mismatch_samples).toEqual([]);
    expect(resolved.rejected_scope_candidates).toBe(0);
    expect(resolved.rejected_home_team_candidates).toBe(0);
    expect(resolved.rejected_away_team_candidates).toBe(0);
    expect(resolved.rejected_kickoff_candidates).toBe(0);
  });

  it("excludes legacy FiveDollar Egypt quotes from owner-scoped ODDS candidate lookup", () => {
    const query = buildGlobalOwnerOddsMatchCandidateQueries("owner-a", [{
      id: "global-brazil-target",
      kickoff_at: "2026-10-25T18:00:00.000Z",
      country: "Brazil",
      competition: "Serie A",
      home_team: "Flamengo",
      away_team: "Palmeiras",
    }]);
    expect(query).toHaveLength(1);
    expect(query[0]?.sql).toContain("lower(trim(o.provider))<>'5dollarfootballapi'");
    expect(query[0]?.sql).toContain("datetime(t.target_kickoff_at,'-14 days')");
    expect(query[0]?.sql).toContain("AND ((((lower(trim(o.provider))='oddspapi-historical'");
    expect(query[0]?.sql).toContain("lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv')");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.import_method')='manual_user_csv'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1");
    expect(query[0]?.sql).toContain("lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://footiqo.com/database/leagues/%'");
    expect(query[0]?.sql).toContain("THEN datetime(t.target_kickoff_at) ELSE datetime(COALESCE");
    expect(query[0]?.sql).toContain("OR (lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv')");

    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.source_endpoint')='GET /v4/historical-odds'");
    expect(query[0]?.sql).toContain("lower(trim(o.provider))='oddsrelay-historical'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.source_endpoint')='GET /v2/historical/closing'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.target_result_verified')=1");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1");
    expect(query[0]?.sql).not.toContain("source_country_pack");
  });

  it("excludes legacy FiveDollar Egypt quotes from the archive-wide owner ODDS lookup", () => {
    const query = buildGlobalOwnerOddsArchiveMatchQueries("owner-a", [{ kickoff_at: "2026-10-10T12:00:00.000Z" }]);
    expect(query).toHaveLength(1);
    expect(query[0]?.sql).toContain("lower(trim(o.provider))<>'5dollarfootballapi'");
    expect(query[0]?.sql).toContain("datetime(m.kickoff_at,'-14 days')");
    expect(query[0]?.sql).toContain("AND ((((lower(trim(o.provider))='oddspapi-historical'");
    expect(query[0]?.sql).toContain("lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv')");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.import_method')='manual_user_csv'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1");
    expect(query[0]?.sql).toContain("lower(trim(json_extract(o.raw_quote,'$.source_url'))) LIKE 'https://footiqo.com/database/leagues/%'");
    expect(query[0]?.sql).toContain("THEN datetime(m.kickoff_at) ELSE datetime(COALESCE");
    expect(query[0]?.sql).toContain("OR (lower(trim(o.provider)) IN ('footiqo csv export','bet-done csv')");

    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.source_endpoint')='GET /v4/historical-odds'");
    expect(query[0]?.sql).toContain("lower(trim(o.provider))='oddsrelay-historical'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.source_endpoint')='GET /v2/historical/closing'");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.target_result_verified')=1");
    expect(query[0]?.sql).toContain("json_extract(o.raw_quote,'$.closing_before_kickoff_verified')=1");
    expect(query[0]?.sql).not.toContain("source_country_pack");
  });

  it("verifies OddsPapi and OddsRelay closing timestamps using real provider_odds and matches columns", () => {
    const query = buildGlobalOwnerOddsArchiveMatchQueries("owner-a", [
      { kickoff_at: "2026-10-10T12:00:00.000Z" },
    ])[0]?.sql ?? "";
    expect(query).toContain("julianday(json_extract(o.raw_quote,'$.price_timestamp'))=julianday(o.price_timestamp)");
    expect(query).toContain("datetime(json_extract(o.raw_quote,'$.price_timestamp'))<datetime(m.kickoff_at)");
    expect(query).toContain("json_extract(o.raw_quote,'$.fixtureId')=o.provider_fixture_id");
    expect(query).toContain("json_extract(o.raw_quote,'$.provider_fixture_status_id')=2");
    expect(query).toContain("json_type(o.raw_quote,'$.target_home_score')='integer'");
    expect(query).toContain("json_type(o.raw_quote,'$.target_away_score')='integer'");
    expect(query).toContain("julianday(json_extract(o.raw_quote,'$.close_at'))=julianday(o.price_timestamp)");
    expect(query).toContain("julianday(json_extract(o.raw_quote,'$.target_kickoff_at'))=julianday(m.kickoff_at)");
    expect(query).toContain("julianday(json_extract(o.raw_quote,'$.close_at'))<julianday(m.kickoff_at)");
    expect(query).toContain("trim(coalesce(json_extract(o.raw_quote,'$.provider_sport_key'),'')) LIKE 'soccer%'");
    expect(query).toContain("trim(coalesce(json_extract(o.raw_quote,'$.provider_event_id'),''))<>''");
    expect(query).not.toContain("o.kickoff_at");
  });

  it("reads the complete G3 target date span team-first before exact kickoff resolution", () => {
    const queries = buildGlobalOwnerOddsArchiveMatchQueries("owner-a", [
      { kickoff_at: "2024-01-02T00:00:00.000Z" },
      { kickoff_at: "2026-10-10T12:00:00.000Z" },
    ]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.bindings).toEqual([
      "owner-a",
      "2024-01-01T20:00:00.000Z",
      "2026-10-10T16:00:00.000Z",
    ]);
    expect(queries[0]?.sql).toContain("FROM matches m INDEXED BY matches_owner_kickoff_idx");
    expect(queries[0]?.sql).toContain("m.owner_id=? AND m.kickoff_at>=? AND m.kickoff_at<=?");
    expect(queries[0]?.sql).toContain("FROM provider_odds o INDEXED BY provider_odds_owner_match_capture_idx");
    expect(queries[0]?.sql).toContain("o.owner_id=m.owner_id AND o.match_id=m.id");
    expect(queries[0]?.sql).toContain("o.mapped_market='1X2'");
    expect(queries[0]?.sql).toContain("HAVING COUNT(DISTINCT UPPER(TRIM(o.mapped_selection)))=3");
    expect(queries[0]?.sql).toContain("datetime(m.kickoff_at,'-14 days')");
    expect(queries[0]?.sql).toContain("LIMIT 20001");
    expect(buildGlobalOwnerOddsArchiveMatchQueries("", [{ kickoff_at: "2026-10-10T12:00:00.000Z" }])).toEqual([]);
    expect(buildGlobalOwnerOddsArchiveMatchQueries("owner-a", [])).toEqual([]);
  });

  it("links a real ordered team pair found elsewhere in the archive only after country, competition and kickoff validation", () => {
    const target = {
      id: "history-1",
      kickoff_at: "2026-10-10T12:00:00.000Z",
      country: "England",
      competition: "Premier League",
      home_team: "Arsenal",
      away_team: "Chelsea",
    };
    const archiveRow = (id:string,overrides:Record<string,string>={}) => ({
      odds_match_id:id,
      odds_match_source:"FootyNomad",
      odds_match_external_id:"fixture-"+id,
      odds_country:"England",
      odds_competition:"Premier League",
      odds_home_team:"Arsenal",
      odds_away_team:"Chelsea",
      odds_kickoff_at:"2026-10-10T13:00:00.000Z",
      ...overrides,
    });
    const result = resolveGlobalOwnerOddsArchiveLinks(
      [target],
      [
        archiveRow("exact"),
        archiveRow("wrong-country",{odds_country:"Scotland"}),
        archiveRow("wrong-competition",{odds_competition:"Championship"}),
        archiveRow("wrong-kickoff",{odds_kickoff_at:"2026-10-10T17:00:01.000Z"}),
      ],
    );
    expect(result.oddsMatchIdsByTarget.get("history-1")).toEqual(["exact"]);
    expect(result.archive_match_rows_read).toBe(4);
    expect(result.team_pair_candidates).toBe(4);
    expect(result.scope_match_candidates).toBe(2);
    expect(result.scope_mismatch_candidates).toBe(2);
    expect(result.kickoff_mismatch_candidates).toBe(1);
    expect(result.target_matches_linked).toBe(1);
  });

  it("rejects date-only and partial-team coincidences even when they are in the same country and league", () => {
    const target = {
      id:"history-2",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    };
    const near = {
      odds_match_id:"near",
      odds_match_source:"FootyNomad",
      odds_match_external_id:"near-id",
      odds_country:"England",
      odds_competition:"Premier League",
      odds_home_team:"Arsenal",
      odds_away_team:"Manchester City",
      odds_kickoff_at:"2026-10-10T12:05:00.000Z",
    };
    const result=resolveGlobalOwnerOddsArchiveLinks([target],[near]);
    expect(result.oddsMatchIdsByTarget.has("history-2")).toBe(false);
    expect(result.team_pair_candidates).toBe(0);
    expect(result.team_name_mismatch_samples.length).toBe(1);
    expect(result.team_name_mismatch_samples[0]?.home_team_match).toBe(true);
    expect(result.team_name_mismatch_samples[0]?.away_team_match).toBe(false);
  });

  it("fails closed on multiple exact archive matches and on reusing one ODDS match for two targets", () => {
    const target = {
      id:"history-a",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    };
    const match = (id:string,targetId="history-a") => ({
      target_match_id:targetId,
      odds_match_id:id,
      odds_match_source:"FootyNomad",
      odds_match_external_id:id,
      odds_country:"England",
      odds_competition:"Premier League",
      odds_home_team:"Arsenal",
      odds_away_team:"Chelsea",
      odds_kickoff_at:"2026-10-10T12:00:00.000Z",
    });
    const ambiguous=resolveGlobalOwnerOddsArchiveLinks([target],[match("odds-1"),match("odds-2")]);
    expect(ambiguous.oddsMatchIdsByTarget.size).toBe(0);
    expect(ambiguous.ambiguous_targets).toBe(1);

    const otherTarget={...target,id:"history-b"};
    const reused=resolveGlobalOwnerOddsArchiveLinks([target,otherTarget],[match("same-odds","history-a"),match("same-odds","history-b")]);
    expect(reused.oddsMatchIdsByTarget.size).toBe(0);
    expect(reused.ambiguous_targets).toBe(2);
  });

  it("fails closed when the owner ODDS archive reaches its sentinel cap", () => {
    const target = {
      id:"history-1",
      kickoff_at:"2026-10-10T12:00:00.000Z",
      country:"England",
      competition:"Premier League",
      home_team:"Arsenal",
      away_team:"Chelsea",
    };
    const row = {
      odds_match_id:"odds-1",
      odds_match_source:"FootyNomad",
      odds_match_external_id:"fixture-1",
      odds_country:"England",
      odds_competition:"Premier League",
      odds_home_team:"Arsenal",
      odds_away_team:"Chelsea",
      odds_kickoff_at:"2026-10-10T12:00:00.000Z",
    };
    const result=resolveGlobalOwnerOddsArchiveLinks([target],Array.from({length:20001},()=>row),true);
    expect(result.archive_matches_truncated).toBe(true);
    expect(result.target_matches_linked).toBe(0);
    expect(result.oddsMatchIdsByTarget.size).toBe(0);
  });

  it("detects whether the archive-wide ODDS read was truncated at its per-query sentinel", async () => {
    const db = {
      prepare(sql:string) {
        return { bind(...bindings:unknown[]) { return {sql,bindings}; } };
      },
      async batch(statements:Array<{sql:string;bindings:unknown[]}>) {
        return statements.map(()=>({success:true,results:Array.from({length:20001},(_,index)=>({odds_match_id:"odds-"+index}))}));
      },
    } as unknown as D1DatabaseBinding;
    const queries=buildGlobalOwnerOddsArchiveMatchQueries("owner-a", [{ kickoff_at: "2026-10-10T12:00:00.000Z" }]);
    const read=await readGlobalOwnerOddsArchiveMatches(db,queries);
    expect(read.rows).toHaveLength(20001);
    expect(read.truncated).toBe(true);
  });

  it("de-vigs a complete same-bookmaker prematch 1X2 triplet before kickoff", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const timestamp = "2026-10-10T10:00:00.000Z";
    const base = {
      match_id: "fixture-1",
      kickoff_at: kickoff,
      provider: "API-Football",
      bookmaker: "Pinnacle",
      phase: "prematch",
      suspended: 0,
      price_timestamp: timestamp,
      provider_polled_at: timestamp,
      captured_at: timestamp,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4 },
    ]);
    const market = result.probabilitiesByFixture.get("fixture-1");
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.rejected_quote_rows).toBe(0);
    expect(market).toBeDefined();
    expect(market?.[0]).toBeCloseTo((1 / 2) / (1 / 2 + 1 / 3 + 1 / 4), 10);
    expect(market?.[1]).toBeCloseTo((1 / 3) / (1 / 2 + 1 / 3 + 1 / 4), 10);
    expect(market?.[2]).toBeCloseTo((1 / 4) / (1 / 2 + 1 / 3 + 1 / 4), 10);
  });

  it("rejects incomplete, suspended, in-play, stale, future and mixed-time quote sets", () => {
    const kickoff = "2026-10-10T12:00:00.000Z";
    const fresh = "2026-10-10T10:00:00.000Z";
    const base = {
      match_id: "fixture-2",
      kickoff_at: kickoff,
      provider: "API-Football",
      bookmaker: "Betano",
      phase: "prematch",
      suspended: 0,
      price_timestamp: fresh,
      provider_polled_at: fresh,
      captured_at: fresh,
    };
    const result = buildGlobalOwnerMarketProbabilities([
      { ...base, mapped_selection: "1", odds: 2 },
      { ...base, mapped_selection: "X", odds: 3 },
      { ...base, mapped_selection: "2", odds: 4, price_timestamp: "2026-10-10T11:30:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "1", odds: 2, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "X", odds: 3, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "stale", mapped_selection: "2", odds: 4, price_timestamp: "2026-09-20T01:00:00.000Z" },
      { ...base, match_id: "live", mapped_selection: "1", odds: 2, phase: "live" },
      { ...base, match_id: "live", mapped_selection: "X", odds: 3, phase: "live" },
      { ...base, match_id: "live", mapped_selection: "2", odds: 4, phase: "live" },
      { ...base, match_id: "suspended", mapped_selection: "1", odds: 2, suspended: 1 },
      { ...base, match_id: "suspended", mapped_selection: "X", odds: 3, suspended: 1 },
      { ...base, match_id: "suspended", mapped_selection: "2", odds: 4, suspended: 1 },
      { ...base, match_id: "future", mapped_selection: "1", odds: 2, price_timestamp: "2026-10-10T13:00:00.000Z" },
      { ...base, match_id: "future", mapped_selection: "X", odds: 3, price_timestamp: "2026-10-10T13:00:00.000Z" },
      { ...base, match_id: "future", mapped_selection: "2", odds: 4, price_timestamp: "2026-10-10T13:00:00.000Z" },
    ]);
    expect(result.probabilitiesByFixture.has("fixture-2")).toBe(false);
    expect(result.probabilitiesByFixture.has("stale")).toBe(false);
    expect(result.probabilitiesByFixture.has("live")).toBe(false);
    expect(result.probabilitiesByFixture.has("suspended")).toBe(false);
    expect(result.probabilitiesByFixture.has("future")).toBe(false);
    expect(result.rejected_quote_rows).toBeGreaterThan(0);
  });
});

describe("authenticated owner GLOBAL G3 benchmark", () => {
  it("groups shared archive reads by exact competition and preserves the latest target cutoff", async () => {
    const batchSizes: number[] = [];
    const statements: Array<{ sql: string; bindings: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            return { sql, bindings };
          },
        };
      },
      async batch(batch: Array<{ sql: string; bindings: unknown[] }>) {
        batchSizes.push(batch.length);
        for (const statement of batch) statements.push(statement);
        return batch.map(() => ({ success: true, results: [] }));
      },
    } as unknown as D1DatabaseBinding;
    const ownerRows = Array.from({ length: 120 }, (_, index) =>
      row(
        "archive-target-" + index,
        new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
        "Home Club " + index,
        "Away Club " + index,
      )
    );
    const history = await readGlobalOwnerArchiveHistoryForBenchmark(db, ownerRows);
    const latestTargetKickoff = new Date(Date.UTC(2025, 0, 120)).toISOString();
    expect(batchSizes).toEqual([1]);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain("mb_european_archive_seasons_country_competition_season_idx");
    expect(statements[0]?.sql).toContain("mb_global_public_results_country_competition_season_kickoff_idx");
    expect(statements[0]?.sql).toContain("mb_open_matchday_global_country_competition_season_kickoff_idx");
    expect(statements[0]?.sql).toContain("f.kickoff_at<?");
    expect(statements[0]?.sql).not.toContain("CROSS JOIN targets");
    expect(statements[0]?.bindings).toEqual([
      "United States",
      "Major League Soccer",
      "2024-01-01T00:00:00.000Z",
      latestTargetKickoff,
      "United States",
      "Major League Soccer",
      "2024-01-01T00:00:00.000Z",
      latestTargetKickoff,
      "United States",
      "Major League Soccer",
      "2024-01-01T00:00:00.000Z",
      latestTargetKickoff,
    ]);
    expect(history).toEqual([]);
  });


  it("reads owner G3 history through stable 500-row keyset pages without truncating at the former 2,500-row cap", async () => {
    const queries: Array<{ sql: string; bindings: unknown[] }> = [];
    let pageIndex = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bindings: [] as unknown[],
          bind(...bindings: unknown[]) {
            this.bindings = bindings;
            return this;
          },
          async all<T>() {
            queries.push({ sql, bindings: this.bindings });
            const start = pageIndex * GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE;
            pageIndex++;
            const count = pageIndex <= 5 ? GLOBAL_OWNER_G3_SOURCE_ROWS_PAGE_SIZE : 25;
            const results = Array.from({ length: count }, (_, index) => {
              const ordinal = start + index;
              return {
                id: "history-" + String(ordinal).padStart(5, "0"),
                source: "API-Football-Global-History",
                external_id: String(ordinal + 1),
                country: "Brazil",
                competition: "Serie A",
                home_team: "Home " + ordinal,
                away_team: "Away " + ordinal,
                kickoff_at: new Date(Date.UTC(2024, 0, 1, 0, ordinal)).toISOString(),
                gender: "men",
                home_score: 1,
                away_score: 0,
              } as T;
            });
            return { results, success: true };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readGlobalOwnerHistoryRows(db, "owner-1", "2024-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z");

    expect(result.rows).toHaveLength(2_525);
    expect(result.pages_fetched).toBe(6);
    expect(result.source_rows_truncated).toBe(false);
    expect(queries).toHaveLength(6);
    expect(queries[0]?.sql).toContain("ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?");
    expect(queries[0]?.sql).not.toContain("m.kickoff_at>? OR");
    expect(queries[1]?.sql).toContain("m.kickoff_at>? OR (m.kickoff_at=? AND m.id>?)");
    expect(queries[1]?.bindings.slice(-4)).toEqual([
      "2024-01-01T08:19:00.000Z",
      "2024-01-01T08:19:00.000Z",
      "history-00499",
      500,
    ]);
  });

  it("fails closed only when the explicit hard owner-history cap is exceeded", async () => {
    let calls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind(..._bindings: unknown[]) { return this; },
          async all<T>() {
            calls++;
            return {
              results: Array.from({ length: calls === 1 ? 3 : 1 }, (_, index) => ({
                id: "hard-" + calls + "-" + index,
                source: "API-Football-Global-History",
                external_id: String(index),
                country: "Brazil",
                competition: "Serie A",
                home_team: "Home",
                away_team: "Away",
                kickoff_at: new Date(Date.UTC(2024, 0, 1, 0, calls + index)).toISOString(),
                gender: "men",
                home_score: 1,
                away_score: 0,
              } as T)),
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readGlobalOwnerHistoryRows(db, "owner-1", "2024-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z", 2);
    expect(result.rows).toHaveLength(2);
    expect(result.source_rows_truncated).toBe(true);
    expect(result.pages_fetched).toBe(1);
  });

  it("builds the keyset page query with both owner and result ownership scoped", () => {
    const query = buildGlobalOwnerHistoryPageQuery(
      "owner-1",
      "2024-01-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
      { kickoff_at: "2025-01-01T00:00:00.000Z", id: "cursor-id" },
      250,
    );
    expect(query.sql).toContain("m.owner_id=? AND mr.owner_id=?");
    expect(query.sql).toContain("lower(trim(m.country))<>'egypt'");
    expect(query.sql).toContain("m.kickoff_at>? OR (m.kickoff_at=? AND m.id>?)");
    expect(query.sql).toContain("ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?");
    expect(query.bindings).toEqual([
      "owner-1",
      "owner-1",
      "2024-01-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
      "2025-01-01T00:00:00.000Z",
      "2025-01-01T00:00:00.000Z",
      "cursor-id",
      250,
    ]);
  });

  it("builds a parameterized owner-scoped query with verified GLOBAL history only", () => {
    const query = buildGlobalOwnerHistoryQuery("authenticated-owner", "2024-01-01T00:00:00.000Z", "2026-12-23T00:00:00.000Z");
    expect(query.sql).toContain("m.owner_id=? AND mr.owner_id=?");
    expect(query.sql).toContain("mr.verified=1 AND mr.home_score IS NOT NULL AND mr.away_score IS NOT NULL");
    expect(query.sql).toContain("m.source='API-Football-Global-History' AND mr.source='API-Football-Global-History'");
    expect(query.sql).toContain("SELECT m.id,m.source,m.external_id,m.country");
    expect(query.sql).toContain("lower(m.source) IN ('api-football','footynomad') AND instr(mr.source,'+')>0");
    expect(query.sql).toContain("lower(trim(m.country))<>'egypt'");
    expect(query.sql).toContain("m.kickoff_at>=? AND m.kickoff_at<?");
    expect(query.sql).toContain("ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?");
    expect(query.bindings).toEqual([
      "authenticated-owner",
      "authenticated-owner",
      "2024-01-01T00:00:00.000Z",
      "2026-12-23T00:00:00.000Z",
      GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
    ]);
    expect(query.sql).not.toContain("SELECT owner_id");
  });

  it("keeps the authenticated G3 history extraction bounded but large enough for a 523-result scan", () => {
    expect(GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT).toBe(2500);
    const query = buildGlobalOwnerHistoryQuery(
      "authenticated-owner",
      "2024-01-01T00:00:00.000Z",
      "2026-12-24T00:00:00.000Z",
      5_000,
    );
    expect(query.bindings.at(-1)).toBe(2500);
  });
  it("deduplicates history-import fixture copies against scanned API-Football rows and keeps the odds-linked ID", () => {
    const rows = [
      { ...row("history-copy", "2025-01-01T12:00:00.000Z"), source: "API-Football-Global-History", external_id: "fixture-42" },
      { ...row("scanned-copy", "2025-01-01T12:00:00.000Z"), source: "API-Football", external_id: "fixture-42" },
      { ...row("other-fixture", "2025-01-02T12:00:00.000Z"), source: "API-Football-Global-History", external_id: "fixture-43" },
    ];
    const unique = deduplicateGlobalOwnerG3Targets(rows);
    expect(unique.map(item => item.id)).toEqual(["scanned-copy", "other-fixture"]);
    const report = buildGlobalOwnerG3Report(rows);
    expect(report.owner_verified_history_fixtures).toBe(2);
    expect(report.duplicate_fixture_ids_removed).toBe(1);
  });

  it("excludes Egyptian domestic leagues and cups from GLOBAL G3 owner history", () => {
    expect(isEligibleGlobalOwnerHistoryRow(row(
      "egypt-premier-1",
      "2026-01-01T00:00:00.000Z",
      "Al Ahly",
      "Zamalek",
      "Premier League",
      "Egypt",
    ))).toBe(false);
    expect(isEligibleGlobalOwnerHistoryRow(row(
      "egypt-cup-1",
      "2026-01-01T00:00:00.000Z",
      "Al Ahly",
      "Zamalek",
      "Egypt Cup",
      "Egypt",
    ))).toBe(false);
    expect(isEligibleGlobalOwnerHistoryRow(row(
      "brazil-serie-a-1",
      "2026-01-01T00:00:00.000Z",
      "Flamengo",
      "Palmeiras",
      "Serie A",
      "Brazil",
    ))).toBe(true);
  });

  it("fails closed for women and excluded reserve/youth competitions", () => {
    expect(isEligibleGlobalOwnerHistoryRow(row("men", "2025-01-01T00:00:00.000Z"))).toBe(true);
    expect(isEligibleGlobalOwnerHistoryRow(row("women", "2025-01-01T00:00:00.000Z", "Team A", "Team B", "Women's League", "United States", 1, 0, "women"))).toBe(false);
    expect(isEligibleGlobalOwnerHistoryRow(row("u19", "2025-01-01T00:00:00.000Z", "Team U19", "Team U19 B"))).toBe(false);
  });

  it("uses only past matches from the exact same country and competition", () => {
    const target: HistoricalMatchRow = {
      id: "target",
      home_team: "Alpha United",
      away_team: "Beta Town",
      country: "United States",
      competition: "Major League Soccer",
      kickoff_at: "2025-08-01T18:00:00.000Z",
      home_score: 1,
      away_score: 0,
    };
    const selected = selectGlobalOwnerHistoryForTarget(target, [
      row("same-competition", "2025-07-01T18:00:00.000Z"),
      row("other-competition", "2025-07-02T18:00:00.000Z", "Alpha United", "Beta Town", "USL Championship"),
      row("other-country", "2025-07-03T18:00:00.000Z", "Alpha United", "Beta Town", "Major League Soccer", "Canada"),
      row("future", "2025-08-02T18:00:00.000Z"),
    ]);
    expect(selected.map((item) => item.id)).toEqual(["same-competition"]);
  });

  it("preserves the full past-only exact-scope pool for availability-aware team selection", () => {
    const target: HistoricalMatchRow = {
      id: "target-cap",
      home_team: "Alpha United",
      away_team: "Beta Town",
      country: "United States",
      competition: "Major League Soccer",
      kickoff_at: "2025-02-01T18:00:00.000Z",
      home_score: 1,
      away_score: 0,
    };
    const history: HistoricalMatchRow[] = [];
    for (let index = 0; index < 20; index += 1) {
      const kickoff = new Date(Date.UTC(2025, 0, index + 1, 18)).toISOString();
      history.push(row("home-" + index, kickoff, "Alpha United", "Home Opponent " + index));
      history.push(row("away-" + index, kickoff, "Away Opponent " + index, "Beta Town"));
    }
    history.push(row("future", "2025-02-02T18:00:00.000Z", "Alpha United", "Future Opponent"));
    history.push(row("at-kickoff", "2025-02-01T18:00:00.000Z", "Alpha United", "Same Kickoff"));
    history.push(row("other-competition", "2025-01-31T18:00:00.000Z", "Alpha United", "Cup Opponent", "USL Championship"));
    history.push(row("other-country", "2025-01-31T18:00:00.000Z", "Alpha United", "Canada Opponent", "Major League Soccer", "Canada"));

    const selected = selectGlobalOwnerHistoryForTarget(target, history);
    const ids = new Set(selected.map(item => item.id));
    expect(selected).toHaveLength(40);
    expect(ids.has("home-0")).toBe(true);
    expect(ids.has("home-19")).toBe(true);
    expect(ids.has("away-0")).toBe(true);
    expect(ids.has("away-19")).toBe(true);
    expect(ids.has("future")).toBe(false);
    expect(ids.has("at-kickoff")).toBe(false);
    expect(ids.has("other-competition")).toBe(false);
    expect(ids.has("other-country")).toBe(false);
  });

  it("applies result-availability delay before the latest-17 team cap", () => {
    const target: HistoricalMatchRow = {
      id: "target-availability",
      home_team: "Alpha United",
      away_team: "Beta Town",
      country: "United States",
      competition: "Major League Soccer",
      kickoff_at: "2025-02-01T18:00:00.000Z",
      home_score: 1,
      away_score: 0,
    };
    const history: HistoricalMatchRow[] = [];
    for (let index = 0; index < 18; index += 1) {
      const kickoff = new Date(Date.UTC(2025, 0, index + 1, 18)).toISOString();
      history.push(row("available-" + index, kickoff, "Alpha United", "Opponent " + index));
    }
    history.push(row("not-yet-available", "2025-02-01T17:00:00.000Z", "Alpha United", "Recent Opponent"));

    const pastPool = selectGlobalOwnerHistoryForTarget(target, history);
    const form = summarizeTeamForm(
      pastPool,
      "Alpha United",
      target.kickoff_at ?? undefined,
      undefined,
      target.country,
      17,
      target.competition,
    );
    expect(pastPool).toHaveLength(19);
    expect(pastPool.some(item => item.id === "not-yet-available")).toBe(true);
    // The 1-hour-old result is excluded by the 3-hour availability guard;
    // the next older result fills the seventeenth slot instead.
    expect(form.matches).toBe(17);
  });

  it("does not approve truncated source history even when the available sample could score", () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      row("fixture-" + index, new Date(Date.UTC(2025, 0, index + 1)).toISOString())
    );
    const report = buildGlobalOwnerG3Report(rows, { sourceRowsTruncated: true });
    expect(report.source_rows_truncated).toBe(true);
    expect(report.gate).toBe("BLOCKED_INSUFFICIENT_OWNER_HISTORY");
    expect(report.production_coupon_gate).toBe("NOT_APPROVED_REQUIRES_G4_AND_G6");
  });

  it("uses shared GLOBAL archive rows only as history, never as owner forecast targets", () => {
    const ownerRows = Array.from({ length: 24 }, (_, index) =>
      row("owner-fixture-" + index, new Date(Date.UTC(2025, 0, index + 1)).toISOString())
    );
    const archiveRows: HistoricalMatchRow[] = [
      {
        id: "GLOBAL_ARCHIVE:-123",
        country: "United States",
        competition: "Major League Soccer",
        home_team: "Club A",
        away_team: "Club C",
        kickoff_at: "2024-12-01T18:00:00.000Z",
        home_score: 1,
        away_score: 0,
        source_type: "GLOBAL_ARCHIVE",
      },
    ];
    const report = buildGlobalOwnerG3Report(ownerRows, { archiveHistoryRows: archiveRows });
    expect(report.owner_verified_history_fixtures).toBe(24);
    expect(report.shared_archive_history_rows_read).toBe(1);
    expect(report.development.targets + report.validation.targets + report.untouched_holdout.targets).toBe(24);
  });

  it("selects the G3 shadow temperature from development only, never from validation or holdout", () => {
    const development: ForecastRow[] = Array.from({ length: 60 }, (_, index) => ({
      actual: index < 36 ? "1" : index < 54 ? "X" : "2",
      model: [0.68, 0.21, 0.11],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const validation: ForecastRow[] = Array.from({ length: 40 }, (_, index) => ({
      actual: index < 20 ? "1" : index < 30 ? "X" : "2",
      model: [0.62, 0.24, 0.14],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const holdout: ForecastRow[] = Array.from({ length: 40 }, (_, index) => ({
      actual: index < 15 ? "1" : index < 26 ? "X" : "2",
      model: [0.59, 0.26, 0.15],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const original = buildGlobalOwnerG3TemperatureShadowReport(development, validation, holdout);
    const alteredFuturePartitions = buildGlobalOwnerG3TemperatureShadowReport(
      development,
      validation.map(row => ({ ...row, actual: row.actual === "1" ? "2" : "1" })),
      holdout.map(row => ({ ...row, actual: row.actual === "X" ? "1" : "X" })),
    );
    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(10);
    expect(original.selected_temperature).not.toBeNull();
    expect(original.selection_method).toBe("MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER");
    expect(original.selected_temperature).toBe(alteredFuturePartitions.selected_temperature);
    expect(original.holdout_used_for_selection).toBe(false);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
    expect(original.validation.sample).toBe(40);
    expect(original.untouched_holdout.sample).toBe(40);
    expect(original.development_selection_metrics?.sample).toBe(60);
  });

  it("selects an ECE-focused G3 temperature on development only and evaluates later partitions without tuning", () => {
    const development: ForecastRow[] = Array.from({ length: 60 }, (_, index) => ({
      actual: index < 36 ? "1" : index < 54 ? "X" : "2",
      model: [0.68, 0.21, 0.11],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const validation: ForecastRow[] = Array.from({ length: 40 }, (_, index) => ({
      actual: index < 20 ? "1" : index < 30 ? "X" : "2",
      model: [0.62, 0.24, 0.14],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const holdout: ForecastRow[] = Array.from({ length: 40 }, (_, index) => ({
      actual: index < 15 ? "1" : index < 26 ? "X" : "2",
      model: [0.59, 0.26, 0.15],
      baseline: [0.40, 0.32, 0.28],
      market: null,
    }));
    const original = buildGlobalOwnerG3TemperatureShadowReport(
      development, validation, holdout, "MIN_DEVELOPMENT_ECE_THEN_BRIER",
    );
    const changedFuture = buildGlobalOwnerG3TemperatureShadowReport(
      development,
      validation.map(row => ({ ...row, actual: row.actual === "1" ? "2" : "1" })),
      holdout.map(row => ({ ...row, actual: row.actual === "X" ? "1" : "X" })),
      "MIN_DEVELOPMENT_ECE_THEN_BRIER",
    );
    const expectedTemperature = [...original.candidates].sort((left, right) =>
      (left.development_top_label_ece! - right.development_top_label_ece!) ||
      (left.development_brier_score! - right.development_brier_score!) ||
      (Math.abs(left.temperature - 1) - Math.abs(right.temperature - 1)) ||
      (left.temperature - right.temperature)
    )[0]?.temperature;
    expect(original.status).toBe("COMPLETE");
    expect(original.selection_method).toBe("MIN_DEVELOPMENT_ECE_THEN_BRIER");
    expect(original.selected_temperature).toBe(expectedTemperature);
    expect(original.selected_temperature).toBe(changedFuture.selected_temperature);
    expect(original.development_selection_metrics?.top_label_ece).toBeLessThan(0.06);
    expect(original.holdout_used_for_selection).toBe(false);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("selects the G3 market-blend weight from development quotes only", () => {
    const makeRows = (
      count: number,
      withMarket: boolean,
      pattern: "development" | "validation" | "holdout",
    ): ForecastRow[] => Array.from({ length: count }, (_, index) => {
      const actual = pattern === "development"
        ? index < 36 ? "1" : index < 48 ? "X" : "2"
        : pattern === "validation"
          ? index < 18 ? "1" : index < 30 ? "X" : "2"
          : index < 14 ? "1" : index < 28 ? "X" : "2";
      return {
        actual,
        model: pattern === "development" ? [0.78, 0.14, 0.08]
          : pattern === "validation" ? [0.70, 0.20, 0.10]
          : [0.72, 0.18, 0.10],
        baseline: [0.40, 0.32, 0.28],
        market: withMarket ? [0.58, 0.27, 0.15] : null,
      };
    });
    const development = makeRows(60, true, "development");
    const validation = makeRows(40, true, "validation");
    const holdout = makeRows(40, true, "holdout");
    const original = buildGlobalOwnerG3MarketBlendShadowReport(development, validation, holdout);
    const changedValidation: ForecastRow[] = validation.map(row => ({
      ...row,
      actual: row.actual === "1" ? "2" : "1",
      market: [0.2, 0.3, 0.5],
    }));
    const changedHoldout: ForecastRow[] = holdout.map(row => ({
      ...row,
      actual: row.actual === "X" ? "1" : "X",
      market: [0.1, 0.2, 0.7],
    }));
    const changedFuture = buildGlobalOwnerG3MarketBlendShadowReport(
      development,
      changedValidation,
      changedHoldout,
    );
    expect(original.status).toBe("COMPLETE");
    expect(original.selection_method).toBe("MIN_DEVELOPMENT_BRIER_THEN_LOG_LOSS");
    expect(original.candidate_count).toBe(8);
    expect(original.development_quote_sample).toBe(60);
    expect(original.selected_market_weight).toBeGreaterThan(0);
    expect(original.selected_market_weight).toBeLessThanOrEqual(0.8);
    expect(original.selected_market_weight).toBe(changedFuture.selected_market_weight);
    expect(original.development_selection_metrics?.sample).toBe(60);
    expect(original.validation.sample).toBe(40);
    expect(original.untouched_holdout.sample).toBe(40);
    expect(original.validation_market.sample).toBe(40);
    expect(original.untouched_holdout_market.sample).toBe(40);
    expect(original.validation_baseline.sample).toBe(40);
    expect(original.untouched_holdout_baseline.sample).toBe(40);
    expect(typeof original.selected_candidate_meets_unchanged_model_and_market_rules).toBe("boolean");
    expect(original.holdout_used_for_selection).toBe(false);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("does not select a market blend without a minimum development quote sample", () => {
    const rows: ForecastRow[] = Array.from({ length: 60 }, () => ({
      actual: "1",
      model: [0.5, 0.3, 0.2],
      baseline: [0.4, 0.32, 0.28],
      market: null,
    }));
    const report = buildGlobalOwnerG3MarketBlendShadowReport(rows, rows, rows);
    expect(report.status).toBe("INSUFFICIENT_DEVELOPMENT_MARKET_QUOTES");
    expect(report.development_quote_sample).toBe(0);
    expect(report.selected_market_weight).toBeNull();
    expect(report.development_selection_metrics).toBeNull();
    expect(report.selected_candidate_meets_unchanged_model_and_market_rules).toBe(false);
    expect(report.validation_baseline.sample).toBe(0);
    expect(report.untouched_holdout_baseline.sample).toBe(0);
    expect(report.applied_to_live_scan).toBe(false);
  });

  it("accepts a market blend only when the unchanged baseline and market tolerances pass on both future splits", () => {
    const makeRows = (count: number): ForecastRow[] => Array.from({ length: count }, (_, index) => {
      const actual = index < count * 0.6 ? "1" : index < count * 0.85 ? "X" : "2";
      const probabilities: [number, number, number] = [0.6, 0.25, 0.15];
      return {
        actual,
        model: probabilities,
        baseline: probabilities,
        market: probabilities,
      };
    });
    const report = buildGlobalOwnerG3MarketBlendShadowReport(
      makeRows(60),
      makeRows(40),
      makeRows(40),
    );
    expect(report.selected_candidate_meets_unchanged_model_and_market_rules).toBe(true);
    expect(report.validation.sample).toBe(40);
    expect(report.validation_baseline.sample).toBe(40);
    expect(report.validation_market.sample).toBe(40);
    expect(report.untouched_holdout.sample).toBe(40);
    expect(report.untouched_holdout_baseline.sample).toBe(40);
    expect(report.untouched_holdout_market.sample).toBe(40);
    expect(report.applied_to_live_scan).toBe(false);
  });

  it("uses the production history cap and blocks undersized owner samples", () => {
    const rows = Array.from({ length: 24 }, (_, index) =>
      row("fixture-" + index, new Date(Date.UTC(2025, 0, index + 1)).toISOString())
    );
    const report = buildGlobalOwnerG3Report(rows);
    expect(report.policy.team_history_max).toBe(17);
    expect(report.policy.team_history_min).toBe(4);
    expect(report.policy.recency_half_life_days).toBe(730);
    expect(report.owner_verified_history_fixtures).toBe(24);
    expect(report.gate).toBe("BLOCKED_INSUFFICIENT_OWNER_HISTORY");
    expect(report.market_implied_comparison.sample).toBe(0);
  });

  it("cannot pass G3 when market-implied validation is unavailable", () => {
    const teams = Array.from({ length: 12 }, (_, index) => "Team " + String.fromCharCode(65 + index) + " United");
    const rows = Array.from({ length: 200 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "market-check-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 4 === 0 ? 0 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const report = buildGlobalOwnerG3Report(rows);
    expect(report.validation.evaluated).toBeGreaterThanOrEqual(30);
    expect(report.untouched_holdout.evaluated).toBeGreaterThanOrEqual(30);
    expect(report.market_implied_comparison.sample).toBe(0);
    expect(report.gate).toBe("BLOCKED_MARKET_COMPARISON_UNAVAILABLE");
    expect(report.temperature_calibration_shadow.status).toBe("COMPLETE");
    expect(report.temperature_calibration_shadow.holdout_used_for_selection).toBe(false);
    expect(report.temperature_calibration_shadow.validation_used_for_selection).toBe(false);
    expect(report.temperature_calibration_shadow.applied_to_live_scan).toBe(false);
    expect(report.production_coupon_gate).toBe("NOT_APPROVED_REQUIRES_G4_AND_G6");
  });

  it("selects recency and venue shrinkage only from development outcomes", () => {
    const teams = Array.from({ length: 12 }, (_, index) => "Recency Team " + String.fromCharCode(65 + index) + " United");
    const rows = Array.from({ length: 200 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "recency-shadow-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 4 === 0 ? 0 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const changedFuture = rows.map((item, index) => index < 120
      ? item
      : { ...item, home_score: item.away_score, away_score: item.home_score });
    const originalSplit = splitGlobalOwnerHistoryChronologically(rows);
    const changedSplit = splitGlobalOwnerHistoryChronologically(changedFuture);

    // Exercise the recency challenger directly. Running the full G3 report
    // twice here redundantly benchmarks every other shadow and made this
    // leakage test prone to the default five-second Vitest timeout.
    const original = buildGlobalOwnerG3RecencyParameterShadowReport(
      originalSplit.development,
      originalSplit.validation,
      originalSplit.holdout,
      rows,
    );
    const changed = buildGlobalOwnerG3RecencyParameterShadowReport(
      changedSplit.development,
      changedSplit.validation,
      changedSplit.holdout,
      changedFuture,
    );

    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(15);
    expect(original.selected_options).not.toBeNull();
    expect(original.development_selection_metrics?.sample).toBeGreaterThanOrEqual(30);
    expect(original.selected_options).toEqual(changed.selected_options);
    expect(original.holdout_used_for_selection).toBe(false);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("selects Dixon-Coles and 1X2 temperature from development outcomes only", () => {
    const teams = Array.from({ length: 12 }, (_, index) =>
      "DC Team " + String.fromCharCode(65 + index) + " United"
    );
    const rows = Array.from({ length: 150 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "dc-temperature-shadow-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 5 === 0 ? 0 : index % 4 === 0 ? 1 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const devEnd = 90;
    const validationEnd = 120;
    const recencyShadow = {
      selected_options: {
        recency_half_life_days: 180,
        venue_shrinkage_matches: 8,
      },
    } as unknown as Parameters<typeof buildGlobalOwnerG3DixonColesTemperatureShadowReport>[4];

    const original = buildGlobalOwnerG3DixonColesTemperatureShadowReport(
      rows.slice(0, devEnd),
      rows.slice(devEnd, validationEnd),
      rows.slice(validationEnd),
      rows,
      recencyShadow,
    );
    const changedFuture = rows.map((item, index) => index < devEnd
      ? item
      : { ...item, home_score: item.away_score, away_score: item.home_score });
    const changed = buildGlobalOwnerG3DixonColesTemperatureShadowReport(
      changedFuture.slice(0, devEnd),
      changedFuture.slice(devEnd, validationEnd),
      changedFuture.slice(validationEnd),
      changedFuture,
      recencyShadow,
    );

    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(25);
    expect(original.selected_options).not.toBeNull();
    expect(original.development_selection_metrics?.sample).toBeGreaterThanOrEqual(30);
    expect(original.selected_options).toEqual(changed.selected_options);
    expect(original.validation.sample).toBeGreaterThanOrEqual(24);
    expect(original.untouched_holdout.sample).toBeGreaterThanOrEqual(24);
    expect(original.holdout_used_for_selection).toBe(false);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.market_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });




  it("selects a draw-only calibration multiplier from development and freezes it for evaluation partitions", () => {
    const makeRows = (
      count: number,
      drawCount: number,
      market: boolean,
    ): ForecastRow[] => Array.from({ length: count }, (_, index) => ({
      actual: index < count - drawCount ? (index % 2 === 0 ? "1" : "2") : "X",
      model: [0.47, 0.22, 0.31],
      baseline: [0.40, 0.32, 0.28],
      market: market ? [0.46, 0.30, 0.24] : null,
    }));
    const development = makeRows(60, 30, false);
    const validation = makeRows(40, 18, true);
    const holdout = makeRows(40, 14, true);
    const original = buildGlobalOwnerG3DrawCalibrationShadowReport(
      development, validation, holdout,
    );
    const changedFuture = buildGlobalOwnerG3DrawCalibrationShadowReport(
      development,
      validation.map(row => ({ ...row, actual: row.actual === "X" ? "1" : "X" })),
      holdout.map(row => ({ ...row, actual: row.actual === "2" ? "X" : "2" })),
    );
    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(6);
    expect(original.selected_draw_odds_multiplier).not.toBeNull();
    expect(original.selected_draw_odds_multiplier).toBe(changedFuture.selected_draw_odds_multiplier);
    expect(original.development_selection_metrics?.sample).toBe(60);
    expect(original.validation.sample).toBe(40);
    expect(original.untouched_holdout.sample).toBe(40);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.untouched_holdout_used_for_selection).toBe(false);
    expect(original.market_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("leaves a draw calibration unselected when development is below the minimum sample", () => {
    const rows: ForecastRow[] = Array.from({ length: 20 }, () => ({
      actual: "X",
      model: [0.45, 0.25, 0.30],
      baseline: [0.4, 0.32, 0.28],
      market: null,
    }));
    const report = buildGlobalOwnerG3DrawCalibrationShadowReport(rows, rows, rows);
    expect(report.status).toBe("INSUFFICIENT_DEVELOPMENT");
    expect(report.selected_draw_odds_multiplier).toBeNull();
    expect(report.development_selection_metrics).toBeNull();
    expect(report.applied_to_live_scan).toBe(false);
  });

  it("selects league-normalized Poisson settings from development only using prior league goals", () => {
    const teams = Array.from({ length: 12 }, (_, index) =>
      "League Baseline Team " + String.fromCharCode(65 + index) + " United"
    );
    const rows = Array.from({ length: 260 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "league-baseline-" + index,
        new Date(Date.UTC(2024, 0, 1 + index)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 5 === 0 ? 0 : index % 4 === 0 ? 1 : 3,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const split = splitGlobalOwnerHistoryChronologically(rows);
    const original = buildGlobalOwnerG3LeagueBaselineShadowReport(
      split.development, split.validation, split.holdout, rows,
    );
    const changedFuture = rows.map((item, index) => index < split.development.length
      ? item
      : { ...item, home_score: item.away_score, away_score: item.home_score });
    const changedSplit = splitGlobalOwnerHistoryChronologically(changedFuture);
    const changed = buildGlobalOwnerG3LeagueBaselineShadowReport(
      changedSplit.development, changedSplit.validation, changedSplit.holdout, changedFuture,
    );

    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(9);
    expect(original.selected_options).not.toBeNull();
    expect(original.development_with_league_baseline).toBeGreaterThanOrEqual(30);
    expect(original.development_selection_metrics?.sample).toBeGreaterThanOrEqual(30);
    expect(original.selected_options).toEqual(changed.selected_options);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.untouched_holdout_used_for_selection).toBe(false);
    expect(original.market_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("does not use same-day results inside the three-hour league baseline availability guard", () => {
    const target = row(
      "league-availability-target",
      "2026-03-01T20:00:00.000Z",
      "Alpha United", "Beta Town",
    );
    const history = Array.from({ length: 31 }, (_, index) => row(
      "league-availability-" + index,
      new Date(Date.UTC(2026, 0, 1 + index, 12)).toISOString(),
      "Alpha United", "Beta Town",
      "Major League Soccer", "United States", 2, 1,
    ));
    const targets = Array.from({ length: 30 }, (_, index) => ({
      ...target,
      id: "league-availability-target-" + index,
    }));
    const before = buildGlobalOwnerG3LeagueBaselineShadowReport(
      targets, [], [], history,
    );
    const targetWithLateSameDay = row(
      "league-availability-late",
      "2026-03-01T19:00:00.000Z",
      "Alpha United", "Beta Town",
      "Major League Soccer", "United States", 9, 0,
    );
    const after = buildGlobalOwnerG3LeagueBaselineShadowReport(
      targets, [], [], [...history, targetWithLateSameDay],
    );
    expect(before.status).toBe("COMPLETE");
    expect(after.status).toBe("COMPLETE");
    expect(before.development_with_league_baseline).toBe(30);
    expect(after.development_with_league_baseline).toBe(30);
    expect(before.development_with_league_baseline).toBe(after.development_with_league_baseline);
    expect(before.development_selection_metrics).toEqual(after.development_selection_metrics);
  });

  it("selects xG blend weight from development only and evaluates later partitions on paired xG data", () => {
    const teams = Array.from({ length: 12 }, (_, index) =>
      "xG Research Team " + String.fromCharCode(65 + index) + " United"
    );
    const rows = Array.from({ length: 220 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      const base = row(
        "xg-blend-shadow-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 5 === 0 ? 0 : index % 4 === 0 ? 1 : 2,
        index % 3 === 0 ? 1 : 0,
      );
      return {
        ...base,
        home_expected_goals: index % 5 === 0 ? 0.35 : 1.65 + (index % 3) * 0.1,
        away_expected_goals: index % 3 === 0 ? 0.55 : 1.05 + (index % 2) * 0.1,
      };
    });
    const split = splitGlobalOwnerHistoryChronologically(rows);
    const original = buildGlobalOwnerG3XgBlendShadowReport(
      split.development, split.validation, split.holdout, rows,
    );
    const changedFuture = rows.map((item, index) => index < split.development.length
      ? item
      : { ...item, home_score: item.away_score, away_score: item.home_score });
    const changedSplit = splitGlobalOwnerHistoryChronologically(changedFuture);
    const changed = buildGlobalOwnerG3XgBlendShadowReport(
      changedSplit.development, changedSplit.validation, changedSplit.holdout, changedFuture,
    );

    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(4);
    expect(original.selected_xg_blend_weight).not.toBeNull();
    expect(original.development_with_complete_xg).toBeGreaterThanOrEqual(30);
    expect(original.development_selection_metrics?.sample).toBeGreaterThanOrEqual(30);
    expect(original.selected_xg_blend_weight).toBe(changed.selected_xg_blend_weight);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.untouched_holdout_used_for_selection).toBe(false);
    expect(original.market_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("does not select an xG blend when development lacks four paired xG games per team", () => {
    const teams = Array.from({ length: 12 }, (_, index) =>
      "No xG Team " + String.fromCharCode(65 + index) + " United"
    );
    const rows = Array.from({ length: 160 }, (_, index) => row(
      "no-xg-blend-" + index,
      new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
      teams[index % teams.length]!,
      teams[(index + 5) % teams.length]!,
    ));
    const split = splitGlobalOwnerHistoryChronologically(rows);
    const report = buildGlobalOwnerG3XgBlendShadowReport(
      split.development, split.validation, split.holdout, rows,
    );
    expect(report.status).toBe("INSUFFICIENT_DEVELOPMENT_XG");
    expect(report.selected_xg_blend_weight).toBeNull();
    expect(report.development_with_complete_xg).toBe(0);
    expect(report.applied_to_live_scan).toBe(false);
  });

  it("selects GLOBAL Elo blend weight from development only and reuses chronological snapshots", () => {
    const teams = Array.from({ length: 12 }, (_, index) =>
      "Elo Research Team " + String.fromCharCode(65 + index) + " United"
    );
    const rows = Array.from({ length: 150 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "elo-blend-shadow-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 5 === 0 ? 0 : index % 4 === 0 ? 1 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const devEnd = 90;
    const validationEnd = 120;
    const original = buildGlobalOwnerG3EloBlendShadowReport(
      rows.slice(0, devEnd),
      rows.slice(devEnd, validationEnd),
      rows.slice(validationEnd),
      rows,
    );
    const changedFuture = rows.map((item, index) => index < devEnd
      ? item
      : { ...item, home_score: item.away_score, away_score: item.home_score });
    const changed = buildGlobalOwnerG3EloBlendShadowReport(
      changedFuture.slice(0, devEnd),
      changedFuture.slice(devEnd, validationEnd),
      changedFuture.slice(validationEnd),
      changedFuture,
    );
    const nullScoreHistory = [
      ...rows,
      {
        ...rows[0]!,
        id: "elo-null-score-must-not-be-a-goalless-draw",
        kickoff_at: "2023-12-31T12:00:00.000Z",
        home_score: null,
        away_score: null,
      },
    ];
    const withNullScore = buildGlobalOwnerG3EloBlendShadowReport(
      rows.slice(0, devEnd),
      rows.slice(devEnd, validationEnd),
      rows.slice(validationEnd),
      nullScoreHistory,
    );

    expect(original.status).toBe("COMPLETE");
    expect(original.candidate_count).toBe(4);
    expect(original.selected_elo_blend_weight).not.toBeNull();
    expect(original.development_selection_metrics?.sample).toBeGreaterThanOrEqual(30);
    expect(original.selected_elo_blend_weight).toBe(changed.selected_elo_blend_weight);
    expect(original.selected_elo_blend_weight).toBe(withNullScore.selected_elo_blend_weight);
    expect(original.candidates.map(item => item.development))
      .toEqual(changed.candidates.map(item => item.development));
    expect(original.candidates.map(item => item.development))
      .toEqual(withNullScore.candidates.map(item => item.development));
    expect(original.validation.sample).toBeGreaterThanOrEqual(24);
    expect(original.untouched_holdout.sample).toBeGreaterThanOrEqual(24);
    expect(original.candidates.some(item => item.development_elo_coverage >= 30)).toBe(true);
    expect(original.validation_used_for_selection).toBe(false);
    expect(original.untouched_holdout_used_for_selection).toBe(false);
    expect(original.applied_to_live_scan).toBe(false);
  });

  it("reports owner market coverage on chronological validation and untouched holdout", () => {
    const teams = Array.from({ length: 12 }, (_, index) => "Market Team " + String.fromCharCode(65 + index) + " United");
    const rows = Array.from({ length: 200 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "market-evidence-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 4 === 0 ? 0 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const marketProbabilities = new Map(rows.map(item => [
      item.id,
      [0.46, 0.30, 0.24] as [number, number, number],
    ]));
    const report = buildGlobalOwnerG3Report(rows, {
      marketProbabilitiesByFixture: marketProbabilities,
      marketCompleteTriplets: 200,
    });
    expect(report.market_implied_comparison.validation_sample).toBe(report.validation.evaluated);
    expect(report.market_implied_comparison.holdout_sample).toBe(report.untouched_holdout.evaluated);
    expect(report.market_implied_comparison.sample).toBe(
      report.validation.evaluated + report.untouched_holdout.evaluated,
    );
    expect(report.market_implied_comparison.complete_bookmaker_triplets).toBe(200);
    expect(report.market_implied_comparison.status).toBe("OWNER_PREMATCH_1X2_QUOTE_CONSENSUS");
  });

  it("compares the model with market on exactly the overlapping validation and holdout fixtures", () => {
    const teams = Array.from({ length: 12 }, (_, index) => "Same Sample Team " + String.fromCharCode(65 + index) + " United");
    const rows = Array.from({ length: 200 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "same-sample-market-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 2)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 4 === 0 ? 0 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const market = new Map<string, [number, number, number]>();
    // Chronological split is 120 / 40 / 40. Give market quotes to only 35
    // fixtures in each later partition so the comparison overlap is explicit.
    for (const item of [...rows.slice(120, 155), ...rows.slice(160, 195)]) {
      market.set(String(item.id), [0.46, 0.30, 0.24]);
    }
    const report = buildGlobalOwnerG3Report(rows, {
      marketProbabilitiesByFixture: market,
      marketCompleteTriplets: 70,
    });

    expect(report.validation.evaluated).toBeGreaterThan(report.market_implied_comparison.validation_sample);
    expect(report.untouched_holdout.evaluated).toBeGreaterThan(report.market_implied_comparison.holdout_sample);
    expect(report.market_implied_comparison.validation_sample).toBe(35);
    expect(report.market_implied_comparison.holdout_sample).toBe(35);
    expect(report.market_implied_comparison.validation_model_same_sample.sample).toBe(35);
    expect(report.market_implied_comparison.holdout_model_same_sample.sample).toBe(35);
    expect(report.market_implied_comparison.validation.sample).toBe(35);
    expect(report.market_implied_comparison.untouched_holdout.sample).toBe(35);
  }, 15_000);

  it("produces aggregate chronological samples without returning raw fixture IDs or owner identifiers", () => {
    const teams = Array.from({ length: 12 }, (_, index) => "Team " + String.fromCharCode(65 + index) + " United");
    const rows = Array.from({ length: 120 }, (_, index) => {
      const homeIndex = index % teams.length;
      const awayIndex = (homeIndex + 5) % teams.length;
      return row(
        "private-fixture-" + index,
        new Date(Date.UTC(2024, 0, 1 + index * 3)).toISOString(),
        teams[homeIndex]!,
        teams[awayIndex]!,
        "Major League Soccer",
        "United States",
        index % 4 === 0 ? 0 : 2,
        index % 3 === 0 ? 1 : 0,
      );
    });
    const report = buildGlobalOwnerG3Report(rows);
    expect(report.owner_verified_history_fixtures).toBe(120);
    expect(report.development.targets + report.validation.targets + report.untouched_holdout.targets).toBe(120);
    expect(report.development.targets).toBe(72);
    expect(report.validation.targets).toBe(24);
    expect(report.untouched_holdout.targets).toBe(24);
    expect(JSON.stringify(report)).not.toContain("private-fixture");
    expect(JSON.stringify(report)).not.toContain("owner_id");
    expect(report.production_coupon_gate).toBe("NOT_APPROVED_REQUIRES_G4_AND_G6");
  });
});

describe("historical archive floor eligibility", () => {
  it("counts targets on the inclusive UTC archive floor and separates earlier or invalid kickoffs", () => {
    expect(summarizeGlobalOwnerArchiveFloorEligibility([
      { kickoff_at: "2025-12-31T23:59:59.999Z" },
      { kickoff_at: "2026-01-01T00:00:00.000Z" },
      { kickoff_at: "2026-01-01T00:00:00.001Z" },
      { kickoff_at: "not-a-timestamp" },
      { kickoff_at: null },
    ], "2026-01-01T00:00:00.000Z")).toEqual({
      targets: 5,
      targets_on_or_after_archive_floor: 2,
      targets_before_archive_floor: 1,
      targets_with_invalid_kickoff: 2,
    });
  });

  it("rejects an invalid archive floor instead of silently reporting zero coverage", () => {
    expect(() => summarizeGlobalOwnerArchiveFloorEligibility(
      [{ kickoff_at: "2026-01-01T00:00:00.000Z" }],
      "not-a-date",
    )).toThrow("GLOBAL_OWNER_INVALID_ARCHIVE_FLOOR");
  });
});




describe("GLOBAL G3 fixed production market blend gate", () => {
  const makeRows = (
    count: number,
    useMarket: boolean,
  ): ForecastRow[] => Array.from({ length: count }, (_, index) => ({
    actual: index % 4 === 0 ? "X" : index % 2 === 0 ? "1" : "2",
    model: [0.5, 0.3, 0.2],
    baseline: [0.5, 0.3, 0.2],
    market: useMarket ? [0.5, 0.3, 0.2] : null,
  }));

  it("passes only when development-selected weight exactly matches the live weight and both evaluation blocks pass", () => {
    const development = makeRows(60, true);
    const validation = makeRows(40, true);
    const holdout = makeRows(40, true);
    const report = buildGlobalOwnerG3ProductionMarketBlendReport(
      development,
      validation,
      holdout,
      0.8,
    );
    expect(report.status).toBe("PASS");
    expect(report.production_market_weight).toBe(0.8);
    expect(report.development_selected_market_weight).toBe(0.8);
    expect(report.development_quote_sample).toBe(60);
    expect(report.validation_passes_baseline).toBe(true);
    expect(report.validation_passes_market).toBe(true);
    expect(report.holdout_passes_baseline).toBe(true);
    expect(report.holdout_passes_market).toBe(true);
    expect(report.development_used_for_weight_selection).toBe(true);
    expect(report.validation_used_for_selection).toBe(false);
    expect(report.untouched_holdout_used_for_selection).toBe(false);
    expect(report.applied_to_live_scan).toBe(true);
    expect(report.model_version).toBe("GLOBAL_BETA_G3_MARKET_80");
  });

  it("blocks a development-selected weight that drifts from the live scanner configuration", () => {
    const report = buildGlobalOwnerG3ProductionMarketBlendReport(
      makeRows(60, true),
      makeRows(40, true),
      makeRows(40, true),
      0.7,
    );
    expect(report.status).toBe("BLOCKED_DEVELOPMENT_WEIGHT_MISMATCH");
    expect(report.development_weight_matches_live_config).toBe(false);
  });

  it("blocks missing development, validation or untouched holdout quote coverage", () => {
    const noDevelopmentQuotes = buildGlobalOwnerG3ProductionMarketBlendReport(
      makeRows(60, false),
      makeRows(40, true),
      makeRows(40, true),
      0.8,
    );
    expect(noDevelopmentQuotes.status).toBe("BLOCKED_INSUFFICIENT_MARKET_SAMPLE");
    expect(noDevelopmentQuotes.development_quote_sample).toBe(0);

    const insufficientValidation = buildGlobalOwnerG3ProductionMarketBlendReport(
      makeRows(60, true),
      makeRows(20, true),
      makeRows(40, true),
      0.8,
    );
    expect(insufficientValidation.status).toBe("BLOCKED_INSUFFICIENT_MARKET_SAMPLE");

    const insufficientHoldout = buildGlobalOwnerG3ProductionMarketBlendReport(
      makeRows(60, true),
      makeRows(40, true),
      makeRows(20, true),
      0.8,
    );
    expect(insufficientHoldout.status).toBe("BLOCKED_INSUFFICIENT_MARKET_SAMPLE");
  });

  it("blocks when a fixed production blend is materially worse than either baseline or market", () => {
    const development = makeRows(60, true);
    const validation = Array.from({ length: 40 }, () => ({
      actual: "1" as const,
      model: [0.0, 0.0, 1.0] as [number, number, number],
      baseline: [0.0, 0.0, 1.0] as [number, number, number],
      market: [1.0, 0.0, 0.0] as [number, number, number],
    }));
    const holdout = validation.map(row => ({ ...row }));
    const report = buildGlobalOwnerG3ProductionMarketBlendReport(
      development,
      validation,
      holdout,
      0.8,
    );
    expect(report.status).toBe("BLOCKED_MODEL_OR_MARKET_METRICS");
    expect(report.validation_passes_market).toBe(false);
    expect(report.holdout_passes_market).toBe(false);
  });
});
