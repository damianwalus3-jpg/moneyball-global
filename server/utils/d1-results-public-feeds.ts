import {
  normalizeResultTeam,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";

export function classifyPublicFixtureStatus(status: unknown): "finished" | "void" | "live" | "pending" {
  const value = String(status ?? "").trim().toUpperCase();
  if (["FT", "AET", "PEN", "AWD", "WO"].includes(value)) return "finished";
  if (["PST", "POSTPONED", "CANC", "CANCELLED", "CANCELED", "ABD", "ABANDONED"].includes(value)) return "void";
  if (["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"].includes(value)) return "live";
  return "pending";
}

export interface PublicScoreFixture {
  fixture_id: string;
  status_short: string;
  kickoff_at: string | null;
  home_team: string;
  away_team: string;
  home_score: number | null;
  away_score: number | null;
  source: "FootyNomad" | "ESPN" | "FootballDataOrg" | "Highlightly" | "TheSportsDB" | "OpenLigaDB" | "OpenMatchday-fixturedl" | "OpenMatchday-soccerway" | "OpenMatchday-fd.co.uk" | "SportScore" | "API-Football";
  external_match_id: string;
}

function cleanHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '" '.trim())
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

function score(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function brusselsDay(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function escapeRegExp(value: string): string {
  const special = ".*+?^${}()|[]";
  const slash = String.fromCharCode(92);
  return [...value].map((character) => special.includes(character) || character === slash ? slash + character : character).join("");
}

/** Match FootyNomad's actual fixture-card HTML against exact D1 fixtures. */
export function parseFootyNomadResultsForMatches(
  html: string,
  date: string,
  matches: D1ResultMatchIdentity[],
): PublicScoreFixture[] {
  const fixturePattern = /<a\b([^>]*\bhref=["'](?:https?:\/\/footynomad\.com)?\/fixture\/[^"']+["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const fixtures: PublicScoreFixture[] = [];
  let matchResult: RegExpExecArray | null;

  while ((matchResult = fixturePattern.exec(html)) !== null) {
    const attributes = matchResult[1] ?? "";
    const body = matchResult[2] ?? "";
    const href = (attributes.match(/href=["']([^"']+)/i) ?? [])[1] ?? "";
    const id = (href.match(/\/fixture\/(\d+)/i) ?? [])[1];
    if (!id) continue;

    const home = cleanHtml((body.match(/<span[^>]*class=["'][^"']*ticket-home[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) ?? [])[1] ?? "");
    const away = cleanHtml((body.match(/<span[^>]*class=["'][^"']*ticket-away[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) ?? [])[1] ?? "");
    const kickoffRaw = (body.match(/<time[^>]*datetime=["']([^"']+)/i) ?? [])[1] ?? null;
    const kickoff = kickoffRaw && Number.isFinite(Date.parse(kickoffRaw)) ? new Date(kickoffRaw).toISOString() : null;
    const className = (attributes.match(/class=["']([^"']+)/i) ?? [])[1] ?? "";
    const homeScoreRaw = (body.match(/class=["'][^"']*ticket-hs[^"']*["'][^>]*>(\d+)</i) ?? [])[1];
    const awayScoreRaw = (body.match(/class=["'][^"']*ticket-as[^"']*["'][^>]*>(\d+)</i) ?? [])[1];
    const status = className.includes("ticket-ft") ? "FT"
      : className.includes("ticket-live") ? "LIVE"
      : className.includes("ticket-pst") ? "PST"
      : className.includes("ticket-canc") ? "CANC"
      : className.includes("ticket-abd") ? "ABD"
      : "NS";

    if (!home || !away || !kickoff || brusselsDay(kickoff) !== date) continue;
    const homeScore = score(homeScoreRaw);
    const awayScore = score(awayScoreRaw);
    fixtures.push({
      source: "FootyNomad",
      external_match_id: id,
      fixture_id: id,
      status_short: status,
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    });
  }

  const matchesFixture = (candidate: D1ResultMatchIdentity, fixture: PublicScoreFixture): boolean => {
    if (normalizeResultTeam(candidate.home_team) !== normalizeResultTeam(fixture.home_team)) return false;
    if (normalizeResultTeam(candidate.away_team) !== normalizeResultTeam(fixture.away_team)) return false;
    if (brusselsDay(candidate.kickoff_at) !== date) return false;
    const matchTime = Date.parse(String(candidate.kickoff_at ?? ""));
    const feedTime = Date.parse(String(fixture.kickoff_at ?? ""));
    return Number.isFinite(matchTime) && Number.isFinite(feedTime) &&
      Math.abs(matchTime - feedTime) <= 6 * 60 * 60 * 1000;
  };
  const output: PublicScoreFixture[] = [];
  const outputFixtureIds = new Set<string>();
  for (const candidate of matches) {
    if (brusselsDay(candidate.kickoff_at) !== date) continue;
    const fixturesForMatch = fixtures.filter((fixture) => matchesFixture(candidate, fixture));
    if (fixturesForMatch.length !== 1) continue;
    const dbMatchesForFixture = matches.filter((other) =>
      (!candidate.owner_id || !other.owner_id || candidate.owner_id === other.owner_id) &&
      matchesFixture(other, fixturesForMatch[0]!)
    );
    const selected = fixturesForMatch[0]!;
    if (dbMatchesForFixture.length === 1 && !outputFixtureIds.has(selected.fixture_id)) {
      output.push(selected);
      outputFixtureIds.add(selected.fixture_id);
    }
  }
  return output;
}

export function parseEspnResults(payload: unknown, league: string): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const events = (payload as Record<string, unknown>)["events"];
  if (!Array.isArray(events)) return [];
  const output: PublicScoreFixture[] = [];
  for (const raw of events) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const event = raw as Record<string, unknown>;
    const competitions = event["competitions"];
    const competition = Array.isArray(competitions) ? competitions[0] as Record<string, unknown> | undefined : undefined;
    const competitors = competition?.["competitors"];
    if (!Array.isArray(competitors)) continue;
    const home = competitors.find((value) => (value as Record<string, unknown>)["homeAway"] === "home") as Record<string, unknown> | undefined;
    const away = competitors.find((value) => (value as Record<string, unknown>)["homeAway"] === "away") as Record<string, unknown> | undefined;
    const homeTeam = home?.["team"] as Record<string, unknown> | undefined;
    const awayTeam = away?.["team"] as Record<string, unknown> | undefined;
    const status = event["status"] as Record<string, unknown> | undefined;
    const statusType = status?.["type"] as Record<string, unknown> | undefined;
    const state = String(statusType?.["name"] ?? statusType?.["state"] ?? "").toLowerCase();
    const isPostponed = /postponed/.test(state);
    const isCancelled = /cancelled|canceled/.test(state);
    const isAbandoned = /abandoned/.test(state);
    const isFinished = statusType?.["completed"] === true || /final/.test(state);
    const id = String(event["id"] ?? "");
    const homeName = String(homeTeam?.["displayName"] ?? homeTeam?.["name"] ?? "");
    const awayName = String(awayTeam?.["displayName"] ?? awayTeam?.["name"] ?? "");
    const kickoff = typeof event["date"] === "string" ? event["date"] : null;
    const season = event["season"] as Record<string, unknown> | undefined;
    const notes = Array.isArray(competition?.["notes"])
      ? (competition?.["notes"] as Array<Record<string, unknown>>).map((note) => String(note?.["headline"] ?? "")).join(" ")
      : "";
    const scopeText = [
      event["name"],
      homeName,
      awayName,
      season?.["name"],
      season?.["slug"],
      notes,
    ].map((value) => String(value ?? "")).join(" ");
    if (/\b(?:women|womens|woman|female|girls?|youth|academy|reserves?|under[\s-]*\d{2}|u(?:15|16|17|18|19|20|21|23))\b/i.test(scopeText)) continue;
    if (!id || !homeName || !awayName || !kickoff) continue;
    output.push({
      source: "ESPN",
      external_match_id: league + ":" + id,
      fixture_id: id,
      status_short: isPostponed ? "PST" : isCancelled ? "CANC" : isAbandoned ? "ABD" : isFinished ? "FT" : state.includes("in") ? "LIVE" : "NS",
      kickoff_at: kickoff,
      home_team: homeName,
      away_team: awayName,
      home_score: isFinished ? score(home?.["score"]) : null,
      away_score: isFinished ? score(away?.["score"]) : null,
    });
  }
  return output;
}

const PUBLIC_RESULT_TEAM_ALIASES: Record<string, string> = {
  "oh leuven": "oud heverlee leuven",
  "st truiden": "sint truiden",
  "sint truidense": "sint truiden",
  "st gilloise": "union st gilloise",
  "union sg": "union st gilloise",
  "kongsvinger il": "kongsvinger",
  "hamkam": "ham kam",
};

export function normalizePublicResultTeam(value: unknown): string {
  const normalized = normalizeResultTeam(value);
  return PUBLIC_RESULT_TEAM_ALIASES[normalized] ?? normalized;
}

function exactFeedMatch(match: D1ResultMatchIdentity, feed: PublicScoreFixture): boolean {
  if (normalizePublicResultTeam(match.home_team) !== normalizePublicResultTeam(feed.home_team)) return false;
  if (normalizePublicResultTeam(match.away_team) !== normalizePublicResultTeam(feed.away_team)) return false;
  if (brusselsDay(match.kickoff_at) !== brusselsDay(feed.kickoff_at)) return false;
  const matchTime = Date.parse(String(match.kickoff_at ?? ""));
  const feedTime = Date.parse(String(feed.kickoff_at ?? ""));
  return Number.isFinite(matchTime) && Number.isFinite(feedTime) && Math.abs(matchTime - feedTime) <= 6 * 60 * 60 * 1000;
}

/** Return only observations that identify the exact Moneyball fixture. */
export function getExactPublicFixtures(
  match: D1ResultMatchIdentity,
  fixtures: PublicScoreFixture[],
): PublicScoreFixture[] {
  return fixtures.filter((fixture) => exactFeedMatch(match, fixture));
}

export type ConfirmedPublicResult =
  | { home: number; away: number; status: "finished" }
  | { home: 0; away: 0; status: "void"; void_status: "PST" | "CANC" | "ABD" };

export type PublicResultConfirmationFailure =
  | "FOOTYNOMAD_MATCH_MISSING"
  | "FOOTYNOMAD_MATCH_NOT_UNIQUE"
  | "ESPN_MATCH_MISSING"
  | "ESPN_MATCH_NOT_UNIQUE"
  | "STATUS_MISMATCH"
  | "VOID_STATUS_MISMATCH"
  | "NOT_FINAL"
  | "FOOTYNOMAD_SCORE_MISSING"
  | "ESPN_SCORE_MISSING"
  | "SCORE_MISMATCH";

export interface PublicResultConfirmationCheck {
  result: ConfirmedPublicResult | null;
  failure: PublicResultConfirmationFailure | null;
}

/**
 * Explains why two public sources did not confirm a result.
 * This is diagnostic only: a result is returned only under the same strict
 * exact-fixture, terminal-status and score-agreement rules as settlement.
 */
export function checkPublicResultConfirmation(
  match: D1ResultMatchIdentity,
  footyNomad: PublicScoreFixture[],
  espn: PublicScoreFixture[],
): PublicResultConfirmationCheck {
  const footyMatches = footyNomad.filter((feed) => exactFeedMatch(match, feed));
  const espnMatches = espn.filter((feed) => exactFeedMatch(match, feed));
  if (footyMatches.length === 0) return { result: null, failure: "FOOTYNOMAD_MATCH_MISSING" };
  if (footyMatches.length > 1) return { result: null, failure: "FOOTYNOMAD_MATCH_NOT_UNIQUE" };
  if (espnMatches.length === 0) return { result: null, failure: "ESPN_MATCH_MISSING" };
  if (espnMatches.length > 1) return { result: null, failure: "ESPN_MATCH_NOT_UNIQUE" };
  const footy = footyMatches[0];
  const scoreFeed = espnMatches[0];
  if (!footy) return { result: null, failure: "FOOTYNOMAD_MATCH_NOT_UNIQUE" };
  if (!scoreFeed) return { result: null, failure: "ESPN_MATCH_NOT_UNIQUE" };

  const footyStatus = classifyPublicFixtureStatus(footy.status_short);
  const espnStatus = classifyPublicFixtureStatus(scoreFeed.status_short);
  if (footyStatus !== espnStatus) return { result: null, failure: "STATUS_MISMATCH" };

  if (footyStatus === "void") {
    const voidCode = (status: string): "PST" | "CANC" | "ABD" | null => {
      const value = status.trim().toUpperCase();
      if (value === "PST" || value === "POSTPONED") return "PST";
      if (["CANC", "CANCELLED", "CANCELED"].includes(value)) return "CANC";
      if (value === "ABD" || value === "ABANDONED") return "ABD";
      return null;
    };
    const footyVoid = voidCode(footy.status_short);
    const espnVoid = voidCode(scoreFeed.status_short);
    if (!footyVoid || footyVoid !== espnVoid) {
      return { result: null, failure: "VOID_STATUS_MISMATCH" };
    }
    return { result: { home: 0, away: 0, status: "void", void_status: footyVoid }, failure: null };
  }

  if (footyStatus !== "finished") return { result: null, failure: "NOT_FINAL" };
  if (score(footy.home_score) === null || score(footy.away_score) === null) {
    return { result: null, failure: "FOOTYNOMAD_SCORE_MISSING" };
  }
  if (score(scoreFeed.home_score) === null || score(scoreFeed.away_score) === null) {
    return { result: null, failure: "ESPN_SCORE_MISSING" };
  }
  if (footy.home_score !== scoreFeed.home_score || footy.away_score !== scoreFeed.away_score) {
    return { result: null, failure: "SCORE_MISMATCH" };
  }
  return {
    result: { home: Number(footy.home_score), away: Number(footy.away_score), status: "finished" },
    failure: null,
  };
}

/** Backwards-compatible strict confirmation API used by result-settlement callers. */
export function confirmPublicResult(
  match: D1ResultMatchIdentity,
  footyNomad: PublicScoreFixture[],
  espn: PublicScoreFixture[],
): ConfirmedPublicResult | null {
  return checkPublicResultConfirmation(match, footyNomad, espn).result;
}