import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { addCalendarDaysToDayKey, brusselsDayKey } from "../../src/lib/time";

export const BSD_SPORTS_API_BASE = "https://sports.bzzoiro.com/api/v2/";
export const BSD_SPORTS_GLOBAL_MAX_EVENT_PAGES = 6;
export const BSD_SPORTS_GLOBAL_MAX_LEAGUE_PAGES = 10;
export const BSD_SPORTS_PAGE_SIZE = 200;

export interface BsdSportsLeagueRow {
  id: number | string;
  name: string;
  country: string;
  country_code?: string;
  is_active?: boolean;
  is_women?: boolean;
}

export interface BsdSportsEventRow {
  id: number | string;
  league_id: number | string | null;
  home_team: string;
  away_team: string;
  event_date: string;
  status: string;
}

export interface BsdSportsDailyFixture {
  external_id: string;
  source: "BSD Sports";
  competition: string;
  country: string;
  gender: "men";
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: "scheduled" | "live" | "finished" | "postponed" | "cancelled" | "unknown";
}

export interface BsdSportsFixtureMappingStats {
  events_received: number;
  fixtures_eligible: number;
  skipped_missing_league: number;
  skipped_out_of_scope: number;
  skipped_women_or_team: number;
  skipped_invalid_or_outside_window: number;
  skipped_duplicate: number;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function mapStatus(value: unknown): BsdSportsDailyFixture["status"] {
  const status = String(value ?? "").trim().toLowerCase().replace(/[- ]+/g, "_");
  if (["notstarted", "upcoming", "scheduled", "ns"].includes(status)) return "scheduled";
  if (["inprogress", "in_progress", "live", "1st_half", "2nd_half", "halftime", "extra_time", "penalties"].includes(status)) return "live";
  if (["finished", "ft", "aet", "pen", "after_extra_time"].includes(status)) return "finished";
  if (["postponed", "delayed"].includes(status)) return "postponed";
  if (["cancelled", "canceled", "abandoned"].includes(status)) return "cancelled";
  return "unknown";
}

/**
 * Join BSD events to the provider's league catalogue by exact league_id.
 * The same reviewed non-UEFA GLOBAL allowlist used by API-Football remains
 * authoritative; missing country/league metadata is never inferred.
 */
export function mapBsdSportsGlobalFixtures(
  events: unknown[],
  leagues: unknown[],
  startDay: string,
  windowDays = 7,
): { fixtures: BsdSportsDailyFixture[]; stats: BsdSportsFixtureMappingStats } {
  const endDay = addCalendarDaysToDayKey(startDay, Math.max(0, Math.trunc(windowDays)) - 1);
  const leagueById = new Map<string, BsdSportsLeagueRow>();
  for (const raw of leagues) {
    const item = record(raw);
    const id = String(item["id"] ?? "").trim();
    const name = String(item["name"] ?? "").trim();
    const country = String(item["country"] ?? "").trim();
    if (!id || !name || !country || item["is_active"] === false || item["is_women"] === true) continue;
    leagueById.set(id, {
      id,
      name,
      country,
      country_code: String(item["country_code"] ?? ""),
      is_active: item["is_active"] !== false,
      is_women: item["is_women"] === true,
    });
  }

  const stats: BsdSportsFixtureMappingStats = {
    events_received: events.length,
    fixtures_eligible: 0,
    skipped_missing_league: 0,
    skipped_out_of_scope: 0,
    skipped_women_or_team: 0,
    skipped_invalid_or_outside_window: 0,
    skipped_duplicate: 0,
  };
  const fixtures: BsdSportsDailyFixture[] = [];
  const seen = new Set<string>();

  for (const raw of events) {
    const item = record(raw);
    const id = String(item["id"] ?? "").trim();
    const leagueId = String(item["league_id"] ?? "").trim();
    const home = String(item["home_team"] ?? "").trim();
    const away = String(item["away_team"] ?? "").trim();
    const eventDate = String(item["event_date"] ?? "").trim();
    const league = leagueById.get(leagueId);

    if (!id || !home || !away || !league) {
      stats.skipped_missing_league += 1;
      continue;
    }
    const competitionType = getGlobalCompetitionTypeFromName(league.name);
    if (!isEligibleApiFootballGlobalTargetCompetition(league.country, league.name, competitionType)) {
      stats.skipped_out_of_scope += 1;
      continue;
    }
    if (league.is_women === true || isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.name)) {
      stats.skipped_women_or_team += 1;
      continue;
    }

    const kickoff = new Date(eventDate);
    if (!Number.isFinite(kickoff.getTime())) {
      stats.skipped_invalid_or_outside_window += 1;
      continue;
    }
    const kickoffDate = brusselsDayKey(kickoff);
    if (kickoffDate < startDay || kickoffDate > endDay) {
      stats.skipped_invalid_or_outside_window += 1;
      continue;
    }

    const status = mapStatus(item["status"]);
    if (status === "unknown") {
      stats.skipped_invalid_or_outside_window += 1;
      continue;
    }
    const identity = "bsd:" + id;
    if (seen.has(identity)) {
      stats.skipped_duplicate += 1;
      continue;
    }
    seen.add(identity);
    fixtures.push({
      external_id: identity,
      source: "BSD Sports",
      competition: league.name,
      country: league.country,
      gender: "men",
      home_team: home,
      away_team: away,
      kickoff_at: kickoff.toISOString(),
      kickoff_date: kickoffDate,
      status,
    });
  }

  fixtures.sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.external_id.localeCompare(right.external_id),
  );
  stats.fixtures_eligible = fixtures.length;
  return { fixtures, stats };
}


/** Re-validate normalized BSD rows at the D1 write boundary. A browser payload is
 * never trusted merely because it was returned by the adapter endpoint. */
export function validateBsdSportsGlobalFixtureRows(
  rows: unknown[],
  startDay: string,
  windowDays = 7,
): BsdSportsDailyFixture[] {
  const endDay = addCalendarDaysToDayKey(startDay, Math.max(0, Math.trunc(windowDays)) - 1);
  const output: BsdSportsDailyFixture[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    const item = record(raw);
    const externalId = String(item["external_id"] ?? "").trim();
    const country = String(item["country"] ?? "").trim();
    const competition = String(item["competition"] ?? "").trim();
    const home = String(item["home_team"] ?? "").trim();
    const away = String(item["away_team"] ?? "").trim();
    const kickoffAt = String(item["kickoff_at"] ?? "").trim();
    const gender = String(item["gender"] ?? "").trim().toLowerCase();
    if (!/^bsd:\\d+$/.test(externalId) || !country || !competition || !home || !away ||
        gender !== "men" || !kickoffAt) continue;
    const type = getGlobalCompetitionTypeFromName(competition);
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, type) ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition)) continue;
    const kickoff = new Date(kickoffAt);
    if (!Number.isFinite(kickoff.getTime())) continue;
    const kickoffDate = brusselsDayKey(kickoff);
    if (kickoffDate < startDay || kickoffDate > endDay) continue;
    const status = mapStatus(item["status"]);
    if (status === "unknown") continue;
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    output.push({
      external_id: externalId,
      source: "BSD Sports",
      competition,
      country,
      gender: "men",
      home_team: home,
      away_team: away,
      kickoff_at: kickoff.toISOString(),
      kickoff_date: kickoffDate,
      status,
    });
  }
  return output.sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.external_id.localeCompare(right.external_id),
  );
}
