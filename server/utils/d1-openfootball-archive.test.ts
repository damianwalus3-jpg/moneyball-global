import { describe, expect, it } from "vitest";
import {
  getOpenFootballArchiveManifest,
  isOpenFootballArchiveCronEnabled,
  parseOpenFootballMatches,
  parseOpenFootballTextMatches,
  rotateOpenFootballQueue,
  runD1OpenFootballArchiveBatch,
  type OpenFootballLeagueFile,
} from "./d1-openfootball-archive";

const file: OpenFootballLeagueFile = {
  path: "2025-26/be.1.json",
  country: "Belgium",
  league: "Belgian Pro League",
  season: 2025,
  current: false,
};

const makeFile = (path: string): OpenFootballLeagueFile => ({
  ...file,
  path,
});

describe("OpenFootball GLOBAL results manifest expansion", () => {
  it("includes the verified Ethiopia, Mauritania, Algeria and Zimbabwe seasons from 2024 onward", () => {
    const manifest = getOpenFootballArchiveManifest();
    const expected = [
      "africa/ethiopia/2024-25_et1.txt",
      "africa/ethiopia/2025-26_et1.txt",
      "africa/mauritania/2024-25_mr1.txt",
      "africa/mauritania/2025-26_mr1.txt",
      "africa/algeria/2025-26_dz1.txt",
      "africa/zimbabwe/2024_zw1.txt",
      "africa/zimbabwe/2026_zw1.txt",
    ];
    const byPath = new Map(manifest.map(row => [row.path, row]));
    for (const path of expected) {
      expect(byPath.has(path), path).toBe(true);
      expect(byPath.get(path)).toMatchObject({
        repository: "world",
        current: false,
      });
    }
    expect(byPath.get("africa/zimbabwe/2024_zw1.txt")?.calendarYear).toBe(true);
    expect(byPath.get("africa/zimbabwe/2026_zw1.txt")?.calendarYear).toBe(true);
    expect(manifest.some(row => /egypt/i.test(row.path + " " + row.country))).toBe(false);
    expect(manifest.every(row => row.season >= 2024)).toBe(true);
  });

  it("returns an isolated manifest copy rather than mutable shared configuration", () => {
    const first = getOpenFootballArchiveManifest();
    const second = getOpenFootballArchiveManifest();
    first[0]!.path = "mutated";
    expect(second[0]!.path).not.toBe("mutated");
  });
});

describe("OpenFootball public archive importer", () => {
  it("allows the scheduled importer in isolated Preview without a production opt-in", () => {
    expect(isOpenFootballArchiveCronEnabled({ APP_ENV: "preview" })).toBe(true);
  });

  it("keeps the production scheduled importer disabled unless explicitly enabled", () => {
    expect(isOpenFootballArchiveCronEnabled({ APP_ENV: "production" })).toBe(false);
    expect(isOpenFootballArchiveCronEnabled({})).toBe(false);
    expect(isOpenFootballArchiveCronEnabled(undefined)).toBe(false);
  });

  it("enables production scheduled imports only for the literal true flag", () => {
    expect(isOpenFootballArchiveCronEnabled({ APP_ENV: "production", OPENFOOTBALL_ARCHIVE_ENABLED: "true" })).toBe(true);
    expect(isOpenFootballArchiveCronEnabled({ APP_ENV: "production", OPENFOOTBALL_ARCHIVE_ENABLED: "1" })).toBe(false);
    expect(isOpenFootballArchiveCronEnabled({ APP_ENV: "production", OPENFOOTBALL_ARCHIVE_ENABLED: "TRUE" })).toBe(false);
  });
  it("requeues only empty-parser failures once after the parser version changes", async () => {
    const statements: string[] = [];
    let parserVersion: string | null = null;
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              async first<T>() {
                if (sql.includes("SELECT last_id FROM moneyball_import_state") &&
                    values[0] === "openfootball_global_archive_parser_version_v1") {
                  return { last_id: parserVersion } as T;
                }
                return null as T;
              },
              async run() {
                statements.push(sql);
                if (sql.includes("INSERT INTO moneyball_import_state") &&
                    values[0] === "openfootball_global_archive_parser_version_v1") {
                  parserVersion = String(values[1]);
                }
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
      async batch(prepared: unknown[]) {
        return prepared.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    };

    await runD1OpenFootballArchiveBatch(
      { DB: db } as never,
      new Date("2026-12-30T20:00:00.000Z"),
      fetch,
      0,
    );
    expect(statements.filter(sql =>
      sql.includes("UPDATE mb_european_archive_seasons") &&
      sql.includes("last_error_detail='INVALID_OR_EMPTY_SEASON_FILE'"),
    )).toHaveLength(1);
    expect(statements.some(sql =>
      sql.includes("archive_source='OpenFootball'") &&
      sql.includes("last_error_detail='INVALID_OR_EMPTY_SEASON_FILE'"),
    )).toBe(true);
    expect(parserVersion).toBe("score-before-teams-numeric-dates-and-real-indentation-v3");

    await runD1OpenFootballArchiveBatch(
      { DB: db } as never,
      new Date("2026-12-30T20:15:00.000Z"),
      fetch,
      0,
    );
    expect(statements.filter(sql =>
      sql.includes("UPDATE mb_european_archive_seasons") &&
      sql.includes("last_error_detail='INVALID_OR_EMPTY_SEASON_FILE'"),
    )).toHaveLength(1);
  });

  it("parses completed senior fixtures and preserves full-time and half-time scores", () => {
    const rows = parseOpenFootballMatches({
      name: "Belgium First Division A 2025/26",
      matches: [
        { round: "Matchday 1", date: "2025-07-25", time: "19:45", team1: "Royal Antwerp FC", team2: "Union Saint-Gilloise", score: { ht: [1, 0], ft: [1, 1] } },
        { round: "Matchday 1", date: "2025-07-26", team1: "Club Brugge", team2: "KV Mechelen", score: { ft: [2, 0] } },
      ],
    }, file);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      season: 2025,
      status_short: "FT",
      home_team: "Royal Antwerp FC",
      away_team: "Union Saint-Gilloise",
      home_score: 1,
      away_score: 1,
      fulltime_home: 1,
      fulltime_away: 1,
      halftime_home: 1,
      halftime_away: 0,
      source: "OpenFootball",
      kickoff_at: "2025-07-25T23:59:59.999Z",
    });
    expect(Date.parse(rows[0]!.kickoff_at)).toBeGreaterThan(Date.parse("2025-07-25T23:00:00.000Z"));
    expect(rows[0]?.fixture_id).toBeLessThan(0);
    expect(rows[0]?.league_id).toBeLessThan(0);
  });

  it("parses official Europe Football.TXT score-before-team rows with full-time and half-time scores", () => {
    const rows = parseOpenFootballTextMatches(
      [
        "= Czech Republic | First League 2026/27",
        "",
        "  Sat Jul 25 2026",
        "    FC Fastav Zlín  0-1 (0-0)  Baník Ostrava",
        "    Viktoria Plzeň  1-3 (0-1)  Slovan Liberec",
        "    Sparta Prague  2-1  Slavia Prague",
      ].join("\n"),
      {
        path: "czech-republic/2026-27_cz1.txt",
        repository: "europe",
        country: "Czech Republic",
        league: "Czech First League",
        season: 2026,
        current: true,
      },
    );

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      home_team: "FC Fastav Zlín",
      away_team: "Baník Ostrava",
      home_score: 0,
      away_score: 1,
      halftime_home: 0,
      halftime_away: 0,
      kickoff_at: "2026-07-25T23:59:59.999Z",
    });
    expect(rows[2]).toMatchObject({
      home_team: "Sparta Prague",
      away_team: "Slavia Prague",
      home_score: 2,
      away_score: 1,
      halftime_home: null,
      halftime_away: null,
    });
  });

  it("parses DD.MM. Football.TXT dates and advances the season year across December to January", () => {
    const rows = parseOpenFootballTextMatches(
      [
        "= Nigeria National League 2024/2025",
        "",
        "▪ NNL",
        "▪▪ Matchday 1",
        "  06.12.",
        "    15:00  Adamawa United FC        v Kada Warriors FC         1-2",
        "  08.12.",
        "    15:00  1472 FC                  v Igbajo FC                 1-0",
        "▪▪ Matchday 4",
        "  04.01.",
        "    15:00  Beyond Limits FC         v Dakkada FC                2-0",
        "  29.01.",
        "    10:00  Inter Lagos FC           v Crown FC                  0-0",
      ].join("\n"),
      {
        path: "africa/nigeria/2024-25_ng2.txt",
        repository: "world",
        country: "Nigeria",
        league: "Nigeria National League",
        season: 2024,
        current: false,
      },
    );

    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      home_team: "Adamawa United FC",
      away_team: "Kada Warriors FC",
      home_score: 1,
      away_score: 2,
      kickoff_at: "2024-12-06T23:59:59.999Z",
    });
    expect(rows[2]).toMatchObject({
      home_team: "Beyond Limits FC",
      away_team: "Dakkada FC",
      kickoff_at: "2025-01-04T23:59:59.999Z",
    });
  });

  it("accepts OpenFootball's top-level score pair used by several worldwide leagues", () => {
    const rows = parseOpenFootballMatches({
      name: "Brasileirao Serie A 2025",
      matches: [
        { date: "2025-03-29", team1: "São Paulo FC", team2: "SC Recife", score: [0, 0] },
        { date: "2025-03-30", team1: "Cruzeiro EC", team2: "Mirassol FC", score: { ft: [2, 1], ht: [1, 0] } },
        { date: "2025-03-31", team1: "Incomplete FC", team2: "Unknown FC", score: [1, null] },
      ],
    }, {
      path: "2025/br.1.json",
      country: "Brazil",
      league: "Brasileirao Serie A",
      season: 2025,
      current: false,
      calendarYear: true,
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ home_team: "São Paulo FC", away_team: "SC Recife", home_score: 0, away_score: 0 });
    expect(rows[1]).toMatchObject({ home_team: "Cruzeiro EC", away_team: "Mirassol FC", home_score: 2, away_score: 1 });
  });

  it("parses Football.TXT world archive dates, timed and untimed results and half-time scores", () => {
    const rows = parseOpenFootballTextMatches(
      [
        "= Major League Soccer 2025",
        "",
        "▪ Matchday 1",
        "  Sat Feb 22 2025",
        "    16:45  Los Angeles FC          v Minnesota United FC      1-0 (0-0)",
        "           Inter Miami CF          v New York City FC         2-2 (1-1)",
        "  Sun Feb 23",
        "    19:00  Los Angeles Galaxy       v San Diego FC             0-2 (0-0)",
        "    20:00  Postponed FC             v Unknown FC               [postponed]",
      ].join("\n"),
      {
        path: "north-america/major-league-soccer/2025_mls.txt",
        repository: "world",
        country: "United States",
        league: "Major League Soccer",
        season: 2025,
        current: false,
        calendarYear: true,
      },
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      home_team: "Los Angeles FC",
      away_team: "Minnesota United FC",
      home_score: 1,
      away_score: 0,
      halftime_home: 0,
      halftime_away: 0,
      kickoff_at: "2025-02-22T23:59:59.999Z",
    });
    expect(rows[1]).toMatchObject({
      home_team: "Inter Miami CF",
      away_team: "New York City FC",
      home_score: 2,
      away_score: 2,
      kickoff_at: "2025-02-22T23:59:59.999Z",
    });
    expect(rows[2]?.kickoff_at).toBe("2025-02-23T23:59:59.999Z");
  });

  it("does not turn scheduled matches or incomplete scores into finished results", () => {
    const rows = parseOpenFootballMatches({
      matches: [
        { date: "2025-07-25", team1: "A", team2: "B" },
        { date: "2025-07-26", team1: "C", team2: "D", score: { ft: [1, null] } },
      ],
    }, file);
    expect(rows).toEqual([]);
  });

  it("rejects malformed calendar dates, impossible scores and youth/women teams", () => {
    const rows = parseOpenFootballMatches({
      matches: [
        { date: "2025-02-31", team1: "Invalid Date FC", team2: "Valid FC", score: { ft: [1, 0] } },
        { date: "2025-07-26", team1: "Club U19", team2: "Senior FC", score: { ft: [1, 0] } },
        { date: "2025-07-27", team1: "Women FC", team2: "Senior FC", score: { ft: [1, 0] } },
        { date: "2025-07-28", team1: "Senior A", team2: "Senior B", score: { ft: [31, 0] } },
      ],
    }, file);
    expect(rows).toEqual([]);
  });

  it("keeps stable source IDs for the same fixture and separates other files", () => {
    const raw = {
      matches: [{
        date: "2025-07-25",
        team1: "Royal Antwerp FC",
        team2: "Union Saint-Gilloise",
        score: { ft: [1, 1] },
      }],
    };
    const first = parseOpenFootballMatches(raw, file)[0];
    const repeated = parseOpenFootballMatches(raw, file)[0];
    const otherLeague = parseOpenFootballMatches(raw, makeFile("2025-26/be.2.json"))[0];
    const sameLeagueOtherSeason = parseOpenFootballMatches(raw, makeFile("2024-25/be.1.json"))[0];
    expect(first?.fixture_id).toBe(repeated?.fixture_id);
    expect(first?.fixture_id).not.toBe(otherLeague?.fixture_id);
    expect(first?.league_id).not.toBe(otherLeague?.league_id);
    expect(first?.league_id).toBe(sameLeagueOtherSeason?.league_id);
  });

  it("rotates the persistent file queue without starving later seasons", () => {
    const files = [
      makeFile("2024-25/be.1.json"),
      makeFile("2024-25/de.1.json"),
      makeFile("2025-26/be.1.json"),
      makeFile("2025-26/de.1.json"),
    ];
    expect(rotateOpenFootballQueue(files, null).map((x) => x.path)).toEqual(files.map((x) => x.path));
    expect(rotateOpenFootballQueue(files, "2024-25/de.1.json").map((x) => x.path)).toEqual([
      "2025-26/be.1.json",
      "2025-26/de.1.json",
      "2024-25/be.1.json",
      "2024-25/de.1.json",
    ]);
    expect(rotateOpenFootballQueue([], null)).toEqual([]);
  });
  it("imports OpenFootball Europe Football.TXT through the Europe raw-source endpoint", async () => {
    const statements: string[] = [];
    const db = {
      prepare(sql: string) {
        statements.push(sql);
        return {
          bind(..._values: unknown[]) {
            return {
              async first<T>() {
                if (sql.includes("SELECT last_id FROM moneyball_import_state")) {
                  return { last_id: "2026-27/pt.1.json" } as T;
                }
                if (sql.includes("SELECT status,last_synced_at,next_attempt_at,updated_at")) return null as T;
                if (sql.includes("SELECT COUNT(*) AS count")) return { count: 0 } as T;
                return null as T;
              },
              async run() {
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
      async batch(prepared: unknown[]) {
        return prepared.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    };

    let requestedUrl = "";
    let requestedAccept = "";
    const fetcher: typeof fetch = async (input, init) => {
      requestedUrl = String(input);
      requestedAccept = new Headers(init?.headers).get("Accept") ?? "";
      return new Response([
        "= Albania Super League 2024/25",
        "",
        "  Sun Aug 18 2024",
        "    20:00  KF Teuta Durres         v KF Bylis Ballsh          2-1 (1-1)",
      ].join("\n"), {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    };

    const summary = await runD1OpenFootballArchiveBatch(
      { DB: db } as never,
      new Date("2026-12-18T12:00:00.000Z"),
      fetcher,
      1,
    );

    expect(summary).toMatchObject({
      ok: true,
      files_checked: 1,
      files_imported: 1,
      fixtures_saved: 1,
      errors: [],
    });
    expect(requestedUrl).toContain("/europe/master/albania/2024-25_al1.txt");
    expect(requestedAccept).toBe("text/plain");
    expect(statements.some((sql) =>
      sql.includes("INSERT INTO mb_european_archive_fixtures") && sql.includes("'OpenFootball'")
    )).toBe(true);
  });

  it("runs a complete batch without writing archive_source to the shared catalog table", async () => {
    const statements: string[] = [];
    let batchCalls = 0;
    const db = {
      prepare(sql: string) {
        statements.push(sql);
        if (sql.includes("INSERT INTO mb_european_archive_catalog") && sql.includes("archive_source")) {
          throw new Error("no such column: archive_source");
        }
        return {
          bind(..._values: unknown[]) {
            return {
              async first<T>() {
                if (sql.includes("SELECT last_id FROM moneyball_import_state")) return null as T;
                if (sql.includes("SELECT status,last_synced_at,next_attempt_at,updated_at")) return null as T;
                if (sql.includes("SELECT COUNT(*) AS count")) return { count: 0 } as T;
                return null as T;
              },
              async run() {
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
      async batch(prepared: unknown[]) {
        batchCalls += 1;
        return prepared.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    };

    let requestedUrl = "";
    const fetcher: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return new Response([
        "= Liga MX 2024/25",
        "",
        "  Fri Jul 5 2024",
        "    16:45  Puebla FC               v Santos Laguna            1-0 (0-0)",
      ].join("\n"), {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    };

    const summary = await runD1OpenFootballArchiveBatch(
      { DB: db } as never,
      new Date("2026-12-18T12:00:00.000Z"),
      fetcher,
      1,
    );

    expect(summary).toMatchObject({
      ok: true,
      files_checked: 1,
      files_imported: 1,
      fixtures_saved: 1,
      errors: [],
    });
    expect(requestedUrl).toContain("/world/master/north-america/mexico/2024-25_mx1.txt");
    expect(batchCalls).toBe(1);
    expect(statements.some((sql) =>
      sql.includes("INSERT INTO mb_european_archive_catalog") && sql.includes("archive_source")
    )).toBe(false);
    expect(statements.some((sql) =>
      sql.includes("INSERT INTO mb_european_archive_seasons") && sql.includes("archive_source")
    )).toBe(true);
    expect(statements.some((sql) =>
      sql.includes("INSERT INTO mb_european_archive_fixtures") && sql.includes("'OpenFootball'")
    )).toBe(true);
  });


  it("parses real 2026 European files with unindented date headers and two-space timed rows", () => {
    const samples: Array<{
      file: OpenFootballLeagueFile;
      date: string;
      row: string;
      expected: {
        home_team: string;
        away_team: string;
        home_score: number;
        away_score: number;
        halftime_home: number;
        halftime_away: number;
      };
    }> = [
      {
        file: { path: "czech-republic/2026-27_cz1.txt", repository: "europe", country: "Czech Republic", league: "Czech First League", season: 2026, current: true },
        date: "Sat Jul 25 2026",
        row: "  17:00   FK Teplice  3-1 (1-0)  Bohemians 1905",
        expected: { home_team: "FK Teplice", away_team: "Bohemians 1905", home_score: 3, away_score: 1, halftime_home: 1, halftime_away: 0 },
      },
      {
        file: { path: "greece/2026-27_gr1.txt", repository: "europe", country: "Greece", league: "Super League Greece", season: 2026, current: true },
        date: "Sat Aug 22 2026",
        row: "  20:00   Kalamata  2-3 (1-1)  Aris Thessaloniki",
        expected: { home_team: "Kalamata", away_team: "Aris Thessaloniki", home_score: 2, away_score: 3, halftime_home: 1, halftime_away: 1 },
      },
      {
        file: { path: "scotland/2026-27_sco1.txt", repository: "europe", country: "Scotland", league: "Scottish Premiership", season: 2026, current: true },
        date: "Fri Jul 31 2026",
        row: "  20:00   Dundee United  1-1 (1-0)  Rangers",
        expected: { home_team: "Dundee United", away_team: "Rangers", home_score: 1, away_score: 1, halftime_home: 1, halftime_away: 0 },
      },
      {
        file: { path: "switzerland/2026-27_ch1.txt", repository: "europe", country: "Switzerland", league: "Swiss Super League", season: 2026, current: true },
        date: "Sat Jul 25 2026",
        row: "  18:00   Servette FC  0-1 (0-0)  FC Basel",
        expected: { home_team: "Servette FC", away_team: "FC Basel", home_score: 0, away_score: 1, halftime_home: 0, halftime_away: 0 },
      },
      {
        file: { path: "turkey/2026-27_tr1.txt", repository: "europe", country: "Turkey", league: "Super Lig", season: 2026, current: true },
        date: "Fri Aug 14 2026",
        row: "  21:30   Galatasaray  2-2 (0-0)  Çorum",
        expected: { home_team: "Galatasaray", away_team: "Çorum", home_score: 2, away_score: 2, halftime_home: 0, halftime_away: 0 },
      },
    ];

    for (const sample of samples) {
      const rows = parseOpenFootballTextMatches(
        ["= " + sample.file.country + " | " + sample.file.league + " 2026/27", "", sample.date, sample.row].join("\n"),
        sample.file,
      );
      expect(rows, sample.file.path).toHaveLength(1);
      expect(rows[0]).toMatchObject(sample.expected);
      const dateParts = sample.date.match(/^[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d{1,2}) (\d{4})$/);
      expect(dateParts).not.toBeNull();
      const month = dateParts?.[1] === "Jul" ? "07" : "08";
      const day = String(Number(dateParts?.[2])).padStart(2, "0");
      expect(rows[0]?.kickoff_at).toBe("2026-" + month + "-" + day + "T23:59:59.999Z");
    }
  });

});