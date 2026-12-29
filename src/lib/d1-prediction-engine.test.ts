import { describe, expect, it } from "vitest";
import {
  calculateGlobalChronologicalEloSnapshot,
  calculatePoissonPicks,
  expectedValuePercent,
  modelCoverage,
  roundProbability,
  summarizeTeamForm,
  type HistoricalMatchRow,
  type TeamFormSummary,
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

describe("model probability precision", () => {
  it("preserves sub-tenth percentage precision for value and EV gates", () => {
    expect(roundProbability(0.651234567)).toBe(65.123457);
    expect(roundProbability(0.67050001)).toBe(67.050001);
    expect(roundProbability(1.2)).toBe(100);
    expect(roundProbability(-0.2)).toBe(0);
  });
});

describe("GLOBAL chronological Elo snapshot", () => {
  const target = {
    country: "Ghana",
    competition: "Premier League",
    home_team: "Alpha United",
    away_team: "Beta Town",
    kickoff_at: "2026-03-01T18:00:00.000Z",
  };
  const prior: HistoricalMatchRow[] = [
    { id:"a1", country:"Ghana", competition:"Premier League", home_team:"Alpha United", away_team:"Gamma", kickoff_at:"2025-08-01T12:00:00.000Z", home_score:2, away_score:0 },
    { id:"a2", country:"Ghana", competition:"Premier League", home_team:"Delta", away_team:"Alpha United", kickoff_at:"2025-08-08T12:00:00.000Z", home_score:0, away_score:2 },
    { id:"a3", country:"Ghana", competition:"Premier League", home_team:"Alpha United", away_team:"Epsilon", kickoff_at:"2025-08-15T12:00:00.000Z", home_score:3, away_score:0 },
    { id:"a4", country:"Ghana", competition:"Premier League", home_team:"Zeta", away_team:"Alpha United", kickoff_at:"2025-08-22T12:00:00.000Z", home_score:0, away_score:1 },
    { id:"b1", country:"Ghana", competition:"Premier League", home_team:"Beta Town", away_team:"Eta", kickoff_at:"2025-08-02T12:00:00.000Z", home_score:0, away_score:2 },
    { id:"b2", country:"Ghana", competition:"Premier League", home_team:"Theta", away_team:"Beta Town", kickoff_at:"2025-08-09T12:00:00.000Z", home_score:2, away_score:0 },
    { id:"b3", country:"Ghana", competition:"Premier League", home_team:"Beta Town", away_team:"Iota", kickoff_at:"2025-08-16T12:00:00.000Z", home_score:0, away_score:1 },
    { id:"b4", country:"Ghana", competition:"Premier League", home_team:"Kappa", away_team:"Beta Town", kickoff_at:"2025-08-23T12:00:00.000Z", home_score:3, away_score:0 },
  ];

  it("uses only prior results from the exact domestic competition", () => {
    const snapshot = calculateGlobalChronologicalEloSnapshot(target, [
      ...prior,
      { id:"future", country:"Ghana", competition:"Premier League", home_team:"Alpha United", away_team:"Beta Town", kickoff_at:"2026-03-02T18:00:00.000Z", home_score:0, away_score:9 },
      { id:"other-country", country:"Nigeria", competition:"Premier League", home_team:"Alpha United", away_team:"Beta Town", kickoff_at:"2025-09-01T18:00:00.000Z", home_score:0, away_score:9 },
      { id:"other-league", country:"Ghana", competition:"FA Cup", home_team:"Alpha United", away_team:"Beta Town", kickoff_at:"2025-09-02T18:00:00.000Z", home_score:0, away_score:9 },
    ]);
    const priorOnly = calculateGlobalChronologicalEloSnapshot(target, prior);
    expect(snapshot).not.toBeNull();
    expect(snapshot).toEqual(priorOnly);
    expect(snapshot?.home_matches).toBe(4);
    expect(snapshot?.away_matches).toBe(4);
    expect(snapshot?.prior_league_matches).toBe(8);
    expect(snapshot?.home_expectation).toBeGreaterThan(0.5);
  });

  it("returns null when either club lacks the minimum prior domestic history", () => {
    expect(calculateGlobalChronologicalEloSnapshot(target, prior.slice(0, 5))).toBeNull();
  });

  it("rejects malformed, duplicate, and post-kickoff results", () => {
    const duplicate = { ...prior[0]!, id:"a1" };
    const malformed = { ...prior[1]!, id:"bad", home_score:1.5 };
    const future = { ...prior[2]!, id:"future", kickoff_at:"2026-03-02T18:00:00.000Z" };
    const snapshot = calculateGlobalChronologicalEloSnapshot(target, [
      ...prior, duplicate, malformed, future,
    ]);
    expect(snapshot?.prior_league_matches).toBe(8);
  });
});

describe("D1 Poisson prediction engine", () => {
  it("uses only the selected team's verified recent results", () => {
    const form = summarizeTeamForm(rows, "Arsenal");
    expect(form.matches).toBe(5);
    expect(form.wins).toBe(4);
    expect(form.draws).toBe(1);
    expect(form.last5).toHaveLength(5);
    expect(form.avg_goals_for).not.toBeNull();
  });

  it("excludes malformed scores and self-match rows from team form", () => {
    const invalidRows: HistoricalMatchRow[] = [
      {
        id: "negative-score", home_team: "Arsenal", away_team: "Opponent Negative",
        kickoff_at: "2026-11-15T18:00:00.000Z", home_score: -1, away_score: 0,
      },
      {
        id: "fractional-score", home_team: "Arsenal", away_team: "Opponent Fractional",
        kickoff_at: "2026-11-16T18:00:00.000Z", home_score: 1.5, away_score: 0,
      },
      {
        id: "infinite-score", home_team: "Arsenal", away_team: "Opponent Infinite",
        kickoff_at: "2026-11-17T18:00:00.000Z",
        home_score: Number.POSITIVE_INFINITY, away_score: 0,
      },
      {
        id: "nan-score", home_team: "Arsenal", away_team: "Opponent NaN",
        kickoff_at: "2026-11-18T18:00:00.000Z", home_score: Number.NaN, away_score: 0,
      },
      {
        id: "self-match", home_team: "Arsenal", away_team: "Arsenal",
        kickoff_at: "2026-11-19T18:00:00.000Z", home_score: 8, away_score: 0,
      },
    ];
    const form = summarizeTeamForm([...rows, ...invalidRows], "Arsenal");
    expect(form.matches).toBe(5);
    expect(form.recent_matches.some(game => game.opponent === "Arsenal")).toBe(false);
    expect(form.recent_matches.every(game =>
      Number.isSafeInteger(game.goals_for) && game.goals_for >= 0 &&
      Number.isSafeInteger(game.goals_against) && game.goals_against >= 0,
    )).toBe(true);
  });

  it("never uses cross-country history when a global fixture has only a continent or confederation label", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "inter-miami-us",
        home_team: "Inter Miami",
        away_team: "Orlando City",
        country: "United States",
        kickoff_at: "2026-10-01T18:00:00.000Z",
        home_score: 2,
        away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "inter-miami-canada",
        home_team: "Inter Miami",
        away_team: "Toronto FC",
        country: "Canada",
        kickoff_at: "2026-09-01T18:00:00.000Z",
        home_score: 1,
        away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
    ];
    for (const genericCountry of ["World", "Asia", "Africa", "AFC", "CAF", "CONCACAF", "OFC", "South America"]) {
      expect(summarizeTeamForm(history, "Inter Miami", "2026-12-10T20:00:00.000Z", undefined, genericCountry).matches).toBe(0);
    }
    expect(summarizeTeamForm(history, "Inter Miami", "2026-12-10T20:00:00.000Z", undefined, "United States").matches).toBe(1);
  });

  it("uses only exact approved non-European continental competitions for generic GLOBAL country labels", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "afc-world", home_team: "Al Hilal", away_team: "Al Ain",
        competition: "AFC Champions League Elite", country: "World",
        kickoff_at: "2026-11-20T20:00:00.000Z", home_score: 2, away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "afc-domestic-country", home_team: "Al Hilal", away_team: "Al Ain",
        competition: "AFC Champions League Elite", country: "Saudi Arabia",
        kickoff_at: "2026-11-10T20:00:00.000Z", home_score: 1, away_score: 0,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "uefa-world", home_team: "Al Hilal", away_team: "Real Madrid",
        competition: "UEFA Champions League", country: "World",
        kickoff_at: "2026-10-30T20:00:00.000Z", home_score: 0, away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "domestic-world", home_team: "Al Hilal", away_team: "Al Nassr",
        competition: "Saudi Pro League", country: "World",
        kickoff_at: "2026-10-20T20:00:00.000Z", home_score: 3, away_score: 0,
        source_type: "OWNER_VERIFIED",
      },
    ];

    const form = summarizeTeamForm(
      history,
      "Al Hilal",
      "2026-12-10T20:00:00.000Z",
      undefined,
      "World",
      80,
      "AFC Champions League Elite",
    );

    expect(form.matches).toBe(1);
    expect(form.recent_matches.map(game => game.source_match_id)).toEqual(["afc-world"]);
    expect(summarizeTeamForm(
      history,
      "Al Hilal",
      "2026-12-10T20:00:00.000Z",
      undefined,
      "World",
    ).matches).toBe(0);
  });

  it("matches verified GLOBAL history across canonical country aliases", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "bosnia-alias",
        home_team: "FK Sarajevo",
        away_team: "HŠK Zrinjski",
        country: "Bosnia-Herzegovina",
        competition: "Premier League of Bosnia and Herzegovina",
        kickoff_at: "2025-11-20T20:00:00.000Z",
        home_score: 2,
        away_score: 1,
        source_type: "GLOBAL_ARCHIVE",
      },
    ];
    const form = summarizeTeamForm(
      history,
      "FK Sarajevo",
      "2025-12-01T20:00:00.000Z",
      undefined,
      "Bosnia and Herzegovina",
      80,
      "Premier League of Bosnia and Herzegovina",
    );
    expect(form.matches).toBe(1);
    expect(form.archive_matches).toBe(1);
    expect(form.recent_matches.map((game) => game.source_match_id)).toEqual(["bosnia-alias"]);
  });

  it("uses shared GLOBAL archive history across domestic competitions within the target country", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "brazil-serie-a",
        home_team: "Flamengo",
        away_team: "Santos",
        country: "Brazil",
        competition: "Brasileirao Serie A",
        kickoff_at: "2025-11-20T20:00:00.000Z",
        home_score: 2,
        away_score: 1,
        source_type: "GLOBAL_ARCHIVE",
      },
      {
        id: "brazil-serie-b",
        home_team: "Flamengo",
        away_team: "Sport Recife",
        country: "Brazil",
        competition: "Brasileirao Serie B",
        kickoff_at: "2025-11-15T20:00:00.000Z",
        home_score: 0,
        away_score: 3,
        source_type: "GLOBAL_ARCHIVE",
      },
      {
        id: "argentina-same-name",
        home_team: "Flamengo",
        away_team: "River Plate",
        country: "Argentina",
        competition: "Primera División Argentina",
        kickoff_at: "2025-11-10T20:00:00.000Z",
        home_score: 0,
        away_score: 4,
        source_type: "GLOBAL_ARCHIVE",
      },
    ];
    const form = summarizeTeamForm(
      history,
      "Flamengo",
      "2025-12-01T20:00:00.000Z",
      undefined,
      "Brazil",
      80,
      "Serie A",
    );
    expect(form.matches).toBe(2);
    expect(form.archive_matches).toBe(2);
    expect(form.owner_verified_matches).toBe(0);
    expect(form.recent_matches.map((game) => game.source_match_id)).toEqual(["brazil-serie-a", "brazil-serie-b"]);
  });

  it("uses World GLOBAL archive rows only for the exact approved continental cup", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "libertadores-world",
        home_team: "Flamengo",
        away_team: "Palmeiras",
        country: "World",
        competition: "Copa Libertadores",
        kickoff_at: "2025-11-20T20:00:00.000Z",
        home_score: 2,
        away_score: 1,
        source_type: "GLOBAL_ARCHIVE",
      },
      {
        id: "sudamericana-world",
        home_team: "Flamengo",
        away_team: "Lanús",
        country: "World",
        competition: "Copa Sudamericana",
        kickoff_at: "2025-11-15T20:00:00.000Z",
        home_score: 0,
        away_score: 1,
        source_type: "GLOBAL_ARCHIVE",
      },
      {
        id: "argentina-domestic",
        home_team: "Flamengo",
        away_team: "River Plate",
        country: "Argentina",
        competition: "Copa Libertadores",
        kickoff_at: "2025-11-10T20:00:00.000Z",
        home_score: 3,
        away_score: 0,
        source_type: "GLOBAL_ARCHIVE",
      },
    ];
    const form = summarizeTeamForm(
      history,
      "Flamengo",
      "2025-12-01T20:00:00.000Z",
      undefined,
      "World",
      80,
      "Copa Libertadores",
    );
    expect(form.matches).toBe(1);
    expect(form.archive_matches).toBe(1);
    expect(form.recent_matches.map((game) => game.source_match_id)).toEqual(["libertadores-world"]);
    expect(summarizeTeamForm(
      history,
      "Flamengo",
      "2025-12-01T20:00:00.000Z",
      undefined,
      "World",
      80,
      "Unknown Cup",
    ).matches).toBe(0);
  });

  it("isolates GLOBAL domestic team form by country while allowing league and cup history", () => {
    const history: HistoricalMatchRow[] = [
      {
        id: "mls-1", home_team: "Inter Miami", away_team: "Orlando City",
        competition: "Major League Soccer", country: "United States",
        kickoff_at: "2026-11-20T18:00:00.000Z", home_score: 2, away_score: 1,
      },
      {
        id: "mls-2", home_team: "Atlanta United", away_team: "Inter Miami",
        competition: "major league soccer", country: "United States",
        kickoff_at: "2026-11-10T18:00:00.000Z", home_score: 0, away_score: 2,
      },
      {
        id: "us-open-cup", home_team: "Inter Miami", away_team: "Tampa Bay",
        competition: "US Open Cup", country: "United States",
        kickoff_at: "2026-10-30T18:00:00.000Z", home_score: 3, away_score: 0,
      },
      {
        id: "usl", home_team: "Inter Miami", away_team: "Louisville City",
        competition: "USL Championship", country: "United States",
        kickoff_at: "2026-10-20T18:00:00.000Z", home_score: 1, away_score: 0,
      },
      {
        id: "canada", home_team: "Inter Miami", away_team: "Toronto FC",
        competition: "Major League Soccer", country: "Canada",
        kickoff_at: "2026-10-10T18:00:00.000Z", home_score: 1, away_score: 1,
      },
    ];

    const unrestricted = summarizeTeamForm(history, "Inter Miami", "2026-12-10T20:00:00.000Z", undefined, "United States", 80);
    const isolated = summarizeTeamForm(history, "Inter Miami", "2026-12-10T20:00:00.000Z", undefined, "United States", 80, "Major League Soccer");

    expect(unrestricted.matches).toBe(4);
    expect(isolated.matches).toBe(4);
    expect(isolated.recent_matches.map(game => game.source_match_id)).toEqual(["mls-1", "mls-2", "us-open-cup", "usl"]);
  });

  it("keeps the ten-match display default but supports the 80-match 2025+ archive window", () => {
    const history: HistoricalMatchRow[] = Array.from({ length: 80 }, (_, index) => {
      const kickoff = new Date(Date.parse("2026-12-09T18:00:00.000Z") - index * 6 * 24 * 60 * 60 * 1000);
      const isHome = index % 2 === 0;
      return {
        id: "archive-depth-" + index,
        home_team: isHome ? "Arsenal" : "Opponent " + index,
        away_team: isHome ? "Opponent " + index : "Arsenal",
        country: "England",
        kickoff_at: kickoff.toISOString(),
        home_score: 2,
        away_score: 1,
        source_type: "EUROPEAN_ARCHIVE",
      };
    });

    const standard = summarizeTeamForm(history, "Arsenal", "2026-12-10T20:00:00.000Z", 240 * 24 * 60 * 60 * 1000, "England");
    const extended = summarizeTeamForm(history, "Arsenal", "2026-12-10T20:00:00.000Z", undefined, "England", 80);

    expect(standard.matches).toBe(10);
    expect(standard.archive_matches).toBe(10);
    expect(standard.last10).toHaveLength(10);
    expect(standard.recent_matches).toHaveLength(10);
    expect(extended.matches).toBe(80);
    expect(extended.archive_matches).toBe(80);
    expect(extended.last10).toHaveLength(10);
    expect(extended.recent_matches).toHaveLength(80);
  });

  it("evaluates all 14 supported selections and preserves probability totals", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const picks = calculatePoissonPicks(home, away);
    expect(picks).toHaveLength(14);
    expect(picks.filter((pick) => pick.market === "1X2").map((pick) => pick.selection).sort()).toEqual(["1", "2", "X"]);
    expect(picks.filter((pick) => pick.market === "DOUBLE_CHANCE").map((pick) => pick.selection).sort()).toEqual(["12", "1X", "X2"]);
    expect(picks.filter((pick) => pick.market === "GOALS").map((pick) => pick.selection).sort()).toEqual([
      "BTTS_NO", "BTTS_YES", "OVER_1.5", "OVER_2.5", "OVER_3.5", "UNDER_1.5", "UNDER_2.5", "UNDER_3.5",
    ]);
    expect(picks.every((pick) => pick.probability >= 0 && pick.probability <= 100)).toBe(true);
    expect(picks[0]!.expected_total_goals).toBeGreaterThan(0);
    for (const market of ["1X2", "DOUBLE_CHANCE", "GOALS"] as const) {
      expect(picks.filter((pick) => pick.market === market).reduce((sum, pick) => sum + pick.probability, 0)).toBeCloseTo(
        market === "1X2" ? 100 : market === "DOUBLE_CHANCE" ? 200 : 400, 0,
      );
    }
  });

  it("keeps the high-scoring Poisson tail accurate at the model's maximum goal rate", () => {
    const highRateForm = (team: string): TeamFormSummary => ({
      team,
      matches: 5,
      wins: 0,
      draws: 0,
      losses: 5,
      goals_for: 19,
      goals_against: 19,
      avg_goals_for: 3.8,
      avg_goals_against: 3.8,
      home_matches: 5,
      away_matches: 5,
      archive_matches: 0,
      owner_verified_matches: 10,
      avg_home_goals_for: 3.8,
      avg_home_goals_against: 3.8,
      avg_away_goals_for: 3.8,
      avg_away_goals_against: 3.8,
      xg_matches: 0,
      avg_xg_for: null,
      avg_xg_against: null,
      avg_home_xg_for: null,
      avg_home_xg_against: null,
      avg_away_xg_for: null,
      avg_away_xg_against: null,
      last5: [],
      last10: [],
      recent_matches: [],
    });
    const picks = calculatePoissonPicks(highRateForm("Home FC"), highRateForm("Away FC"));
    const draw = picks.find((pick) => pick.market === "1X2" && pick.selection === "X");
    expect(draw).toBeDefined();

    // Exact symmetric Poisson draw probability: sum_k P(H=k) * P(A=k).
    const probabilities = [Math.exp(-3.8)];
    for (let goals = 1; goals <= 40; goals += 1) {
      probabilities.push(probabilities[goals - 1]! * 3.8 / goals);
    }
    const exactDraw = probabilities.reduce((sum, probability) => sum + probability * probability, 0);
    expect(Math.abs((draw!.probability / 100) - exactDraw)).toBeLessThan(1e-7);
  });

  it("applies the Dixon-Coles correction only when explicitly requested and preserves probability mass", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const baseline = calculatePoissonPicks(home, away);
    const corrected = calculatePoissonPicks(home, away, { dixon_coles_rho: -0.1 });
    const invalidRho = calculatePoissonPicks(home, away, { dixon_coles_rho: -1 });

    const getPick = (picks: typeof baseline, selection: "1" | "X" | "2") =>
      picks.find((pick) => pick.market === "1X2" && pick.selection === selection);

    expect(corrected).not.toEqual(baseline);
    expect(invalidRho).toEqual(baseline);
    expect(getPick(corrected, "X")?.probability).toBeGreaterThan(getPick(baseline, "X")?.probability ?? 0);
    expect(getPick(corrected, "1")?.expected_home_goals).toBe(getPick(baseline, "1")?.expected_home_goals);
    expect(getPick(corrected, "1")?.expected_away_goals).toBe(getPick(baseline, "1")?.expected_away_goals);

    for (const market of ["1X2", "DOUBLE_CHANCE", "GOALS"] as const) {
      expect(corrected.filter((pick) => pick.market === market).reduce((sum, pick) => sum + pick.probability, 0)).toBeCloseTo(
        market === "1X2" ? 100 : market === "DOUBLE_CHANCE" ? 200 : 400, 0,
      );
    }
    expect(calculatePoissonPicks(home, away)).toEqual(baseline);
  });

  it("applies scalar temperature only to 1X2 and derived Double Chance, with a safe baseline default", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const baseline = calculatePoissonPicks(home, away);
    const softened = calculatePoissonPicks(home, away, { probability_temperature: 1.5 });
    const sharpened = calculatePoissonPicks(home, away, { probability_temperature: 0.7 });
    const identity = calculatePoissonPicks(home, away, { probability_temperature: 1 });
    const invalid = calculatePoissonPicks(home, away, { probability_temperature: 4 });
    const pick = (items: typeof baseline, market: string, selection: string) =>
      items.find((item) => item.market === market && item.selection === selection)?.probability ?? 0;

    expect(softened).not.toEqual(baseline);
    expect(sharpened).not.toEqual(baseline);
    expect(identity).toEqual(baseline);
    expect(invalid).toEqual(baseline);
    expect(softened.filter((item) => item.market === "1X2").reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(100, 0);
    expect(softened.filter((item) => item.market === "DOUBLE_CHANCE").reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(200, 0);
    expect(pick(softened, "DOUBLE_CHANCE", "1X")).toBeCloseTo(
      pick(softened, "1X2", "1") + pick(softened, "1X2", "X"), 0,
    );
    expect(softened.filter((item) => item.market === "GOALS")).toEqual(baseline.filter((item) => item.market === "GOALS"));
  });

  it("applies binary temperature only to GOALS markets and preserves complementary pairs", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const baseline = calculatePoissonPicks(home, away);
    const softened = calculatePoissonPicks(home, away, { goal_probability_temperature: 1.5 });
    const sharpened = calculatePoissonPicks(home, away, { goal_probability_temperature: 0.7 });
    const identity = calculatePoissonPicks(home, away, { goal_probability_temperature: 1 });
    const invalid = calculatePoissonPicks(home, away, { goal_probability_temperature: 3 });
    const pick = (items: typeof baseline, market: string, selection: string) =>
      items.find((item) => item.market === market && item.selection === selection)?.probability ?? 0;

    expect(softened).not.toEqual(baseline);
    expect(sharpened).not.toEqual(baseline);
    expect(identity).toEqual(baseline);
    expect(invalid).toEqual(baseline);
    expect(softened.filter((item) => item.market === "1X2")).toEqual(baseline.filter((item) => item.market === "1X2"));
    expect(softened.filter((item) => item.market === "DOUBLE_CHANCE")).toEqual(baseline.filter((item) => item.market === "DOUBLE_CHANCE"));
    expect(softened.filter((item) => item.market === "GOALS").reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(400, 0);
    for (const [yes, no] of [
      ["BTTS_YES", "BTTS_NO"],
      ["OVER_1.5", "UNDER_1.5"],
      ["OVER_2.5", "UNDER_2.5"],
      ["OVER_3.5", "UNDER_3.5"],
    ] as const) {
      expect(pick(softened, "GOALS", yes) + pick(softened, "GOALS", no)).toBeCloseTo(100, 0);
    }
    expect(pick(softened, "GOALS", "OVER_1.5")).not.toBe(pick(baseline, "GOALS", "OVER_1.5"));
    expect(pick(sharpened, "GOALS", "OVER_1.5")).not.toBe(pick(baseline, "GOALS", "OVER_1.5"));
  });

  it("blends league Elo into 1X2 only when explicitly requested", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const baseline = calculatePoissonPicks(home, away);
    const blended = calculatePoissonPicks(home, away, { elo_home_expectation: 0.82, elo_blend_weight: 0.3 });
    const zeroWeight = calculatePoissonPicks(home, away, { elo_home_expectation: 0.82, elo_blend_weight: 0 });
    const invalid = calculatePoissonPicks(home, away, { elo_home_expectation: 1.4, elo_blend_weight: 0.3 });
    const pick = (items: typeof baseline, market: string, selection: string) =>
      items.find((item) => item.market === market && item.selection === selection)?.probability ?? 0;
    expect(blended).not.toEqual(baseline);
    expect(zeroWeight).toEqual(baseline);
    expect(invalid).toEqual(baseline);
    expect(pick(blended, "1X2", "X")).toBeCloseTo(pick(baseline, "1X2", "X"), 0);
    expect(blended.filter((item) => item.market === "1X2").reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(100, 0);
    expect(blended.filter((item) => item.market === "DOUBLE_CHANCE").reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(200, 0);
    expect(blended.filter((item) => item.market === "GOALS")).toEqual(baseline.filter((item) => item.market === "GOALS"));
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

  it("does not mix archive form from another country when club names are identical", () => {
    const rows: HistoricalMatchRow[] = [
      {
        id: "eng-arsenal",
        home_team: "Arsenal",
        away_team: "Chelsea",
        country: "England",
        kickoff_at: "2026-12-09T18:00:00.000Z",
        home_score: 2,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "spa-arsenal",
        home_team: "Arsenal",
        away_team: "Valencia",
        country: "Spain",
        kickoff_at: "2026-12-09T17:00:00.000Z",
        home_score: 0,
        away_score: 4,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "verified-spa-arsenal",
        home_team: "Arsenal",
        away_team: "Real Madrid",
        country: "Spain",
        kickoff_at: "2026-12-08T17:00:00.000Z",
        home_score: 0,
        away_score: 3,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "verified-unknown-country-arsenal",
        home_team: "Arsenal",
        away_team: "Tottenham",
        kickoff_at: "2026-12-07T17:00:00.000Z",
        home_score: 4,
        away_score: 0,
        source_type: "OWNER_VERIFIED",
      },
    ];
    const form = summarizeTeamForm(rows, "Arsenal", "2026-12-10T18:00:00.000Z", 240 * 24 * 60 * 60 * 1000, "England");
    expect(form.matches).toBe(1);
    expect(form.archive_matches).toBe(1);
    expect(form.goals_for).toBe(2);
  });

  it("uses only matches before the analysed kickoff and within the configured lookback", () => {
    const cutoffRows: HistoricalMatchRow[] = [
      {
        id: "outside-result-availability-window",
        home_team: "Arsenal",
        away_team: "Chelsea",
        country: "England",
        kickoff_at: "2026-12-10T08:59:00.000Z",
        home_score: 2,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "within-result-availability-window",
        home_team: "Arsenal",
        away_team: "Tottenham",
        country: "England",
        kickoff_at: "2026-12-10T09:00:00.000Z",
        home_score: 4,
        away_score: 0,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "at-kickoff",
        home_team: "Liverpool",
        away_team: "Arsenal",
        kickoff_at: "2026-12-10T12:00:00.000Z",
        home_score: 1,
        away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
      {
        id: "after-kickoff",
        home_team: "Arsenal",
        away_team: "Tottenham",
        country: "England",
        kickoff_at: "2026-12-10T13:00:00.000Z",
        home_score: 3,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE",
      },
      {
        id: "outside-lookback",
        home_team: "Chelsea",
        away_team: "Arsenal",
        kickoff_at: "2026-11-01T10:00:00.000Z",
        home_score: 0,
        away_score: 1,
        source_type: "OWNER_VERIFIED",
      },
    ];

    const form = summarizeTeamForm(
      cutoffRows,
      "Arsenal",
      "2026-12-10T12:00:00.000Z",
      30 * 24 * 60 * 60 * 1000,
      "England",
    );
    expect(form.matches).toBe(1);
    expect(form.archive_matches).toBe(1);
    expect(form.owner_verified_matches).toBe(0);
    expect(form.last10[0]?.date).toBe("2026-12-10T08:59:00.000Z");
    expect(form.recent_matches.some((game) => game.source_match_id === "within-result-availability-window")).toBe(false);
  });
  it("uses league-relative attack and defence strengths only when valid league averages are supplied", () => {
    const home = summarizeTeamForm(rows, "Arsenal");
    const away = summarizeTeamForm(rows, "Chelsea");
    const baseline = calculatePoissonPicks(home, away);
    const leagueAdjusted = calculatePoissonPicks(home, away, {
      league_home_goals_avg: 1.55,
      league_away_goals_avg: 1.12,
      venue_shrinkage_matches: 4,
    });
    const invalidLeague = calculatePoissonPicks(home, away, {
      league_home_goals_avg: 0,
      league_away_goals_avg: 1.12,
    });
    const pick = (picks: typeof baseline, selection: "1" | "X" | "2") =>
      picks.find((item) => item.market === "1X2" && item.selection === selection);

    expect(leagueAdjusted).not.toEqual(baseline);
    expect(invalidLeague).toEqual(baseline);
    for (const market of ["1X2", "DOUBLE_CHANCE", "GOALS"] as const) {
      expect(leagueAdjusted.filter((item) => item.market === market).reduce((sum, item) => sum + item.probability, 0)).toBeCloseTo(
        market === "1X2" ? 100 : market === "DOUBLE_CHANCE" ? 200 : 400, 0,
      );
    }
    expect(pick(leagueAdjusted, "1")?.expected_home_goals).toBeGreaterThan(0);
    expect(pick(leagueAdjusted, "1")?.expected_away_goals).toBeGreaterThan(0);
    expect(calculatePoissonPicks(home, away)).toEqual(baseline);
  });

  it("supports experimental recency weighting and keeps the existing equal-weight baseline by default", () => {
    const targetKickoff = "2026-12-19T20:00:00.000Z";
    const history: HistoricalMatchRow[] = [];
    for (let index = 0; index < 12; index += 1) {
      const ageDays = index < 6 ? (index + 1) * 30 : (index + 1) * 60;
      const kickoffAt = new Date(Date.parse(targetKickoff) - ageDays * 24 * 60 * 60 * 1000).toISOString();
      const recent = index < 6;
      history.push({
        id: "home-" + index, home_team: "Home FC", away_team: "Home Opponent " + index,
        country: "England", kickoff_at: kickoffAt, home_score: recent ? 3 : 0,
        away_score: recent ? 0 : 2, source_type: "EUROPEAN_ARCHIVE",
      });
      history.push({
        id: "away-" + index, home_team: "Away Opponent " + index, away_team: "Away FC",
        country: "England", kickoff_at: kickoffAt, home_score: recent ? 2 : 0,
        away_score: recent ? 0 : 2, source_type: "EUROPEAN_ARCHIVE",
      });
    }
    const home = summarizeTeamForm(history, "Home FC", targetKickoff, undefined, "England", 80);
    const away = summarizeTeamForm(history, "Away FC", targetKickoff, undefined, "England", 80);
    const baseline = calculatePoissonPicks(home, away);
    const weighted = calculatePoissonPicks(home, away, {recency_half_life_days: 180, venue_shrinkage_matches: 4});
    const baselineHome = baseline.find((pick) => pick.market === "1X2" && pick.selection === "1");
    const weightedHome = weighted.find((pick) => pick.market === "1X2" && pick.selection === "1");
    expect(home.as_of).toBe(targetKickoff);
    expect(weightedHome?.expected_home_goals).toBeGreaterThan(baselineHome?.expected_home_goals ?? 0);
    expect(weightedHome?.expected_away_goals).toBeLessThan(baselineHome?.expected_away_goals ?? 99);
    expect(calculatePoissonPicks(home, away, {recency_half_life_days: 0})).toEqual(baseline);
  });


  it("uses only paired, chronological xG after at least four complete xG matches per team", () => {
    const kickoff = "2026-12-10T20:00:00.000Z";
    const history: HistoricalMatchRow[] = [
      ...Array.from({ length: 5 }, (_, index) => ({
        id: "xg-arsenal-" + index,
        home_team: "Arsenal",
        away_team: "Arsenal Opponent " + index,
        country: "England",
        kickoff_at: new Date(Date.parse(kickoff) - (index + 1) * 5 * 86400000).toISOString(),
        home_score: 3,
        away_score: 0,
        home_expected_goals: 1.8,
        away_expected_goals: 0.9,
        source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      ...Array.from({ length: 5 }, (_, index) => ({
        id: "xg-chelsea-" + index,
        home_team: "Chelsea Opponent " + index,
        away_team: "Chelsea",
        country: "England",
        kickoff_at: new Date(Date.parse(kickoff) - (index + 2) * 5 * 86400000).toISOString(),
        home_score: 0,
        away_score: 2,
        home_expected_goals: 0.9,
        away_expected_goals: 1.0,
        source_type: "EUROPEAN_ARCHIVE" as const,
      })),
      {
        id: "xg-future",
        home_team: "Arsenal",
        away_team: "Chelsea",
        country: "England",
        kickoff_at: "2026-12-11T20:00:00.000Z",
        home_score: 0,
        away_score: 5,
        home_expected_goals: 0.1,
        away_expected_goals: 4.5,
        source_type: "EUROPEAN_ARCHIVE" as const,
      },
    ];
    const home = summarizeTeamForm(history, "Arsenal", kickoff, undefined, "England", 80);
    const away = summarizeTeamForm(history, "Chelsea", kickoff, undefined, "England", 80);
    const baseline = calculatePoissonPicks(home, away, {
      recency_half_life_days: 730,
      venue_shrinkage_matches: 4,
    });
    const experimental = calculatePoissonPicks(home, away, {
      recency_half_life_days: 730,
      venue_shrinkage_matches: 4,
      xg_blend_weight: 0.35,
    });

    expect(home.xg_matches).toBe(5);
    expect(away.xg_matches).toBe(5);
    expect(home.avg_xg_for).toBeCloseTo(1.8, 8);
    expect(away.avg_xg_for).toBeCloseTo(1.0, 8);
    expect(experimental).toHaveLength(14);
    expect(experimental).not.toEqual(baseline);
    expect(experimental.every((pick) => pick.model_method === "POISSON_XG_EXPERIMENT")).toBe(true);
    expect(experimental[0]?.expected_home_goals).not.toBe(baseline[0]?.expected_home_goals);
    for (const market of ["1X2", "DOUBLE_CHANCE", "GOALS"] as const) {
      expect(experimental.filter((pick) => pick.market === market).reduce((sum, pick) => sum + pick.probability, 0)).toBeCloseTo(
        market === "1X2" ? 100 : market === "DOUBLE_CHANCE" ? 200 : 400, 0,
      );
    }
  });

  it("refuses xG experiments when paired xG coverage is below four games per team", () => {
    const noXgRows = rows.map((row) => ({ ...row, home_expected_goals: null, away_expected_goals: null }));
    const home = summarizeTeamForm(noXgRows, "Arsenal", "2026-12-10T20:00:00.000Z", undefined, undefined, 80);
    const away = summarizeTeamForm(noXgRows, "Chelsea", "2026-12-10T20:00:00.000Z", undefined, undefined, 80);
    const baseline = calculatePoissonPicks(home, away);
    expect(home.xg_matches).toBe(0);
    expect(away.xg_matches).toBe(0);
    expect(calculatePoissonPicks(home, away, { xg_blend_weight: 0.35 })).toEqual([]);
    expect(calculatePoissonPicks(home, away, { xg_blend_weight: 0.7 })).toEqual(baseline);
    expect(calculatePoissonPicks(home, away)).toEqual(baseline);
  });
});
