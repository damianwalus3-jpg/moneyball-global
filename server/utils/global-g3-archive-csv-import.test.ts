import { describe, expect, it } from "vitest";
import {
  isApprovedG3ManualClosingSourceUrl,
  isG3ArchiveKickoffWithinTolerance,
  parseG3ArchiveOddsCsv,
} from "./global-g3-archive-csv-import";

describe("GLOBAL G3 manual closing source allowlist", () => {
  it("allows league-specific Footiqo and Bet-Done HTTPS archive pages", () => {
    expect(isApprovedG3ManualClosingSourceUrl(
      "https://footiqo.com/database/leagues/brazil-serie-b/",
    )).toBe(true);
    expect(isApprovedG3ManualClosingSourceUrl(
      "https://www.footiqo.com/database/leagues/mexico-liga-mx/",
    )).toBe(true);
    expect(isApprovedG3ManualClosingSourceUrl(
      "https://bet-done.com/en/knowledge/databases/football/iran-azadegan-league",
    )).toBe(true);
  });

  it("rejects generic pages, lookalike domains, non-HTTPS URLs and unrelated paths", () => {
    expect(isApprovedG3ManualClosingSourceUrl("https://footiqo.com/database/")).toBe(false);
    expect(isApprovedG3ManualClosingSourceUrl("https://footiqo.com.evil.example/database/leagues/brazil/")).toBe(false);
    expect(isApprovedG3ManualClosingSourceUrl("http://footiqo.com/database/leagues/brazil/")).toBe(false);
    expect(isApprovedG3ManualClosingSourceUrl("https://example.com/archive")).toBe(false);
    expect(isApprovedG3ManualClosingSourceUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("GLOBAL G3 historical odds CSV parser", () => {
  it("parses a Footiqo-style semicolon CSV with closing 1X2 odds and source provenance", () => {
    const csv = [
      "id;matchDate;Country;League;homeTeam;awayTeam;H;D;A",
      "852677;28-12-24 19:00;Morocco;Botola Pro;Renaissance Zemamra;CODM Meknes;1.85;3.22;4.33",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Footiqo CSV export",
      bookmaker: "1xBet",
      sourceUrl: "https://footiqo.com/database/leagues/morocco-botola-pro/",
      fileName: "botola-2024.csv",
      timeKind: "closing_before_kickoff",
    });
    expect(result.delimiter).toBe(";");
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      source_match_id: "852677",
      source_match_day: "2024-12-28",
      country: "Morocco",
      competition: "Botola Pro",
      home_team: "Renaissance Zemamra",
      away_team: "CODM Meknes",
      provider: "Footiqo CSV export",
      bookmaker: "1xBet",
      price_timestamp: null,
      odds_1: 1.85,
      odds_x: 3.22,
      odds_2: 4.33,
    });
  });

  it("parses a Footiqo Mexico Liga MX 1X2 closing export with extra markets", () => {
    const csv = [
      "id;matchDate;Country;League;Season;homeTeam;awayTeam;H;D;A;O25;U25",
      "157146;10-12-26 19:00;Mexico;Liga MX;2026/2027;Club America;Tigres UANL;2.10;3.40;3.20;2.21;1.67",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Footiqo CSV export",
      bookmaker: "1xBet",
      sourceUrl: "https://footiqo.com/database/leagues/mexico-liga-mx/",
      fileName: "mexico-liga-mx-2026-27.csv",
      timeKind: "closing_before_kickoff",
    });
    expect(result.delimiter).toBe(";");
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      source_match_id: "157146",
      source_match_day: "2026-12-10",
      country: "Mexico",
      competition: "Liga MX",
      home_team: "Club America",
      away_team: "Tigres UANL",
      provider: "Footiqo CSV export",
      bookmaker: "1xBet",
      price_timestamp: null,
      odds_1: 2.1,
      odds_x: 3.4,
      odds_2: 3.2,
    });
  });

  it("preserves true price timestamps and supports quoted commas and escaped quotes", () => {
    const csv = [
      "match_date,home_team,away_team,odds_1,odds_x,odds_2,price_timestamp,bookmaker",
      "\"2025-02-01T10:00:00Z\",\"Club, North\",\"United \"\"B\"\"\",2.1,3.2,3.8,2025-02-01T08:30:00Z,Pinnacle",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Independent archive",
      bookmaker: "Fallback bookmaker",
      sourceUrl: "https://example.org/archive",
      fileName: "odds.csv",
      timeKind: "timestamped",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]?.home_team).toBe("Club, North");
    expect(result.quotes[0]?.away_team).toBe('United "B"');
    expect(result.quotes[0]?.price_timestamp).toBe("2025-02-01T08:30:00.000Z");
    expect(result.quotes[0]?.bookmaker).toBe("Pinnacle");
  });

  it("parses Bet-Done semicolon CSV with a combined match cell and decimal commas", () => {
    const csv = [
      "Date;Match;Score;1;X;2",
      "29.12.2025;Havadar Tehran — Shenavar Sazi Qeshm;2:0;1,57;3,30;5,75",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Bet-Done CSV",
      bookmaker: "Bet-Done closing line",
      sourceUrl: "https://bet-done.com/en/knowledge/databases/football/iran-azadegan-league",
      fileName: "iran-azadegan-2025.csv",
      timeKind: "closing_before_kickoff",
      sourceCountry: "Iran",
      sourceCompetition: "Azadegan League",
    });
    expect(result.delimiter).toBe(";");
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      source_match_date: "29.12.2025",
      source_match_day: "2025-12-29",
      country: "Iran",
      competition: "Azadegan League",
      home_team: "Havadar Tehran",
      away_team: "Shenavar Sazi Qeshm",
      provider: "Bet-Done CSV",
      bookmaker: "Bet-Done closing line",
      price_timestamp: null,
      odds_1: 1.57,
      odds_x: 3.3,
      odds_2: 5.75,
    });
  });

  it("prefers named closing odds over opening odds when both sets are present", () => {
    const csv = [
      "Date;Match;Open_1;Open_X;Open_2;Close_1;Close_X;Close_2",
      "29.12.2025;Home FC — Away FC;2,00;3,20;3,80;1,85;3,40;4,20",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Bet-Done CSV",
      bookmaker: "Bet-Done closing line",
      sourceUrl: "https://bet-done.com/en/knowledge/databases/football/iran-azadegan-league",
      fileName: "iran-azadegan-2025.csv",
      timeKind: "closing_before_kickoff",
      sourceCountry: "Iran",
      sourceCompetition: "Azadegan League",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      odds_1: 1.85,
      odds_x: 3.4,
      odds_2: 4.2,
    });
  });

  it("selects only the requested bookmaker triplet from Football-Data-style closing columns", () => {
    const csv = [
      "Date,HomeTeam,AwayTeam,B365H,B365D,B365A,PSCH,PSCD,PSCA",
      "01/02/2025,Alpha,Beta,2.1,3.2,3.8,2.0,3.3,3.9",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Football-Data CSV",
      bookmaker: "Pinnacle",
      sourceUrl: "https://football-data.example/season.csv",
      fileName: "season.csv",
      timeKind: "closing_before_kickoff",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      odds_1: 2,
      odds_x: 3.3,
      odds_2: 3.9,
    });
  });

  it("prefers Bet365 closing columns and never labels opening prices as closing", () => {
    const csv = [
      "Date,HomeTeam,AwayTeam,B365H,B365D,B365A,B365CH,B365CD,B365CA",
      "01/02/2025,Alpha,Beta,2.1,3.2,3.8,1.95,3.3,4.0",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Football-Data CSV",
      bookmaker: "Bet365",
      sourceUrl: "https://football-data.example/season.csv",
      fileName: "season.csv",
      timeKind: "closing_before_kickoff",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      odds_1: 1.95,
      odds_x: 3.3,
      odds_2: 4.0,
    });
  });

  it("rejects closing mode when the source provides only non-closing bookmaker columns", () => {
    const csv = [
      "Date,HomeTeam,AwayTeam,B365H,B365D,B365A",
      "01/02/2025,Alpha,Beta,2.1,3.2,3.8",
    ].join("\n");
    expect(() => parseG3ArchiveOddsCsv(csv, {
      provider: "Football-Data CSV",
      bookmaker: "Bet365",
      sourceUrl: "https://football-data.example/season.csv",
      fileName: "season.csv",
      timeKind: "closing_before_kickoff",
    })).toThrow("CSV_REQUIRED_COLUMNS_MISSING:homeOdds,drawOdds,awayOdds");
  });


  it("parses Olivier spaced-preview and canonical CSV and keeps the selected bookmaker's original UTC time", () => {
    const csv = [
      "Match_ID,Country,Competition,Kickoff_UTC,Home_Team,Away_Team,Bet365_FT_1X2_Close_Home,Bet365_FT_1X2_Close_Draw,Bet365_FT_1X2_Close_Away,Bet365_FT_1X2_Close_Time,Pinnacle_FT_1X2_Close_Home,Pinnacle_FT_1X2_Close_Draw,Pinnacle_FT_1X2_Close_Away,Pinnacle_FT_1X2_Close_Time",
      "33001,Morocco,Botola Pro,2026-10-12 T18:00:00 Z,Raja Casablanca,Wydad AC,2.1,3.2,3.8,2026-10-12 T17:55:00 Z,2.2,3.1,3.7,2026-10-12 T17:57:00 Z",
      "2822950,China,Chinese Super League,2020-10-18T11:35:00Z,Shanghai Shenhua,Shanghai Port,6.5,4.2,1.5,2020-10-18T10:55:35Z,6.87,3.85,1.581,2020-10-18T11:34:47Z",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Olivier Sports Data",
      bookmaker: "Pinnacle",
      sourceUrl: "https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats",
      fileName: "AsiaAfrica_Opening_Closing_Odds.csv",
      timeKind: "timestamped",
    });
    expect(result.quotes).toHaveLength(2);
    expect(result.quotes[0]).toMatchObject({
      source_match_id: "33001",
      source_match_day: "2026-10-12",
      source_match_kickoff_at: "2026-10-12T18:00:00.000Z",
      country: "Morocco",
      competition: "Botola Pro",
      home_team: "Raja Casablanca",
      away_team: "Wydad AC",
      provider: "Olivier Sports Data",
      bookmaker: "Pinnacle",
      price_timestamp: "2026-10-12T17:57:00.000Z",
      odds_1: 2.2,
      odds_x: 3.1,
      odds_2: 3.7,
    });
    expect(result.quotes[1]).toMatchObject({
      source_match_id: "2822950",
      source_match_day: "2020-10-18",
      source_match_kickoff_at: "2020-10-18T11:35:00.000Z",
      country: "China",
      competition: "Chinese Super League",
      home_team: "Shanghai Shenhua",
      away_team: "Shanghai Port",
      price_timestamp: "2020-10-18T11:34:47.000Z",
      odds_1: 6.87,
      odds_x: 3.85,
      odds_2: 1.581,
    });
  });

  it("supports the Betfair Sportsbook product label without falling back to another book", () => {
    const csv = [
      "Match_ID,Country,Competition,Kickoff_UTC,Home_Team,Away_Team,Betfair_FT_1X2_Close_Home,Betfair_FT_1X2_Close_Draw,Betfair_FT_1X2_Close_Away,Betfair_FT_1X2_Close_Time,Bet365_FT_1X2_Close_Home,Bet365_FT_1X2_Close_Draw,Bet365_FT_1X2_Close_Away,Bet365_FT_1X2_Close_Time",
      "33002,Algeria,Ligue 1,2026-09-10T19:00:00Z,USM Alger,CR Belouizdad,2.0,3.1,3.6,2026-09-10T18:57:00Z,2.05,3.2,3.7,2026-09-10T18:58:00Z",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Olivier Sports Data",
      bookmaker: "Betfair Sportsbook",
      sourceUrl: "https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats",
      fileName: "AsiaAfrica_Opening_Closing_Odds.csv",
      timeKind: "timestamped",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      bookmaker: "Betfair Sportsbook",
      odds_1: 2.0,
      odds_x: 3.1,
      odds_2: 3.6,
      price_timestamp: "2026-09-10T18:57:00.000Z",
    });
  });

  it("does not accept an opening-only row as a closing 1X2 quote for Olivier", () => {
    const csv = [
      "Match_ID,Country,Competition,Kickoff_UTC,Home_Team,Away_Team,Bet365_FT_1X2_Open_Home,Bet365_FT_1X2_Open_Draw,Bet365_FT_1X2_Open_Away,Bet365_FT_1X2_Open_Time",
      "33003,Morocco,Botola Pro,2026-10-12T18:00:00Z,Raja Casablanca,Wydad AC,2.2,3.1,3.7,2026-10-12T12:00:00Z",
    ].join("\n");
    expect(() => parseG3ArchiveOddsCsv(csv, {
      provider: "Olivier Sports Data",
      bookmaker: "Bet365",
      sourceUrl: "https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats",
      fileName: "AsiaAfrica_Opening_Closing_Odds.csv",
      timeKind: "timestamped",
    })).toThrow("CSV_REQUIRED_COLUMNS_MISSING:homeOdds,drawOdds,awayOdds");
  });

  it("requires precise source kickoff agreement within four hours when timestamped kickoff is provided", () => {
    expect(isG3ArchiveKickoffWithinTolerance(
      "2026-10-12T18:00:00.000Z",
      "2026-10-12T21:59:59.000Z",
      4,
    )).toBe(true);
    expect(isG3ArchiveKickoffWithinTolerance(
      "2026-10-12T18:00:00.000Z",
      "2026-10-12T22:00:01.000Z",
      4,
    )).toBe(false);
    expect(isG3ArchiveKickoffWithinTolerance(
      "not-a-date",
      "2026-10-12T18:00:00.000Z",
      4,
    )).toBe(false);
  });

  it("parses Vigarchive quote_time_utc as the original immutable pre-kickoff timestamp", () => {
    const csv = [
      "Match_ID,Country,Competition,Kickoff_UTC,Home_Team,Away_Team,Bookmaker,Quote_Time_UTC,Home_Odds,Draw_Odds,Away_Odds,Sequence,Source_Competition,Source_Season,Source_Round",
      "1001,Morocco,Botola Pro,2026-10-12T18:00:00Z,Raja Casablanca,Wydad AC,Pinnacle,2026-10-12T17:58:00Z,2.1,3.1,3.7,2,Botola Pro 1,2026-2027,Round 1",
    ].join("\\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Vigarchive Africa",
      bookmaker: "Pinnacle",
      sourceUrl: "https://vigarchive.com/datasets/football-odds-africa/",
      fileName: "vigarchive-pinnacle.csv",
      timeKind: "timestamped",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      source_match_id: "1001",
      source_match_day: "2026-10-12",
      source_match_kickoff_at: "2026-10-12T18:00:00.000Z",
      country: "Morocco",
      competition: "Botola Pro",
      home_team: "Raja Casablanca",
      away_team: "Wydad AC",
      provider: "Vigarchive Africa",
      bookmaker: "Pinnacle",
      price_timestamp: "2026-10-12T17:58:00.000Z",
      odds_1: 2.1,
      odds_x: 3.1,
      odds_2: 3.7,
    });
  });

  it("rejects incomplete triplets and timestamped rows without actual price timestamps", () => {
    const csv = [
      "matchDate,homeTeam,awayTeam,H,D,A,price_timestamp",
      "2025-01-01,Alpha,Beta,2.1,3.2,,2024-12-31T10:00:00Z",
      "2025-01-02,Gamma,Delta,2.1,3.2,3.8,",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "Archive",
      bookmaker: "Pinnacle",
      sourceUrl: "https://example.org/archive",
      fileName: "bad.csv",
      timeKind: "timestamped",
    });
    expect(result.quotes).toHaveLength(0);
    expect(result.rejected_rows).toEqual([
      { row_number: 2, reason: "INCOMPLETE_OR_INVALID_1X2" },
      { row_number: 3, reason: "PRICE_TIMESTAMP_MISSING_OR_INVALID" },
    ]);
  });

  it("rejects missing provenance, invalid URLs, and over-sized inputs", () => {
    const csv = "date,home,away,1,x,2\n2025-01-01,A,B,2,3,4";
    expect(() => parseG3ArchiveOddsCsv(csv, {
      provider: "",
      bookmaker: "Pinnacle",
      sourceUrl: "https://example.org",
      fileName: "x.csv",
      timeKind: "closing_before_kickoff",
    })).toThrow("CSV_SOURCE_METADATA_REQUIRED");
    expect(() => parseG3ArchiveOddsCsv(csv, {
      provider: "Archive",
      bookmaker: "Pinnacle",
      sourceUrl: "javascript:alert(1)",
      fileName: "x.csv",
      timeKind: "closing_before_kickoff",
    })).toThrow("CSV_SOURCE_URL_INVALID");
    expect(() => parseG3ArchiveOddsCsv("x".repeat(4 * 1024 * 1024 + 1), {
      provider: "Archive",
      bookmaker: "Pinnacle",
      sourceUrl: "https://example.org",
      fileName: "x.csv",
      timeKind: "closing_before_kickoff",
    })).toThrow("CSV_FILE_TOO_LARGE");
  });
});
