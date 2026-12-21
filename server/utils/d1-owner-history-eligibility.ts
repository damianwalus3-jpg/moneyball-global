import {
  isEligibleApiFootballSeniorCompetition,
  isEligibleDomesticSeniorLeague,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import {
  isExcludedSeniorTeam,
  isMenGender,
  isWomensTeam,
} from "../../supabase/functions/_shared/team-normalization";

export interface OwnerVerifiedHistorySourceRecord {
  source?: unknown;
  gender?: unknown;
  country?: unknown;
  competition?: unknown;
  home_team?: unknown;
  away_team?: unknown;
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
