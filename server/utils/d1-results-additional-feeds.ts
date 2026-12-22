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

export function selectOpenLigaDbShortcut(match: Pick<D1ResultMatchIdentity, "home_team" | "away_team"> & { country?: string; competition?: string }): string | null {
  const country = normalizeResultTeam(match.country);
  if (country !== "germany" && country !== "deutschland") return null;
  const competition = normalizeResultTeam(match.competition);
  if (/\b2\s*bundesliga\b/.test(competition) || competition === "2 bundesliga") return "bl2";
  if (/\b3\s*liga\b/.test(competition) || competition === "3 liga") return "bl3";
  if (competition.includes("bundesliga")) return "bl1";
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


interface SportScoreMatch {
  home?: string;
  away?: string;
  home_score?: string | number | null;
  away_score?: string | number | null;
  status?: string;
  status_text?: string;
  time?: string;
  competition?: string;
  country?: string;
  url?: string;
}

interface SportScoreEnvelope {
  sport?: string;
  count?: number;
  matches?: SportScoreMatch[];
}

function normalizeSportScoreCountry(value: unknown): string {
  const country = normalizeResultTeam(value);
  const aliases: Record<string, string> = {
    deutschland: "germany",
    turkiye: "turkey",
    czechia: "czech republic",
    "republic of ireland": "ireland",
  };
  return aliases[country] ?? country;
}

function normalizeSportScoreCompetition(value: unknown, country?: unknown): string {
  let competition = normalizeResultTeam(value);
  const countryName = normalizeSportScoreCountry(country);
  if (countryName && competition.startsWith(countryName + " ")) {
    competition = competition.slice(countryName.length + 1);
  }
  const aliases: Record<string, string> = {
    "jupiler pro league": "pro league",
    "belgian pro league": "pro league",
    "english premier league": "premier league",
    "uefa champions league": "champions league",
    "uefa europa league": "europa league",
    "uefa conference league": "conference league",
    "uefa europa conference league": "conference league",
  };
  return aliases[competition] ?? competition;
}

function mapSportScoreStatus(value: unknown): string | null {
  const status = String(value ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
  if (["finished", "full_time", "ft", "aet", "pen"].includes(status)) return "FT";
  if (["live", "in_progress", "inplay", "1h", "2h", "ht", "et", "pens"].includes(status)) return "LIVE";
  if (["upcoming", "not_started", "scheduled", "ns"].includes(status)) return "NS";
  if (["postponed", "pst"].includes(status)) return "PST";
  if (["cancelled", "canceled", "canc"].includes(status)) return "CANC";
  if (["abandoned", "abd"].includes(status)) return "ABD";
  return null;
}

function sportScoreMatchId(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 300) return null;
  try {
    const url = new URL(raw, "https://sportscore.com");
    if (url.origin !== "https://sportscore.com" || !url.pathname.startsWith("/football/match/")) return null;
    const id = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
    return /^[a-z0-9]{10,24}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Parse only exact Moneyball fixtures from SportScore's documented keyless
 * live/recent feed. Country, competition, home/away order, Brussels date and
 * kickoff are all required; ambiguous rows are discarded.
 */
export function parseSportScoreResults(
  payload: unknown,
  matches: Array<D1ResultMatchIdentity & {
    country?: string;
    competition?: string;
    gender?: string;
  }>,
): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const envelope = payload as SportScoreEnvelope;
  if (String(envelope.sport ?? "").toLowerCase() !== "football" || !Array.isArray(envelope.matches)) return [];

  const eligibleMatches = matches.filter((match) => {
    const gender = String(match.gender ?? "men").trim().toLowerCase();
    return gender === "men" &&
      Boolean(String(match.country ?? "").trim()) &&
      Boolean(String(match.competition ?? "").trim()) &&
      !/(women|female|\bu\s?\d{1,2}\b|youth|academy|reserve|university|junior)/i.test(
        [match.home_team, match.away_team, match.competition].join(" "),
      );
  });

  const candidates = new Map<string, PublicScoreFixture[]>();
  for (const raw of envelope.matches) {
    if (!raw || typeof raw !== "object") continue;
    const home = String(raw.home ?? "").trim();
    const away = String(raw.away ?? "").trim();
    const country = String(raw.country ?? "").trim();
    const competition = String(raw.competition ?? "").trim();
    const kickoffRaw = String(raw.time ?? "").trim();
    const kickoff = Number.isFinite(Date.parse(kickoffRaw))
      ? new Date(kickoffRaw).toISOString()
      : null;
    const status = mapSportScoreStatus(raw.status);
    const id = sportScoreMatchId(raw.url);
    const homeScore = parseScore(raw.home_score);
    const awayScore = parseScore(raw.away_score);

    if (!home || !away || !country || !competition || !kickoff || !status || !id) continue;
    if (status === "FT" && (homeScore === null || awayScore === null)) continue;

    const rowHasNonSeniorSignal =
      /(women|female|\bu\s?\d{1,2}\b|youth|academy|reserve|university|junior)/i.test(
        [home, away, competition].join(" "),
      );
    if (rowHasNonSeniorSignal) continue;

    const rowHome = canonicalTeamName(home);
    const rowAway = canonicalTeamName(away);
    const rowCountry = normalizeSportScoreCountry(country);
    const rowCompetition = normalizeSportScoreCompetition(competition, country);
    const rowDay = brusselsDay(kickoff);
    const rowTime = Date.parse(kickoff);

    const exactMatches = eligibleMatches.filter((match) => {
      if (canonicalTeamName(match.home_team) !== rowHome) return false;
      if (canonicalTeamName(match.away_team) !== rowAway) return false;
      if (normalizeSportScoreCountry(match.country) !== rowCountry) return false;
      if (normalizeSportScoreCompetition(match.competition, match.country) !== rowCompetition) return false;
      if (brusselsDay(match.kickoff_at ?? null) !== rowDay) return false;
      const matchTime = Date.parse(String(match.kickoff_at ?? ""));
      return Number.isFinite(matchTime) && Math.abs(matchTime - rowTime) <= 3 * 60 * 60 * 1000;
    });

    // Never use a broad team-name-only match to pick between same-day cup or
    // league fixtures. A provider observation must identify exactly one D1 row.
    if (exactMatches.length !== 1) continue;
    const matchId = exactMatches[0]!.external_id;
    const fixture: PublicScoreFixture = {
      source: "SportScore",
      external_match_id: id,
      fixture_id: id,
      status_short: status,
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
      // Persist canonical D1 competition/country labels after the alias-aware
      // match; this keeps the later exact confirmation predicate deterministic.
      country: String(exactMatches[0]!.country),
      competition: String(exactMatches[0]!.competition),
    };
    const list = candidates.get(matchId) ?? [];
    list.push(fixture);
    candidates.set(matchId, list);
  }

  return [...candidates.values()].flatMap((fixturesForMatch) =>
    fixturesForMatch.length === 1 ? fixturesForMatch : []
  );
}

function previousUtcDate(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(timestamp)) return null;
  return new Date(timestamp - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The documented daily fixtures endpoint covers the full UTC calendar day
 * (not just the latest 50 live/recent matches). Brussels local dates overlap
 * two UTC dates, so query the previous UTC day and the named UTC day.
 */
export function getSportScoreUtcDatesForBrusselsDay(date: string): string[] {
  const previous = previousUtcDate(date);
  return previous ? [previous, date] : [];
}

export async function fetchSportScoreResults(
  utcDates: string[],
  matches: Array<D1ResultMatchIdentity & {
    country?: string;
    competition?: string;
    gender?: string;
  }>,
  fetcher: typeof fetch = fetch,
): Promise<{ fixtures: PublicScoreFixture[]; itemsReceived: number; datesQueried: string[]; errors: string[] }> {
  if (matches.length === 0 || utcDates.length === 0) {
    return { fixtures: [], itemsReceived: 0, datesQueried: [], errors: [] };
  }
  const dates = [...new Set(utcDates.filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))].slice(0, 2);
  const responses = await Promise.allSettled(dates.map(async (date) => {
    const params = new URLSearchParams({
      sport: "football",
      date,
      limit: "500",
      src: "moneyball-global",
    });
    const url = "https://sportscore.com/api/v1/fixtures/?" + params.toString();
    const response = await fetcher(url, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "MoneyballGlobal/2.0",
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error("SportScore " + date + " HTTP " + response.status);
    const payload: unknown = await response.json();
    const envelope = payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as SportScoreEnvelope
      : null;
    if (!envelope || envelope.sport !== "football" || envelope.date !== date || !Array.isArray(envelope.matches)) {
      throw new Error("SportScore " + date + " returned an invalid daily fixtures envelope");
    }
    return {
      date,
      itemsReceived: envelope.matches.length,
      fixtures: parseSportScoreResults(envelope, matches),
    };
  }));

  const fixtures: PublicScoreFixture[] = [];
  const errors: string[] = [];
  let itemsReceived = 0;
  const fixtureIds = new Map<string, number>();
  for (let index = 0; index < responses.length; index += 1) {
    const result = responses[index];
    const date = dates[index];
    if (!result || !date) continue;
    if (result.status === "rejected") {
      errors.push("SportScore " + date + ": " + (result.reason instanceof Error ? result.reason.message : "request_failed"));
      continue;
    }
    itemsReceived += result.value.itemsReceived;
    for (const fixture of result.value.fixtures) {
      fixtureIds.set(fixture.external_match_id, (fixtureIds.get(fixture.external_match_id) ?? 0) + 1);
      fixtures.push(fixture);
    }
  }
  const uniqueFixtures = fixtures.filter((fixture) => fixtureIds.get(fixture.external_match_id) === 1);
  return { fixtures: uniqueFixtures, itemsReceived, datesQueried: dates, errors };
}
