import { describe, expect, it } from "vitest";
import {
  getOpenMatchdayGlobalManifest,
  parseOpenMatchdayGlobalFixtures,
  parseOpenMatchdayGlobalResults,
  runD1OpenMatchdayGlobalBatch,
} from "./d1-open-matchday-global";

const algeria = getOpenMatchdayGlobalManifest().find(league => league.folder === "ALG_1_ligue-1")!;
const iraq = getOpenMatchdayGlobalManifest().find(league => league.folder === "IRQ_1_stars-league")!;
const bolivia = getOpenMatchdayGlobalManifest().find(league => league.folder === "BOL_1_division-profesional")!;

describe("Open-Matchday GLOBAL private non-commercial import", () => {
  it("includes a broad non-European senior league set and excludes Egypt and Europe", () => {
    const manifest = getOpenMatchdayGlobalManifest();
    expect(manifest.length).toBeGreaterThanOrEqual(30);
    expect(manifest.some(league => league.folder === "ALG_1_ligue-1")).toBe(true);
    expect(manifest.some(league => league.folder === "IRQ_1_stars-league")).toBe(true);
    expect(manifest.some(league => league.folder === "USA_2_usl-championship")).toBe(true);
    expect(manifest.some(league => /egypt|england|europe|uefa/i.test(league.country + " " + league.folder))).toBe(false);
    expect(manifest.filter(league => league.hasNamedOdds).map(league => league.folder)).toEqual(
      expect.arrayContaining([
        "ALG_1_ligue-1", "CRC_1_primera-division", "IRQ_1_stars-league",
        "JOR_1_premier-league", "MAR_1_botola-pro",
        "TAN_1_ligi-kuu-bara", "UAE_1_uae-league",
      ]),
    );
  });

  it("prioritizes only leagues with populated named 1X2 feeds", () => {
    const manifest = getOpenMatchdayGlobalManifest();
    const oddsLeagues = manifest.filter(league => league.hasNamedOdds);
    const firstNoOddsIndex = manifest.findIndex(league => !league.hasNamedOdds);
    expect(oddsLeagues.map(league => league.folder)).toEqual([
      "ALG_1_ligue-1",
      "CRC_1_primera-division",
      "IRQ_1_stars-league",
      "JOR_1_premier-league",
      "MAR_1_botola-pro",
      "TAN_1_ligi-kuu-bara",
      "UAE_1_uae-league",
    ]);
    expect(firstNoOddsIndex).toBe(oddsLeagues.length);
    expect(manifest.slice(0, firstNoOddsIndex).every(league => league.hasNamedOdds)).toBe(true);
    expect(manifest.slice(firstNoOddsIndex).every(league => !league.hasNamedOdds)).toBe(true);
  });

  it("imports only historical results from approved upstream rows and rejects football-data.co.uk", () => {
    const csv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,source",
      "4,2026-09-10,20:00,ES Setif,USM Alger,2,1,H,1,0,soccerway",
      "4,2026-09-11,19:00,Oran,Saoura,1,1,D,0,1,fd.co.uk",
      "4,2026-09-12,18:00,Women FC,Senior FC,1,0,H,0,0,soccerway",
      "4,2026-09-13,18:00,Incomplete,Senior FC,,0,A,0,0,espn",
      "4,2026-12-30,18:00,Future FC,Other FC,1,0,H,1,0,soccerway",
    ].join("\n");
    const rows = parseOpenMatchdayGlobalResults(csv, algeria, new Date("2026-12-29T08:00:00.000Z"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      country: "Algeria",
      competition: "Ligue 1",
      season: 2026,
      season_label: "2026-2027",
      kickoff_at: "2026-09-10T19:00:00.000Z",
      upstream_source: "soccerway",
      home_team: "ES Setif",
      away_team: "USM Alger",
      fulltime_home: 2,
      fulltime_away: 1,
      halftime_home: 1,
      halftime_away: 0,
    });
  });

  it("maps current fixtures to canonical event IDs and retains only fresh named 1X2 bookmaker prices", () => {
    const fixtures = [
      "gw,date,time,home,away",
      "19,2026-12-30,17:00,Newroz,Erbil",
      "19,2026-12-30,20:00,Duhok,Al Kahraba",
      "19,2026-12-31,20:00,Future FC,Other FC",
    ].join("\n");
    const oddsFixtures = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "19,2026-12-30,17:00,Newroz,Erbil,IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,2026-12-30T16:00:00Z,3,2.3,3.1,3.0,,,," + "2026-12-29T06:41:38Z",
      "19,2026-12-30,20:00,Duhok,Al Kahraba,IRQ_20261230T1900_duhok_vs_al-kahraba,xx123,2026-12-30T19:00:00Z,3,2.1,3.2,3.3,,,,2026-12-29T06:41:38Z",
    ].join("\n");
    const odds = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
      "IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,BetVictor,2.3,3.1,3.0,2.3,3.1,3.0",
      "IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,Talksportbet,2.4,3.2,3.1,2.4,3.2,3.1",
      "IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,Consensus,2.35,3.15,3.05,2.35,3.15,3.05",
    ].join("\n");

    const rows = parseOpenMatchdayGlobalFixtures(
      fixtures, oddsFixtures, odds, iraq, new Date("2026-12-29T08:00:00.000Z"), 7,
    );
    expect(rows).toHaveLength(3);
    const newroz = rows.find(row => row.home_team === "Newroz")!;
    expect(newroz.external_id).toBe("IRQ_20261230T1600_newroz_vs_erbil");
    expect(newroz.kickoff_at).toBe("2026-12-30T16:00:00.000Z");
    const raw = JSON.parse(newroz.raw) as Record<string, unknown>;
    expect(raw["source_license"]).toBe("NON_COMMERCIAL_PERSONAL");
    expect(raw["odds_status"]).toBe("FRESH_NAMED_BOOKMAKER_1X2");
    expect(raw["odds_quotes"]).toEqual([
      expect.objectContaining({ bookmaker: "BetVictor", home: 2.3, draw: 3.1, away: 3 }),
      expect.objectContaining({ bookmaker: "Talksportbet", home: 2.4, draw: 3.2, away: 3.1 }),
    ]);
    const duhok = rows.find(row => row.home_team === "Duhok")!;
    expect(JSON.parse(duhok.raw).odds_quotes).toEqual([]);
    const unmatched = rows.find(row => row.home_team === "Future FC")!;
    expect(unmatched.external_id).toContain("OM_IRQ_1_stars-league");
  });

  it("rejects stale odds snapshots and never treats consensus as a bookmaker", () => {
    const fixtures = ["gw,date,time,home,away", "19,2026-12-30,17:00,Newroz,Erbil"].join("\n");
    const oddsFixtures = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "19,2026-12-30,17:00,Newroz,Erbil,IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,2026-12-30T16:00:00Z,1,2.3,3.1,3.0,,,,2026-12-28T06:41:38Z",
    ].join("\n");
    const odds = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
      "IRQ_20261230T1600_newroz_vs_erbil,l29ZenQq,Consensus,2.3,3.1,3.0,2.3,3.1,3.0",
    ].join("\n");
    const rows = parseOpenMatchdayGlobalFixtures(
      fixtures, oddsFixtures, odds, iraq, new Date("2026-12-29T08:00:00.000Z"), 7,
    );
    expect(rows).toHaveLength(1);
    const raw = JSON.parse(rows[0]!.raw) as Record<string, unknown>;
    expect(raw["odds_status"]).toBe("NO_FRESH_NAMED_BOOKMAKER_ODDS");
    expect(raw["odds_quotes"]).toEqual([]);
  });

  it("runs a bounded league import and records attribution, raw source URLs and fixture feed writes", async () => {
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
              async all<T>() { return { results: [] as T[], success: true }; },
              async run() { return { success: true, meta: { changes: 1 } }; },
            };
          },
        };
      },
      async batch(statements: unknown[]) {
        return statements.map(() => ({ success: true }));
      },
    };
    const resultsCsv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,source",
      "1,2026-09-10,20:00,ES Setif,USM Alger,2,1,H,1,0,soccerway",
    ].join("\n");
    const fixturesCsv = ["gw,date,time,home,away", "19,2026-12-30,17:00,ES Setif,USM Alger"].join("\n");
    const oddsFixturesCsv = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "19,2026-12-30,17:00,ES Setif,USM Alger,ALG_20261230T1600_es-setif_vs_usm-alger,algBook001,2026-12-30T16:00:00Z,1,2.3,3.1,3.0,,,,2026-12-29T06:41:38Z",
    ].join("\n");
    const oddsCsv = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
      "ALG_20261230T1600_es-setif_vs_usm-alger,algBook001,BetVictor,2.3,3.1,3.0,2.3,3.1,3.0",
    ].join("\n");
    const requested: string[] = [];
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/results_2627.csv")) return new Response(resultsCsv, { status: 200 });
      if (url.endsWith("/odds_fixtures_2627.csv")) return new Response(oddsFixturesCsv, { status: 200 });
      if (url.endsWith("/odds_1x2_2627.csv")) return new Response(oddsCsv, { status: 200 });
      if (url.endsWith("/fixtures_2627.csv")) return new Response(fixturesCsv, { status: 200 });
      return new Response("", { status: 404 });
    };
    const result = await runD1OpenMatchdayGlobalBatch(
      { DB: db } as never,
      new Date("2026-12-29T08:00:00.000Z"),
      fetcher,
      1,
    );
    expect(result.leagues_imported).toBe(1);
    expect(result.expected_leagues).toBeGreaterThanOrEqual(30);
    expect(result.results_saved).toBe(1);
    expect(result.fixtures_saved).toBe(1);
    expect(result.named_bookmakers_embedded).toBe(1);
    expect(requested).toHaveLength(4);
    expect(sqlCalls.some(sql => sql.includes("INSERT INTO mb_open_matchday_global_results"))).toBe(true);
    expect(sqlCalls.some(sql => sql.includes("INSERT INTO moneyball_global_fixture_feed"))).toBe(true);
    expect(boundCalls.some(values => values.includes("NON_COMMERCIAL_PERSONAL") &&
      values.includes("https://github.com/oladeeayo/open-matchday/blob/master/DISCLAIMER.md"))).toBe(true);
  });

  it("advances the durable queue cursor to the last league imported in a batch", async () => {
    const boundCalls: unknown[][] = [];
    const db = {
      prepare(_sql: string) {
        return {
          bind(...values: unknown[]) {
            boundCalls.push(values);
            return {
              async first<T>() { return null as T | null; },
              async all<T>() { return { results: [] as T[], success: true }; },
              async run() { return { success: true, meta: { changes: 1 } }; },
            };
          },
        };
      },
      async batch(statements: unknown[]) {
        return statements.map(() => ({ success: true }));
      },
    };
    const resultsCsv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,source",
      "4,2026-09-10,20:00,Club A,Club B,2,1,H,1,0,soccerway",
    ].join("\n");
    const fixturesCsv = [
      "gw,date,time,home,away",
      "19,2026-12-30,17:00,Club A,Club B",
    ].join("\n");
    const emptyOddsCsv = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
    ].join("\n");
    const fetcher: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith("/results_2627.csv")) return new Response(resultsCsv, { status: 200 });
      if (url.endsWith("/fixtures_2627.csv")) return new Response(fixturesCsv, { status: 200 });
      if (url.endsWith("/odds_fixtures_2627.csv")) {
        return new Response("gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc", { status: 200 });
      }
      if (url.endsWith("/odds_1x2_2627.csv")) return new Response(emptyOddsCsv, { status: 200 });
      return new Response("", { status: 404 });
    };

    const result = await runD1OpenMatchdayGlobalBatch(
      { DB: db } as never,
      new Date("2026-12-29T08:00:00.000Z"),
      fetcher,
      2,
    );
    expect(result.leagues_imported).toBe(2);
    const aggregateCursor = boundCalls.filter(values =>
      values[0] === "openmatchday_global_2026_27_v1",
    ).at(-1);
    expect(aggregateCursor?.[1]).toBe("CRC_1_primera-division");
  });

  it("keeps the first 2026 calendar-year league results rather than imposing a July season cutoff", () => {
    const csv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,source",
      "1,2026-04-03,00:30,Blooming,Guabirá,5,0,H,2,0,espn",
      "2,2026-04-03,20:00,Bolívar,Real Oruro,5,2,H,3,1,espn",
    ].join("\n");
    const rows = parseOpenMatchdayGlobalResults(csv, bolivia, new Date("2026-12-29T08:00:00.000Z"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      season: 2026,
      season_label: "2026",
      kickoff_at: "2026-04-02T23:30:00.000Z",
    });
  });

});
