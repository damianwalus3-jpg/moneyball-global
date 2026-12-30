import { describe, expect, it } from "vitest";
import {
  EUROPEAN_PUBLIC_RESULTS_LEAGUES,
  getEuropeanPublicResultsManifest,
  parseEuropeanPublicResultsCsv,
  runD1EuropeanPublicResultsDatasetBatch,
} from "./d1-european-public-results-dataset";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";

const austria = EUROPEAN_PUBLIC_RESULTS_LEAGUES.find(league => league.key === "austria2")!;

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

  it("maps Serbia's upstream serbia1 key and imports post-2024 completed results", () => {
    const serbia = EUROPEAN_PUBLIC_RESULTS_LEAGUES.find(league => league.key === "serbia")!;
    expect(serbia.source_league_key).toBe("serbia1");
    const csv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "serbia1,Serbia,Serbia,2024-2025,2024-08-03T18:45:00Z,Crvena Zvezda,Partizan,0:0,1,0",
      "serbia1,Serbia,Serbia,2023-2024,2023-08-03T18:45:00Z,Old Season FC,Other FC,0:0,1,0",
    ].join("\n");
    const rows = parseEuropeanPublicResultsCsv(csv, serbia, new Date("2026-12-30T12:00:00.000Z"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_key: "serbia",
      country: "Serbia",
      competition: "Serbia",
      home_team: "Crvena Zvezda",
      away_team: "Partizan",
      fulltime_home: 1,
      fulltime_away: 0,
    });
  });

  it("retries a prior no-eligible-rows error immediately after a source-key correction", async () => {
    const now = new Date("2026-12-30T12:00:00.000Z");
    const sqlCalls: string[] = [];
    const requested: string[] = [];
    const serbiaCsv = [
      "league,league_name,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals",
      "serbia1,Serbia,Serbia,2024-2025,2024-08-03T18:45:00Z,Crvena Zvezda,Partizan,0:0,1,0",
    ].join("\n");
    const db = {
      prepare(sql: string) {
        sqlCalls.push(sql);
        return {
          bind(...values: unknown[]) {
            return {
              async first<T>() {
                return values[0] === "football_results_dataset_cc_by_4_europe_v1"
                  ? ({ last_id: "scot-premier" } as T)
                  : null as T | null;
              },
              async all<T>() {
                return {
                  success: true,
                  results: [{
                    dataset: "football_results_dataset_cc_by_4_europe_v1:serbia",
                    last_id: "EUROPEAN_PUBLIC_RESULTS_NO_ELIGIBLE_ROWS",
                    status: "error",
                    imported_rows: 0,
                    updated_at: now.toISOString(),
                  }] as T[],
                };
              },
              async run() { return { success: true, meta: { changes: 1 } }; },
            };
          },
        };
      },
      async batch(statements: unknown[]) { return statements.map(() => ({ success: true })); },
    };
    const fetcher: typeof fetch = async input => {
      requested.push(String(input));
      return new Response(serbiaCsv, { status: 200, headers: { "content-type": "text/csv" } });
    };
    const result = await runD1EuropeanPublicResultsDatasetBatch(
      { DB: db } as never,
      now,
      fetcher,
      1,
    );
    expect(result).toMatchObject({
      ok: true,
      files_imported: 1,
      results_saved: 1,
      source_license: "CC BY 4.0",
    });
    expect(requested).toEqual([
      "https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/leagues/serbia.csv",
    ]);
  });

  it("rejects a non-European country even when a caller fabricates a manifest entry", () => {
    expect(() => parseEuropeanPublicResultsCsv(
      "league,country,season,kickoff_utc,home_team,away_team,ht_result,home_goals,away_goals\n" +
      "test,Turkey,2025-2026,2026-01-01T12:00:00Z,A,B,0:0,1,0",
      { key: "test", file: "x.csv", country: "Turkey", competition: "Super Lig" },
      new Date("2026-12-30T12:00:00.000Z"),
    )).toThrow("EUROPEAN_PUBLIC_RESULTS_COUNTRY_OUT_OF_SCOPE");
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
