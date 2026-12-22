import {
  normalizeResultTeam,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";
import type { PublicScoreFixture } from "./d1-results-public-feeds";

interface TheSportsDbEvent {
  idEvent?: string | number;
  idAPIfootball?: string | number;
  strSport?: string;
  strTimestamp?: string;
  strHomeTeam?: string;
  strAwayTeam?: string;
  intHomeScore?: string | number | null;
  intAwayScore?: string | number | null;
  strStatus?: string;
}

interface TheSportsDbEnvelope {
  event?: TheSportsDbEvent | TheSportsDbEvent[] | null;
}

interface OpenLigaDbResult {
  resultTypeKind?: string;
  resultName?: string;
  resultOrderID?: number;
  pointsTeam1?: number;
  pointsTeam2?: number;
}

interface OpenLigaDbMatch {
  matchID?: number;
  matchDateTimeUTC?: string | null;
  matchDateTime?: string | null;
  matchIsFinished?: boolean;
  team1?: { teamName?: string; shortName?: string };
  team2?: { teamName?: string; shortName?: string };
  matchResults?: OpenLigaDbResult[] | null;
}

const THE_SPORTS_DB_ALIASES: Record<string, string> = {
  "oh leuven": "Oud-Heverlee Leuven",
  "oud heverlee leuven": "Oud-Heverlee Leuven",
  "st truiden": "Sint-Truiden",
  "sint truidense": "Sint-Truiden",
  "st gilloise": "Union St.-Gilloise",
  "union sg": "Union St.-Gilloise",
};

function canonicalTeamName(value: unknown): string {
  const normalized = normalizeResultTeam(value);
  return normalizeResultTeam(THE_SPORTS_DB_ALIASES[normalized] ?? String(value ?? ""));
}

function parseScore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function brusselsDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function parseUtcTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : raw + "Z";
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function mapTheSportsDbStatus(value: unknown): string {
  const status = String(value ?? "").trim().toUpperCase();
  if (["FT", "AET", "PEN", "AWD", "WO", "PST", "CANC", "CANCELLED", "CANCELED", "ABD"].includes(status)) return status;
  if (/FINISHED|FULL.?TIME|AFTER.?EXTRA.?TIME/.test(status)) return "FT";
  if (/POSTPON/.test(status)) return "PST";
  if (/CANCEL/.test(status)) return "CANC";
  if (/ABANDON/.test(status)) return "ABD";
  if (/LIVE|IN.?PROGRESS|HALF.?TIME/.test(status)) return "LIVE";
  return "NS";
}

/**
 * TheSportsDB free v1 event search is limited to one result per request.
 * We additionally require its idAPIfootball cross-reference to equal the
 * API-Football fixture ID stored in Moneyball, so a similarly named fixture
 * can never be mistaken for the pending match.
 */
export function parseTheSportsDbResult(
  payload: unknown,
  match: D1ResultMatchIdentity,
): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const raw = (payload as TheSportsDbEnvelope).event;
  const events = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const output: PublicScoreFixture[] = [];

  for (const event of events) {
    if (!event || String(event.strSport ?? "").toLowerCase() !== "soccer") continue;
    const apiFootballId = String(event.idAPIfootball ?? "");
    if (!/^\d+$/.test(apiFootballId) || apiFootballId !== String(match.external_id)) continue;

    const home = String(event.strHomeTeam ?? "");
    const away = String(event.strAwayTeam ?? "");
    if (!home || !away ||
      canonicalTeamName(home) !== canonicalTeamName(match.home_team) ||
      canonicalTeamName(away) !== canonicalTeamName(match.away_team)) continue;

    const kickoff = parseUtcTimestamp(event.strTimestamp);
    if (!kickoff || brusselsDay(kickoff) !== brusselsDay(match.kickoff_at)) continue;
    const matchTime = Date.parse(String(match.kickoff_at ?? ""));
    const eventTime = Date.parse(kickoff);
    if (!Number.isFinite(matchTime) || !Number.isFinite(eventTime) ||
      Math.abs(matchTime - eventTime) > 6 * 60 * 60 * 1000) continue;

    output.push({
      source: "TheSportsDB",
      external_match_id: String(event.idEvent ?? apiFootballId),
      fixture_id: apiFootballId,
      status_short: mapTheSportsDbStatus(event.strStatus),
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: parseScore(event.intHomeScore),
      away_score: parseScore(event.intAwayScore),
    });
  }

  return output;
}

function toTheSportsDbSearchName(value: string): string {
  const normalized = normalizeResultTeam(value);
  return THE_SPORTS_DB_ALIASES[normalized] ?? value;
}

function buildTheSportsDbSearchUrl(match: D1ResultMatchIdentity, date: string): string {
  const home = toTheSportsDbSearchName(match.home_team);
  const away = toTheSportsDbSearchName(match.away_team);
  const params = new URLSearchParams({
    e: home.replace(/\s+/g, "_") + "_vs_" + away.replace(/\s+/g, "_"),
    d: date,
  });
  return "https://www.thesportsdb.com/api/v1/json/123/searchevents.php?" + params.toString();
}

export async function fetchTheSportsDbResult(
  match: D1ResultMatchIdentity,
  date: string,
  fetcher: typeof fetch = fetch,
): Promise<PublicScoreFixture[]> {
  const response = await fetcher(buildTheSportsDbSearchUrl(match, date), {
    headers: { "Accept": "application/json", "User-Agent": "MoneyballGlobal/2.0" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("TheSportsDB HTTP " + response.status);
  return parseTheSportsDbResult(await response.json(), match);
}

export function selectOpenLigaDbShortcut(
  match: Pick<D1ResultMatchIdentity, "home_team" | "away_team" | "kickoff_at"> & {
    country?: string;
    competition?: string;
  },
): string | null {
  const country = normalizeResultTeam(match.country);
  const competition = normalizeResultTeam(match.competition);
  const kickoff = typeof match.kickoff_at === "string" ? match.kickoff_at : "";
  const seasonDate = kickoff.slice(0, 10);
  const hasValidSeasonDate = /^\d{4}-\d{2}-\d{2}$/.test(seasonDate) &&
    Number.isFinite(Date.parse(seasonDate + "T12:00:00Z"));

  // Exact live-verified OpenLigaDB competition shortcuts for the 2026/27 season.
  // UEFA competitions are matched by competition title, not a club's country.
  if (/\bchampions league\b/.test(competition) && !/\bwomen|female\b/.test(competition)) {
    return hasValidSeasonDate ? "ucl" : null;
  }
  if (/\bconference league\b/.test(competition) && !/\bwomen|female\b/.test(competition)) {
    return hasValidSeasonDate ? "uecl" + openLigaDbSeason(seasonDate) : null;
  }
  if (/\beuropa league\b/.test(competition) && !/\bwomen|female\b/.test(competition)) {
    return hasValidSeasonDate ? "uel" + openLigaDbSeason(seasonDate) : null;
  }

  if (country === "germany" || country === "deutschland") {
    if (/\bdfb\s*pokal\b|\bgerman cup\b/.test(competition)) return "dfb";
    if (/\b2\s*bundesliga\b/.test(competition) || competition === "2 bundesliga") return "bl2";
    if (/\b3\s*liga\b/.test(competition) || competition === "3 liga") return "bl3";
    if (competition.includes("bundesliga")) return "bl1";
    return null;
  }

  if (country === "england" || country === "eng") {
    if (/\bpremier league\b/.test(competition) && !/\bwomen|female\b/.test(competition)) return "pl";
  }

  if (country === "netherlands" || country === "holland") {
    if (/\beredivisie\b/.test(competition) && !/\bwomen|female\b/.test(competition)) return "ere";
  }

  return null;
}

export function openLigaDbSeason(date: string): number {
  const parsed = new Date(date + "T12:00:00Z");
  if (!Number.isFinite(parsed.getTime())) return new Date().getUTCFullYear();
  const year = parsed.getUTCFullYear();
  return parsed.getUTCMonth() >= 6 ? year : year - 1;
}

function parseOpenLigaDbMatch(
  event: OpenLigaDbMatch,
  match: D1ResultMatchIdentity,
): PublicScoreFixture[] {
  const kickoffRaw = event.matchDateTimeUTC ?? null;
  const kickoff = kickoffRaw && Number.isFinite(Date.parse(kickoffRaw))
    ? new Date(kickoffRaw).toISOString()
    : null;
  if (!kickoff || brusselsDay(kickoff) !== brusselsDay(match.kickoff_at)) return [];

  const home = String(event.team1?.teamName ?? event.team1?.shortName ?? "");
  const away = String(event.team2?.teamName ?? event.team2?.shortName ?? "");
  if (!home || !away ||
    canonicalTeamName(home) !== canonicalTeamName(match.home_team) ||
    canonicalTeamName(away) !== canonicalTeamName(match.away_team)) return [];

  const matchTime = Date.parse(String(match.kickoff_at ?? ""));
  const eventTime = Date.parse(kickoff);
  if (!Number.isFinite(matchTime) || !Number.isFinite(eventTime) ||
    Math.abs(matchTime - eventTime) > 6 * 60 * 60 * 1000) return [];

  const finalResult = (event.matchResults ?? []).find((result) =>
    String(result.resultTypeKind ?? "").toLowerCase() === "after90minutes"
  );
  const homeScore = event.matchIsFinished === true ? parseScore(finalResult?.pointsTeam1) : null;
  const awayScore = event.matchIsFinished === true ? parseScore(finalResult?.pointsTeam2) : null;
  const hasFinalScore = homeScore !== null && awayScore !== null;

  return [{
    source: "OpenLigaDB",
    external_match_id: String(event.matchID ?? ""),
    fixture_id: String(event.matchID ?? ""),
    status_short: hasFinalScore ? "FT" : "NS",
    kickoff_at: kickoff,
    home_team: home,
    away_team: away,
    home_score: hasFinalScore ? homeScore : null,
    away_score: hasFinalScore ? awayScore : null,
  }];
}

export function parseOpenLigaDbResults(
  payload: unknown,
  matches: D1ResultMatchIdentity[],
): PublicScoreFixture[] {
  if (!Array.isArray(payload)) return [];
  const output: PublicScoreFixture[] = [];
  for (const raw of payload) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const event = raw as OpenLigaDbMatch;
    for (const match of matches) output.push(...parseOpenLigaDbMatch(event, match));
  }
  return output;
}

export async function fetchOpenLigaDbResults(
  date: string,
  matches: Array<D1ResultMatchIdentity & { country?: string; competition?: string }>,
  fetcher: typeof fetch = fetch,
): Promise<{ fixtures: PublicScoreFixture[]; leaguesQueried: string[]; errors: string[] }> {
  const errors: string[] = [];
  const groups = new Map<string, D1ResultMatchIdentity[]>();
  for (const match of matches) {
    const shortcut = selectOpenLigaDbShortcut(match);
    if (!shortcut) continue;
    const group = groups.get(shortcut) ?? [];
    group.push(match);
    groups.set(shortcut, group);
  }

  const leaguesQueried = [...groups.keys()];
  const responses = await Promise.allSettled(leaguesQueried.map(async (shortcut) => {
    const season = openLigaDbSeason(date);
    const url = "https://api.openligadb.de/getmatchdata/" + shortcut + "/" + season;
    const response = await fetcher(url, {
      headers: { "Accept": "application/json", "User-Agent": "MoneyballGlobal/2.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("OpenLigaDB " + shortcut + " HTTP " + response.status);
    return { shortcut, fixtures: parseOpenLigaDbResults(await response.json(), groups.get(shortcut) ?? []) };
  }));

  const fixtures: PublicScoreFixture[] = [];
  for (let index = 0; index < responses.length; index += 1) {
    const response = responses[index];
    const shortcut = leaguesQueried[index];
    if (!response || !shortcut) continue;
    if (response.status === "fulfilled") fixtures.push(...response.value.fixtures);
    else errors.push("OpenLigaDB " + shortcut + ": " + (response.reason instanceof Error ? response.reason.message : "request_failed"));
  }
  return { fixtures, leaguesQueried, errors };
}
