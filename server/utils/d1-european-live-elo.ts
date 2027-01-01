import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

export interface EuropeanLiveEloTarget {
  country: string | null;
  competition: string | null;
  home_team: string;
  away_team: string;
  kickoff_at: string;
}

export interface EuropeanLiveEloSnapshot {
  league_id: number;
  home_expectation: number;
  home_rating: number;
  away_rating: number;
  home_matches: number;
  away_matches: number;
  league_history_rows: number;
}

/**
 * Index the bounded full-league archive once per scan. Previously every
 * fixture's Elo calculation filtered and sorted the entire multi-league
 * archive (up to 40 × 1,200 rows), multiplying Worker CPU by fixture count.
 * No rows are discarded; each snapshot receives every row for its exact league.
 */
export function groupEuropeanLiveEloHistoryByLeague(
  rows: readonly HistoricalMatchRow[],
): Map<number, HistoricalMatchRow[]> {
  const grouped = new Map<number, HistoricalMatchRow[]>();
  for (const row of rows) {
    const leagueId = Number(row.league_id);
    if (!Number.isSafeInteger(leagueId) || leagueId <= 0 ||
        row.source_type !== "EUROPEAN_ARCHIVE") continue;
    const bucket = grouped.get(leagueId) ?? [];
    bucket.push(row);
    grouped.set(leagueId, bucket);
  }
  return grouped;
}

function canonicalLabel(value: string | null | undefined): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Resolves the exact archived domestic league for a fixture. It deliberately
 * refuses country/competition guesses: mixed cups, friendlies and other
 * divisions must not influence the league Elo snapshot.
 */
export function resolveEuropeanLiveEloLeagueId(
  target: EuropeanLiveEloTarget,
  trackedHistory: readonly HistoricalMatchRow[],
  minimumPriorMatchesPerTeam = 3,
): number | null {
  const country = canonicalLabel(target.country);
  const competition = canonicalLabel(target.competition);
  const home = normalizeTeamName(target.home_team);
  const away = normalizeTeamName(target.away_team);
  const cutoff = Date.parse(target.kickoff_at);
  if (!country || !competition || !home || !away || home === away || !Number.isFinite(cutoff)) return null;

  const candidates = new Map<number, { home: number; away: number }>();
  const seen = new Set<string>();
  for (const row of trackedHistory) {
    const leagueId = Number(row.league_id);
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (row.source_type !== "EUROPEAN_ARCHIVE" ||
        !Number.isSafeInteger(leagueId) || leagueId <= 0 ||
        canonicalLabel(row.country) !== country ||
        canonicalLabel(row.competition) !== competition ||
        !Number.isFinite(kickoff) || kickoff >= cutoff ||
        !row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    const bucket = candidates.get(leagueId) ?? { home: 0, away: 0 };
    if (teamNamesMatch(row.home_team, target.home_team) || teamNamesMatch(row.away_team, target.home_team)) bucket.home += 1;
    if (teamNamesMatch(row.home_team, target.away_team) || teamNamesMatch(row.away_team, target.away_team)) bucket.away += 1;
    candidates.set(leagueId, bucket);
  }

  return [...candidates.entries()]
    .filter(([, counts]) => counts.home >= minimumPriorMatchesPerTeam && counts.away >= minimumPriorMatchesPerTeam)
    .sort((left, right) =>
      Math.min(right[1].home, right[1].away) - Math.min(left[1].home, left[1].away) ||
      right[1].home + right[1].away - left[1].home - left[1].away ||
      left[0] - right[0])[0]?.[0] ?? null;
}

/**
 * Calculates Elo only from the complete, exact-league archive snapshot supplied
 * by readD1EuropeanArchiveLeagueHistory. Every result is strictly before the
 * target kickoff. Initial rating 1500, K=20 and +60 home advantage mirror the
 * benchmark methodology. No partial team-only history is accepted.
 */
export function calculateEuropeanLiveEloSnapshot(
  target: EuropeanLiveEloTarget,
  leagueId: number,
  leagueHistory: readonly HistoricalMatchRow[],
  minimumPriorMatchesPerTeam = 3,
): EuropeanLiveEloSnapshot | null {
  const targetCountry = canonicalLabel(target.country);
  const targetHome = normalizeTeamName(target.home_team);
  const targetAway = normalizeTeamName(target.away_team);
  const cutoff = Date.parse(target.kickoff_at);
  if (!Number.isSafeInteger(leagueId) || leagueId <= 0 ||
      !targetCountry || !targetHome || !targetAway || targetHome === targetAway ||
      !Number.isFinite(cutoff)) return null;

  const teams = new Map<string, { rating: number; matches: number }>();
  const getTeam = (name: string) => {
    const current = teams.get(name);
    if (current) return current;
    const created = { rating: 1500, matches: 0 };
    teams.set(name, created);
    return created;
  };
  const seen = new Set<string>();
  const ordered = [...leagueHistory]
    .filter(row => {
      const kickoff = Date.parse(String(row.kickoff_at ?? ""));
      return row.source_type === "EUROPEAN_ARCHIVE" &&
        Number(row.league_id) === leagueId &&
        canonicalLabel(row.country) === targetCountry &&
        Number.isFinite(kickoff) && kickoff < cutoff &&
        row.home_score != null && row.away_score != null &&
        Number.isSafeInteger(row.home_score) && Number.isSafeInteger(row.away_score) &&
        row.home_score >= 0 && row.away_score >= 0 && Boolean(row.id);
    })
    .sort((a, b) => Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
      String(a.id).localeCompare(String(b.id)));

  let usedRows = 0;
  for (const row of ordered) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const homeName = normalizeTeamName(row.home_team);
    const awayName = normalizeTeamName(row.away_team);
    if (!homeName || !awayName || homeName === awayName) continue;
    const home = getTeam(homeName);
    const away = getTeam(awayName);
    const expectedHome = 1 / (1 + Math.pow(10, -((home.rating + 60 - away.rating) / 400)));
    const homeScore = Number(row.home_score);
    const awayScore = Number(row.away_score);
    const actualHome = homeScore > awayScore ? 1 : homeScore === awayScore ? 0.5 : 0;
    const change = 20 * (actualHome - expectedHome);
    home.rating += change;
    away.rating -= change;
    home.matches += 1;
    away.matches += 1;
    usedRows += 1;
  }

  const home = teams.get(targetHome);
  const away = teams.get(targetAway);
  if (!home || !away || home.matches < minimumPriorMatchesPerTeam ||
      away.matches < minimumPriorMatchesPerTeam) return null;
  const expectation = 1 / (1 + Math.pow(10, -((home.rating + 60 - away.rating) / 400)));
  return {
    league_id: leagueId,
    home_expectation: expectation,
    home_rating: home.rating,
    away_rating: away.rating,
    home_matches: home.matches,
    away_matches: away.matches,
    league_history_rows: usedRows,
  };
}
