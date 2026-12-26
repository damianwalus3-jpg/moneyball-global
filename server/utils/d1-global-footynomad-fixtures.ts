import { footyNomadSectionAt } from "../../supabase/functions/_shared/footynomad-section";
import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { addCalendarDaysToDayKey, brusselsDayKey } from "../../src/lib/time";

export const GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS = 7;

export interface GlobalFootyNomadFixture {
  external_id: string;
  source: "FootyNomad";
  competition: string;
  country: string;
  gender: "men";
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: "scheduled" | "postponed" | "cancelled";
}

export interface GlobalFootyNomadWindow {
  day_start: string;
  day_end_exclusive: string;
  days: string[];
}

export function getGlobalFootyNomadWindow(scheduledTime: number): GlobalFootyNomadWindow | null {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return null;
  try {
    const dayStart = brusselsDayKey(new Date(scheduledTime));
    const dayEndExclusive = addCalendarDaysToDayKey(dayStart, GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS);
    const days = Array.from({ length: GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS }, (_, index) =>
      addCalendarDaysToDayKey(dayStart, index),
    );
    return { day_start: dayStart, day_end_exclusive: dayEndExclusive, days };
  } catch {
    return null;
  }
}

function cleanFootyText(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_match, raw: string) => String.fromCodePoint(Number(raw)))
    .replace(/\s+/g, " ")
    .trim();
}

function fixtureStatus(attributes: string): GlobalFootyNomadFixture["status"] | "live" | "finished" {
  const classes = (attributes.match(/class=["']([^"']+)/i) ?? [])[1] ?? "";
  if (classes.includes("ticket-live")) return "live";
  if (classes.includes("ticket-ft")) return "finished";
  if (classes.includes("ticket-pst")) return "postponed";
  if (classes.includes("ticket-canc")) return "cancelled";
  return "scheduled";
}

/**
 * Parse only exact senior men's domestic GLOBAL fixtures from a single
 * FootyNomad day page. The shared geographic/competition guard rejects Europe
 * and Egypt; no lower tier, women, youth or reserve labels are inferred.
 */
export function parseGlobalFootyNomadFixturePage(
  html: string,
  window: Pick<GlobalFootyNomadWindow, "day_start" | "day_end_exclusive">,
  nowMs = Date.now(),
): GlobalFootyNomadFixture[] {
  if (!Number.isFinite(nowMs) || !window.day_start || !window.day_end_exclusive ||
      window.day_end_exclusive <= window.day_start) return [];

  const expression = /<a\b([^>]*\bhref=["'](?:https?:\/\/footynomad\.com)?\/fixture\/[^"']+["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const fixtures: GlobalFootyNomadFixture[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = expression.exec(html)) !== null) {
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    const href = (attributes.match(/href=["']([^"']+)/i) ?? [])[1] ?? "";
    const externalId = (href.match(/\/fixture\/(\d+)/) ?? [])[1] ?? "";
    const home = cleanFootyText((body.match(/<span[^>]*class=["'][^"']*ticket-home[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) ?? [])[1] ?? "");
    const away = cleanFootyText((body.match(/<span[^>]*class=["'][^"']*ticket-away[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) ?? [])[1] ?? "");
    const rawKickoff = (body.match(/<time[^>]*datetime=["']([^"']+)/i) ?? [])[1] ?? "";
    if (!externalId || !home || !away || !rawKickoff) continue;

    const section = footyNomadSectionAt(html, match.index);
    const country = section.countryHtml
      ? cleanFootyText(section.countryHtml).replace(/\s+\d+$/, "").trim()
      : "";
    const competition = cleanFootyText(
      (section.summaryHtml.match(/href=["']\/league\/[^"']+["'][^>]*>([\s\S]*?)<\/a>/i) ?? [])[1] ?? "",
    );
    if (!country || !competition) continue;

    const competitionType = getGlobalCompetitionTypeFromName(competition);
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, competitionType)) continue;
    if (isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition)) continue;

    const kickoff = new Date(rawKickoff);
    const kickoffMs = kickoff.getTime();
    if (!Number.isFinite(kickoffMs) || kickoffMs <= nowMs) continue;
    const kickoffDate = brusselsDayKey(kickoff);
    if (kickoffDate < window.day_start || kickoffDate >= window.day_end_exclusive) continue;

    const status = fixtureStatus(attributes);
    if (status === "live" || status === "finished") continue;

    const identity = JSON.stringify([
      externalId,
      country.toLowerCase(),
      competition.toLowerCase(),
      home.toLowerCase(),
      away.toLowerCase(),
      kickoff.toISOString(),
    ]);
    if (seen.has(identity)) continue;
    seen.add(identity);

    fixtures.push({
      external_id: externalId,
      source: "FootyNomad",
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

  return fixtures.sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.external_id.localeCompare(right.external_id),
  );
}

export interface GlobalFootyNomadFetchResult {
  fixtures: GlobalFootyNomadFixture[];
  pages_requested: number;
  pages_succeeded: number;
  pages_failed: number;
  failed_dates: string[];
}

export async function fetchGlobalFootyNomadWindow(
  window: GlobalFootyNomadWindow,
  nowMs = Date.now(),
): Promise<GlobalFootyNomadFetchResult> {
  const output: GlobalFootyNomadFetchResult = {
    fixtures: [],
    pages_requested: window.days.length,
    pages_succeeded: 0,
    pages_failed: 0,
    failed_dates: [],
  };
  if (window.days.length !== GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS) {
    return { ...output, pages_failed: 1, failed_dates: [window.day_start] };
  }

  const results: Array<{ day: string; fixtures: GlobalFootyNomadFixture[]; error: string | null }> =
    new Array(window.days.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(2, window.days.length) }, async () => {
    while (true) {
      const index = cursor++;
      const day = window.days[index];
      if (!day) return;
      try {
        const response = await fetch("https://footynomad.com/fixtures/" + day, {
          headers: {
            "User-Agent": "MONEYBALL-GLOBAL/2.0",
            Accept: "text/html",
          },
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) throw new Error("FOOTYNOMAD_HTTP_" + response.status);
        const html = await response.text();
        results[index] = {
          day,
          fixtures: parseGlobalFootyNomadFixturePage(html, window, nowMs),
          error: null,
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : "FOOTYNOMAD_PAGE_FAILED";
        results[index] = { day, fixtures: [], error: reason.slice(0, 100) };
      }
    }
  });
  await Promise.all(workers);

  const unique = new Map<string, GlobalFootyNomadFixture>();
  for (const result of results) {
    if (!result) continue;
    if (result.error) {
      output.pages_failed += 1;
      output.failed_dates.push(result.day);
      continue;
    }
    output.pages_succeeded += 1;
    for (const fixture of result.fixtures) {
      const key = fixture.source + ":" + fixture.external_id;
      const previous = unique.get(key);
      if (!previous || fixture.kickoff_at !== previous.kickoff_at ||
          fixture.status !== previous.status) unique.set(key, fixture);
    }
  }
  output.fixtures = [...unique.values()].sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.external_id.localeCompare(right.external_id),
  );
  return output;
}
