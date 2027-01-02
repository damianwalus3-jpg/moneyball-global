import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  buildEuropeanArchiveHistorySearchPlan,
  mergeEuropeanArchiveHistory,
  readD1EuropeanArchiveHistory,
  readD1EuropeanArchiveHistoryPerTarget,
  readD1GlobalArchiveHistoryByCompetition,
  readD1EuropeanArchiveLeagueHistory,
} from "./d1-european-archive-history";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

describe("shared European archive history integration", () => {
  it("reads a bounded complete league context for the Elo shadow with strict cutoff", async () => {
    let capturedSql = "";
    let capturedBindings: unknown[] = [];
    const rows = [
      {
        fixture_id: 7001, league_id: 39, season: 2026, competition: "Premier League",
        country: "England", kickoff_at: "2026-11-02T18:00:00.000Z", status_short: "FT",
        home_team: "Arsenal", away_team: "Manchester City", fulltime_home: 2, fulltime_away: 0,
      },
      {
        fixture_id: 7002, league_id: 40, season: 2026, competition: "FA Cup",
        country: "England", kickoff_at: "2026-11-01T18:00:00.000Z", status_short: "FT",
        home_team: "Arsenal", away_team: "Chelsea", fulltime_home: 1, fulltime_away: 0,
      },
    ];
    const db = {
      prepare(sql: string) {
        capturedSql = sql;
        return {
          bind(...values: unknown[]) {
            capturedBindings = values;
            return {
              async all<T>() {
                return { success: true, results: rows as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveLeagueHistory(
      db,
      [40, 39, 39, -1, 0],
      "2026-12-10T20:00:00.000Z",
      1200,
    );
    expect(capturedSql).toContain("ROW_NUMBER() OVER (PARTITION BY league_id");
    expect(capturedSql).toContain("f.kickoff_at>=?");
    expect(capturedSql).toContain("f.kickoff_at<?");
    expect(capturedSql).toContain("league_rank<=?");
    expect(capturedSql).toContain("mb_european_archive_fixtures_league_season_idx");
    expect(capturedBindings).toEqual([39, 40, "2025-01-01T00:00:00.000Z", "2026-12-10T20:00:00.000Z", 1200]);
    expect(result).toMatchObject({
      league_ids_queried: 2,
      fixtures_read: 2,
      maximum_fixtures_per_league: 1200,
    });
    expect(result.rows.map(row => row.league_id)).toEqual([39, 40]);
    expect(result.rows.every(row => row.source_type === "EUROPEAN_ARCHIVE")).toBe(true);
  });

  it("rejects an invalid Elo archive cutoff and clamps the per-league result limit", async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return { async all<T>() { return { success: true, results: [] as T[] }; } };
          },
        };
      },
    } as unknown as D1DatabaseBinding;
    await expect(readD1EuropeanArchiveLeagueHistory(db, [39], "not-a-date"))
      .rejects.toThrow("EUROPEAN_ARCHIVE_LEAGUE_HISTORY_INVALID_CUTOFF");
    const result = await readD1EuropeanArchiveLeagueHistory(db, [39], "2026-12-10T20:00:00.000Z", 9999);
    expect(result.maximum_fixtures_per_league).toBe(1500);
  });

  it("builds a focused country/team search and retains distinctive alias tokens", () => {
    const plan = buildEuropeanArchiveHistorySearchPlan([
      {
        country: "Belgium",
        home_team: "FK Metalac GM",
        away_team: "Loznica",
        kickoff_at: "2026-12-10T18:00:00.000Z",
      },
      {
        country: "Belgium",
        home_team: "Arsenal FC",
        away_team: "Chelsea",
        kickoff_at: "2026-12-10T20:00:00.000Z",
      },
      {
        country: "England",
        home_team: "Arsenal",
        away_team: "Manchester City",
        kickoff_at: "2026-12-10T20:00:00.000Z",
      },
    ]);

    expect(plan.countries).toEqual(["Belgium", "England"]);
    expect(plan.search_terms).toEqual(expect.arrayContaining(["arsenal", "chelsea", "loznica", "metalac"]));
    expect(new Set(plan.search_terms).size).toBe(plan.search_terms.length);
    expect(plan.search_terms).not.toContain("united");
    expect(plan.search_entries).toContainEqual({ country: "Belgium", term: "arsenal" });
    expect(plan.search_entries).toContainEqual({ country: "England", term: "arsenal" });
    expect(plan.search_entries.some((entry) => entry.country === "Belgium" && entry.term === "manchester")).toBe(false);
  });

  it("retains native diacritics and Cyrillic terms alongside normalized team aliases", () => {
    const plan = buildEuropeanArchiveHistorySearchPlan([
      {
        country: "Serbia",
        home_team: "ФК Лозница",
        away_team: "Železničar",
        kickoff_at: "2026-12-10T18:00:00.000Z",
      },
    ]);
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "лозница" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "loznica" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "Železničar" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "železničar" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "zeleznicar" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "Лозница" });
    expect(plan.search_entries).toContainEqual({ country: "Serbia", term: "лозница" });
  });

  it("does not guess a club's domestic country for UEFA fixtures marked World", () => {
    const plan = buildEuropeanArchiveHistorySearchPlan([
      {
        country: "World",
        home_team: "Real Madrid",
        away_team: "Manchester City",
        kickoff_at: "2026-12-10T20:00:00.000Z",
      },
    ]);
    expect(plan.countries).toEqual([]);
    expect(plan.search_terms).toEqual([]);
  });

  it("canonicalizes country aliases before the indexed shared-history query", () => {
    const plan = buildEuropeanArchiveHistorySearchPlan([
      { country: "Bosnia and Herzegovina", home_team: "FK Sarajevo", away_team: "HŠK Zrinjski", competition: "Premier League", kickoff_at: "2026-12-24T18:00:00.000Z" },
      { country: "Czechia", home_team: "AC Sparta Praha", away_team: "SK Slavia Praha", competition: "Czech First League", kickoff_at: "2026-12-24T18:00:00.000Z" },
      { country: "Republic of Ireland", home_team: "Shamrock Rovers", away_team: "Dundalk FC", competition: "Premier Division", kickoff_at: "2026-12-24T18:00:00.000Z" },
    ]);
    expect(plan.countries).toEqual(["Bosnia-Herzegovina", "Czech Republic", "Ireland"]);
    expect(plan.search_entries.every((entry) => plan.countries.includes(entry.country))).toBe(true);
    expect(plan.search_terms.length).toBeGreaterThan(0);
  });

  it("allows only explicitly approved continental cups to query the World archive partition", () => {
    const allowed = buildEuropeanArchiveHistorySearchPlan([{
      country: "World",
      home_team: "Flamengo",
      away_team: "Palmeiras",
      competition: "Copa Libertadores",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }]);
    expect(allowed.countries).toEqual(["World"]);
    expect(allowed.search_entries.length).toBeGreaterThan(0);
    expect(allowed.search_entries.every((entry) => entry.country === "World")).toBe(true);

    const blocked = buildEuropeanArchiveHistorySearchPlan([{
      country: "World",
      home_team: "Real Madrid",
      away_team: "Manchester City",
      competition: "International Friendly",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }]);
    expect(blocked.countries).toEqual([]);
    expect(blocked.search_entries).toEqual([]);
  });

  it("marks rows read for a GLOBAL scan with a separate archive provenance", async () => {
    const db = {
      prepare(_sql: string) {
        return {
          bind(..._values: unknown[]) {
            return {
              async all<T>() {
                return { results: [{
                  fixture_id: -905,
                  league_id: -44,
                  season: 2025,
                  competition: "Copa Libertadores",
                  country: "World",
                  kickoff_at: "2025-11-20T20:00:00.000Z",
                  status_short: "FT",
                  home_team: "Flamengo",
                  away_team: "Palmeiras",
                  fulltime_home: 2,
                  fulltime_away: 1,
                }] as T[], success: true };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;
    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "World",
      home_team: "Flamengo",
      away_team: "Palmeiras",
      competition: "Copa Libertadores",
      kickoff_at: "2025-11-25T20:00:00.000Z",
    }], "GLOBAL_ARCHIVE");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "GLOBAL_ARCHIVE:-905",
      country: "World",
      competition: "Copa Libertadores",
      source_type: "GLOBAL_ARCHIVE",
    });
  });

  it("queries only completed archive fixtures and maps 90-minute scores", async () => {
    let capturedSql = "";
    let capturedBindings: unknown[] = [];
    const fixtureRows = [
      {
        fixture_id: -501,
        league_id: 39,
        season: 2026,
        competition: "Premier League",
        country: "England",
        kickoff_at: "2026-12-09T19:00:00.000Z",
        status_short: "FT",
        home_team: "Arsenal",
        away_team: "Chelsea",
        fulltime_home: 2,
        fulltime_away: 1,
        home_expected_goals: 2.13,
        away_expected_goals: 0.64,
      },
      {
        fixture_id: 502,
        league_id: 39,
        season: 2026,
        competition: "Premier League",
        country: "England",
        kickoff_at: "2026-12-08T19:00:00.000Z",
        status_short: "NS",
        home_team: "Arsenal",
        away_team: "Liverpool",
        fulltime_home: 1,
        fulltime_away: 0,
      },
      {
        fixture_id: 503,
        league_id: 39,
        season: 2026,
        competition: "Premier League",
        country: "England",
        kickoff_at: "2026-12-07T19:00:00.000Z",
        status_short: "FT",
        home_team: "Manchester City",
        away_team: "Arsenal",
        fulltime_home: null,
        fulltime_away: null,
      },
    ];
    const db = {
      prepare(sql: string) {
        capturedSql = sql;
        return {
          bind(...values: unknown[]) {
            capturedBindings = values;
            return {
              async all<T>() {
                return { results: fixtureRows as T[], success: true };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "England",
      home_team: "Arsenal",
      away_team: "Chelsea",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }]);

    expect(capturedSql).toContain("mb_european_archive_fixtures");
    expect(capturedSql).toContain("mb_european_archive_seasons");
    expect(capturedSql).toContain("LEFT JOIN mb_european_archive_fixture_stats");
    expect(capturedSql).toContain("xg.status='available'");

    expect(capturedSql).toContain("json_each(?)");
    expect(capturedSql).toContain("mb_european_archive_fixtures_team_fts MATCH");
    expect(capturedSql).toContain("mb_european_public_results_team_fts MATCH");
    expect(capturedSql).toContain("FROM archive_candidates c");
    expect(capturedSql).toContain("FROM public_candidates c CROSS JOIN mb_european_public_results p");
    expect(capturedSql).toContain("WHERE p.id=c.result_id");
    expect(capturedSql).toContain("ROW_NUMBER() OVER (PARTITION BY country,tracked_team");
    expect(capturedSql).toContain("team_rank<=80");
    expect(capturedSql).toContain("IN ('FT','AET','PEN')");
    expect(capturedSql).toContain("f.fulltime_home IS NOT NULL");
    expect(capturedSql).not.toContain("instr(f.home_team");
    expect(capturedSql).not.toContain("instr(p.home_team");
    expect(capturedBindings[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(capturedBindings[2]).toBe("2026-12-10T20:00:00.000Z");
    expect(capturedBindings[3]).toBe("2024-01-01T00:00:00.000Z");
    expect(capturedBindings[4]).toBe("2026-12-10T20:00:00.000Z");
    expect(result.history_start_date).toBe("2025-01-01");
    expect(result.max_matches_per_team).toBe(80);
    const entries = JSON.parse(String(capturedBindings[0])) as Array<{ country: string; term: string }>;
    expect(entries).toEqual(expect.arrayContaining([
      { country: "England", term: "arsenal" },
      { country: "England", term: "chelsea" },
    ]));
    expect(result.fetched_rows).toBe(3);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "EUROPEAN_ARCHIVE:-501",
      home_team: "Arsenal",
      away_team: "Chelsea",
      country: "England",
      home_score: 2,
      away_score: 1,
      home_expected_goals: 2.13,
      away_expected_goals: 0.64,
      source_type: "EUROPEAN_ARCHIVE",
    });
  });

  it("keeps an existing verified result when the same fixture is in the shared archive", () => {
    const verified: HistoricalMatchRow = {
      id: "verified-1",
      home_team: "Metalac GM",
      away_team: "FK Loznica",
      kickoff_at: "2026-12-09T18:00:00.000Z",
      home_score: 2,
      away_score: 0,
      source_type: "OWNER_VERIFIED",
    };
    const archive: HistoricalMatchRow[] = [
      {
        id: "EUROPEAN_ARCHIVE:-501",
        home_team: "Metalac Gornji Milanovac",
        away_team: "Loznica",
        kickoff_at: "2026-12-09T18:03:00.000Z",
        home_score: 2,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "EUROPEAN_ARCHIVE:502",
        home_team: "Metalac Gornji Milanovac",
        away_team: "Loznica",
        kickoff_at: "2026-12-09T18:03:00.000Z",
        home_score: 1,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "EUROPEAN_ARCHIVE:503",
        home_team: "Arsenal",
        away_team: "Chelsea",
        kickoff_at: "2026-12-09T19:00:00.000Z",
        home_score: 3,
        away_score: 1,
        source_type: "EUROPEAN_ARCHIVE",
      },
    ];

    const merged = mergeEuropeanArchiveHistory([verified], archive);
    expect(merged.archive_rows_added).toBe(1);
    expect(merged.duplicate_archive_rows_ignored).toBe(2);
    expect(merged.rows).toHaveLength(2);
    expect(merged.rows[0]?.id).toBe("verified-1");
    expect(merged.rows.some((row) => row.id === "EUROPEAN_ARCHIVE:503")).toBe(true);
    expect(merged.rows.some((row) => row.id === "EUROPEAN_ARCHIVE:-501")).toBe(false);
    expect(merged.rows.some((row) => row.id === "EUROPEAN_ARCHIVE:502")).toBe(false);
  });

  it("does not deduplicate identical club names across different countries", () => {
    const verified: HistoricalMatchRow = {
      id: "verified-england",
      home_team: "Arsenal",
      away_team: "Chelsea",
      country: "England",
      kickoff_at: "2026-12-09T18:00:00.000Z",
      home_score: 2,
      away_score: 0,
      source_type: "OWNER_VERIFIED",
    };
    const archive: HistoricalMatchRow[] = [{
      id: "EUROPEAN_ARCHIVE:spain",
      home_team: "Arsenal",
      away_team: "Chelsea",
      country: "Spain",
      kickoff_at: "2026-12-09T18:03:00.000Z",
      home_score: 2,
      away_score: 0,
      source_type: "EUROPEAN_ARCHIVE",
    }];
    const merged = mergeEuropeanArchiveHistory([verified], archive);
    expect(merged.archive_rows_added).toBe(1);
    expect(merged.duplicate_archive_rows_ignored).toBe(0);
    expect(merged.rows).toHaveLength(2);
  });

  it("deduplicates a score representation difference but retains a distinct later fixture", () => {
    const primary: HistoricalMatchRow = {
      id: "verified-1",
      home_team: "Arsenal",
      away_team: "Chelsea",
      kickoff_at: "2026-12-09T18:00:00.000Z",
      home_score: 2,
      away_score: 0,
    };
    const archive = [
      {
        ...primary,
        id: "EUROPEAN_ARCHIVE:1",
        home_score: 1,
        source_type: "EUROPEAN_ARCHIVE" as const,
      },
      {
        ...primary,
        id: "EUROPEAN_ARCHIVE:2",
        kickoff_at: "2026-12-10T18:00:00.000Z",
        source_type: "EUROPEAN_ARCHIVE" as const,
      },
    ];
    const merged = mergeEuropeanArchiveHistory([primary], archive);
    expect(merged.archive_rows_added).toBe(1);
    expect(merged.duplicate_archive_rows_ignored).toBe(1);
    expect(merged.rows.some((row) => row.id === "EUROPEAN_ARCHIVE:2")).toBe(true);
    expect(merged.rows.some((row) => row.id === "EUROPEAN_ARCHIVE:1")).toBe(false);
  });

  it("deduplicates date-only OpenFootball rows against exact-kickoff provider rows on the same UTC date", () => {
    const verified: HistoricalMatchRow = {
      id: "verified-2025-07-25",
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      country: "Belgium",
      kickoff_at: "2025-07-25T18:45:00.000Z",
      home_score: 2,
      away_score: 1,
      source_type: "OWNER_VERIFIED",
    };
    const openFootball: HistoricalMatchRow = {
      id: "EUROPEAN_ARCHIVE:-123456",
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      country: "Belgium",
      kickoff_at: "2025-07-25T00:00:00.000Z",
      home_score: 2,
      away_score: 1,
      source_type: "EUROPEAN_ARCHIVE",
    };
    const merged = mergeEuropeanArchiveHistory([verified], [openFootball]);
    expect(merged.archive_rows_added).toBe(0);
    expect(merged.duplicate_archive_rows_ignored).toBe(1);
    expect(merged.rows).toHaveLength(1);
    expect(merged.rows[0]?.id).toBe("verified-2025-07-25");
  });
  it("reads each exact GLOBAL country/competition once and preserves the latest target cutoff", async () => {
    const submitted: Array<{ sql: string; values: unknown[] }> = [];
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
        };
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        batchCalls += 1;
        for (const statement of input) submitted.push(statement);
        return input.map((statement, index) => {
          const country = String(statement.values[0]);
          const competition = String(statement.values[1]);
          return {
            success: true,
            results: [{
              fixture_id: 7000 + index,
              league_id: 39,
              season: 2026,
              competition,
              country,
              kickoff_at: "2026-12-09T18:00:00.000Z",
              status_short: "FT",
              home_team: "Team A",
              away_team: "Team B",
              fulltime_home: 2,
              fulltime_away: 0,
            }, {
              fixture_id: -1000000000000 - index - 1,
              league_id: -1000000000,
              season: 2026,
              competition,
              country,
              kickoff_at: "2026-12-08T18:00:00.000Z",
              status_short: "FT",
              home_team: "Team C",
              away_team: "Team D",
              fulltime_home: 1,
              fulltime_away: 1,
            }, {
              fixture_id: -2000000000000 - index - 1,
              league_id: -2000000000,
              season: 2026,
              competition,
              country,
              kickoff_at: "2026-12-07T18:00:00.000Z",
              status_short: "FT",
              home_team: "Team E",
              away_team: "Team F",
              fulltime_home: 0,
              fulltime_away: 1,
            }],
          };
        });
      },
    } as unknown as D1DatabaseBinding;

    const history = await readD1GlobalArchiveHistoryByCompetition(db, [
      { country: "India", competition: "Indian Super League", home_team: "Team A", away_team: "Team B", kickoff_at: "2026-12-10T18:00:00.000Z" },
      { country: "India", competition: " indian super league ", home_team: "Team C", away_team: "Team D", kickoff_at: "2026-12-12T18:00:00.000Z" },
      { country: "England", competition: "Premier League", home_team: "Team E", away_team: "Team F", kickoff_at: "2026-12-11T18:00:00.000Z" },
    ]);

    expect(batchCalls).toBe(1);
    expect(submitted).toHaveLength(2);
    expect(history).toHaveLength(6);
    const india = submitted.find(item => item.values[0] === "India");
    expect(india?.sql).toContain("mb_european_archive_seasons_country_competition_season_idx");
    expect(india?.sql).toContain("mb_european_archive_fixtures_league_season_idx");
    expect(india?.sql).toContain("mb_global_public_results_country_competition_season_kickoff_idx");
    expect(india?.sql).toContain("mb_open_matchday_global_country_competition_season_kickoff_idx");
    expect(india?.sql).not.toContain("CROSS JOIN targets");
    expect(india?.sql).not.toContain("json_each");
    expect(india?.sql).not.toContain("NOT EXISTS (SELECT 1 FROM mb_global_public_results prior");
    expect(india?.values).toEqual([
      "India", "Indian Super League", "2024-01-01T00:00:00.000Z", "2026-12-12T18:00:00.000Z",
      "India", "Indian Super League", "2024-01-01T00:00:00.000Z", "2026-12-12T18:00:00.000Z",
      "India", "Indian Super League", "2024-01-01T00:00:00.000Z", "2026-12-12T18:00:00.000Z",
    ]);
    expect(history.every(row => row.source_type === "GLOBAL_ARCHIVE")).toBe(true);
    expect(history.some(row => row.id === "GLOBAL_ARCHIVE:-1000000000001")).toBe(true);
    expect(history.some(row => row.id === "GLOBAL_ARCHIVE:-2000000000001")).toBe(true);
  });

  it("keeps Egypt restricted to the owner-verified archive source in GLOBAL history reads", async () => {
    let capturedSql = "";
    let capturedBindings: unknown[] = [];
    const db = {
      prepare(sql: string) {
        capturedSql = sql;
        return {
          bind(...values: unknown[]) {
            capturedBindings = values;
            return this;
          },
        };
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        return input.map(() => ({ success: true, results: [] }));
      },
    } as unknown as D1DatabaseBinding;
    await readD1GlobalArchiveHistoryByCompetition(db, [{
      country: "Egypt",
      competition: "Premier League",
      home_team: "Team A",
      away_team: "Team B",
      kickoff_at: "2026-12-10T18:00:00.000Z",
    }]);
    expect(capturedSql).toContain("mb_european_archive_seasons_country_competition_season_idx");
    expect(capturedSql).not.toContain("mb_global_public_results");
    expect(capturedSql).not.toContain("mb_open_matchday_global_results");
    expect(capturedBindings).toEqual([
      "Egypt", "Premier League", "2024-01-01T00:00:00.000Z", "2026-12-10T18:00:00.000Z",
    ]);
  });

  it("uses the 2024+ 17-match archive window for GLOBAL while retaining Europe's 2025+ 80-match window", async () => {
    let sql = "";
    let bindings: unknown[] = [];
    const db = {
      prepare(query: string) {
        sql = query;
        return { bind(...values: unknown[]) { bindings = values; return { async all<T>() { return { results: [], success: true } as {results:T[];success:boolean}; } }; } };
      },
    } as unknown as D1DatabaseBinding;
    const target = [{
      country: "Brazil",
      home_team: "Flamengo",
      away_team: "Palmeiras",
      competition: "Serie A",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }];
    const global = await readD1EuropeanArchiveHistory(db, target, "GLOBAL_ARCHIVE", 17);
    expect(sql).toContain("team_rank<=17");
    expect(bindings[1]).toBe("2024-01-01T00:00:00.000Z");
    expect(global.history_start_date).toBe("2024-01-01");
    expect(global.max_matches_per_team).toBe(17);

    const europe = await readD1EuropeanArchiveHistory(db, [{
      country: "England",
      home_team: "Arsenal",
      away_team: "Chelsea",
      competition: "Premier League",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }]);
    expect(sql).toContain("team_rank<=80");
    expect(bindings[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(europe.history_start_date).toBe("2025-01-01");
    expect(europe.max_matches_per_team).toBe(80);
  });

  it("preserves each target cutoff while batching multiple fixtures into one indexed SQL read", async () => {
    const rows = [
      { fixture_id: 1, league_id: 39, season: 2026, competition: "Premier League", country: "England", kickoff_at: "2026-12-09T18:00:00.000Z", status_short: "FT", home_team: "Arsenal", away_team: "Everton", fulltime_home: 2, fulltime_away: 0 },
      { fixture_id: 2, league_id: 39, season: 2026, competition: "Premier League", country: "England", kickoff_at: "2026-12-08T18:00:00.000Z", status_short: "FT", home_team: "Chelsea", away_team: "Newcastle", fulltime_home: 1, fulltime_away: 0 },
      { fixture_id: 3, league_id: 39, season: 2026, competition: "Premier League", country: "England", kickoff_at: "2026-12-11T18:00:00.000Z", status_short: "FT", home_team: "Arsenal", away_team: "Manchester City", fulltime_home: 0, fulltime_away: 1 },
    ];
    const submitted: Array<{ sql: string; values: unknown[] }> = [];
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
        };
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        batchCalls += 1;
        for (const statement of input) submitted.push(statement);
        return input.map(statement => {
          const targets = JSON.parse(String(statement.values[0])) as Array<{ fixture_id:number; kickoff_at:string; country:string }>;
          const resultRows = targets.flatMap(target => rows
            .filter(row => row.country === target.country && Date.parse(row.kickoff_at) < Date.parse(target.kickoff_at))
            .sort((left, right) => Date.parse(right.kickoff_at) - Date.parse(left.kickoff_at))
            .map(row => ({ ...row, target_id: target.fixture_id })));
          return { success: true, results: resultRows };
        });
      },
    } as unknown as D1DatabaseBinding;

    const history = await readD1EuropeanArchiveHistoryPerTarget(db, [
      { fixture_id: 101, country: "England", home_team: "Arsenal", away_team: "Chelsea", kickoff_at: "2026-12-10T20:00:00.000Z" },
      { fixture_id: 102, country: "England", home_team: "Arsenal", away_team: "Liverpool", kickoff_at: "2026-12-12T20:00:00.000Z" },
    ]);

    expect(batchCalls).toBe(1);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.sql).toContain("ROW_NUMBER() OVER (PARTITION BY target_id,country,tracked_team");
    expect(submitted[0]?.sql).toContain("f.kickoff_at<t.target_kickoff_at");
    const payload = JSON.parse(String(submitted[0]?.values[0])) as Array<{ fixture_id:number; kickoff_at:string }>;
    expect(payload.map(target => target.kickoff_at)).toEqual([
      "2026-12-10T20:00:00.000Z",
      "2026-12-12T20:00:00.000Z",
    ]);
    expect(String(submitted[0]?.values[1])).toBe("2025-01-01T00:00:00.000Z");
    expect(history.get(101)?.map(row => row.id)).toEqual([
      "EUROPEAN_ARCHIVE:1",
      "EUROPEAN_ARCHIVE:2",
    ]);
    expect(history.get(102)?.map(row => row.id)).toEqual([
      "EUROPEAN_ARCHIVE:3",
      "EUROPEAN_ARCHIVE:1",
      "EUROPEAN_ARCHIVE:2",
    ]);
  });

  it("retries bounded D1 resource-window overloads and still fails closed without exposing target IDs", async () => {
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
        };
      },
      async batch(_input: Array<{ sql: string; values: unknown[] }>) {
        batchCalls += 1;
        throw new Error("D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window");
      },
    } as unknown as D1DatabaseBinding;

    let failure = "";
    try {
      await readD1EuropeanArchiveHistoryPerTarget(db, [
        { fixture_id: 201, country: "England", home_team: "Arsenal", away_team: "Chelsea", kickoff_at: "2026-12-10T20:00:00.000Z" },
        { fixture_id: 202, country: "England", home_team: "Arsenal", away_team: "Liverpool", kickoff_at: "2026-12-12T20:00:00.000Z" },
      ]);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }

    expect(failure).toBe("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:D1_RESOURCE_LIMIT");
    expect(failure).not.toContain("201");
    expect(failure).not.toContain("202");
    expect(batchCalls).toBe(3);
  });

  it("retries a transient shared GLOBAL archive batch once and accepts complete results", async () => {
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
        };
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        batchCalls += 1;
        if (batchCalls === 1) throw new Error("D1_ERROR: transient internal query failure");
        return input.map(() => ({ success: true, results: [] }));
      },
    } as unknown as D1DatabaseBinding;

    const history = await readD1EuropeanArchiveHistoryPerTarget(db, [{
      fixture_id: 301,
      country: "England",
      home_team: "Arsenal",
      away_team: "Chelsea",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }], 20, 17, "GLOBAL_ARCHIVE");

    expect(batchCalls).toBe(2);
    expect(history.get(301)).toEqual([]);
  });
  it("does not fan out into per-target reads when the live EUROPA archive hits the D1 resource window", async () => {
    let fallbackBatchCalls = 0;
    const db = {
      prepare(sql: string) {
        return {
          sql,
          bind(..._values: unknown[]) {
            return {
              async all<T>() {
                throw new Error("D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window");
                return { results: [] as T[], success: true };
              },
            };
          },
        };
      },
      async batch(_input: Array<{ sql: string; values: unknown[] }>) {
        fallbackBatchCalls += 1;
        return [];
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "England",
      home_team: "Arsenal",
      away_team: "Chelsea",
      competition: "Premier League",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }], "EUROPEAN_ARCHIVE", 80, false);

    expect(fallbackBatchCalls).toBe(0);
    expect(result.rows).toEqual([]);
    expect(result.fetched_rows).toBe(0);
    expect(result.degraded_reason).toBe("D1_RESOURCE_LIMIT");
    expect(result.history_start_date).toBe("2025-01-01");
    expect(result.max_matches_per_team).toBe(80);
  });

  it("falls back to small indexed per-target reads when the broad EUROPE archive query hits the D1 10-second resource window", async () => {
    const submitted: Array<{ sql: string; values: unknown[] }> = [];
    let fallbackBatchCalls = 0;
    const db = {
      prepare(sql: string) {
        const statement = {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
          async all<T>() {
            throw new Error("D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window");
            return { results: [] as T[], success: true };
          },
        };
        return statement;
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        fallbackBatchCalls++;
        for (const statement of input) submitted.push(statement);
        return input.map(statement => {
          const targets = JSON.parse(String(statement.values[0])) as Array<{ fixture_id: number }>;
          return {
            success: true,
            results: targets.map(target => ({
              target_id: target.fixture_id,
              fixture_id: -901,
              league_id: 39,
              season: 2026,
              competition: "Premier League",
              country: "England",
              kickoff_at: "2026-12-09T19:00:00.000Z",
              status_short: "FT",
              home_team: "Arsenal",
              away_team: "Everton",
              fulltime_home: 2,
              fulltime_away: 0,
            })),
          };
        });
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "England",
      home_team: "Arsenal",
      away_team: "Chelsea",
      competition: "Premier League",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }], "EUROPEAN_ARCHIVE", 80);

    expect(fallbackBatchCalls).toBe(1);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.sql).toContain("ROW_NUMBER() OVER (PARTITION BY target_id,country,tracked_team");
    expect(submitted[0]?.sql).toContain("f.kickoff_at<t.target_kickoff_at");
    expect(String(submitted[0]?.values[1])).toBe("2025-01-01T00:00:00.000Z");
    expect(result.history_start_date).toBe("2025-01-01");
    expect(result.max_matches_per_team).toBe(80);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "EUROPEAN_ARCHIVE:-901",
      home_team: "Arsenal",
      away_team: "Everton",
      country: "England",
      home_score: 2,
      away_score: 0,
    });
  });

  it("uses target-batched GLOBAL history when the broad read exceeds D1 bind-variable limits", async () => {
    const submitted: Array<{ sql: string; values: unknown[] }> = [];
    let fallbackBatchCalls = 0;
    const db = {
      prepare(sql: string) {
        const statement = {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
          async all<T>() {
            throw new Error("D1_ERROR: too many SQL variables");
            return { results: [] as T[], success: true };
          },
        };
        return statement;
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        fallbackBatchCalls++;
        for (const statement of input) submitted.push(statement);
        return input.map(statement => {
          const targets = JSON.parse(String(statement.values[0])) as Array<{ fixture_id: number }>;
          return {
            success: true,
            results: targets.map(target => ({
              target_id: target.fixture_id,
              fixture_id: -901,
              league_id: -2000000000,
              season: 2026,
              competition: "Iraqi Stars League",
              country: "Iraq",
              kickoff_at: "2026-12-09T14:00:00.000Z",
              status_short: "FT",
              home_team: "Newroz",
              away_team: "Erbil",
              fulltime_home: 2,
              fulltime_away: 0,
            })),
          };
        });
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "Iraq",
      home_team: "Newroz",
      away_team: "Duhok",
      competition: "Stars League",
      kickoff_at: "2026-12-10T20:00:00.000Z",
    }], "GLOBAL_ARCHIVE", 17);

    expect(fallbackBatchCalls).toBe(1);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.sql).toContain("mb_global_public_results");
    expect(submitted[0]?.sql).toContain("mb_open_matchday_global_results");
    expect(submitted[0]?.sql).toContain("o.kickoff_at<t.target_kickoff_at");
    expect(String(submitted[0]?.values[1])).toBe("2024-01-01T00:00:00.000Z");
    expect(result.history_start_date).toBe("2024-01-01");
    expect(result.max_matches_per_team).toBe(17);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "GLOBAL_ARCHIVE:-901",
      home_team: "Newroz",
      away_team: "Erbil",
      country: "Iraq",
      source_type: "GLOBAL_ARCHIVE",
      home_score: 2,
      away_score: 0,
    });
  });
});


describe("separate CC BY 4.0 public results in GLOBAL history only", () => {
  const target = {
    country: "India",
    home_team: "Kerala Blasters",
    away_team: "Bengaluru FC",
    competition: "Indian Super League",
    kickoff_at: "2026-12-30T14:00:00.000Z",
  };
  const publicRow = {
    fixture_id: -1000000000001,
    league_id: -1000000000,
    season: 2025,
    competition: "Indian Super League",
    country: "India",
    kickoff_at: "2026-05-21T11:30:00.000Z",
    status_short: "FT",
    home_team: "Kerala Blasters",
    away_team: "Bengaluru FC",
    fulltime_home: 2,
    fulltime_away: 1,
    home_expected_goals: null,
    away_expected_goals: null,
  };

  it("adds the attributed public results table to GLOBAL broad history with 2024+ and pre-kickoff bounds", async () => {
    let sql = "";
    let bindings: unknown[] = [];
    const db = {
      prepare(statement: string) {
        sql = statement;
        return {
          bind(...values: unknown[]) {
            bindings = values;
            return {
              async all<T>() {
                return { results: [publicRow] as T[], success: true };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistory(db, [target], "GLOBAL_ARCHIVE", 17);
    expect(sql).toContain("mb_global_public_results p INDEXED BY mb_global_public_results_country_season_kickoff_idx");
    expect(sql).toContain("mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_season_kickoff_idx");
    expect(sql).toContain("o.season>=2024");
    expect(sql).toContain("o.kickoff_at>=? AND o.kickoff_at<?");
    expect(sql).toContain("p.season>=2024");
    expect(sql).toContain("p.kickoff_at>=? AND p.kickoff_at<?");
    expect(sql).toContain("lower(trim(p.country))<>'egypt'");
    expect(bindings).toHaveLength(12);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "GLOBAL_ARCHIVE:-1000000000001",
      home_team: "Kerala Blasters",
      away_team: "Bengaluru FC",
      country: "India",
      competition: "Indian Super League",
      source_type: "GLOBAL_ARCHIVE",
      home_score: 2,
      away_score: 1,
    });
  });

  it("keeps GLOBAL-only sources out of EUROPA while including the free European results table", async () => {
    let sql = "";
    const db = {
      prepare(statement: string) {
        sql = statement;
        return {
          bind() {
            return {
              async all<T>() {
                return { results: [] as T[], success: true };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    await readD1EuropeanArchiveHistory(db, [{
      ...target,
      country: "Belgium",
      home_team: "Club Brugge",
      away_team: "Anderlecht",
    }], "EUROPEAN_ARCHIVE");
    expect(sql).not.toContain("mb_global_public_results");
    expect(sql).not.toContain("mb_open_matchday_global_results");
    expect(sql).toContain("mb_european_archive_fixtures_team_fts MATCH");
    expect(sql).toContain("mb_european_public_results_team_fts MATCH");
    expect(sql).toContain("p.id=c.result_id");
    expect(sql).toContain("p.kickoff_at>=? AND p.kickoff_at<?");
    expect(sql).not.toContain("instr(p.home_team");
  });

  it("adds the free Europe results table to broad history with country and as-of bounds", async () => {
    let sql = "";
    let bindings: unknown[] = [];
    const europeRow = {
      fixture_id: -3000000000001,
      league_id: -3000000000,
      season: 2025,
      competition: "Jupiler Pro League",
      country: "Belgium",
      kickoff_at: "2026-05-21T11:30:00.000Z",
      status_short: "FT",
      home_team: "Club Brugge",
      away_team: "Genk",
      fulltime_home: 2,
      fulltime_away: 1,
      home_expected_goals: null,
      away_expected_goals: null,
    };
    const db = {
      prepare(statement: string) {
        sql = statement;
        return {
          bind(...values: unknown[]) {
            bindings = values;
            return {
              async all<T>() { return { results: [europeRow] as T[], success: true }; },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;
    const result = await readD1EuropeanArchiveHistory(db, [{
      country: "Belgium",
      home_team: "Club Brugge",
      away_team: "Anderlecht",
      competition: "Jupiler Pro League",
      kickoff_at: "2026-12-30T20:00:00.000Z",
    }], "EUROPEAN_ARCHIVE", 80);
    expect(sql).toContain("mb_european_archive_fixtures_team_fts MATCH");
    expect(sql).toContain("mb_european_public_results_team_fts MATCH");
    expect(sql).toContain("p.id=c.result_id");
    expect(sql).toContain("p.kickoff_at>=? AND p.kickoff_at<?");
    expect(sql).toContain("p.season>=2024");
    expect(sql).not.toContain("p.country IN (?)");
    expect(sql).not.toContain("instr(p.home_team");
    expect(sql).not.toContain("mb_global_public_results");
    expect(sql).not.toContain("mb_open_matchday_global_results");
    expect(bindings).toHaveLength(5);
    expect(bindings[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(bindings[2]).toBe("2026-12-30T20:00:00.000Z");
    expect(bindings[3]).toBe("2024-01-01T00:00:00.000Z");
    expect(bindings[4]).toBe("2026-12-30T20:00:00.000Z");
    const searchEntries = JSON.parse(String(bindings[0])) as Array<{ country: string; term: string }>;
    expect(searchEntries).toEqual(expect.arrayContaining([
      { country: "Belgium", term: "brugge" },
      { country: "Belgium", term: "anderlecht" },
    ]));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      id: "EUROPEAN_ARCHIVE:-3000000000001",
      country: "Belgium",
      competition: "Jupiler Pro League",
      home_team: "Club Brugge",
      away_team: "Genk",
      source_type: "EUROPEAN_ARCHIVE",
    });
  });

  it("uses the same Europe-only public table and three explicit date/target binds in resource-safe per-target history", async () => {
    let sql = "";
    let bindings: unknown[] = [];
    const publicRow = {
      target_id: 91,
      fixture_id: -3000000000002,
      league_id: -3000000000,
      season: 2025,
      competition: "Jupiler Pro League",
      country: "Belgium",
      kickoff_at: "2026-05-21T11:30:00.000Z",
      status_short: "FT",
      home_team: "Club Brugge",
      away_team: "Genk",
      fulltime_home: 2,
      fulltime_away: 1,
    };
    const db = {
      prepare(statement: string) {
        sql = statement;
        return {
          bind(...values: unknown[]) { bindings = values; return {}; },
        };
      },
      async batch() {
        return [{ success: true, results: [publicRow] }];
      },
    } as unknown as D1DatabaseBinding;
    const result = await readD1EuropeanArchiveHistoryPerTarget(db, [{
      fixture_id: 91,
      country: "Belgium",
      home_team: "Club Brugge",
      away_team: "Anderlecht",
      competition: "Jupiler Pro League",
      kickoff_at: "2026-12-30T20:00:00.000Z",
    }], 1, 80, "EUROPEAN_ARCHIVE");
    expect(sql).toContain("mb_european_public_results p INDEXED BY mb_european_public_results_country_season_kickoff_idx");
    expect(sql).toContain("p.country=t.target_country");
    expect(sql).toContain("(t.target_competition IS NULL OR lower(trim(p.competition))=lower(trim(t.target_competition)))");
    expect(sql).toContain("p.kickoff_at>=? AND p.kickoff_at<t.target_kickoff_at");
    // EUROPA keeps cross-competition team history; the optional SQL predicate is bypassed.
    expect(JSON.parse(String(bindings[0]))[0].competition).toBeNull();
    expect(sql).not.toContain("mb_global_public_results");
    expect(sql).not.toContain("mb_open_matchday_global_results");
    expect(bindings).toHaveLength(3);
    expect(String(bindings[0])).toContain('"fixture_id":91');
    expect(bindings[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(bindings[2]).toBe("2024-01-01T00:00:00.000Z");
    expect(result.get(91)?.[0]).toMatchObject({
      id: "EUROPEAN_ARCHIVE:-3000000000002",
      country: "Belgium",
      source_type: "EUROPEAN_ARCHIVE",
    });
  });

  it("reads each exact GLOBAL country and competition once with the latest required cutoff", async () => {
    const submitted: Array<{ sql: string; values: unknown[] }> = [];
    let batchCalls = 0;
    const rawRows = [
      {
        fixture_id: 501, league_id: 101, season: 2025, competition: "Major League Soccer",
        country: "United States", kickoff_at: "2025-03-01T18:00:00.000Z", status_short: "FT",
        home_team: "Alpha United", away_team: "Gamma FC", fulltime_home: 2, fulltime_away: 1,
      },
      {
        fixture_id: 601, league_id: 201, season: 2025, competition: "USL Championship",
        country: "United States", kickoff_at: "2025-04-01T18:00:00.000Z", status_short: "FT",
        home_team: "Delta City", away_team: "Beta Town", fulltime_home: 0, fulltime_away: 0,
      },
    ];
    const db = {
      prepare(sql: string) {
        return {
          sql,
          values: [] as unknown[],
          bind(...values: unknown[]) {
            this.values = values;
            return this;
          },
        };
      },
      async batch(input: Array<{ sql: string; values: unknown[] }>) {
        batchCalls += 1;
        submitted.push(...input);
        return input.map(statement => {
          const competition = String(statement.values[1]);
          const row = rawRows.find(item => item.competition === competition);
          return { success: true, results: row ? [row] : [] };
        });
      },
    } as unknown as D1DatabaseBinding;

    const history = await readD1GlobalArchiveHistoryByCompetition(db, [
      { country: "United States", competition: "Major League Soccer", home_team: "Alpha United", away_team: "Beta Town", kickoff_at: "2025-02-01T18:00:00.000Z" },
      { country: "United States", competition: "Major League Soccer", home_team: "Alpha United", away_team: "Beta Town", kickoff_at: "2025-02-10T18:00:00.000Z" },
      { country: "United States", competition: "Major League Soccer", home_team: "Alpha United", away_team: "Beta Town", kickoff_at: "2025-04-01T18:00:00.000Z" },
      { country: "United States", competition: "USL Championship", home_team: "Delta City", away_team: "Beta Town", kickoff_at: "2025-05-01T18:00:00.000Z" },
    ]);

    expect(batchCalls).toBe(1);
    expect(submitted).toHaveLength(2);
    expect(submitted.map(item => item.values[1])).toEqual(["Major League Soccer", "USL Championship"]);
    expect(submitted.map(item => item.values[3])).toEqual([
      "2025-04-01T18:00:00.000Z",
      "2025-05-01T18:00:00.000Z",
    ]);
    for (const statement of submitted) {
      expect(statement.sql).toContain("mb_european_archive_seasons s INDEXED BY mb_european_archive_seasons_country_competition_season_idx");
      expect(statement.sql).toContain("f.kickoff_at>=? AND f.kickoff_at<?");
      expect(statement.sql).toContain("mb_global_public_results p INDEXED BY mb_global_public_results_country_competition_season_kickoff_idx");
      expect(statement.sql).toContain("mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_competition_season_kickoff_idx");
      expect(statement.sql).toContain("lower(trim(p.competition))=lower(trim(?))");
      expect(statement.sql).not.toContain("json_each");
      expect(statement.sql).not.toContain("ROW_NUMBER()");
    }
    expect(history.map(row => row.id)).toEqual([
      "GLOBAL_ARCHIVE:501",
      "GLOBAL_ARCHIVE:601",
    ]);
    expect(history.every(row => row.source_type === "GLOBAL_ARCHIVE")).toBe(true);
  });

  it("applies the same GLOBAL pre-kickoff filter in the resource-safe per-target query", async () => {
    let sql = "";
    let bindings: unknown[] = [];
    const db = {
      prepare(statement: string) {
        sql = statement;
        return {
          bind(...values: unknown[]) {
            bindings = values;
            return {};
          },
        };
      },
      async batch() {
        return [{
          success: true,
          results: [{ ...publicRow, target_id: 77 }],
        }];
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHistoryPerTarget(db, [{
      ...target,
      fixture_id: 77,
    }], 1, 17, "GLOBAL_ARCHIVE");
    expect(sql).toContain("mb_global_public_results p INDEXED BY mb_global_public_results_country_competition_season_kickoff_idx");
    expect(sql).toContain("mb_open_matchday_global_results o INDEXED BY mb_open_matchday_global_country_competition_season_kickoff_idx");
    expect(sql).toContain("mb_european_archive_seasons s INDEXED BY mb_european_archive_seasons_country_competition_season_idx");
    expect(sql).toContain("(t.target_competition IS NULL OR lower(trim(s.league_name))=lower(trim(t.target_competition)))");
    expect(sql).toContain("(t.target_competition IS NULL OR lower(trim(p.competition))=lower(trim(t.target_competition)))");
    expect(sql).toContain("(t.target_competition IS NULL OR lower(trim(o.competition))=lower(trim(t.target_competition)))");
    expect(sql).toContain("p.kickoff_at>=? AND p.kickoff_at<t.target_kickoff_at");
    expect(sql).toContain("o.kickoff_at>=? AND o.kickoff_at<t.target_kickoff_at");
    expect(JSON.parse(String(bindings[0]))[0].competition).toBe("Indian Super League");
    expect(bindings).toHaveLength(4);
    expect(bindings[1]).toBe("2024-01-01T00:00:00.000Z");
    expect(bindings[2]).toBe("2024-01-01T00:00:00.000Z");
    expect(bindings[3]).toBe("2024-01-01T00:00:00.000Z");
    expect(result.get(77)?.[0]).toMatchObject({
      id: "GLOBAL_ARCHIVE:-1000000000001",
      country: "India",
      source_type: "GLOBAL_ARCHIVE",
    });
  });
});
