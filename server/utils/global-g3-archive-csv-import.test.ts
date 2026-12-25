import { describe, expect, it } from "vitest";
import { parseG3ArchiveOddsCsv } from "./global-g3-archive-csv-import";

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

  it("parses TipsAudit CC-BY-4.0 Pinnacle closing triplets and rejects reversed or void records", () => {
    const csv = [
      "id,kickoff_utc,league,country,home,away,result,void_reason,pin_close_home,pin_close_draw,pin_close_away,record_hash,teams_reversed_after_logging",
      "101,2026-07-01T17:00:00+00:00,Libya Premier League,Libya,Al Ahli Benghazi,Darnes,1,,1.85,3.20,4.10,abcd1234,0",
      "102,2026-07-02T17:00:00+00:00,Libya Premier League,Libya,Alpha,Beta,2,,2.10,3.10,3.60,efgh5678,1",
      "103,2026-07-03T17:00:00+00:00,Libya Premier League,Libya,Gamma,Delta,,postponed,2.00,3.20,3.80,ijkl9012,0",
    ].join("\n");
    const result = parseG3ArchiveOddsCsv(csv, {
      provider: "TipsAudit CC-BY-4.0",
      bookmaker: "Pinnacle",
      sourceUrl: "https://raw.githubusercontent.com/tipsaudit/track-record-public/main/datasets/tipsaudit-predictions-all.csv",
      fileName: "tipsaudit-predictions-all.csv",
      timeKind: "closing_before_kickoff",
    });
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      source_match_id: "101",
      source_match_day: "2026-07-01",
      country: "Libya",
      competition: "Libya Premier League",
      home_team: "Al Ahli Benghazi",
      away_team: "Darnes",
      provider: "TipsAudit CC-BY-4.0",
      bookmaker: "Pinnacle",
      price_timestamp: null,
      odds_1: 1.85,
      odds_x: 3.2,
      odds_2: 4.1,
    });
    expect(result.rejected_rows).toEqual([
      { row_number: 3, reason: "TIPSAUDIT_TEAMS_REVERSED" },
      { row_number: 4, reason: "TIPSAUDIT_VOID_OR_UNSETTLED_ROW" },
    ]);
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
