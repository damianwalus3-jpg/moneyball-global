import { isEligibleApiFootballGlobalTargetCompetition, isEligibleApiFootballSeniorCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { addCalendarDaysToDayKey } from "../../src/lib/time";

export interface ApiFootballDailyFixture {
  external_id: string;
  source: "API-Football";
  competition: string;
  country: string;
  gender: "men";
  home_team: string;
  away_team: string;
  home_team_provider_id?: number | null;
  away_team_provider_id?: number | null;
  kickoff_at: string;
  kickoff_date: string;
  status: string;
}

export function mapApiFootballFixtures(
  values: unknown[],
  day: string,
  scanScope: "europe" | "global" = "europe",
  windowDays = 1,
): ApiFootballDailyFixture[] {
  const endDay = addCalendarDaysToDayKey(day, scanScope === "global" ? windowDays - 1 : 0);
  const fixtures: ApiFootballDailyFixture[] = [];
  const seen = new Set<string>();

  for (const value of values) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    const fixture = item["fixture"] as Record<string, unknown> | undefined;
    const league = item["league"] as Record<string, unknown> | undefined;
    const teams = item["teams"] as Record<string, unknown> | undefined;
    const home = teams?.["home"] as Record<string, unknown> | undefined;
    const away = teams?.["away"] as Record<string, unknown> | undefined;
    const id = String(fixture?.["id"] ?? "").trim();
    const homeName = String(home?.["name"] ?? "").trim();
    const awayName = String(away?.["name"] ?? "").trim();
    const country = String(league?.["country"] ?? "").trim();
    const competition = String(league?.["name"] ?? "").trim();
    const leagueType = String(league?.["type"] ?? "").trim().toLowerCase();
    const kickoff = new Date(String(fixture?.["date"] ?? ""));

    if (!id || seen.has(id) || !homeName || !awayName || !country || !competition ||
        !Number.isFinite(kickoff.getTime())) continue;
    const eligible = scanScope === "global"
      ? isEligibleApiFootballGlobalTargetCompetition(country, competition, leagueType)
      : isEligibleApiFootballSeniorCompetition(country, competition, leagueType);
    if (!eligible) continue;
    if (isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName) ||
        isWomensTeam(homeName + " " + awayName + " " + competition)) continue;

    const kickoffDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Brussels",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(kickoff);
    if (kickoffDate < day || kickoffDate > endDay) continue;

    const statusShort = String((fixture?.["status"] as Record<string, unknown> | undefined)?.["short"] ?? "NS").toUpperCase();
    const status = statusShort === "NS" ? "scheduled"
      : statusShort === "TBD" ? "time_to_be_defined"
      : ["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"].includes(statusShort) ? "live"
      : ["FT", "AET", "PEN"].includes(statusShort) ? "finished"
      : statusShort === "PST" ? "postponed"
      : statusShort === "CANC" ? "cancelled"
      : statusShort === "ABD" ? "abandoned"
      : ["AWD", "WO"].includes(statusShort) ? "finished"
      : "unknown";

    seen.add(id);
    fixtures.push({
      external_id: id,
      source: "API-Football",
      competition,
      country,
      gender: "men",
      home_team: homeName,
      away_team: awayName,
      ...(Number.isSafeInteger(Number(home?.["id"])) && Number(home?.["id"]) > 0
        ? { home_team_provider_id: Number(home?.["id"]) }
        : {}),
      ...(Number.isSafeInteger(Number(away?.["id"])) && Number(away?.["id"]) > 0
        ? { away_team_provider_id: Number(away?.["id"]) }
        : {}),
      kickoff_at: kickoff.toISOString(),
      kickoff_date: kickoffDate,
      status,
    });
  }

  return fixtures.sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at) || a.external_id.localeCompare(b.external_id));
}
