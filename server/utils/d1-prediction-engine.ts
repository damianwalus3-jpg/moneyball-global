import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";

export interface HistoricalMatchRow {
  id: string;
  home_team: string;
  away_team: string;
  competition?: string | null;
  country?: string | null;
  kickoff_at: string | null;
  home_score: number | null;
  away_score: number | null;
  source_type?: "OWNER_VERIFIED" | "EUROPEAN_ARCHIVE" | "GLOBAL_ARCHIVE";
  /** Paired, provider-sourced xG values; absent means the fixture lacks full xG coverage. */
  home_expected_goals?: number | null;
  away_expected_goals?: number | null;
  /** Provider/archive league identifier; optional for legacy owner records. */
  league_id?: number | null;
}

export interface RecentTeamGame {
  source_match_id?: string;
  date: string;
  opponent: string;
  venue: "HOME" | "AWAY";
  goals_for: number;
  goals_against: number;
  expected_goals_for: number | null;
  expected_goals_against: number | null;
  result: "W" | "D" | "L";
  source_type?: "OWNER_VERIFIED" | "EUROPEAN_ARCHIVE" | "GLOBAL_ARCHIVE";
}

export interface GlobalChronologicalEloSnapshot {
  home_expectation: number;
  home_rating: number;
  away_rating: number;
  home_matches: number;
  away_matches: number;
  prior_league_matches: number;
}

/**
 * Build a domestic GLOBAL Elo snapshot from same-country, same-competition
 * results strictly before the target kickoff. No future target/holdout result
 * can influence the rating. The defaults mirror the established Elo shadow
 * used by the EUROPA engine (1500 initial, K=20, +60 home advantage).
 */
export function calculateGlobalChronologicalEloSnapshot(
  target: Pick<HistoricalMatchRow, "country" | "competition" | "home_team" | "away_team" | "kickoff_at">,
  history: readonly HistoricalMatchRow[],
  options: {
    initial_rating?: number;
    k_factor?: number;
    home_advantage?: number;
    minimum_prior_matches_per_team?: number;
  } = {},
): GlobalChronologicalEloSnapshot | null {
  const canonical = (value: unknown) => String(value ?? "")
    .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
  const country = canonical(target.country);
  const competition = canonical(target.competition);
  const homeKey = normalizeTeamName(String(target.home_team ?? ""));
  const awayKey = normalizeTeamName(String(target.away_team ?? ""));
  const cutoff = Date.parse(String(target.kickoff_at ?? ""));
  if (!country || !competition || !homeKey || !awayKey || homeKey === awayKey || !Number.isFinite(cutoff)) {
    return null;
  }

  const initialRating = Number.isFinite(options.initial_rating)
    ? Math.max(100, Math.min(3000, Number(options.initial_rating)))
    : 1500;
  const kFactor = Number.isFinite(options.k_factor)
    ? Math.max(1, Math.min(100, Number(options.k_factor)))
    : 20;
  const homeAdvantage = Number.isFinite(options.home_advantage)
    ? Math.max(-100, Math.min(200, Number(options.home_advantage)))
    : 60;
  const minimumMatches = Number.isSafeInteger(options.minimum_prior_matches_per_team)
    ? Math.max(1, Math.min(30, Number(options.minimum_prior_matches_per_team)))
    : 4;

  const unique = new Map<string, HistoricalMatchRow>();
  for (const row of history) {
    const id = String(row.id ?? "").trim();
    const rowKickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!id || !Number.isFinite(rowKickoff) || rowKickoff >= cutoff ||
        canonical(row.country) !== country || canonical(row.competition) !== competition ||
        !Number.isSafeInteger(row.home_score) || Number(row.home_score) < 0 ||
        !Number.isSafeInteger(row.away_score) || Number(row.away_score) < 0) continue;
    const rowHome = normalizeTeamName(String(row.home_team ?? ""));
    const rowAway = normalizeTeamName(String(row.away_team ?? ""));
    if (!rowHome || !rowAway || rowHome === rowAway) continue;
    unique.set(id, row);
  }

  const ordered = [...unique.values()].sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    String(a.id).localeCompare(String(b.id))
  );
  const ratings = new Map<string, { rating: number; matches: number }>();
  const getTeam = (key: string) => {
    const existing = ratings.get(key);
    if (existing) return existing;
    const created = { rating: initialRating, matches: 0 };
    ratings.set(key, created);
    return created;
  };

  let priorLeagueMatches = 0;
  for (const row of ordered) {
    const rowHome = normalizeTeamName(String(row.home_team ?? ""));
    const rowAway = normalizeTeamName(String(row.away_team ?? ""));
    const home = getTeam(rowHome);
    const away = getTeam(rowAway);
    const expectedHome = 1 / (1 + Math.pow(10, -((home.rating + homeAdvantage - away.rating) / 400)));
    const homeScore = Number(row.home_score);
    const awayScore = Number(row.away_score);
    const actualHome = homeScore > awayScore ? 1 : homeScore === awayScore ? 0.5 : 0;
    const change = kFactor * (actualHome - expectedHome);
    home.rating += change;
    away.rating -= change;
    home.matches++;
    away.matches++;
    priorLeagueMatches++;
  }

  const home = ratings.get(homeKey);
  const away = ratings.get(awayKey);
  if (!home || !away || home.matches < minimumMatches || away.matches < minimumMatches) return null;
  const homeExpectation = 1 /
    (1 + Math.pow(10, -((home.rating + homeAdvantage - away.rating) / 400)));
  if (!Number.isFinite(homeExpectation) || homeExpectation <= 0 || homeExpectation >= 1) return null;
  return {
    home_expectation: homeExpectation,
    home_rating: home.rating,
    away_rating: away.rating,
    home_matches: home.matches,
    away_matches: away.matches,
    prior_league_matches: priorLeagueMatches,
  };
}

export interface TeamFormSummary {
  team: string;
  /** Target kickoff used as the strict time reference for this summary. */
  as_of?: string | null;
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
  archive_matches: number;
  owner_verified_matches: number;
  avg_home_goals_for: number | null;
  avg_home_goals_against: number | null;
  avg_away_goals_for: number | null;
  avg_away_goals_against: number | null;
  xg_matches: number;
  avg_xg_for: number | null;
  avg_xg_against: number | null;
  avg_home_xg_for: number | null;
  avg_home_xg_against: number | null;
  avg_away_xg_for: number | null;
  avg_away_xg_against: number | null;
  last5: RecentTeamGame[];
  last10: RecentTeamGame[];
  /** All matches actually included in the team's model averages. */
  recent_matches: RecentTeamGame[];
}

/** Optional experimental settings; omitting them preserves the production baseline. */
export interface PoissonModelOptions {
  /** Exponential decay half-life in days. Recent matches receive more weight. */
  recency_half_life_days?: number;
  /** Prior strength (in effective matches) used to shrink venue rates toward overall team rates. */
  venue_shrinkage_matches?: number;
  /** Experimental Dixon-Coles low-score dependence parameter; omitted means independent Poisson. */
  dixon_coles_rho?: number;
  /** Experimental scalar temperature for 1X2 probabilities; omitted keeps the live baseline. */
  probability_temperature?: number;
  /** Experimental binary temperature for GOALS probabilities only; omitted keeps the live baseline. */
  goal_probability_temperature?: number;
  /** Expected home score (win + half draw) from a league-specific chronological Elo rating. */
  elo_home_expectation?: number;
  /** Optional blend weight for chronological Elo; 0..0.5. */
  elo_blend_weight?: number;
  /** Experimental xG blend weight; requires >=4 complete xG games for both teams. Never set in live scans. */
  xg_blend_weight?: number;
  /** League-average goals scored by home teams, calculated strictly before target kickoff. */
  league_home_goals_avg?: number;
  /** League-average goals scored by away teams, calculated strictly before target kickoff. */
  league_away_goals_avg?: number;
}

export interface ModelMarketPick {
  market: "1X2" | "DOUBLE_CHANCE" | "GOALS";
  selection: string;
  probability: number;
  expected_home_goals: number;
  expected_away_goals: number;
  expected_total_goals: number;
  model_method: "POISSON_VERIFIED_RESULTS" | "POISSON_XG_EXPERIMENT";
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function finiteExpectedGoals(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value >= 0 && value <= 15 ? value : null;
}


export function summarizeTeamForm(
  rows: HistoricalMatchRow[],
  team: string,
  asOf?: string | number,
  maxAgeMs?: number,
  targetCountry?: string | null,
  maxMatches = 10,
  targetCompetition?: string | null,
): TeamFormSummary {
  const games: RecentTeamGame[] = [];
  const asOfMs = asOf == null ? null : typeof asOf === "number" ? asOf : Date.parse(asOf);
  const normalizeCountry = (value: string | null | undefined) => String(value ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const canonicalCountry = (value: string | null | undefined) => {
    const key = normalizeCountry(value);
    const aliases: Record<string, string> = {
      "usa": "united states",
      "u s a": "united states",
      "united states of america": "united states",
      "turkiye": "turkey",
      "bosnia and herzegovina": "bosnia herzegovina",
      "bosnia herzegovina": "bosnia herzegovina",
      "czechia": "czech republic",
      "republic of ireland": "ireland",
      "fyrom": "north macedonia",
      "macedonia": "north macedonia",
      "republic of moldova": "moldova",
    };
    return aliases[key] ?? key;
  };
  const expectedCountry = canonicalCountry(targetCountry);
  const normalizeCompetition = (value: string | null | undefined) => String(value ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const canonicalCompetition = (value: string | null | undefined, country: string) => {
    const key = normalizeCompetition(value);
    const aliases: Record<string, string> = {
      "brazil|serie a": "brasileirao serie a",
      "brazil|campeonato brasileiro serie a": "brasileirao serie a",
      "brazil|brasileirao serie a": "brasileirao serie a",
      "brazil|serie b": "brasileirao serie b",
      "brazil|campeonato brasileiro serie b": "brasileirao serie b",
      "brazil|brasileirao serie b": "brasileirao serie b",
      "argentina|primera division": "primera division argentina",
      "argentina|argentina primera division": "primera division argentina",
      "argentina|primera division argentina": "primera division argentina",
      "colombia|primera a": "primera a colombia",
      "colombia|liga betplay": "primera a colombia",
      "colombia|primera a colombia": "primera a colombia",
      "japan|j1": "j1 league",
      "japan|j1 league": "j1 league",
      "united states|mls": "major league soccer",
      "united states|major league soccer": "major league soccer",
      "china|china super league": "chinese super league",
      "china|chinese super league": "chinese super league",
      "turkey|turkish super lig": "super lig",
      "turkey|super lig": "super lig",
      "turkey|süper lig": "super lig",
      "australia|a league": "a league men",
      "australia|a league men": "a league men",
      "morocco|botola pro": "botola pro 1",
      "morocco|botola pro 1": "botola pro 1",
      "algeria|ligue 1": "algerian ligue 1",
      "algeria|algerian ligue 1": "algerian ligue 1",
      "saudi arabia|saudi professional league": "saudi pro league",
      "saudi arabia|saudi pro league": "saudi pro league",
      "israel|premier league": "israeli premier league",
      "israel|israeli premier league": "israeli premier league",
      "costa rica|primera division": "primera division costa rica",
      "costa rica|primera division costa rica": "primera division costa rica",
      "world|copa libertadores": "copa libertadores",
    };
    return aliases[country + "|" + key] ?? key;
  };
  const expectedCompetition = canonicalCompetition(targetCompetition, expectedCountry);
  const isGenericTargetCountry = new Set([
    "world", "international", "international clubs", "europe", "uefa", "unknown",
    "asia", "africa", "north america", "south america", "central america",
    "oceania", "caribbean", "caf", "afc", "concacaf", "ofc",
  ]).has(expectedCountry);
  // A small explicit set of senior continental club competitions uses a
  // non-domestic provider country such as "World". These rows may be used
  // only when the scan also supplies the exact competition label; all
  // domestic GLOBAL history remains isolated by its named country.
  const approvedGenericCountryCompetition = Boolean(
    isGenericTargetCountry &&
    expectedCompetition &&
    targetCountry &&
    targetCompetition &&
    isEligibleApiFootballGlobalTargetCompetition(targetCountry, targetCompetition, "Cup")
  );
  for (const row of rows) {
    if (!Number.isSafeInteger(row.home_score) || (row.home_score as number) < 0 ||
        !Number.isSafeInteger(row.away_score) || (row.away_score as number) < 0 ||
        !String(row.home_team ?? "").trim() || !String(row.away_team ?? "").trim()) continue;
    const rowCountry = canonicalCountry(row.country);
    // GLOBAL domestic fixtures use the same team's verified results from the
    // same country, including its league and domestic cup matches. Requiring
    // an identical competition here starved cup fixtures of useful league form
    // and lower-tier fixtures of promotion/relegation history. International
    // targets labelled World/UEFA/CAF still require the exact approved cup.
    if (isGenericTargetCountry && expectedCompetition &&
        canonicalCompetition(row.competition, expectedCountry) !== expectedCompetition) continue;
    const sharedArchiveRow = row.source_type === "EUROPEAN_ARCHIVE" || row.source_type === "GLOBAL_ARCHIVE";
    if (sharedArchiveRow) {
      if (!rowCountry || !expectedCountry || rowCountry !== expectedCountry) continue;
      if (isGenericTargetCountry &&
          !(row.source_type === "GLOBAL_ARCHIVE" && approvedGenericCountryCompetition)) continue;
    } else if (expectedCountry && isGenericTargetCountry) {
      // Never borrow a domestic country row for an international target.
      // For allowlisted continental club cups, both the generic country label
      // and the exact competition must match the target.
      if (!approvedGenericCountryCompetition || !rowCountry || rowCountry !== expectedCountry) continue;
    } else if (expectedCountry && (!rowCountry || rowCountry !== expectedCountry)) {
      // A domestic owner-verified result must carry the same explicit country
      // as the target fixture. Missing/unknown country is not permission to
      // merge same-named clubs across leagues or national associations.
      continue;
    }
    const kickoffMs = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoffMs)) continue;
    // Fail closed on near-overlapping fixtures: the score may not have been available
    // when the target match kicked off, even if the historical fixture had already started.
    if (asOfMs != null && (!Number.isFinite(asOfMs) || kickoffMs + MINIMUM_RESULT_AVAILABILITY_DELAY_MS >= asOfMs)) continue;
    if (asOfMs != null && maxAgeMs != null &&
        (!Number.isFinite(maxAgeMs) || maxAgeMs < 0 || asOfMs - kickoffMs > maxAgeMs)) continue;
    const isHome = teamNamesMatch(row.home_team, team);
    const isAway = teamNamesMatch(row.away_team, team);
    // A row matching the requested team on both sides is not a valid team form observation.
    if (isHome === isAway) continue;
    const homeScore = row.home_score as number;
    const awayScore = row.away_score as number;
    const goalsFor = isHome ? homeScore : awayScore;
    const goalsAgainst = isHome ? awayScore : homeScore;
    const homeXg = finiteExpectedGoals(row.home_expected_goals);
    const awayXg = finiteExpectedGoals(row.away_expected_goals);
    const xgFor = homeXg == null || awayXg == null ? null : isHome ? homeXg : awayXg;
    const xgAgainst = homeXg == null || awayXg == null ? null : isHome ? awayXg : homeXg;
    games.push({
      source_match_id: row.id,
      date: row.kickoff_at ?? "",
      opponent: isHome ? row.away_team : row.home_team,
      venue: isHome ? "HOME" : "AWAY",
      goals_for: goalsFor,
      goals_against: goalsAgainst,
      expected_goals_for: xgFor,
      expected_goals_against: xgAgainst,
      result: goalsFor > goalsAgainst ? "W" : goalsFor === goalsAgainst ? "D" : "L",
      ...(row.source_type ? { source_type: row.source_type } : {}),
    });
  }
  games.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const safeMaxMatches = Number.isSafeInteger(maxMatches) ? Math.max(1, Math.min(80, maxMatches)) : 10;
  const recent = games.slice(0, safeMaxMatches);
  const homeGames = recent.filter((game) => game.venue === "HOME");
  const awayGames = recent.filter((game) => game.venue === "AWAY");
  const goalsFor = recent.map((game) => game.goals_for);
  const goalsAgainst = recent.map((game) => game.goals_against);
  const homeFor = homeGames.map((game) => game.goals_for);
  const homeAgainst = homeGames.map((game) => game.goals_against);
  const awayFor = awayGames.map((game) => game.goals_for);
  const awayAgainst = awayGames.map((game) => game.goals_against);
  const xgGames = recent.filter((game) =>
    finiteExpectedGoals(game.expected_goals_for) != null &&
    finiteExpectedGoals(game.expected_goals_against) != null
  );
  const homeXgGames = xgGames.filter((game) => game.venue === "HOME");
  const awayXgGames = xgGames.filter((game) => game.venue === "AWAY");
  const xgFor = xgGames.map((game) => game.expected_goals_for as number);
  const xgAgainst = xgGames.map((game) => game.expected_goals_against as number);

  const latestRecentMs = recent.reduce((latest, game) => Math.max(latest, Date.parse(game.date)), Number.NEGATIVE_INFINITY);
  const referenceMs = asOfMs != null && Number.isFinite(asOfMs) ? asOfMs : latestRecentMs;

  return {
    team,
    as_of: Number.isFinite(referenceMs) ? new Date(referenceMs).toISOString() : null,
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
    archive_matches: recent.filter((game) => game.source_type === "EUROPEAN_ARCHIVE" || game.source_type === "GLOBAL_ARCHIVE").length,
    owner_verified_matches: recent.filter((game) => game.source_type !== "EUROPEAN_ARCHIVE" && game.source_type !== "GLOBAL_ARCHIVE").length,
    avg_home_goals_for: average(homeFor),
    avg_home_goals_against: average(homeAgainst),
    avg_away_goals_for: average(awayFor),
    avg_away_goals_against: average(awayAgainst),
    xg_matches: xgGames.length,
    avg_xg_for: average(xgFor),
    avg_xg_against: average(xgAgainst),
    avg_home_xg_for: average(homeXgGames.map((game) => game.expected_goals_for as number)),
    avg_home_xg_against: average(homeXgGames.map((game) => game.expected_goals_against as number)),
    avg_away_xg_for: average(awayXgGames.map((game) => game.expected_goals_for as number)),
    avg_away_xg_against: average(awayXgGames.map((game) => game.expected_goals_against as number)),
    last5: recent.slice(0, 5),
    last10: recent.slice(0, 10),
    recent_matches: recent,
  };
}

function poisson(lambda: number, maxGoals = 15): number[] {
  const safeLambda = Math.max(0.05, Math.min(5, lambda));
  const values = [Math.exp(-safeLambda)];
  for (let goals = 1; goals <= maxGoals; goals += 1) {
    values.push((values[goals - 1] ?? 0) * safeLambda / goals);
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  values[maxGoals] = (values[maxGoals] ?? 0) + Math.max(0, 1 - total);
  return values;
}

export function roundProbability(value: number): number {
  // Retain six decimal places in percentage points for EV/threshold decisions.
  // The UI can display one decimal, but the model must not decide from a rounded P.
  const percentage = Math.max(0, Math.min(1, value)) * 100;
  return Math.round(percentage * 1_000_000) / 1_000_000;
}

function dixonColesTau(
  homeGoals: number,
  awayGoals: number,
  homeRate: number,
  awayRate: number,
  rho: number,
): number {
  if (homeGoals === 0 && awayGoals === 0) return 1 - homeRate * awayRate * rho;
  if (homeGoals === 0 && awayGoals === 1) return 1 + homeRate * rho;
  if (homeGoals === 1 && awayGoals === 0) return 1 + awayRate * rho;
  if (homeGoals === 1 && awayGoals === 1) return 1 - rho;
  return 1;
}

type GoalField = "goals_for" | "goals_against" | "expected_goals_for" | "expected_goals_against";

interface WeightedGoalStats {
  weighted_sum: number;
  weight_sum: number;
  mean: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Historical result feeds do not consistently expose the final-whistle/score-availability time.
// A kickoff alone is not proof that its final score was known to a later same-day fixture.
const MINIMUM_RESULT_AVAILABILITY_DELAY_MS = 3 * 60 * 60 * 1000;

function weightedGoalStats(
  games: RecentTeamGame[],
  field: GoalField,
  referenceMs: number,
  halfLifeDays: number,
): WeightedGoalStats | null {
  let weightedSum = 0;
  let weightSum = 0;
  for (const game of games) {
    const kickoffMs = Date.parse(game.date);
    if (!Number.isFinite(kickoffMs) || kickoffMs > referenceMs) continue;
    const ageDays = Math.max(0, (referenceMs - kickoffMs) / DAY_MS);
    const weight = Math.pow(0.5, ageDays / halfLifeDays);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    const rawValue = game[field];
    if (rawValue == null || !Number.isFinite(rawValue) || rawValue < 0) continue;
    weightedSum += rawValue * weight;
    weightSum += weight;
  }
  if (weightSum <= 0) return null;
  return { weighted_sum: weightedSum, weight_sum: weightSum, mean: weightedSum / weightSum };
}

function recencyAdjustedVenueAverage(
  form: TeamFormSummary,
  venue: "HOME" | "AWAY",
  field: GoalField,
  halfLifeDays: number,
  shrinkageMatches: number,
): number | null {
  const referenceMs = Date.parse(String(form.as_of ?? ""));
  if (!Number.isFinite(referenceMs)) return null;
  const overall = weightedGoalStats(form.recent_matches, field, referenceMs, halfLifeDays);
  if (!overall) return null;
  const venueStats = weightedGoalStats(form.recent_matches.filter((game) => game.venue === venue), field, referenceMs, halfLifeDays);
  if (!venueStats) return overall.mean;
  const priorWeight = Math.max(0, Math.min(20, shrinkageMatches));
  return (venueStats.weighted_sum + overall.mean * priorWeight) / (venueStats.weight_sum + priorWeight);
}

export function calculatePoissonPicks(
  home: TeamFormSummary,
  away: TeamFormSummary,
  options?: PoissonModelOptions,
): ModelMarketPick[] {
  if (home.matches < 3 || away.matches < 3 ||
      home.avg_goals_for == null || home.avg_goals_against == null ||
      away.avg_goals_for == null || away.avg_goals_against == null) {
    return [];
  }

  const requestedHalfLife = options?.recency_half_life_days;
  const halfLifeDays = requestedHalfLife != null && Number.isFinite(requestedHalfLife) &&
    requestedHalfLife > 0 && requestedHalfLife <= 3650 ? requestedHalfLife : null;
  const shrinkageMatches = Number.isFinite(options?.venue_shrinkage_matches)
    ? Math.max(0, Math.min(20, options?.venue_shrinkage_matches ?? 4)) : 4;
  const homeScoring = halfLifeDays != null
    ? recencyAdjustedVenueAverage(home, "HOME", "goals_for", halfLifeDays, shrinkageMatches) ?? home.avg_home_goals_for ?? home.avg_goals_for
    : home.avg_home_goals_for ?? home.avg_goals_for;
  const awayConceding = halfLifeDays != null
    ? recencyAdjustedVenueAverage(away, "AWAY", "goals_against", halfLifeDays, shrinkageMatches) ?? away.avg_away_goals_against ?? away.avg_goals_against
    : away.avg_away_goals_against ?? away.avg_goals_against;
  const awayScoring = halfLifeDays != null
    ? recencyAdjustedVenueAverage(away, "AWAY", "goals_for", halfLifeDays, shrinkageMatches) ?? away.avg_away_goals_for ?? away.avg_goals_for
    : away.avg_away_goals_for ?? away.avg_goals_for;
  const homeConceding = halfLifeDays != null
    ? recencyAdjustedVenueAverage(home, "HOME", "goals_against", halfLifeDays, shrinkageMatches) ?? home.avg_home_goals_against ?? home.avg_goals_against
    : home.avg_home_goals_against ?? home.avg_goals_against;
  const leagueHome = options?.league_home_goals_avg;
  const leagueAway = options?.league_away_goals_avg;
  const hasLeagueBaseline = Number.isFinite(leagueHome) && Number.isFinite(leagueAway) &&
    (leagueHome ?? 0) >= 0.3 && (leagueHome ?? 0) <= 4.5 &&
    (leagueAway ?? 0) >= 0.2 && (leagueAway ?? 0) <= 4.0;
  const requestedXgWeight = options?.xg_blend_weight;
  const xgBlendWeight = requestedXgWeight != null && Number.isFinite(requestedXgWeight) &&
    requestedXgWeight >= 0.05 && requestedXgWeight <= 0.5 ? requestedXgWeight : null;
  if (xgBlendWeight != null &&
      (home.xg_matches < 4 || away.xg_matches < 4 ||
       home.avg_xg_for == null || home.avg_xg_against == null ||
       away.avg_xg_for == null || away.avg_xg_against == null)) return [];

  let homeRate: number;
  let awayRate: number;
  if (hasLeagueBaseline) {
    // Multiplicative attack/defence strengths relative to the target league.
    // Venue rates are shrunk toward the league mean so small home/away samples
    // do not produce extreme multipliers.
    const priorMatches = shrinkageMatches;
    const relativeStrength = (observedRate: number | null, observations: number, priorMean: number) => {
      if (!Number.isFinite(observedRate) || !Number.isFinite(priorMean) || priorMean <= 0) return 1;
      const sampleSize = Number.isFinite(observations) ? Math.max(0, observations) : 0;
      const shrunkRate = ((observedRate as number) * sampleSize + priorMean * priorMatches) /
        (sampleSize + priorMatches);
      return Math.max(0.2, Math.min(3.0, shrunkRate / priorMean));
    };
    const homeAttack = relativeStrength(home.avg_home_goals_for ?? home.avg_goals_for, home.home_matches, leagueHome as number);
    const awayDefence = relativeStrength(away.avg_away_goals_against ?? away.avg_goals_against, away.away_matches, leagueHome as number);
    const awayAttack = relativeStrength(away.avg_away_goals_for ?? away.avg_goals_for, away.away_matches, leagueAway as number);
    const homeDefence = relativeStrength(home.avg_home_goals_against ?? home.avg_goals_against, home.home_matches, leagueAway as number);
    homeRate = Math.max(0.2, Math.min(3.8, (leagueHome as number) * homeAttack * awayDefence));
    awayRate = Math.max(0.2, Math.min(3.8, (leagueAway as number) * awayAttack * homeDefence));
  } else {
    // Original independent-Poisson baseline; unchanged unless league means are supplied.
    homeRate = Math.max(0.2, Math.min(3.8, ((homeScoring + awayConceding) / 2) * 1.06));
    awayRate = Math.max(0.2, Math.min(3.8, (awayScoring + homeConceding) / 2));
  }

  if (xgBlendWeight != null) {
    const xgHomeScoring = halfLifeDays != null
      ? recencyAdjustedVenueAverage(home, "HOME", "expected_goals_for", halfLifeDays, shrinkageMatches) ?? home.avg_home_xg_for ?? home.avg_xg_for!
      : home.avg_home_xg_for ?? home.avg_xg_for!;
    const xgAwayConceding = halfLifeDays != null
      ? recencyAdjustedVenueAverage(away, "AWAY", "expected_goals_against", halfLifeDays, shrinkageMatches) ?? away.avg_away_xg_against ?? away.avg_xg_against!
      : away.avg_away_xg_against ?? away.avg_xg_against!;
    const xgAwayScoring = halfLifeDays != null
      ? recencyAdjustedVenueAverage(away, "AWAY", "expected_goals_for", halfLifeDays, shrinkageMatches) ?? away.avg_away_xg_for ?? away.avg_xg_for!
      : away.avg_away_xg_for ?? away.avg_xg_for!;
    const xgHomeConceding = halfLifeDays != null
      ? recencyAdjustedVenueAverage(home, "HOME", "expected_goals_against", halfLifeDays, shrinkageMatches) ?? home.avg_home_xg_against ?? home.avg_xg_against!
      : home.avg_home_xg_against ?? home.avg_xg_against!;
    const xgHomeRate = Math.max(0.2, Math.min(3.8, ((xgHomeScoring + xgAwayConceding) / 2) * 1.06));
    const xgAwayRate = Math.max(0.2, Math.min(3.8, (xgAwayScoring + xgHomeConceding) / 2));
    homeRate = Math.max(0.2, Math.min(3.8, homeRate * (1 - xgBlendWeight) + xgHomeRate * xgBlendWeight));
    awayRate = Math.max(0.2, Math.min(3.8, awayRate * (1 - xgBlendWeight) + xgAwayRate * xgBlendWeight));
  }
  const homeDistribution = poisson(homeRate);
  const awayDistribution = poisson(awayRate);
  const requestedRho = options?.dixon_coles_rho;
  // With the rate bounds above, this conservative interval keeps all four
  // low-score correction factors positive and avoids invalid probabilities.
  const dixonColesRho = requestedRho != null && Number.isFinite(requestedRho) &&
    requestedRho >= -0.2 && requestedRho <= 0.05 ? requestedRho : null;
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let bothScore = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let probabilityMass = 0;

  for (let h = 0; h < homeDistribution.length; h += 1) {
    for (let a = 0; a < awayDistribution.length; a += 1) {
      const independentProbability = (homeDistribution[h] ?? 0) * (awayDistribution[a] ?? 0);
      const tau = dixonColesRho == null ? 1 : dixonColesTau(h, a, homeRate, awayRate, dixonColesRho);
      const probability = independentProbability * tau;
      if (!Number.isFinite(probability) || probability < 0) continue;
      probabilityMass += probability;
      if (h > a) homeWin += probability;
      else if (h === a) draw += probability;
      else awayWin += probability;
      if (h > 0 && a > 0) bothScore += probability;
      if (h + a > 1) over15 += probability;
      if (h + a > 2) over25 += probability;
      if (h + a > 3) over35 += probability;
    }
  }

  if (!Number.isFinite(probabilityMass) || probabilityMass <= 0) return [];
  if (dixonColesRho != null) {
    homeWin /= probabilityMass;
    draw /= probabilityMass;
    awayWin /= probabilityMass;
    bothScore /= probabilityMass;
    over15 /= probabilityMass;
    over25 /= probabilityMass;
    over35 /= probabilityMass;
  }

  // Optional league-Elo experiment: the historical Elo expectation includes half a draw.
  // Retain the Poisson draw probability and use Elo only to redistribute decisive outcomes.
  // No option means the production Poisson baseline is unchanged.
  const eloHomeExpectation = options?.elo_home_expectation;
  const requestedEloWeight = options?.elo_blend_weight;
  const eloWeight = requestedEloWeight != null && Number.isFinite(requestedEloWeight) &&
    requestedEloWeight >= 0 && requestedEloWeight <= 0.5 ? requestedEloWeight : 0;
  if (eloWeight > 0 && eloHomeExpectation != null && Number.isFinite(eloHomeExpectation) &&
      eloHomeExpectation >= 0 && eloHomeExpectation <= 1 && draw < 1) {
    const decisiveMass = 1 - draw;
    const homeDecisiveShare = Math.max(0, Math.min(1, (eloHomeExpectation - draw / 2) / decisiveMass));
    const eloHomeWin = decisiveMass * homeDecisiveShare;
    const eloAwayWin = decisiveMass * (1 - homeDecisiveShare);
    homeWin = homeWin * (1 - eloWeight) + eloHomeWin * eloWeight;
    awayWin = awayWin * (1 - eloWeight) + eloAwayWin * eloWeight;
  }

  // Temperature calibration is an opt-in 1X2-only experiment. T>1 softens
  // overconfident probabilities; T<1 sharpens them. Double Chance is then
  // recomputed from the calibrated 1X2 values. Goal-market probabilities stay
  // on the base Poisson distribution because they need their own calibration test.
  const requestedTemperature = options?.probability_temperature;
  const temperature = requestedTemperature != null && Number.isFinite(requestedTemperature) &&
    requestedTemperature >= 0.5 && requestedTemperature <= 2.5 ? requestedTemperature : null;
  if (temperature != null && temperature !== 1) {
    const scaled = [homeWin, draw, awayWin].map((probability) => Math.pow(Math.max(0, probability), 1 / temperature));
    const scaledTotal = scaled.reduce((sum, probability) => sum + probability, 0);
    if (Number.isFinite(scaledTotal) && scaledTotal > 0) {
      homeWin = (scaled[0] ?? 0) / scaledTotal;
      draw = (scaled[1] ?? 0) / scaledTotal;
      awayWin = (scaled[2] ?? 0) / scaledTotal;
    }
  }

  // Calibrate each complementary GOALS market pair on its own. This is separate
  // from 1X2 temperature because goal markets have a different error profile.
  // T>1 softens overconfident binary probabilities; T<1 sharpens them.
  const requestedGoalTemperature = options?.goal_probability_temperature;
  const goalTemperature = requestedGoalTemperature != null &&
    Number.isFinite(requestedGoalTemperature) &&
    requestedGoalTemperature >= 0.5 && requestedGoalTemperature <= 2.5
      ? requestedGoalTemperature
      : null;
  const calibrateGoalProbability = (probability: number): number => {
    if (goalTemperature == null || goalTemperature === 1) return probability;
    const bounded = Math.max(1e-9, Math.min(1 - 1e-9, probability));
    const logOdds = Math.log(bounded / (1 - bounded));
    return 1 / (1 + Math.exp(-logOdds / goalTemperature));
  };
  const calibratedBothScore = calibrateGoalProbability(bothScore);
  const calibratedOver15 = calibrateGoalProbability(over15);
  const calibratedOver25 = calibrateGoalProbability(over25);
  const calibratedOver35 = calibrateGoalProbability(over35);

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
    { selection: "BTTS_YES", probability: calibratedBothScore },
    { selection: "BTTS_NO", probability: 1 - calibratedBothScore },
    { selection: "OVER_1.5", probability: calibratedOver15 },
    { selection: "UNDER_1.5", probability: 1 - calibratedOver15 },
    { selection: "OVER_2.5", probability: calibratedOver25 },
    { selection: "UNDER_2.5", probability: 1 - calibratedOver25 },
    { selection: "OVER_3.5", probability: calibratedOver35 },
    { selection: "UNDER_3.5", probability: 1 - calibratedOver35 },
  ].sort((a, b) => b.probability - a.probability);

  const common = {
    expected_home_goals: Math.round(homeRate * 100) / 100,
    expected_away_goals: Math.round(awayRate * 100) / 100,
    expected_total_goals: Math.round((homeRate + awayRate) * 100) / 100,
    model_method: xgBlendWeight == null ? "POISSON_VERIFIED_RESULTS" as const : "POISSON_XG_EXPERIMENT" as const,
  };
  return [
    ...outcomes.map((pick) => ({
      market: "1X2" as const,
      selection: pick.selection,
      probability: roundProbability(pick.probability),
      ...common,
    })),
    ...doubleChance.map((pick) => ({
      market: "DOUBLE_CHANCE" as const,
      selection: pick.selection,
      probability: roundProbability(pick.probability),
      ...common,
    })),
    ...goals.map((pick) => ({
      market: "GOALS" as const,
      selection: pick.selection,
      probability: roundProbability(pick.probability),
      ...common,
    })),
  ];
}

export function modelCoverage(home: TeamFormSummary, away: TeamFormSummary): number {
  return Math.min(75, Math.min(home.matches, away.matches) * 15);
}

export function expectedValuePercent(probability: number, odds: number): number {
  if (!Number.isFinite(probability) || !Number.isFinite(odds) || odds <= 1) return Number.NEGATIVE_INFINITY;
  return Math.round(((probability / 100) * odds - 1) * 10000) / 100;
}
