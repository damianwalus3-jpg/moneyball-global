import { describe, expect, it } from "vitest";
import {
  getOpenMatchdayGlobalManifest,
  parseOpenMatchdayFixturesCsv,
  parseOpenMatchdayKickoff,
  parseOpenMatchdayReferenceOddsCsv,
  parseOpenMatchdayResultsCsv,
} from "./d1-global-open-matchday";

const algeria = getOpenMatchdayGlobalManifest().find(league => league.key === "algeria1")!;

describe("Open-Matchday GLOBAL public source", () => {
  it("uses a reviewed non-European senior competition manifest and keeps EUROPA/Egypt out", () => {
    const manifest = getOpenMatchdayGlobalManifest();
    expect(manifest.length).toBeGreaterThanOrEqual(28);
    expect(manifest.some(league => league.key === "algeria1")).toBe(true);
    expect(manifest.some(league => league.key === "iraq1")).toBe(true);
    expect(manifest.some(league => league.key === "morocco1")).toBe(true);
    expect(manifest.some(league => league.country === "Egypt")).toBe(false);
    expect(manifest.some(league => league.country === "Belgium" || league.country === "England")).toBe(false);
    expect(new Set(manifest.map(league => league.key)).size).toBe(manifest.length);
  });

  it("converts the upstream fixed CET-1 date/time contract to UTC and accepts explicit UTC kickoffs", () => {
    expect(parseOpenMatchdayKickoff("2026-12-30", "17:00")).toBe("2026-12-30T16:00:00.000Z");
    expect(parseOpenMatchdayKickoff("2026-12-30", "17:00", "2026-12-30T16:00:00Z"))
      .toBe("2026-12-30T16:00:00.000Z");
    expect(parseOpenMatchdayKickoff("2026-12-30", "bad")).toBeNull();
    expect(parseOpenMatchdayKickoff("2026-12-30", "17:00", "2026-12-30T16:00:00"))
      .toBeNull();
  });

  it("imports only completed, valid 2026+ senior GLOBAL results", () => {
    const csv = [
      "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,ht_result,source",
      "10,2026-12-20,20:00,MC Alger,Saoura,2,1,H,1,0,H,soccerway",
      "10,2026-12-20,18:00,MC Alger,Saoura,,,,,,,soccerway",
      "10,2026-12-20,16:00,MC Alger Women,Saoura Women,2,1,H,1,0,H,soccerway",
      "10,2026-12-20,15:00,MC Alger,MC Alger,1,0,H,1,0,H,soccerway",
    ].join("\n");
    const rows = parseOpenMatchdayResultsCsv(csv, algeria);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_key: "algeria1",
      country: "Algeria",
      season: 2026,
      season_label: "2026-27",
      kickoff_at: "2026-12-20T19:00:00.000Z",
      home_team: "MC Alger",
      away_team: "Saoura",
      fulltime_home: 2,
      fulltime_away: 1,
      halftime_home: 1,
      halftime_away: 0,
    });
  });

  it("adds only upcoming fixtures in the next seven days to the shared GLOBAL feed", () => {
    const fixtures = [
      "gw,date,time,home,away",
      "11,2026-12-28,20:00,Old Match,Old Away",
      "12,2026-12-30,17:00,CR Belouizdad,Constantine",
      "12,2027-01-20,17:00,Far Match,Far Away",
    ].join("\n");
    const oddsFixtures = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "12,2026-12-30,17:00,CR Belouizdad,Constantine,ALG_20261230T1600_cr-belouizdad_vs_constantine,EV123,2026-12-30T16:00:00Z,9,1.5,3.6,7.75,2.1,2.2,bet365,2026-12-29T06:41:38Z",
    ].join("\n");
    const rows = parseOpenMatchdayFixturesCsv(
      fixtures, algeria, new Date("2026-12-29T08:30:00.000Z"), oddsFixtures,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      scan_date: "2026-12-30",
      external_id: "OMD:algeria1:ALG_20261230T1600_cr-belouizdad_vs_constantine",
      source: "Open-Matchday",
      country: "Algeria",
      gender: "men",
      home_team: "CR Belouizdad",
      away_team: "Constantine",
      kickoff_at: "2026-12-30T16:00:00.000Z",
      status: "scheduled",
    });
    expect(rows[0]?.raw).toContain("FEED_ROW_UPDATE_NOT_PRICE_CAPTURE");
    expect(rows[0]?.raw).toContain("DISCLAIMER.md");
  });

  it("keeps named bookmaker 1X2 prices in a separate reference dataset without inventing capture timestamps", () => {
    const oddsFixtures = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "12,2026-12-30,17:00,CR Belouizdad,Constantine,ALG_20261230T1600_cr-belouizdad_vs_constantine,EV123,2026-12-30T16:00:00Z,9,1.5,3.6,7.75,2.1,2.2,bet365,2026-12-29T06:41:38Z",
    ].join("\n");
    const odds = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
      "ALG_20261230T1600_cr-belouizdad_vs_constantine,EV123,bet365,1.5,3.6,7.75,1.44,3.5,7.0",
    ].join("\n");
    const rows = parseOpenMatchdayReferenceOddsCsv(odds, oddsFixtures, algeria);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => row.selection)).toEqual(["1", "X", "2"]);
    expect(rows.map(row => row.odds)).toEqual([1.5, 3.6, 7.75]);
    expect(rows.every(row => row.bookmaker === "bet365")).toBe(true);
    expect(rows.every(row => row.source_update_utc === "2026-12-29T06:41:38Z")).toBe(true);
    expect(rows.every(row => !("captured_at" in row))).toBe(true);
  });

  it("rejects reference rows with anonymous bookmakers or invalid odds", () => {
    const oddsFixtures = [
      "gw,date,time,home,away,match_id,event_id,kickoff_utc,n_books,home_odds,draw_odds,away_odds,btts_yes,over25,over25_book,update_utc",
      "12,2026-12-30,17:00,CR Belouizdad,Constantine,M1,EV123,2026-12-30T16:00:00Z,9,1.5,3.6,7.75,2.1,2.2,bet365,2026-12-29T06:41:38Z",
    ].join("\n");
    const odds = [
      "match_id,event_id,bookmaker,home,draw,away,home_open,draw_open,away_open",
      "M1,EV123,unknown,1.5,3.6,7.75,1.5,3.6,7.75",
      "M1,EV123,bet365,1.0,0,2.2,1,1,2.2",
    ].join("\n");
    expect(parseOpenMatchdayReferenceOddsCsv(odds, oddsFixtures, algeria)).toEqual([]);
  });
});
