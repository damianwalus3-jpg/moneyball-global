export interface HistoricalMatchRow {
  id: string;
  home_team: string;
  away_team: string;
  competition?: string | null;
  kickoff_at: string | null;
  home_score: number | null;
  away_score: number | null;
}

export interface RecentTeamGame {
  date: string;
  opponent: string;
  venue: "HOME" | "AWAY";
  goals_for: number;
  goals_against: number;
  result: "W" | "D" | "L";
}

export interface TeamFormSummary {
  team: string;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goals_for: number;
  goals_against: number;
  avg_goals_for: number | null;
  avg_goals_against: number | null;
  home_matches: number;
  away_matches: number;
  avg_home_goals_for: number | null;
  avg_home_goals_against: number | null;
  avg_away_goals_for: number | null;
  avg_away_goals_against: number | null;
  last5: RecentTeamGame[];
  last10: RecentTeamGame[];
}

export interface ModelMarketPick {
  market: "1X2" | "DOUBLE_CHANCE" | "GOALS";
  selection: string;
  probability: number;
  expected_home_goals: number;
  expected_away_goals: number;
  expected_total_goals: number;
  model_method: "POISSON_VERIFIED_RESULTS";
}

function teamKey(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\b(fc|cf|sc|ac|afc|club)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function summarizeTeamForm(rows: HistoricalMatchRow[], team: string): TeamFormSummary {
  const key = teamKey(team);
  const games: RecentTeamGame[] = [];
  for (const row of rows) {
    if (row.home_score == null || row.away_score == null) continue;
    const home = teamKey(row.home_team);
    const away = teamKey(row.away_team);
    const isHome = home === key;
    if (!isHome && away !== key) continue;
    const goalsFor = isHome ? row.home_score : row.away_score;
    const goalsAgainst = isHome ? row.away_score : row.home_score;
    games.push({
      date: row.kickoff_at ?? "",
      opponent: isHome ? row.away_team : row.home_team,
      venue: isHome ? "HOME" : "AWAY",
      goals_for: goalsFor,
      goals_against: goalsAgainst,
      result: goalsFor > goalsAgainst ? "W" : goalsFor === goalsAgainst ? "D" : "L",
    });
  }
  games.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const recent = games.slice(0, 10);
  const homeGames = recent.filter((game) => game.venue === "HOME");
  const awayGames = recent.filter((game) => game.venue === "AWAY");
  const goalsFor = recent.map((game) => game.goals_for);
  const goalsAgainst = recent.map((game) => game.goals_against);
  const homeFor = homeGames.map((game) => game.goals_for);
  const homeAgainst = homeGames.map((game) => game.goals_against);
  const awayFor = awayGames.map((game) => game.goals_for);
  const awayAgainst = awayGames.map((game) => game.goals_against);

  return {
    team,
    matches: recent.length,
    wins: recent.filter((game) => game.result === "W").length,
    draws: recent.filter((game) => game.result === "D").length,
    losses: recent.filter((game) => game.result === "L").length,
    goals_for: goalsFor.reduce((sum, value) => sum + value, 0),
    goals_against: goalsAgainst.reduce((sum, value) => sum + value, 0),
    avg_goals_for: average(goalsFor),
    avg_goals_against: average(goalsAgainst),
    home_matches: homeGames.length,
    away_matches: awayGames.length,
    avg_home_goals_for: average(homeFor),
    avg_home_goals_against: average(homeAgainst),
    avg_away_goals_for: average(awayFor),
    avg_away_goals_against: average(awayAgainst),
    last5: recent.slice(0, 5),
    last10: recent,
  };
}

function poisson(lambda: number, maxGoals = 10): number[] {
  const safeLambda = Math.max(0.05, Math.min(5, lambda));
  const values = [Math.exp(-safeLambda)];
  for (let goals = 1; goals <= maxGoals; goals += 1) {
    values.push((values[goals - 1] ?? 0) * safeLambda / goals);
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  values[maxGoals] = (values[maxGoals] ?? 0) + Math.max(0, 1 - total);
  return values;
}

function roundProbability(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 10;
}

export function calculatePoissonPicks(home: TeamFormSummary, away: TeamFormSummary): ModelMarketPick[] {
  if (home.matches < 3 || away.matches < 3 ||
      home.avg_goals_for == null || home.avg_goals_against == null ||
      away.avg_goals_for == null || away.avg_goals_against == null) {
    return [];
  }

  const homeScoring = home.avg_home_goals_for ?? home.avg_goals_for;
  const awayConceding = away.avg_away_goals_against ?? away.avg_goals_against;
  const awayScoring = away.avg_away_goals_for ?? away.avg_goals_for;
  const homeConceding = home.avg_home_goals_against ?? home.avg_goals_against;
  const homeRate = Math.max(0.2, Math.min(3.8, ((homeScoring + awayConceding) / 2) * 1.06));
  const awayRate = Math.max(0.2, Math.min(3.8, (awayScoring + homeConceding) / 2));
  const homeDistribution = poisson(homeRate);
  const awayDistribution = poisson(awayRate);
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let bothScore = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;

  for (let h = 0; h < homeDistribution.length; h += 1) {
    for (let a = 0; a < awayDistribution.length; a += 1) {
      const probability = (homeDistribution[h] ?? 0) * (awayDistribution[a] ?? 0);
      if (h > a) homeWin += probability;
      else if (h === a) draw += probability;
      else awayWin += probability;
      if (h > 0 && a > 0) bothScore += probability;
      if (h + a > 1) over15 += probability;
      if (h + a > 2) over25 += probability;
      if (h + a > 3) over35 += probability;
    }
  }

  const outcomes = [
    { selection: "1", probability: homeWin },
    { selection: "X", probability: draw },
    { selection: "2", probability: awayWin },
  ].sort((a, b) => b.probability - a.probability);
  const doubleChance = [
    { selection: "1X", probability: homeWin + draw },
    { selection: "X2", probability: draw + awayWin },
    { selection: "12", probability: homeWin + awayWin },
  ].sort((a, b) => b.probability - a.probability);
  const goals = [
    { selection: "BTTS_YES", probability: bothScore },
    { selection: "BTTS_NO", probability: 1 - bothScore },
    { selection: "OVER_1.5", probability: over15 },
    { selection: "UNDER_1.5", probability: 1 - over15 },
    { selection: "OVER_2.5", probability: over25 },
    { selection: "UNDER_2.5", probability: 1 - over25 },
    { selection: "OVER_3.5", probability: over35 },
    { selection: "UNDER_3.5", probability: 1 - over35 },
  ].sort((a, b) => b.probability - a.probability);

  const common = {
    expected_home_goals: Math.round(homeRate * 100) / 100,
    expected_away_goals: Math.round(awayRate * 100) / 100,
    expected_total_goals: Math.round((homeRate + awayRate) * 100) / 100,
    model_method: "POISSON_VERIFIED_RESULTS" as const,
  };
  const bestOutcome = outcomes[0]!;
  const bestDoubleChance = doubleChance[0]!;
  const bestGoals = goals[0]!;
  return [
    { market: "1X2" as const, selection: bestOutcome.selection, probability: roundProbability(bestOutcome.probability), ...common },
    { market: "DOUBLE_CHANCE" as const, selection: bestDoubleChance.selection, probability: roundProbability(bestDoubleChance.probability), ...common },
    { market: "GOALS" as const, selection: bestGoals.selection, probability: roundProbability(bestGoals.probability), ...common },
  ];
}

export function modelCoverage(home: TeamFormSummary, away: TeamFormSummary): number {
  return Math.min(75, Math.min(home.matches, away.matches) * 15);
}

export function expectedValuePercent(probability: number, odds: number): number {
  if (!Number.isFinite(probability) || !Number.isFinite(odds) || odds <= 1) return Number.NEGATIVE_INFINITY;
  return Math.round(((probability / 100) * odds - 1) * 10000) / 100;
}
