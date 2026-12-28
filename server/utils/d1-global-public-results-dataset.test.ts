import { describe, expect, it } from "vitest";
import {
  getGlobalResultsDatasetManifest,
  parseGlobalPublicResultsCsv,
  parseGlobalResultsCsvRecords,
  runD1GlobalPublicResultsDatasetBatch,
} from "./d1-global-public-results-dataset";

const india = getGlobalResultsDatasetManifest()[0]!;

describe("GLOBAL CC BY 4.0 public results dataset", () => {
  it("parses RFC 4180 quoting, escaped quotes and embedded commas", () => {
    expect(parseGlobalResultsCsvRecords('a,b,c\r\n1,"Club, FC","He said ""go"""\r\n2,"line one\nline two",x\r\n')).toEqual([
      ["a", "b", "c"],
      ["1", "Club, FC", 'He said "go"'],
      ["2", "line one\nline two", "x"],
    ]);
  });

  it("imports only exact allow-listed GLOBAL men's leagues and seasons from 2024 onward", () => {
    const csv = [
      "league,league_name,country,season,match_date,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "india1,ISL,India,2023-2024,2023-09-21,2023-09-21T14:30:00Z,Old Season FC,Bengaluru FC,0:0,2,1",
      "india1,ISL,India,2024-2025,2024-09-13,2024-09-13T14:30:00Z,Kerala Blasters,Bengaluru FC,0:0,2,1",
      "india1,ISL,India,2025-2026,2026-05-21,2026-05-21T11:30:00Z,Mohun Bagan,SC Delhi,0:0,2,1",
      "egypt,Premier League,Egypt,2025-2026,2026-05-21,2026-05-21T11:30:00Z,Al Ahly,Zamalek,0:0,2,1",
      "india1,ISL,India,2025-2026,2026-05-21,2026-05-21T11:30:00Z,Women FC,Senior FC,0:0,2,1",
      "india1,ISL,India,2025-2026,2026-05-21,2026-05-21T11:30:00Z,Incomplete FC,Other FC,0:0,,1",
    ].join("\n");
    const rows = parseGlobalPublicResultsCsv(csv, india);
    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.season)).toEqual([2024, 2025]);
    expect(rows[0]).toMatchObject({
      country: "India",
      competition: "Indian Super League",
      season_label: "2024-2025",
      kickoff_at: "2024-09-13T14:30:00.000Z",
      home_team: "Kerala Blasters",
      away_team: "Bengaluru FC",
      fulltime_home: 2,
      fulltime_away: 1,
      halftime_home: 0,
      halftime_away: 0,
    });
  });

  it("keeps Egypt and unsupported competitions out of the manifest", () => {
    const manifest = getGlobalResultsDatasetManifest();
    expect(manifest.map(row => row.key)).toEqual([
      "india1", "kuwait", "korea1", "korea2", "thai1",
      "brazil1-2024", "brazil2-2024", "china-2024", "japan1-2024",
      "japan2-2024-2025", "saudi1-2025-26", "saudi2-2024-26", "morocco-2025-26",
    ]);
    expect(manifest.some(row => /egypt/i.test(row.country + row.file + row.competition))).toBe(false);
    expect(manifest.every(row => row.country !== "Europe" && row.country !== "World")).toBe(true);
    expect(manifest.every(row => row.country.toLowerCase() !== "egypt")).toBe(true);
    expect(manifest.find(row => row.key === "brazil1-2024")).toMatchObject({
      source_league_key: "brazil1",
      season_labels: ["2024"],
    });
    expect(manifest.find(row => row.key === "saudi1-2025-26")).toMatchObject({
      source_league_key: "saudi1",
      season_labels: ["2025-2026"],
    });
  });

  it("uses only the explicitly missing seasons so existing archive coverage is not duplicated", () => {
    const brazil = getGlobalResultsDatasetManifest().find(row => row.key === "brazil1-2024")!;
    const brazilCsv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "brazil1,Serie A Betano,Brazil,2024,2024-04-13T21:00:00Z,Palmeiras,Flamengo,0:0,1,0",
      "brazil1,Serie A Betano,Brazil,2025,2025-03-29T21:00:00Z,Palmeiras,Flamengo,0:0,1,0",
    ].join("\\n");
    expect(parseGlobalPublicResultsCsv(brazilCsv, brazil).map(row => row.season_label)).toEqual(["2024"]);

    const saudi = getGlobalResultsDatasetManifest().find(row => row.key === "saudi1-2025-26")!;
    const saudiCsv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "saudi1,Saudi Professional League,Saudi Arabia,2024-2025,2024-08-22T18:00:00Z,Al Ahli SC,Al Hazem,1:0,2,0",
      "saudi1,Saudi Professional League,Saudi Arabia,2025-2026,2025-08-22T18:00:00Z,Al Ahli SC,Al Hazem,1:0,2,0",
    ].join("\\n");
    expect(parseGlobalPublicResultsCsv(saudiCsv, saudi).map(row => row.season_label)).toEqual(["2025-2026"]);
  });

  it("imports one CSV per bounded batch and stores CC BY 4.0 provenance", async () => {
    const sqlCalls: string[] = [];
    const boundCalls: unknown[][] = [];
    const db = {
      prepare(sql: string) {
        sqlCalls.push(sql);
        return {
          bind(...values: unknown[]) {
            boundCalls.push(values);
            return {
              async first<T>() {
                return null as T | null;
              },
              async run() {
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
      async batch(statements: unknown[]) {
        return statements.map(() => ({ success: true }));
      },
    };
    const csv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "india1,ISL,India,2024-2025,2024-09-13T14:30:00Z,Kerala Blasters,Bengaluru FC,0:0,2,1",
    ].join("\n");
    const requested: string[] = [];
    const fetcher: typeof fetch = async input => {
      requested.push(String(input));
      return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } });
    };
    const result = await runD1GlobalPublicResultsDatasetBatch(
      { DB: db } as never,
      new Date("2026-12-28T08:00:00.000Z"),
      fetcher,
      1,
    );
    expect(result).toMatchObject({
      ok: true,
      files_imported: 1,
      results_saved: 1,
      expected_files: 13,
      source_license: "CC BY 4.0",
    });
    expect(requested).toEqual([
      "https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/leagues/india-isl.csv",
    ]);
    expect(sqlCalls.some(sql => sql.includes("INSERT INTO mb_global_public_results"))).toBe(true);
    expect(sqlCalls.some(sql => sql.includes("UPDATE mb_global_public_results SET source_modifications"))).toBe(true);
    expect(boundCalls.some(values => values.includes("Football Results Dataset by ddevetak") && values.includes("CC BY 4.0") &&
      values.includes("https://creativecommons.org/licenses/by/4.0/") &&
      values.some(value => String(value).includes("Filtered to thirteen allow-listed senior mens GLOBAL competitions")))).toBe(true);
  });
});
