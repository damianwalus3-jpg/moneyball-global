import { describe, expect, it } from "vitest";
import type { HistoricalMatchRow } from "./d1-prediction-engine";
import {
  calculateEuropeanLiveEloSnapshot,
  groupEuropeanLiveEloHistoryByLeague,
  resolveEuropeanLiveEloLeagueId,
  type EuropeanLiveEloTarget,
} from "./d1-european-live-elo";

const target: EuropeanLiveEloTarget = {
  country: "England",
  competition: "Premier League",
  home_team: "Arsenal",
  away_team: "Chelsea",
  kickoff_at: "2026-12-10T20:00:00.000Z",
};

function match(
  id: string,
  home: string,
  away: string,
  homeScore: number,
  awayScore: number,
  kickoff: string,
  leagueId = 39,
  competition = "Premier League",
  country = "England",
): HistoricalMatchRow {
  return {
    id,
    home_team: home,
    away_team: away,
    competition,
    country,
    league_id: leagueId,
    kickoff_at: kickoff,
    home_score: homeScore,
    away_score: awayScore,
    source_type: "EUROPEAN_ARCHIVE",
  };
}

const trackedHistory = (): HistoricalMatchRow[] => [
  match("1", "Arsenal", "Manchester City", 2, 0, "2026-11-01T18:00:00.000Z"),
  match("2", "Liverpool", "Chelsea", 1, 0, "2026-10-25T18:00:00.000Z"),
  match("3", "Arsenal", "Manchester United", 1, 0, "2026-10-18T18:00:00.000Z"),
  match("4", "Manchester City", "Chelsea", 1, 2, "2026-10-11T18:00:00.000Z"),
  match("5", "Arsenal", "Liverpool", 0, 1, "2026-10-04T18:00:00.000Z"),
  match("6", "Chelsea", "Newcastle", 2, 0, "2026-09-27T18:00:00.000Z"),
];

describe("European live Elo shadow", () => {
  it("resolves only the exact country and competition and requires prior appearances for both teams", () => {
    const rows = [
      ...trackedHistory(),
      match("cup-1", "Arsenal", "Chelsea", 4, 0, "2026-11-20T18:00:00.000Z", 40, "FA Cup"),
      match("other-country", "Arsenal", "Chelsea", 3, 0, "2026-11-21T18:00:00.000Z", 39, "Premier League", "Scotland"),
    ];
    expect(resolveEuropeanLiveEloLeagueId(target, rows)).toBe(39);
    expect(resolveEuropeanLiveEloLeagueId({ ...target, competition: "FA Cup" }, rows)).toBeNull();
    expect(resolveEuropeanLiveEloLeagueId({ ...target, country: "Scotland" }, rows)).toBeNull();
  });

  it("indexes complete archive history by exact league without dropping rows", () => {
    const rows = [
      ...trackedHistory(),
      match("other-league", "Arsenal", "Chelsea", 1, 1, "2026-11-22T18:00:00.000Z", 40, "FA Cup"),
      { ...match("owner-row", "Arsenal", "Chelsea", 1, 1, "2026-11-23T18:00:00.000Z"), source_type: "OWNER_VERIFIED" as const },
    ];
    const grouped = groupEuropeanLiveEloHistoryByLeague(rows);
    expect(grouped.get(39)?.map(row => row.id)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(grouped.get(40)?.map(row => row.id)).toEqual(["other-league"]);
    expect(grouped.size).toBe(2);
  });

  it("calculates a chronological league snapshot and ignores target/future results", () => {
    const future = match("future", "Arsenal", "Chelsea", 9, 0, "2026-12-11T18:00:00.000Z");
    const rows = [...trackedHistory(), future];
    const leagueId = resolveEuropeanLiveEloLeagueId(target, rows);
    expect(leagueId).toBe(39);
    const snapshot = calculateEuropeanLiveEloSnapshot(target, leagueId!, rows);
    expect(snapshot).toMatchObject({
      league_id: 39,
      home_matches: 3,
      away_matches: 3,
      league_history_rows: 6,
    });
    expect(snapshot?.home_expectation).toBeGreaterThan(0);
    expect(snapshot?.home_expectation).toBeLessThan(1);
    expect(calculateEuropeanLiveEloSnapshot(
      { ...target, kickoff_at: "2026-10-01T00:00:00.000Z" },
      39,
      rows,
    )).toBeNull();
  });

  it("fails closed when league context or prior team evidence is insufficient", () => {
    const rows = trackedHistory().slice(0, 3);
    expect(resolveEuropeanLiveEloLeagueId(target, rows)).toBeNull();
    expect(calculateEuropeanLiveEloSnapshot(target, 39, rows)).toBeNull();
    expect(calculateEuropeanLiveEloSnapshot(target, 0, trackedHistory())).toBeNull();
  });

  it("does not mix two league IDs even when the team names and country are the same", () => {
    const rows = trackedHistory().map((row, index) => ({
      ...row,
      league_id: index % 2 === 0 ? 39 : 40,
      competition: index % 2 === 0 ? "Premier League" : "FA Cup",
    }));
    expect(resolveEuropeanLiveEloLeagueId(target, rows)).toBeNull();
  });
});
