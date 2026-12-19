import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  buildSyntheticLimitedArchiveBaseline,
  evaluateChronologicalEuropeanArchiveBacktest,
  evaluateEuropeanArchiveHistoryDepthBacktest,
  EUROPEAN_ARCHIVE_BACKTEST_HISTORY_BATCH_SIZE,
  runD1EuropeanArchiveBacktest,
  type EuropeanArchiveBacktestTarget,
} from "./d1-poisson-archive-backtest";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

const TARGET: EuropeanArchiveBacktestTarget = {
  fixture_id: -9001,
  league_id: -39,
  competition: "Premier League",
  country: "England",
  kickoff_at: "2026-12-10T20:00:00.000Z",
  home_team: "Arsenal",
  away_team: "Chelsea",
  home_score: 2,
  away_score: 0,
};

function ownerHistory(): HistoricalMatchRow[] {
  return [
    { id: "a1", home_team: "Arsenal", away_team: "Everton", country: "England", kickoff_at: "2026-12-01T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "a2", home_team: "Arsenal", away_team: "Fulham", country: "England", kickoff_at: "2026-11-25T18:00:00.000Z", home_score: 3, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "a3", home_team: "Tottenham", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-18T18:00:00.000Z", home_score: 1, away_score: 2, source_type: "OWNER_VERIFIED" },
    { id: "a4", home_team: "Arsenal", away_team: "West Ham", country: "England", kickoff_at: "2026-11-11T18:00:00.000Z", home_score: 2, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c1", home_team: "Liverpool", away_team: "Chelsea", country: "England", kickoff_at: "2026-12-02T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c2", home_team: "Chelsea", away_team: "Newcastle", country: "England", kickoff_at: "2026-11-24T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "OWNER_VERIFIED" },
    { id: "c3", home_team: "Brighton", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-17T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "OWNER_VERIFIED" },
    { id: "c4", home_team: "Chelsea", away_team: "Aston Villa", country: "England", kickoff_at: "2026-11-10T18:00:00.000Z", home_score: 1, away_score: 0, source_type: "OWNER_VERIFIED" },
    // This later result must never be allowed into a 10 December forecast.
    { id: "future", home_team: "Arsenal", away_team: "Manchester City", country: "England", kickoff_at: "2026-12-11T18:00:00.000Z", home_score: 0, away_score: 5, source_type: "OWNER_VERIFIED" },
  ];
}

function archiveHistory(): HistoricalMatchRow[] {
  return [
    { id: "EUROPEAN_ARCHIVE:101", home_team: "Arsenal", away_team: "Bournemouth", country: "England", kickoff_at: "2026-12-05T18:00:00.000Z", home_score: 3, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:102", home_team: "Brentford", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-29T18:00:00.000Z", home_score: 0, away_score: 2, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:103", home_team: "Arsenal", away_team: "Crystal Palace", country: "England", kickoff_at: "2026-11-22T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:104", home_team: "Wolves", away_team: "Arsenal", country: "England", kickoff_at: "2026-11-15T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:105", home_team: "Chelsea", away_team: "Burnley", country: "England", kickoff_at: "2026-12-04T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:106", home_team: "Leicester", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-28T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:107", home_team: "Chelsea", away_team: "Ipswich", country: "England", kickoff_at: "2026-11-21T18:00:00.000Z", home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    { id: "EUROPEAN_ARCHIVE:108", home_team: "Nottingham Forest", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-14T18:00:00.000Z", home_score: 0, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    // A prior head-to-head fixture appears in both teams' form but is counted once.
    { id: "EUROPEAN_ARCHIVE:110", home_team: "Arsenal", away_team: "Chelsea", country: "England", kickoff_at: "2026-11-07T18:00:00.000Z", home_score: 1, away_score: 1, source_type: "EUROPEAN_ARCHIVE" },
    // Same fixture as the target must be removed by the strict kickoff cutoff.
    { id: "EUROPEAN_ARCHIVE:9001", home_team: "Arsenal", away_team: "Chelsea", country: "England", kickoff_at: TARGET.kickoff_at, home_score: 2, away_score: 0, source_type: "EUROPEAN_ARCHIVE" },
    // Same-named clubs from another country must not affect either team.
    { id: "EUROPEAN_ARCHIVE:109", home_team: "Arsenal", away_team: "Valencia", country: "Spain", kickoff_at: "2026-12-06T18:00:00.000Z", home_score: 0, away_score: 5, source_type: "EUROPEAN_ARCHIVE" },
  ];
}

describe("chronological European archive Poisson backtest", () => {
  it("compares ten versus up to eighty 2025+ archive matches on identical chronological targets", () => {
    const target = { ...TARGET };
    const archiveRows: HistoricalMatchRow[] = [];
    for (let index = 0; index < 80; index += 1) {
      const kickoffAt = new Date(
        Date.parse(target.kickoff_at) - (index + 1) * 4 * 24 * 60 * 60 * 1000,
      ).toISOString();
      archiveRows.push({
        id: "EUROPEAN_ARCHIVE:arsenal-depth-" + index,
        home_team: index % 2 === 0 ? target.home_team : "Arsenal Opponent " + index,
        away_team: index % 2 === 0 ? "Arsenal Opponent " + index : target.home_team,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 3 === 0 ? 1 : 2,
        away_score: index % 3 === 0 ? 0 : 1,
        source_type: "EUROPEAN_ARCHIVE",
      });
      archiveRows.push({
        id: "EUROPEAN_ARCHIVE:chelsea-depth-" + index,
        home_team: index % 2 === 0 ? target.away_team : "Chelsea Opponent " + index,
        away_team: index % 2 === 0 ? "Chelsea Opponent " + index : target.away_team,
        country: target.country,
        kickoff_at: kickoffAt,
        home_score: index % 4 === 0 ? 0 : 1,
        away_score: index % 4 === 0 ? 2 : 0,
        source_type: "EUROPEAN_ARCHIVE",
      });
    }

    const result = evaluateEuropeanArchiveHistoryDepthBacktest(
      [target],
      new Map([[target.fixture_id, archiveRows]]),
    );

    expect(result.target_fixtures).toBe(1);
    expect(result.paired_fixtures).toBe(1);
    expect(result.history_10.predictions).toBe(1);
    expect(result.history_80.predictions).toBe(1);
    expect(result.archive_matches_used_10).toBe(20);
    expect(result.archive_matches_used_80).toBe(160);
    expect(result.history_10.brier_score).not.toBeNull();
    expect(result.history_80.log_loss).not.toBeNull();
    expect(result.reliability).toBe("small_sample");
    expect(result.methodology).toContain("10 vs");
    expect(result.methodology).toContain("80");
  });

  it("builds a per-target synthetic baseline with no look-ahead and at most four matches per team", () => {
    const target = { ...TARGET };
    const baseline = buildSyntheticLimitedArchiveBaseline(
      [target],
      new Map([[target.fixture_id, archiveHistory()]]),
      4,
    );
    const rows = baseline.get(target.fixture_id) ?? [];
    const homeAppearances = rows.filter((row) =>
      row.home_team === target.home_team || row.away_team === target.home_team
    ).length;
    const awayAppearances = rows.filter((row) =>
      row.home_team === target.away_team || row.away_team === target.away_team
    ).length;

    expect(rows).toHaveLength(8);
    expect(homeAppearances).toBe(4);
    expect(awayAppearances).toBe(4);
    expect(rows.every((row) => row.source_type === "OWNER_VERIFIED")).toBe(true);
    expect(rows.every((row) => Date.parse(row.kickoff_at ?? "") < Date.parse(target.kickoff_at))).toBe(true);
    expect(rows.some((row) => row.id === "EUROPEAN_ARCHIVE:9001")).toBe(false);
    expect(rows.some((row) => row.id === "EUROPEAN_ARCHIVE:109")).toBe(false);
  });

  it("produces a paired synthetic limited-history versus full-archive comparison", () => {
    const target = { ...TARGET };
    const archive = new Map([[target.fixture_id, archiveHistory()]]);
    const baselineHistoryByTarget = buildSyntheticLimitedArchiveBaseline([target], archive, 4);
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: [],
      archiveHistory: archive,
      baselineHistoryByTarget,
      baselineMode: "synthetic_limited_archive",
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.baseline_mode).toBe("synthetic_limited_archive");
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(1);
    expect(result.paired.baseline.brier_score).not.toBeNull();
    expect(result.paired.with_archive.log_loss).not.toBeNull();
    expect(result.notes.some((note) => note.includes("kontrolowana symulacja"))).toBe(true);
    expect(result.notes.some((note) => note.includes("a nie historia konta użytkownika"))).toBe(true);
  });

  it("compares baseline and archive-augmented forecasts on the exact same chronological fixtures", () => {
    const target = { ...TARGET };
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: ownerHistory(),
      archiveHistory: new Map([[target.fixture_id, archiveHistory()]]),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
      generatedAt: "2026-12-18T12:00:00.000Z",
    });

    expect(result.status).toBe("completed");
    expect(result.target_fixtures).toBe(1);
    expect(result.archive_history_matches_used).toBe(9);
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(1);
    expect(result.targets_with_archive_history).toBe(1);
    expect(result.archive_history_links).toBe(9);
    expect(result.archive_history_matches_used).toBe(9);
    expect(result.paired.baseline.brier_score).not.toBeNull();
    expect(result.paired.with_archive.log_loss).not.toBeNull();
    expect(result.notes.some((note) => note.includes("chronologicznie"))).toBe(true);
    expect(result.reliability).toBe("small_sample");
  });

  it("can show increased coverage even when there is no baseline prediction to pair", () => {
    const target = { ...TARGET };
    const archive = archiveHistory().filter((row) => row.id !== "EUROPEAN_ARCHIVE:9001");
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [target],
      ownerHistory: [],
      archiveHistory: new Map([[target.fixture_id, archive]]),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.status).toBe("completed");
    expect(result.baseline.predictions).toBe(0);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.paired.fixtures).toBe(0);
    expect(result.archive_history_matches_used).toBe(9);
    expect(result.paired.accuracy_change_percentage_points).toBeNull();
    expect(result.notes.some((note) => note.includes("Brak wspólnych meczów"))).toBe(true);
  });

  it("does not claim a completed archive backtest when no archive history matched any target", () => {
    const result = evaluateChronologicalEuropeanArchiveBacktest({
      targets: [{ ...TARGET }],
      ownerHistory: ownerHistory(),
      archiveHistory: new Map(),
      archiveFixturesAvailable: 1000,
      archiveResultsAvailable: 850,
    });

    expect(result.status).toBe("insufficient_data");
    expect(result.targets_with_archive_history).toBe(0);
    expect(result.archive_history_matches_used).toBe(0);
    expect(result.baseline.predictions).toBe(1);
    expect(result.with_archive.predictions).toBe(1);
    expect(result.notes.some((note) => note.includes("nie znaleziono wcześniejszych meczów"))).toBe(true);
  });

  it("rejects incomplete archive target scores instead of treating null as zero", async () => {
    const db = {
      prepare(sql: string) {
        return {
          async first<T>() {
            return { fixtures_count: 100, results_count: 70 } as T;
          },
          bind() {
            return {
              async first<T>() {
                return { fixtures_count: 100, results_count: 70 } as T;
              },
              async all<T>() {
                if (sql.includes("WITH eligible AS")) {
                  return { results: [{
                    fixture_id: 44,
                    league_id: 39,
                    competition: "Premier League",
                    country: "England",
                    kickoff_at: "2026-12-10T20:00:00.000Z",
                    home_team: "Arsenal",
                    away_team: "Chelsea",
                    fulltime_home: null,
                    fulltime_away: 0,
                  }] as T[] };
                }
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;
    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    expect(result.target_fixtures).toBe(0);
    expect(result.status).toBe("insufficient_data");
  });

  it("queries a bounded chronological sample and at most 80 prior archive matches per country/team/target since 2025", async () => {
    const sqlStatements: string[] = [];
    const bindingsBySql = new Map<string, unknown[]>();
    const db = {
      prepare(sql: string) {
        sqlStatements.push(sql);
        return {
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) {
              return { fixtures_count: 1000, results_count: 850 } as T;
            }
            return null;
          },
          bind(...values: unknown[]) {
            bindingsBySql.set(sql, values);
            return {
              async first<T>() {
                if (sql.includes("COUNT(*) AS fixtures_count")) {
                  return { fixtures_count: 1000, results_count: 850 } as T;
                }
                return null;
              },
              async all<T>() {
                if (sql.includes("WITH eligible AS")) {
                  return { results: [{
                    fixture_id: TARGET.fixture_id,
                    league_id: TARGET.league_id,
                    competition: TARGET.competition,
                    country: TARGET.country,
                    kickoff_at: TARGET.kickoff_at,
                    home_team: TARGET.home_team,
                    away_team: TARGET.away_team,
                    fulltime_home: TARGET.home_score,
                    fulltime_away: TARGET.away_score,
                  }] as T[] };
                }
                if (sql.includes("FROM match_results")) return { results: [] as T[] };
                if (sql.includes("WITH selected_leagues AS")) {
                  const names = new Map<string, { country: string; team_name: string }>();
                  for (const row of archiveHistory().filter((item) => item.source_type === "EUROPEAN_ARCHIVE")) {
                    for (const team_name of [row.home_team, row.away_team]) {
                      names.set((row.country ?? TARGET.country) + "|" + team_name, {
                        country: row.country ?? TARGET.country,
                        team_name,
                      });
                    }
                  }
                  return { results: [...names.values()] as T[] };
                }
                if (sql.includes("WITH team_names AS") && sql.includes("mb_european_archive_fixtures_home_team_kickoff_idx")) {
                  return { results: archiveHistory().filter((row) => row.source_type === "EUROPEAN_ARCHIVE").map((row, index) => ({
                    fixture_id: 1000 + index,
                    league_id: TARGET.league_id,
                    season: 2026,
                    competition: TARGET.competition,
                    country: row.country ?? TARGET.country,
                    kickoff_at: row.kickoff_at,
                    status_short: "FT",
                    home_team: row.home_team,
                    away_team: row.away_team,
                    fulltime_home: row.home_score,
                    fulltime_away: row.away_score,
                  })) as T[] };
                }
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    const targetSql = sqlStatements.find((sql) => sql.includes("WITH eligible AS")) ?? "";
    const catalogueSql = sqlStatements.find((sql) => sql.includes("WITH selected_leagues AS")) ?? "";
    const historySql = sqlStatements.find((sql) => sql.includes("WITH team_names AS") && sql.includes("mb_european_archive_fixtures_home_team_kickoff_idx")) ?? "";
    const targetBinds = bindingsBySql.get(targetSql) ?? [];
    const catalogueBinds = bindingsBySql.get(catalogueSql) ?? [];
    const historyBinds = bindingsBySql.get(historySql) ?? [];
    const historyTeamNames = JSON.parse(String(historyBinds[0])) as string[];
    const historyCountries = JSON.parse(String(historyBinds[1])) as string[];

    expect(result.window_days).toBeGreaterThan(365);
    expect(result.window_start_date).toBe("2025-01-01");
    expect(result.history_start_date).toBe("2025-01-01");
    expect(result.history_lookback_days).toBeGreaterThan(240);
    expect(result.target_fixtures).toBe(1);
    expect(targetSql).toContain("ROW_NUMBER() OVER (PARTITION BY league_id,season");
    expect(targetSql).toContain("league_rank<=8");
    expect(targetSql).toContain("LIMIT 200");
    expect(catalogueSql).toContain("mb_european_archive_seasons_country_league_idx");
    expect(catalogueSql).toContain("mb_european_archive_fixtures_league_season_idx");
    expect(historySql).toContain("WITH team_names AS");
    expect(historySql).toContain("mb_european_archive_fixtures_home_team_kickoff_idx");
    expect(historySql).toContain("mb_european_archive_fixtures_away_team_kickoff_idx");
    expect(historySql).toContain("home_team IN (SELECT team_name FROM team_names)");
    expect(historySql).toContain("away_team IN (SELECT team_name FROM team_names)");
    expect(historySql).toContain("kickoff_at>=? AND kickoff_at<?");
    expect(historySql).toContain("IN ('FT','AET','PEN')");
    expect(historySql).toContain("ORDER BY f.kickoff_at DESC,f.fixture_id DESC LIMIT 10000");
    expect(historySql).not.toContain("json_each(s.tokens)");
    expect(historySql).not.toContain("instr(lower(f.home_team)");
    expect(String(targetBinds[0])).toBe("2025-01-01T00:00:00.000Z");
    expect(catalogueBinds[0]).toBe("England");
    expect(catalogueBinds[1]).toBe("2025-01-01T00:00:00.000Z");
    expect(String(catalogueBinds[2])).toBe(TARGET.kickoff_at);
    expect(historyTeamNames).toContain("Arsenal");
    expect(historyTeamNames).toContain("Chelsea");
    expect(historyCountries).toEqual(["England"]);
    expect(historyBinds[2]).toBe("2025-01-01T00:00:00.000Z");
    expect(String(historyBinds[3])).toBe(TARGET.kickoff_at);
    expect(result.archive_history_links).toBe(9);
    expect(result.archive_history_matches_used).toBe(9);
  });
  it("uses one team catalogue and exact indexed team lookups across bounded batches", async () => {
    const fixtures = Array.from({ length: 200 }, (_, index) => ({
      fixture_id: 10000 + index,
      league_id: 39 + Math.floor(index / 7),
      competition: "League " + Math.floor(index / 7),
      country: "England",
      kickoff_at: new Date(Date.parse("2026-12-10T20:00:00.000Z") + index * 60_000).toISOString(),
      home_team: "Home Club " + index,
      away_team: "Away Club " + index,
      fulltime_home: index % 4,
      fulltime_away: (index + 1) % 3,
    }));
    const historyQueries: Array<{
      sql: string;
      teamNames: string[];
      countries: string[];
      fromHome: unknown;
      beforeHome: unknown;
      fromAway: unknown;
      beforeAway: unknown;
    }> = [];
    let targetFixtureSql = "";
    let catalogueQueryCount = 0;
    const db = {
      prepare(sql: string) {
        if (sql.includes("WITH eligible AS")) targetFixtureSql = sql;
        return {
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) return { fixtures_count: 5393, results_count: 5393 } as T;
            return null;
          },
          bind(...values: unknown[]) {
            return {
              async first<T>() {
                if (sql.includes("COUNT(*) AS fixtures_count")) return { fixtures_count: 5393, results_count: 5393 } as T;
                return null;
              },
              async all<T>() {
                if (sql.includes("WITH eligible AS")) return { results: fixtures as T[] };
                if (sql.includes("FROM match_results")) return { results: [] as T[] };
                if (sql.includes("WITH selected_leagues AS")) {
                  catalogueQueryCount += 1;
                  const names = new Map<string, { country: string; team_name: string }>();
                  for (const fixture of fixtures) {
                    for (const team_name of [fixture.home_team, fixture.away_team]) {
                      names.set("England|" + team_name, { country: "England", team_name });
                    }
                  }
                  return { results: [...names.values()] as T[] };
                }
                if (sql.includes("WITH team_names AS")) {
                  historyQueries.push({
                    sql,
                    teamNames: JSON.parse(String(values[0])) as string[],
                    countries: JSON.parse(String(values[1])) as string[],
                    fromHome: values[2],
                    beforeHome: values[3],
                    fromAway: values[4],
                    beforeAway: values[5],
                  });
                  return { results: [] as T[] };
                }
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z"));
    expect(EUROPEAN_ARCHIVE_BACKTEST_HISTORY_BATCH_SIZE).toBe(10);
    expect(result.target_fixtures).toBe(200);
    expect(targetFixtureSql).toContain("f.fixture_id,f.league_id,f.season,");
    expect(targetFixtureSql).toContain("PARTITION BY league_id,season");
    expect(catalogueQueryCount).toBe(1);
    expect(historyQueries).toHaveLength(20);
    expect(historyQueries.every((query) => query.teamNames.length > 0 && query.teamNames.length <= 80)).toBe(true);
    expect(historyQueries.every((query) => query.countries.length === 1 && query.countries[0] === "England")).toBe(true);
    expect(historyQueries.every((query) => query.fromHome === "2025-01-01T00:00:00.000Z" && query.fromAway === "2025-01-01T00:00:00.000Z")).toBe(true);
    expect(historyQueries.every((query) => typeof query.beforeHome === "string" && query.beforeHome.startsWith("2026-12-10T"))).toBe(true);
    expect(historyQueries.every((query) => query.beforeHome === query.beforeAway)).toBe(true);
    expect(historyQueries.every((query) => query.sql.includes("mb_european_archive_fixtures_home_team_kickoff_idx") && query.sql.includes("mb_european_archive_fixtures_away_team_kickoff_idx"))).toBe(true);
    expect(result.status).toBe("insufficient_data");
  });

  it("reports the exact failing initial D1 stage and nested SQLite cause", async () => {
    const d1Failure = Object.assign(new Error("D1_ERROR"), {
      cause: new Error("SQLITE_ERROR: no such column: archive_missing_column"),
    });
    const db = {
      prepare(sql: string) {
        return {
          async first<T>() {
            if (sql.includes("COUNT(*) AS fixtures_count")) throw d1Failure;
            return null;
          },
          bind() {
            return {
              async all<T>() {
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    await expect(
      runD1EuropeanArchiveBacktest(db, "owner-1", new Date("2026-12-18T12:00:00.000Z")),
    ).rejects.toThrow("EUROPEAN_ARCHIVE_STAGE_FAILED:archive_counts:D1_ERROR | SQLITE_ERROR: no such column: archive_missing_column");
  });

});
