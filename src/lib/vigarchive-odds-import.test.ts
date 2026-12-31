import { describe, expect, it } from "vitest";
import {
  parseVigarchiveMatchesCsv,
  prepareVigarchiveG3Import,
  selectLatestVigarchivePreKickoffQuotes,
} from "./vigarchive-odds-import";

const matchesHeader = [
  "match_id", "competition_id", "competition", "country", "season", "round",
  "kickoff_utc", "home_team", "away_team",
].join(",");

const oddsHeader = [
  "match_id", "bookmaker", "sequence", "quote_time_utc",
  "home_odds", "draw_odds", "away_odds",
].join(",");

const matchRow = (
  id: string,
  country: string,
  competition: string,
  kickoff: string,
  home: string,
  away: string,
  season = "2026",
) => [
  id, "900", competition, country, season, "Round 1", kickoff, home, away,
].join(",");

const oddsRow = (
  id: string,
  book: string,
  sequence: number,
  timestamp: string,
  home: string,
  draw: string,
  away: string,
) => [id, book, sequence, timestamp, home, draw, away].join(",");

describe("Vigarchive Africa CSV preparation", () => {
  it("parses the public sample match metadata and joins the match id to UTC kickoff", () => {
    const csv = [
      "match_id,competition_id,competition,country,season,round,kickoff_utc,home_team,away_team",
      "1746766,912,Egyptian Premier League,Egypt,2025-2026,Round 1,2025-08-08T15:00:00Z,Wadi Degla SC,Pyramids FC",
    ].join("\n");
    const matches = parseVigarchiveMatchesCsv(csv);
    expect(matches.get("1746766")).toMatchObject({
      match_id: "1746766",
      competition: "Egyptian Premier League",
      country: "Egypt",
      kickoff_utc: "2025-08-08T15:00:00.000Z",
      home_team: "Wadi Degla SC",
      away_team: "Pyramids FC",
    });
  });

  it("selects the actual public Pinnacle last pre-kickoff row and never the post-kickoff update", () => {
    const matches = parseVigarchiveMatchesCsv([
      matchesHeader,
      "1746766,912,Egyptian Premier League,Egypt,2025-2026,Round 1,2025-08-08T15:00:00Z,Wadi Degla SC,Pyramids FC",
    ].join("\n"));
    const odds = [
      oddsHeader,
      "1746766,Pinnacle,26,2025-08-08T14:34:00Z,7.0,3.24,1.67",
      "1746766,Pinnacle,27,2025-08-08T14:38:00Z,7.1,3.23,1.66",
      "1746766,Pinnacle,28,2025-08-08T15:02:00Z,7.3,3.2,1.64",
      "1746766,Bet365,15,2025-08-08T14:45:00Z,6.0,3.3,1.61",
    ].join("\n");
    const result = selectLatestVigarchivePreKickoffQuotes(matches, [
      { fileName: "odds_1x2-01.csv", csv: odds },
    ], "Pinnacle");
    expect(result.latest.get("1746766")).toMatchObject({
      sequence: 27,
      quote_time_utc: "2025-08-08T14:38:00.000Z",
      home_odds: 7.1,
      draw_odds: 3.23,
      away_odds: 1.66,
    });
    expect(result.pre_kickoff_updates).toBe(2);
    expect(result.post_kickoff_updates_skipped).toBe(1);
    expect(result.selected_bookmaker_rows).toBe(3);
  });

  it("selects a single latest prematch price per target competition, maps canonical G3 league names and skips other leagues", () => {
    const matches = [
      matchesHeader,
      matchRow("1001", "Morocco", "Botola Pro 1", "2026-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC"),
      matchRow("1002", "Algeria", "Algerian Ligue Professionnelle 1", "2026-11-10T17:00:00Z", "USM Alger", "CR Belouizdad"),
      matchRow("1003", "Morocco", "Botola 2", "2026-10-12T18:00:00Z", "Kawkab Marrakech", "Racing Casablanca"),
      matchRow("1004", "Algeria", "Algerian Ligue Professionnelle 2", "2026-10-12T18:00:00Z", "ASM Oran", "USM El Harrach"),
      matchRow("1005", "Morocco", "Botola Pro 1", "2023-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC", "2023"),
    ].join("\n");
    const odds = [
      oddsHeader,
      oddsRow("1001", "Pinnacle", 1, "2026-10-12T17:30:00Z", "2.0", "3.2", "3.8"),
      oddsRow("1001", "Pinnacle", 2, "2026-10-12T17:58:00Z", "2.1", "3.1", "3.7"),
      oddsRow("1001", "Pinnacle", 3, "2026-10-12T18:01:00Z", "2.2", "3.0", "3.6"),
      oddsRow("1001", "Bet365", 4, "2026-10-12T17:59:00Z", "2.05", "3.15", "3.75"),
      oddsRow("1002", "Pinnacle", 0, "2026-11-10T16:55:00Z", "1.9", "3.3", "4.0"),
      oddsRow("1003", "Pinnacle", 0, "2026-10-12T17:55:00Z", "1.9", "3.3", "4.0"),
      oddsRow("1004", "Pinnacle", 0, "2026-10-12T17:55:00Z", "1.9", "3.3", "4.0"),
      oddsRow("1005", "Pinnacle", 0, "2023-10-12T17:55:00Z", "1.9", "3.3", "4.0"),
    ].join("\n");
    const prepared = prepareVigarchiveG3Import(matches, [
      { fileName: "odds_1x2-01.csv", csv: odds },
    ], "Pinnacle", 1);

    expect(prepared.summary).toMatchObject({
      matches_file_rows: 5,
      target_competition_matches: 2,
      odds_rows_scanned: 8,
      selected_bookmaker_rows: 7,
      pre_kickoff_updates: 3,
      post_kickoff_updates_skipped: 1,
      unique_last_pre_kickoff_quotes: 2,
      unique_quotes_by_competition: { "Botola Pro": 1, "Ligue 1": 1 },
    });
    expect(prepared.batches).toHaveLength(2);
    expect(prepared.batches[0]?.csv).toContain("2026-11-10T16:55:00.000Z");
    expect(prepared.batches[1]?.csv).toContain("Botola Pro");
    expect(prepared.batches[0]?.csv).not.toContain("Botola 2");
    expect(prepared.batches.every(batch => batch.rows <= 1)).toBe(true);
  });

  it("chooses the greater sequence when timestamps are equal across split files", () => {
    const matches = parseVigarchiveMatchesCsv([
      matchesHeader,
      matchRow("2001", "Morocco", "Botola Pro 1", "2026-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC"),
    ].join("\n"));
    const result = selectLatestVigarchivePreKickoffQuotes(matches, [
      { fileName: "part-a.csv", csv: [oddsHeader, oddsRow("2001", "Bet365", 1, "2026-10-12T17:55:00Z", "2.0", "3.2", "3.8")].join("\n") },
      { fileName: "part-b.csv", csv: [oddsHeader, oddsRow("2001", "Bet365", 2, "2026-10-12T17:55:00Z", "2.1", "3.1", "3.7")].join("\n") },
    ], "Bet365");
    expect(result.latest.get("2001")).toMatchObject({
      sequence: 2,
      home_odds: 2.1,
      draw_odds: 3.1,
      away_odds: 3.7,
    });
  });

  it("fails closed on a duplicate match id with conflicting competition or country", () => {
    const csv = [
      matchesHeader,
      matchRow("3002", "Morocco", "Botola Pro 1", "2026-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC"),
      matchRow("3002", "Algeria", "Algerian Ligue Professionnelle 1", "2026-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC"),
    ].join("\n");
    expect(() => parseVigarchiveMatchesCsv(csv)).toThrow("VIGARCHIVE_CONFLICTING_MATCH_ID:3002");
  });

  it("fails closed on a duplicate match id with conflicting kickoff or teams", () => {
    const csv = [
      matchesHeader,
      matchRow("3001", "Morocco", "Botola Pro 1", "2026-10-12T18:00:00Z", "Raja Casablanca", "Wydad AC"),
      matchRow("3001", "Morocco", "Botola Pro 1", "2026-10-12T19:00:00Z", "Raja Casablanca", "Wydad AC"),
    ].join("\n");
    expect(() => parseVigarchiveMatchesCsv(csv)).toThrow("VIGARCHIVE_CONFLICTING_MATCH_ID:3001");
  });
});
