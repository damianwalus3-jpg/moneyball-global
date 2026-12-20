import type { HistoricalMatchRow } from "../../server/utils/d1-prediction-engine";

type JsonRecord = Record<string, unknown>;

function safeInteger(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function safeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned ? cleaned : null;
}

/** Missing, partial, malformed and out-of-range xG remain null, never zero. */
export function safeExpectedGoals(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 15 ? parsed : null;
}

/** Parse complete, finished archive fixtures and retain only source-provided paired xG. */
export function parseEuropeanArchiveBenchmarkRows(rows: JsonRecord[]): HistoricalMatchRow[] {
  return rows.flatMap((row) => {
    const fixtureId = safeInteger(row["fixture_id"]);
    const leagueId = safeInteger(row["league_id"]);
    const home = safeText(row["home_team"]);
    const away = safeText(row["away_team"]);
    const country = safeText(row["country"]);
    const competition = safeText(row["competition"]);
    const kickoff = safeText(row["kickoff_at"]);
    const homeScore = safeInteger(row["fulltime_home"]);
    const awayScore = safeInteger(row["fulltime_away"]);
    if (fixtureId == null || fixtureId === 0 || leagueId == null || leagueId === 0 ||
        !home || !away || home === away || !country || !competition ||
        !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0) return [];

    const homeXg = safeExpectedGoals(row["home_expected_goals"]);
    const awayXg = safeExpectedGoals(row["away_expected_goals"]);
    return [{
      id: "EUROPEAN_ARCHIVE:" + fixtureId,
      league_id: leagueId,
      home_team: home,
      away_team: away,
      country,
      competition,
      kickoff_at: new Date(kickoff).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      home_expected_goals: homeXg,
      away_expected_goals: awayXg,
      source_type: "EUROPEAN_ARCHIVE" as const,
    }];
  });
}
