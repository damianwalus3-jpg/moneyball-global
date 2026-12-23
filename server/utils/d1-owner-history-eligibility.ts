import {
  isEligibleApiFootballGlobalTargetCompetition,
  isEligibleApiFootballSeniorCompetition,
  isEligibleDomesticSeniorLeague,
  isEligibleDomesticTopTwoLeague,
  isEligibleOpenMatchdayTier,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { EUROPEAN_ARCHIVE_HISTORY_START_AT, GLOBAL_ARCHIVE_HISTORY_START_AT } from "./d1-european-archive-history";

export type OwnerVerifiedHistoryScope = "europe" | "global";

const EUROPEAN_OWNER_HISTORY_SOURCES = [
  "footynomad",
  "api-football",
  "api-football-history",
] as const;

const GLOBAL_OWNER_HISTORY_SOURCES = [
  ...EUROPEAN_OWNER_HISTORY_SOURCES,
  "api-football-global-history",
  "openmatchday",
] as const;

/** Keep source retrieval aligned with the strict per-scope history predicates. */
export function getOwnerVerifiedHistorySources(
  scanScope: OwnerVerifiedHistoryScope,
): readonly string[] {
  return scanScope === "global"
    ? GLOBAL_OWNER_HISTORY_SOURCES
    : EUROPEAN_OWNER_HISTORY_SOURCES;
}

/** GLOBAL may use the approved 2024+ world archive; EUROPA keeps its existing 2025+ window. */
export function getOwnerVerifiedHistoryStartAt(
  scanScope: OwnerVerifiedHistoryScope,
): string {
  return scanScope === "global" ? GLOBAL_ARCHIVE_HISTORY_START_AT : EUROPEAN_ARCHIVE_HISTORY_START_AT;
}
import { isEuropeanFootballCountry, isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import {
  isExcludedSeniorTeam,
  isMenGender,
  isWomensTeam,
} from "../../supabase/functions/_shared/team-normalization";

export interface OwnerVerifiedHistorySourceRecord {
  source?: unknown;
  external_id?: unknown;
  gender?: unknown;
  country?: unknown;
  competition?: unknown;
  home_team?: unknown;
  away_team?: unknown;
}

export interface ApiFootballHistoryLookupRecord {
  scan_scope: "europe" | "global";
  country?: unknown;
  competition?: unknown;
  league_type?: unknown;
  home_team?: unknown;
  away_team?: unknown;
  gender?: unknown;
}

/** Strict server-side mirror of the browser's API-Football history filter. */
export function isEligibleApiFootballHistoryLookupRecord(
  row: ApiFootballHistoryLookupRecord,
): boolean {
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const leagueType = String(row.league_type ?? "").trim();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();
  if (!isMenGender(row.gender ?? "men") || !country || !competition ||
      !home || !away || home === away ||
      isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
      isWomensTeam(home + " " + away + " " + competition)) return false;

  if (row.scan_scope === "global") {
    return isEligibleApiFootballGlobalTargetCompetition(country, competition, leagueType);
  }
  return isEuropeanFootballCountry(country) &&
    isEligibleApiFootballSeniorCompetition(country, competition, leagueType || "League");
}


/**
 * Owner-verified results are only model history when their original fixture
 * belongs to the same explicit scope as today's scan. A verified score alone
 * is not enough: cup, international, women's, youth, reserve, unknown-source,
 * countryless and unknown-gender records must not leak into a league forecast.
 *
 * API-Football records use the provider's League classification, which is
 * intentionally broader than our local league-name catalogue. FootyNomad uses
 * the established local senior-domestic competition classifier.
 */
export function isEligibleOwnerVerifiedHistoryRecord(
  row: OwnerVerifiedHistorySourceRecord,
): boolean {
  const source = String(row.source ?? "").trim().toLowerCase();
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();

  if (!isMenGender(row.gender) ||
      !country || !isGeographicEuropeCountry(country) ||
      !competition || !home || !away || home === away ||
      isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
      isWomensTeam(home + " " + away + " " + competition)) return false;

  if (source === "footynomad") {
    return isEligibleDomesticSeniorLeague(country, competition);
  }
  if (source === "api-football" || source === "api-football-history") {
    return isEligibleApiFootballSeniorCompetition(country, competition, "league");
  }
  return false;
}


/**
 * Global Beta may use owner-verified history from any named country, but it
 * still requires explicit senior-men metadata and exact country matching in
 * summarizeTeamForm. European/open-source records retain their existing gate.
 */
export function isEligibleOwnerVerifiedGlobalHistoryRecord(
  row: OwnerVerifiedHistorySourceRecord,
): boolean {
  const source = String(row.source ?? "").trim().toLowerCase();
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();

  if (!isMenGender(row.gender) || !country || !competition ||
      !home || !away || home === away ||
      isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
      isWomensTeam(home + " " + away + " " + competition)) return false;

  if (source === "footynomad") {
    return isEligibleApiFootballGlobalTargetCompetition(country, competition, /\b(?:cup|copa|coppa|pokal|coupe|taça|puchar|kupa|trophy|shield)\b/i.test(competition) ? "Cup" : "League");
  }
  if (source === "openmatchday") {
    // The provider folder carries the actual tier. Require both the source's
    // tier-1/tier-2 identifier and the reviewed country/competition catalogue;
    // a name such as "Premier Division" alone can also describe regional tiers.
    return isEligibleOpenMatchdayTier(row.external_id) &&
      isEligibleDomesticTopTwoLeague(country, competition);
  }
  if (source === "api-football" || source === "api-football-history" || source === "api-football-global-history") {
    const internationalClub = /\b(?:uefa champions league|uefa europa league|uefa europa conference league|uefa conference league|afc champions league|caf champions league|concacaf champions cup|copa libertadores|copa sudamericana|ofc champions league|fifa club world cup)\b/i.test(competition);
    const cup = internationalClub || /\b(?:cup|copa|coppa|pokal|coupe|taça|puchar|kupa|trophy|shield)\b/i.test(competition);
    return isEligibleApiFootballGlobalTargetCompetition(country, competition, cup ? "Cup" : "League");
  }
  return false;
}
