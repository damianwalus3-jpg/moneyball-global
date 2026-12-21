export type TeamRecentMatchResult = "W" | "D" | "L";
export type TeamRecentMatchVenue = "HOME" | "AWAY" | "UNKNOWN";

export interface TeamRecentMatch {
  date: string;
  opponent: string;
  venue: TeamRecentMatchVenue;
  goalsFor: number;
  goalsAgainst: number;
  result: TeamRecentMatchResult;
  expectedGoalsFor: number | null;
  expectedGoalsAgainst: number | null;
  sourceType: string | null;
}

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function safeScore(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 30
    ? value
    : null;
}

function safeExpectedGoals(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 15
    ? value
    : null;
}

/**
 * Read the exact last-five match snapshot written by Moneyball's prediction
 * engine. Invalid rows are ignored rather than displayed as guessed scores.
 */
export function getRecentTeamMatches(form: unknown, limit = 5): TeamRecentMatch[] {
  const snapshot = record(form);
  if (!snapshot || !Array.isArray(snapshot["last5"])) return [];

  const maximum = Number.isSafeInteger(limit) ? Math.max(1, Math.min(5, limit)) : 5;
  const output: TeamRecentMatch[] = [];

  for (const raw of snapshot["last5"] as unknown[]) {
    const game = record(raw);
    if (!game) continue;

    const date = typeof game["date"] === "string" ? game["date"] : "";
    const opponent = typeof game["opponent"] === "string" ? game["opponent"].trim() : "";
    const goalsFor = safeScore(game["goals_for"]);
    const goalsAgainst = safeScore(game["goals_against"]);
    if (!date || !Number.isFinite(Date.parse(date)) || !opponent || goalsFor == null || goalsAgainst == null) {
      continue;
    }

    const result: TeamRecentMatchResult = goalsFor > goalsAgainst ? "W" : goalsFor === goalsAgainst ? "D" : "L";
    const venueValue = String(game["venue"] ?? "").toUpperCase();
    const venue: TeamRecentMatchVenue = venueValue === "HOME" || venueValue === "AWAY"
      ? venueValue
      : "UNKNOWN";

    output.push({
      date,
      opponent,
      venue,
      goalsFor,
      goalsAgainst,
      result,
      expectedGoalsFor: safeExpectedGoals(game["expected_goals_for"]),
      expectedGoalsAgainst: safeExpectedGoals(game["expected_goals_against"]),
      sourceType: typeof game["source_type"] === "string" ? game["source_type"] : null,
    });
    if (output.length >= maximum) break;
  }

  return output;
}


export interface TeamFormMetrics {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  homeMatches: number;
  awayMatches: number;
  archiveMatches: number;
  ownerVerifiedMatches: number;
  xgMatches: number;
  avgGoalsFor: number | null;
  avgGoalsAgainst: number | null;
  avgHomeGoalsFor: number | null;
  avgHomeGoalsAgainst: number | null;
  avgAwayGoalsFor: number | null;
  avgAwayGoalsAgainst: number | null;
  avgXgFor: number | null;
  avgXgAgainst: number | null;
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 80
    ? value
    : 0;
}

function safeAverage(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 15
    ? value
    : null;
}

/**
 * Read the complete aggregate statistics saved with the same pre-kickoff
 * form snapshot used by the Poisson model. Missing values stay null.
 */
export function getTeamFormMetrics(form: unknown): TeamFormMetrics {
  const snapshot = record(form);
  if (!snapshot) {
    return {
      matches: 0, wins: 0, draws: 0, losses: 0, homeMatches: 0, awayMatches: 0,
      archiveMatches: 0, ownerVerifiedMatches: 0, xgMatches: 0,
      avgGoalsFor: null, avgGoalsAgainst: null, avgHomeGoalsFor: null,
      avgHomeGoalsAgainst: null, avgAwayGoalsFor: null, avgAwayGoalsAgainst: null,
      avgXgFor: null, avgXgAgainst: null,
    };
  }
  return {
    matches: safeCount(snapshot["matches"]),
    wins: safeCount(snapshot["wins"]),
    draws: safeCount(snapshot["draws"]),
    losses: safeCount(snapshot["losses"]),
    homeMatches: safeCount(snapshot["home_matches"]),
    awayMatches: safeCount(snapshot["away_matches"]),
    archiveMatches: safeCount(snapshot["archive_matches"]),
    ownerVerifiedMatches: safeCount(snapshot["owner_verified_matches"]),
    xgMatches: safeCount(snapshot["xg_matches"]),
    avgGoalsFor: safeAverage(snapshot["avg_goals_for"]),
    avgGoalsAgainst: safeAverage(snapshot["avg_goals_against"]),
    avgHomeGoalsFor: safeAverage(snapshot["avg_home_goals_for"]),
    avgHomeGoalsAgainst: safeAverage(snapshot["avg_home_goals_against"]),
    avgAwayGoalsFor: safeAverage(snapshot["avg_away_goals_for"]),
    avgAwayGoalsAgainst: safeAverage(snapshot["avg_away_goals_against"]),
    avgXgFor: safeAverage(snapshot["avg_xg_for"]),
    avgXgAgainst: safeAverage(snapshot["avg_xg_against"]),
  };
}
