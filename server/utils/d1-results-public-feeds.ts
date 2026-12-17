import {
  normalizeResultTeam,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";

export function classifyPublicFixtureStatus(status: unknown): "finished" | "void" | "live" | "pending" {
  const value = String(status ?? "").trim().toUpperCase();
  if (["FT", "AET", "PEN", "AWD", "WO"].includes(value)) return "finished";
  if (["PST", "CANC", "ABD"].includes(value)) return "void";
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
  source: "FootyNomad" | "ESPN";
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

/** Match the live FootyNomad daily page against exact D1 fixtures. */
export function parseFootyNomadResultsForMatches(
  html: string,
  date: string,
  matches: D1ResultMatchIdentity[],
): PublicScoreFixture[] {
  const text = cleanHtml(html);
  const output: PublicScoreFixture[] = [];
  const slash = String.fromCharCode(92);
  const whitespace = slash + "s";
  const digit = slash + "d";
  for (const match of matches) {
    if (brusselsDay(match.kickoff_at) !== date) continue;
    const home = escapeRegExp(match.home_team.trim());
    const away = escapeRegExp(match.away_team.trim());
    const pattern = "(full" + whitespace + "*time|finished|final|ft|postponed|cancelled|canceled|abandoned|suspended)" + whitespace + "+" +
      home + whitespace + "+(?:(" + digit + "+)" + whitespace + "*[–—-]" + whitespace + "*(" + digit + "+)|vs[.]?)" + whitespace + "+" + away;
    const found = [...text.matchAll(new RegExp(pattern, "gi"))];
    if (found.length !== 1) continue;
    const row = found[0];
    if (!row) continue;
    const state = String(row[1] ?? "").toLowerCase();
    const isVoid = /postponed|cancelled|canceled|abandoned|suspended/.test(state);
    const homeScore = score(row[2]);
    const awayScore = score(row[3]);
    const isFinished = state.includes("full time") || state === "finished" || state === "final" || state === "ft";
    if (!isVoid && (!isFinished || homeScore === null || awayScore === null)) continue;
    output.push({
      source: "FootyNomad",
      external_match_id: "footynomad:" + match.external_id,
      fixture_id: "footynomad:" + match.external_id,
      status_short: isVoid ? "PST" : "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: isFinished ? homeScore : null,
      away_score: isFinished ? awayScore : null,
    });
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
    const isPostponed = /postponed|cancelled|canceled|suspended/.test(state);
    const isFinished = statusType?.["completed"] === true || /final/.test(state);
    const id = String(event["id"] ?? "");
    const homeName = String(homeTeam?.["displayName"] ?? homeTeam?.["name"] ?? "");
    const awayName = String(awayTeam?.["displayName"] ?? awayTeam?.["name"] ?? "");
    const kickoff = typeof event["date"] === "string" ? event["date"] : null;
    if (!id || !homeName || !awayName || !kickoff) continue;
    output.push({
      source: "ESPN",
      external_match_id: league + ":" + id,
      fixture_id: id,
      status_short: isPostponed ? "PST" : isFinished ? "FT" : state.includes("in") ? "LIVE" : "NS",
      kickoff_at: kickoff,
      home_team: homeName,
      away_team: awayName,
      home_score: isFinished ? score(home?.["score"]) : null,
      away_score: isFinished ? score(away?.["score"]) : null,
    });
  }
  return output;
}

function exactFeedMatch(match: D1ResultMatchIdentity, feed: PublicScoreFixture): boolean {
  if (normalizeResultTeam(match.home_team) !== normalizeResultTeam(feed.home_team)) return false;
  if (normalizeResultTeam(match.away_team) !== normalizeResultTeam(feed.away_team)) return false;
  if (brusselsDay(match.kickoff_at) !== brusselsDay(feed.kickoff_at)) return false;
  const matchTime = Date.parse(String(match.kickoff_at ?? ""));
  const feedTime = Date.parse(String(feed.kickoff_at ?? ""));
  return Number.isFinite(matchTime) && Number.isFinite(feedTime) && Math.abs(matchTime - feedTime) <= 6 * 60 * 60 * 1000;
}

/** Requires exactly one matching fixture in each independent feed and identical final score. */
export function confirmPublicResult(
  match: D1ResultMatchIdentity,
  footyNomad: PublicScoreFixture[],
  espn: PublicScoreFixture[],
): { home: number; away: number; status: "finished" | "void" } | null {
  const footyMatches = footyNomad.filter((feed) => exactFeedMatch(match, feed));
  const espnMatches = espn.filter((feed) => exactFeedMatch(match, feed));
  if (footyMatches.length !== 1 || espnMatches.length !== 1) return null;
  const footy = footyMatches[0];
  const scoreFeed = espnMatches[0];
  if (!footy || !scoreFeed) return null;
  const footyStatus = classifyPublicFixtureStatus(footy.status_short);
  const espnStatus = classifyPublicFixtureStatus(scoreFeed.status_short);
  if (footyStatus !== espnStatus) return null;
  if (footyStatus === "void") return { home: 0, away: 0, status: "void" };
  if (footyStatus !== "finished") return null;
  if (score(footy.home_score) === null || score(footy.away_score) === null) return null;
  if (score(scoreFeed.home_score) === null || score(scoreFeed.away_score) === null) return null;
  if (footy.home_score !== scoreFeed.home_score || footy.away_score !== scoreFeed.away_score) return null;
  return { home: Number(footy.home_score), away: Number(footy.away_score), status: "finished" };
}