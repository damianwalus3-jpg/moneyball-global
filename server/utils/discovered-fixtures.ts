import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import { isEligibleApiFootballSeniorCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { findMatchingTeamFixtureInScope } from "./api-football-team-matching";

export interface DiscoveredDayFixture {
  external_id: string;
  source: string;
  competition: string | null;
  country: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: string;
}

/** Convert a persisted app-discovered match into a safe same-day European fixture. */
export function mapStoredDiscoveredFixture(
  value: Record<string, unknown>,
  day: string,
): DiscoveredDayFixture | null {
  const externalId = String(value["external_id"] ?? "").trim();
  const source = String(value["source"] ?? "").trim();
  const competition = String(value["competition"] ?? "").trim();
  const country = String(value["country"] ?? "").trim();
  const home = String(value["home_team"] ?? "").trim();
  const away = String(value["away_team"] ?? "").trim();
  const kickoffAt = new Date(String(value["kickoff_at"] ?? ""));
  const gender = String(value["gender"] ?? "").trim().toLowerCase();
  if (!externalId || !source || source === "API-Football-History" ||
      !competition || !country || !home || !away || home === away ||
      !Number.isFinite(kickoffAt.getTime()) || brusselsFixtureDate(kickoffAt) !== day ||
      (gender && !["men", "male", "mens", "m"].includes(gender))) return null;

  const competitionType = /\\b(?:cup|copa|coppa|kupa|coupe|puchar|pokal|trophy|supercup|super cup|shield|taca)\\b/i.test(competition)
    ? "cup" : "league";
  if (!isGeographicEuropeCountry(country) ||
      !isEligibleApiFootballSeniorCompetition(country, competition, competitionType) ||
      isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
      isWomensTeam(home + " " + away + " " + competition)) return null;

  return {
    external_id: externalId, source, competition, country, gender: "men",
    home_team: home, away_team: away, kickoff_at: kickoffAt.toISOString(),
    kickoff_date: day, status: String(value["status"] ?? "scheduled").trim().toLowerCase() || "scheduled",
  };
}

function brusselsFixtureDate(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
}

/** Keep primary-provider rows, then append only genuinely new discovered fixtures. */
export function mergeDiscoveredDayFixtures(
  primary: DiscoveredDayFixture[],
  discovered: DiscoveredDayFixture[],
): { fixtures: DiscoveredDayFixture[]; considered: number; added: number; duplicates: number } {
  const fixtures = [...primary];
  const exact = new Set(fixtures.map((item) => item.source + ":" + item.external_id));
  let added = 0;
  let duplicates = 0;
  for (const candidate of discovered) {
    const key = candidate.source + ":" + candidate.external_id;
    if (exact.has(key) || findMatchingTeamFixtureInScope(
      candidate.home_team, candidate.away_team, Date.parse(candidate.kickoff_at),
      candidate.country, candidate.competition, fixtures,
    )) {
      duplicates++;
      continue;
    }
    exact.add(key);
    fixtures.push(candidate);
    added++;
  }
  return { fixtures, considered: discovered.length, added, duplicates };
}
