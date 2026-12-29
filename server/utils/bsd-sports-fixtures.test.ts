import { describe, expect, it } from "vitest";
import { mapBsdSportsGlobalFixtures } from "./bsd-sports-fixtures";

const leagues = [
  { id: 1, name: "Nigeria Premier League", country: "Nigeria", country_code: "NG", is_active: true },
  { id: 2, name: "England Premier League", country: "England", country_code: "GB", is_active: true },
  { id: 3, name: "Egyptian Premier League", country: "Egypt", country_code: "EG", is_active: true },
  { id: 4, name: "Nigeria Women's Premier League", country: "Nigeria", country_code: "NG", is_active: true },
];

describe("mapBsdSportsGlobalFixtures", () => {
  it("maps exact non-European top-tier events by league id and UTC kickoff", () => {
    const result = mapBsdSportsGlobalFixtures([
      { id: 1001, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
    ], leagues, "2026-12-29", 7);
    expect(result.fixtures).toHaveLength(1);
    expect(result.fixtures[0]).toMatchObject({
      external_id: "bsd:1001",
      source: "BSD Sports",
      competition: "Nigeria Premier League",
      country: "Nigeria",
      gender: "men",
      status: "scheduled",
      kickoff_at: "2026-12-30T16:00:00.000Z",
    });
  });

  it("rejects Europe, Egypt, women's leagues and unknown league ids", () => {
    const result = mapBsdSportsGlobalFixtures([
      { id: 1, league_id: 2, home_team: "Arsenal", away_team: "Chelsea", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
      { id: 2, league_id: 3, home_team: "Al Ahly", away_team: "Zamalek", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
      { id: 3, league_id: 4, home_team: "Women A", away_team: "Women B", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
      { id: 4, league_id: 999, home_team: "Unknown A", away_team: "Unknown B", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
    ], leagues, "2026-12-29", 7);
    expect(result.fixtures).toEqual([]);
    expect(result.stats.skipped_out_of_scope).toBe(3);
    expect(result.stats.skipped_missing_league).toBe(1);
  });

  it("re-validates a browser payload at the D1 write boundary", () => {
    const result = mapBsdSportsGlobalFixtures([
      { id: 70, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
    ], leagues, "2026-12-29", 7);
    expect(result.fixtures).toHaveLength(1);
    expect(result.fixtures[0].source).toBe("BSD Sports");
  });

  it("rejects invalid and out-of-window kickoffs and de-duplicates provider event ids", () => {
    const result = mapBsdSportsGlobalFixtures([
      { id: 55, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
      { id: 55, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "2026-12-30T16:00:00Z", status: "notstarted" },
      { id: 56, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "2027-01-08T16:00:00Z", status: "notstarted" },
      { id: 57, league_id: 1, home_team: "Enyimba", away_team: "Rivers United", event_date: "bad-date", status: "notstarted" },
    ], leagues, "2026-12-29", 7);
    expect(result.fixtures).toHaveLength(1);
    expect(result.stats.skipped_duplicate).toBe(1);
    expect(result.stats.skipped_invalid_or_outside_window).toBe(2);
  });
});
