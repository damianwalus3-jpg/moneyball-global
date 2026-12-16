import { describe, expect, it } from "vitest";
import {
  calculatePoissonPicks,
  expectedValuePercent,
  modelCoverage,
  summarizeTeamForm,
  type HistoricalMatchRow,
} from "../../server/utils/d1-prediction-engine";

const fixtures = [
  ["Arsenal", "Chelsea", 2, 0],
  ["Tottenham", "Arsenal", 1, 2],
  ["Arsenal", "Liverpool", 1, 1],
  ["Everton", "Arsenal", 0, 3],
  ["Arsenal", "Newcastle", 3, 1],
  ["Chelsea", "Man City", 1, 2],
  ["Man Utd", "Chelsea", 0, 1],
  ["Chelsea", "West Ham", 2, 0],
  ["Brighton", "Chelsea", 1, 1],
] as const;
const rows: HistoricalMatchRow[] = fixtures.map(([home, away, hs, as], index) => ({
  id: String(index),
  home_team: home,
  away_team: away,
  kickoff_at: new Date(Date.UTC(2026, 10, 1 - index)).toISOString(),
  home_score: hs,
  away_score: as,
}));

describe("D1 Poisson prediction engine", () => {
  it("uses only the selected team's verified recent results", () => {
    const form = summarizeTeamForm(rows, "Arsenal");
    expect(form.matches).toBe(5);
    expect(form.wins).toBe(4);
    expect(form.draws).toBe(1);
    expect(form.last5).toHaveLength(5);
    expect(form.avg_goals_for).not.toBeNull();
  });

  it("returns one best pick for each market with probabilities in range", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const picks = calculatePoissonPicks(home, away);
    expect(picks.map((pick) => pick.market)).toEqual(["1X2", "DOUBLE_CHANCE", "GOALS"]);
    expect(picks.every((pick) => pick.probability >= 0 && pick.probability <= 100)).toBe(true);
    expect(picks[0]!.expected_total_goals).toBeGreaterThan(0);
  });

  it("requires sufficient history and calculates value after odds are known", () => {
    const home = summarizeTeamForm(rows.slice(0, 2), "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    expect(calculatePoissonPicks(home, away)).toHaveLength(0);
    expect(expectedValuePercent(80, 1.5)).toBe(20);
    expect(modelCoverage(home, away)).toBe(30);
  });
  it("reuses verified history across Serbian abbreviations and transliterations", () => {
    const aliasRows: HistoricalMatchRow[] = [
      {
        id: "alias-1",
        home_team: "Metalac Gornji Milanovac",
        away_team: "Loznica",
        kickoff_at: "2026-12-10T18:00:00.000Z",
        home_score: 2,
        away_score: 0,
      },
      {
        id: "alias-2",
        home_team: "ФК Лозница",
        away_team: "Metalac GM",
        kickoff_at: "2026-12-03T18:00:00.000Z",
        home_score: 1,
        away_score: 1,
      },
    ];
    expect(summarizeTeamForm(aliasRows, "Metalac GM").matches).toBe(2);
    expect(summarizeTeamForm(aliasRows, "FK Loznica").matches).toBe(2);
    expect(summarizeTeamForm(aliasRows, "United").matches).toBe(0);
  });
});
