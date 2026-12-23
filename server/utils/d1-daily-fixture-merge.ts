import { findMatchingTeamFixtureInScope } from "./api-football-team-matching";
import { addCalendarDaysToDayKey } from "../../src/lib/time";
import { getGlobalCompetitionTypeFromName, isEligibleApiFootballGlobalTargetCompetition, isEligibleApiFootballSeniorCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isMenGender, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

export interface DailyEuropeanFixture {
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

export interface SupplementalFixtureMergeResult<T extends DailyEuropeanFixture> {
  fixtures: T[];
  supplemental_received: number;
  supplemental_added: number;
  supplemental_duplicates: number;
}

/** Map a previously persisted app-discovered match into today's safe analysis set. */
function mapPersistedDailyFixtureInScope(
  value: Record<string, unknown>,
  day: string,
  scanScope: "europe" | "global",
  windowDays = 1,
): DailyEuropeanFixture | null {
  const external_id = String(value["external_id"] ?? "").trim();
  const source = String(value["source"] ?? "").trim();
  const competition = String(value["competition"] ?? "").trim() ||
    String(value["league"] ?? "").trim();
  const country = String(value["country"] ?? "").trim();
  const home_team = String(value["home_team"] ?? "").trim();
  const away_team = String(value["away_team"] ?? "").trim();
  const gender = String(value["gender"] ?? "").trim();
  const kickoff = new Date(String(value["kickoff_at"] ?? ""));
  if (!external_id || !source || source === "API-Football-History" ||
      !competition || !country || !home_team || !away_team || home_team === away_team ||
      !Number.isFinite(kickoff.getTime()) || !isMenGender(gender) ||
      isExcludedSeniorTeam(home_team) || isExcludedSeniorTeam(away_team) ||
      isWomensTeam(home_team + " " + away_team + " " + competition)) return null;

  const kickoff_date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(kickoff);
  const endDay = addCalendarDaysToDayKey(day, scanScope === "global" ? windowDays - 1 : 0);
  if (kickoff_date < day || kickoff_date > endDay) return null;

  const cupMarker = /\b(?:cup|copa|coppa|kupa|coupe|puchar|pokal|trophy|supercup|super cup|shield|taca)\b/i;
  const competitionType = scanScope === "global"
    ? getGlobalCompetitionTypeFromName(competition)
    : cupMarker.test(competition) ? "cup" : "league";
  const eligible = scanScope === "global"
    ? isEligibleApiFootballGlobalTargetCompetition(country, competition, competitionType)
    : isEligibleApiFootballSeniorCompetition(country, competition, competitionType);
  if (!eligible) return null;

  const rawStatus = String(value["status"] ?? "scheduled").trim().toLowerCase();
  const status = ["scheduled", "not started", "not_started", "ns", "fixture", "upcoming"].includes(rawStatus)
    ? "scheduled"
    : ["tbd", "time_to_be_defined", "time to be defined", "to be defined"].includes(rawStatus)
      ? "time_to_be_defined"
      : ["live", "inplay", "in_play", "1h", "2h", "ht", "et", "bt", "susp", "suspended"].includes(rawStatus)
        ? "live"
        : ["finished", "ft", "aet", "pen", "final", "ended"].includes(rawStatus)
          ? "finished"
          : ["pst", "postponed"].includes(rawStatus)
            ? "postponed"
            : ["canc", "cancelled", "canceled"].includes(rawStatus)
              ? "cancelled"
              : ["abd", "abandoned"].includes(rawStatus)
                ? "abandoned"
                : rawStatus || "unknown";

  return {
    external_id,
    source,
    competition,
    country,
    gender: "men",
    home_team,
    away_team,
    kickoff_at: kickoff.toISOString(),
    kickoff_date,
    status,
  };
}

/** Existing Europe scan: strict geographic-Europe/UEFA rule remains unchanged. */
export function mapPersistedDailyEuropeanFixture(
  value: Record<string, unknown>,
  day: string,
): DailyEuropeanFixture | null {
  return mapPersistedDailyFixtureInScope(value, day, "europe");
}

/** Global Beta mapping is opt-in and is never used by the Europe scan. */
export function mapPersistedDailyGlobalFixture(
  value: Record<string, unknown>,
  day: string,
  windowDays = 1,
): DailyEuropeanFixture | null {
  return mapPersistedDailyFixtureInScope(value, day, "global", windowDays);
}

/**
 * Keeps the API-Football feed authoritative while adding non-duplicate
 * European domestic fixtures observed by the independent FootyNomad feed.
 *
 * Cross-provider duplicate detection is deliberately conservative: the
 * country and competition must match exactly after normalization, team order
 * must match, and kickoff times must be within four hours. Ambiguous fixtures
 * are retained as separate records rather than risking a false merge.
 */
export function mergeSupplementalDailyFixtures<T extends DailyEuropeanFixture>(
  primary: T[],
  supplemental: T[],
): SupplementalFixtureMergeResult<T> {
  const fixtures = [...primary];
  const seenExternalIds = new Set(
    fixtures.map((fixture) => String(fixture.source) + ":" + String(fixture.external_id)),
  );
  let supplemental_added = 0;
  let supplemental_duplicates = 0;

  for (const candidate of supplemental) {
    const externalKey = String(candidate.source) + ":" + String(candidate.external_id);
    if (!candidate.external_id || seenExternalIds.has(externalKey)) {
      supplemental_duplicates += 1;
      continue;
    }

    const duplicate = findMatchingTeamFixtureInScope(
      candidate.home_team,
      candidate.away_team,
      Date.parse(candidate.kickoff_at),
      candidate.country,
      candidate.competition,
      fixtures,
      4 * 60 * 60 * 1000,
    );
    if (duplicate) {
      seenExternalIds.add(externalKey);
      supplemental_duplicates += 1;
      continue;
    }

    fixtures.push(candidate);
    seenExternalIds.add(externalKey);
    supplemental_added += 1;
  }

  fixtures.sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.source.localeCompare(right.source) ||
    left.external_id.localeCompare(right.external_id)
  );

  return {
    fixtures,
    supplemental_received: supplemental.length,
    supplemental_added,
    supplemental_duplicates,
  };
}
