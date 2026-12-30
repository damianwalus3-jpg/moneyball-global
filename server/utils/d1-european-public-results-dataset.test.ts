import { describe, expect, it } from "vitest";
import {
  EUROPEAN_PUBLIC_RESULTS_LEAGUES,
  getEuropeanPublicResultsManifest,
  parseEuropeanPublicResultsCsv,
  runD1EuropeanPublicResultsDatasetBatch,
} from "./d1-european-public-results-dataset";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";

const austria = EUROPEAN_PUBLIC_RESULTS_LEAGUES.find(league => league.key === "austria2")!;
const serbia = EUROPEAN_PUBLIC_RESULTS_LEAGUES.find(league => league.key === "serbia")!;

describe("EUROPA CC BY 4.0 public historical results", () => {
  it("uses a unique geographic-Europe senior league allow-list only", () => {
    const manifest = getEuropeanPublicResultsManifest();
    expect(manifest).toHaveLength(68);
    expect(new Set(manifest.map(league => league.key)).size).toBe(manifest.length);
    expect(manifest.every(league => isGeographicEuropeCountry(league.country))).toBe(true);
    expect(manifest.some(league => /women|femen|female|ladies|youth|u\d{2}/i.test(
      league.competition + " " + league.file,
    ))).toBe(false);
    expect(manifest.some(league => league.country === "Belgium" && league.file === "leagues/belgium-jupiler-pro-league.csv")).toBe(true);
    expect(manifest.find(league => league.key === "serbia")).toMatchObject({ source_league_key: "serbia1" });
    expect(manifest.some(league => ["Turkey", "Cyprus", "Azerbaijan", "Israel"].includes(league.country))).toBe(false);
  });

  it("keeps only completed, valid, Europe-allow-listed results from 2024 onward and before now", () => {
    const csv = [
      "league,league_name,country,season,match_date,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "austria2,2. Liga,Austria,2023-2024,2023-08-03,2023-08-03T18:45:00Z,Old Season FC,Other FC,0:0,1,0",
      "austria2,2. Liga,Austria,2024-2025,2024-08-03,2024-08-03T18:45:00Z,St. Polten,Admira Wacker,0:0,1,0",
      "austria2,2. Liga,Austria,2025-2026,2025-08-03,2025-08-03T18:45:00Z,St. Polten,Admira Wacker,0:0,2,1",
      "austria2,2. Liga,Austria,2025-2026,2026-02-01,2026-02-01T18:45:00Z,Union SG,Anderlecht,1:0,2,0",
      "austria2,2. Liga,Austria,2025-2026,2027-02-01,2027-02-01T18:45:00Z,Future FC,Other FC,0:0,1,0",
      "eng1,Premier League,England,2025-2026,2026-02-01,2026-02-01T18:45:00Z,Wrong League FC,Other FC,0:0,1,0",
      "belgium1,Jupiler Pro League,Netherlands,2025-2026,2026-02-01,2026-02-01T18:45:00Z,Wrong Country FC,Other FC,0:0,1,0",
      "austria2,2. Liga,Austria,2025-2026,2026-02-01,2026-02-01T18:45:00Z,Women FC,Senior FC,0:0,1,0",
      "austria2,2. Liga,Austria,2025-2026,2026-02-01,2026-02-01T18:45:00Z,Missing Score FC,Other FC,0:0,,0",
    ].join("\n");
    const rows = parseEuropeanPublicResultsCsv(csv, austria, new Date("2026-12-30T12:00:00.000Z"));
    expect(rows).toHaveLength(3);
    expect(rows.map(row => row.kickoff_at)).toEqual([
      "2024-08-03T18:45:00.000Z",
      "2025-08-03T18:45:00.000Z",
      "2026-02-01T18:45:00.000Z",
    ]);
    expect(rows.every(row => row.country === "Austria")).toBe(true);
    expect(rows.every(row => row.fulltime_home != null && row.fulltime_away != null)).toBe(true);
  });

  it("rejects a non-European country even when a caller fabricates a manifest entry", () => {
    expect(() => parseEuropeanPublicResultsCsv(
      "league,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals\n" +
      "test,Turkey,2025-2026,2026-01-01T12:00:00Z,A,B,0:0,1,0",
      { key: "test", file: "x.csv", country: "Turkey", competition: "Super Lig" },
      new Date("2026-12-30T12:00:00.000Z"),
    )).toThrow("EUROPEAN_PUBLIC_RESULTS_COUNTRY_OUT_OF_SCOPE");
  });

  it("maps Serbia public-results rows from the upstream serbia1 key", () => {
    const csv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "serbia1,Serbia,Serbia,2025-2026,2025-08-03T18:45:00Z,Red Star,Partizan,0:0,1,0",
    ].join("\n");
    const rows = parseEuropeanPublicResultsCsv(
      csv,
      serbia,
      new Date("2026-12-30T12:00:00.000Z"),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_key: "serbia",
      country: "Serbia",
      home_team: "Red Star",
      away_team: "Partizan",
      fulltime_home: 1,
      fulltime_away: 0,
    });
  });

  it("imports one bounded European CSV and stores source URL/licence with the rows", async () => {
    const sqlCalls: string[] = [];
    const boundCalls: unknown[][] = [];
    const db = {
      prepare(sql: string) {
        sqlCalls.push(sql);
        return {
          bind(...values: unknown[]) {
            boundCalls.push(values);
            return {
              async first<T>() { return null as T | null; },
              async all<T>() { return { success: true, results: [] as T[] }; },
              async run() { return { success: true, meta: { changes: 1 } }; },
            };
          },
        };
      },
      async batch(statements: unknown[]) { return statements.map(() => ({ success: true })); },
    };
    const csv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "austria2,2. Liga,Austria,2025-2026,2025-08-03T18:45:00Z,St. Polten,Admira Wacker,0:0,2,1",
    ].join("\n");
    const requested: string[] = [];
    const fetcher: typeof fetch = async input => {
      requested.push(String(input));
      return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } });
    };
    const result = await runD1EuropeanPublicResultsDatasetBatch(
      { DB: db } as never,
      new Date("2026-12-30T12:00:00.000Z"),
      fetcher,
      1,
    );
    expect(result).toMatchObject({
      ok: true,
      files_imported: 1,
      results_saved: 1,
      source_license: "CC BY 4.0",
      history_start_at: "2024-01-01T00:00:00.000Z",
    });
    expect(requested).toEqual([
      "https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/leagues/austria-2-liga.csv",
    ]);
    // The first manifest file is the Austrian 2. Liga export.
    expect(sqlCalls.some(sql => sql.includes("INSERT INTO mb_european_public_results"))).toBe(true);
    expect(boundCalls.some(values =>
      values.includes("Football Results Dataset by ddevetak") &&
      values.includes("CC BY 4.0") &&
      values.some(value => String(value).includes("https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/")),
    )).toBe(true);
  });
});
