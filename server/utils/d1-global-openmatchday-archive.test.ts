import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  parseGlobalOpenMatchdayIndex,
  parseGlobalOpenMatchdayResultsCsv,
  rotateGlobalOpenMatchdayQueue,
  runD1GlobalOpenMatchdayArchiveBatch,
  type GlobalOpenMatchdayCompetition,
} from "./d1-global-openmatchday-archive";

const index = [
  "| Folder | League | Country | Sources |",
  "|---|---|---|---|",
  "| `ENG_1_premier-league` | Premier League | England | ESPN |",
  "| `ENG_2_championship` | Championship | England | ESPN |",
  "| `ENG_3_league-one` | League One | England | ESPN |",
  "| `GRC_CUP_greek-cup` | Greek Cup | Greece | ESPN |",
  "| `UEFA_1_champions-league` | UEFA Champions League | UEFA | ESPN |",
  "| `JPN_1_u21-league` | J1 U21 League | Japan | ESPN |",
  "| `ENG_CUP_womens-cup` | Women's Cup | England | ESPN |",
].join("\n");

describe("Global OpenMatchday archive eligibility and CSV parsing", () => {
  it("uses only first- and second-tier senior leagues plus explicitly approved domestic and continental cups", () => {
    const competitions = parseGlobalOpenMatchdayIndex(index);
    expect(competitions.map((row) => row.folder)).toEqual([
      "ENG_2_championship",
      "ENG_1_premier-league",
      "GRC_CUP_greek-cup",
      "UEFA_1_champions-league",
    ]);
    expect(competitions.find((row) => row.folder === "GRC_CUP_greek-cup")?.competition_type).toBe("Cup");
    expect(competitions.find((row) => row.folder === "UEFA_1_champions-league")?.competition_type).toBe("Cup");
    expect(parseGlobalOpenMatchdayIndex(index, 2025).every((row) => row.season === 2025)).toBe(true);
  });

  it("parses RFC 4180 quoting, escaped quotes, nullable xG and full-time scores", () => {
    const competition: GlobalOpenMatchdayCompetition = {
      folder: "ENG_1_premier-league",
      competition: "Premier League",
      country: "England",
      competition_type: "League",
      season: 2026,
    };
    const csv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,goal_minutes,source,home_xg,away_xg",
      '12,2026-11-01,17:30,"Wolverhampton ""Wolves""","Manchester City",1,2,A,"12,45,90",espn,1.1,2.4',
      "13,2026-11-08,14:00,Arsenal,Chelsea,2,1,H,,football-data.co.uk,,",
    ].join("\r\n");
    const rows = parseGlobalOpenMatchdayResultsCsv(csv, competition);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      home_team: 'Wolverhampton "Wolves"',
      away_team: "Manchester City",
      home_score: 1,
      away_score: 2,
      home_expected_goals: 1.1,
      away_expected_goals: 2.4,
      source_provider: "espn",
      kickoff_at: "2026-11-01T23:59:59.999Z",
      competition_type: "League",
    });
    expect(rows[1]).toMatchObject({
      home_expected_goals: null,
      away_expected_goals: null,
      source_provider: "football-data.co.uk",
    });
    expect(rows[0]?.external_id).toContain("openmatchday|");
  });

  it("rejects malformed dates, empty scores, impossible scores, youth and women's teams", () => {
    const competition: GlobalOpenMatchdayCompetition = {
      folder: "ENG_1_premier-league",
      competition: "Premier League",
      country: "England",
      competition_type: "League",
      season: 2026,
    };
    const csv = [
      "date,home,away,ft_home,ft_away",
      "2026-02-31,Invalid Date,Other,1,0",
      "2026-11-02,Missing Score,Other,,0",
      "2026-11-03,Impossible Score,Other,31,0",
      "2026-11-04,Arsenal U21,Chelsea U21,1,0",
      "2026-11-05,Arsenal Women,Chelsea Women,2,1",
      "2024-12-31,Old Data,Other,1,0",
    ].join("\n");
    expect(parseGlobalOpenMatchdayResultsCsv(csv, competition)).toEqual([]);
  });

  it("resumes the rotating queue by folder and season across both history seasons", () => {
    const competitions = [
      ...parseGlobalOpenMatchdayIndex(index, 2026),
      ...parseGlobalOpenMatchdayIndex(index, 2025),
    ];
    const next = rotateGlobalOpenMatchdayQueue(competitions, "ENG_1_premier-league|2026");
    expect(next[0]).toMatchObject({ folder:"GRC_CUP_greek-cup", season:2026 });
    const afterCurrentSeason = rotateGlobalOpenMatchdayQueue(competitions, "UEFA_1_champions-league|2026");
    expect(afterCurrentSeason[0]).toMatchObject({ folder:"ENG_2_championship", season:2025 });
  });

  it("rotates the queue after the last successfully checked folder", () => {
    const competitions = parseGlobalOpenMatchdayIndex(index);
    expect(rotateGlobalOpenMatchdayQueue(competitions, "ENG_1_premier-league").map((row) => row.folder))
      .toEqual(["GRC_CUP_greek-cup", "UEFA_1_champions-league", "ENG_2_championship", "ENG_1_premier-league"]);
  });
});

describe("Global OpenMatchday scheduled importer", () => {
  it("skips a fresh current-season priority file and continues to the previous season without owner result writes", async () => {
    const statements: Array<{ sql: string; bindings: unknown[] }> = [];
    let batchRows = 0;
    const db = {
      prepare(sql: string) {
        const statement = {
          sql,
          bindings: [] as unknown[],
          bind(...bindings: unknown[]) {
            statement.bindings = bindings;
            return statement;
          },
          async first() {
            if (sql.includes("SELECT last_id FROM moneyball_import_state")) return { last_id: null };
            if (sql.includes("SELECT status,last_synced_at") &&
                statement.bindings[0] === "GRC_CUP_greek-cup" &&
                Number(statement.bindings[1]) === 2026) {
              return {
                status:"complete",
                last_synced_at:"2026-12-23T09:30:00.000Z",
                next_attempt_at:null,
                updated_at:"2026-12-23T09:30:00.000Z",
                fixtures_count:12,
              };
            }
            if (sql.includes("SELECT status,last_synced_at")) return null;
            return null;
          },
          async run() {
            statements.push({ sql, bindings: statement.bindings });
            return { success: true };
          },
        };
        return statement;
      },
      async batch(batch: Array<{ sql: string; bindings: unknown[] }>) {
        batchRows += batch.length;
        return batch.map((item) => {
          statements.push({ sql: item.sql, bindings: item.bindings });
          return { success: true };
        });
      },
    } as unknown as D1DatabaseBinding;

    const fetchCalls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url.endsWith("/LEAGUE_INDEX.md")) return new Response(index, { status: 200 });
      const matchDate = url.includes("results_2526.csv") ? "2025-11-01" : "2026-11-01";
      return new Response(
        "date,home,away,ft_home,ft_away,source\n" + matchDate + ",Arsenal,Chelsea,2,1,espn\n",
        { status: 200 },
      );
    };

    const summary = await runD1GlobalOpenMatchdayArchiveBatch(
      { DB: db },
      new Date("2026-12-23T10:00:00.000Z"),
      fetcher,
      1,
      [{ country: "Greece", competition: "Greek Cup" }],
    );

    expect(summary).toMatchObject({
      ok: true,
      eligible_competitions: 8,
      files_checked: 1,
      files_imported: 1,
      fixtures_saved: 1,
      skipped: 1,
    });
    expect(fetchCalls).toHaveLength(2);
    expect(fetchCalls[1]).toContain("GRC_CUP_greek-cup/results_2526.csv");
    expect(batchRows).toBe(1);
    expect(statements.some((item) => item.sql.includes("INSERT INTO mb_global_openmatchday_fixtures"))).toBe(true);
    expect(statements.some((item) => item.sql.includes("match_results"))).toBe(false);
    expect(statements.some((item) => item.sql.includes("INSERT INTO moneyball_import_state"))).toBe(true);
  });
});
