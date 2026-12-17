import {
  classifyApiFootballFixtureStatus,
  normalizeResultTeam,
  type ApiFootballResultFixture,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";

export interface PublicScoreFixture extends ApiFootballResultFixture {
  source: "FootyNomad" | "ESPN";
  external_match_id: string;
}

function cleanHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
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

export function parseFootyNomadResults(html: string): PublicScoreFixture[] {
  const output: PublicScoreFixture[] = [];
  const expression = /<a\b([^>]*\bhref=["'](?:https?:\/\/footynomad\.com)?\/fixture\/[^"']+["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = expression.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const href = (attrs.match(/href=["']([^"']+)/i) || [])[1] || "";
    const id = (href.match(/\/fixture\/(\d+)/i) || [])[1];
    const home = cleanHtml((body.match(/<span[^>]*class=["'][^"']*ticket-home[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1] || "");
    const away = cleanHtml((body.match(/<span[^>]*class=["'][^"']*ticket-away[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1] || "");
    const kickoff = (body.match(/<time[^>]*datetime=["']([^"']+)/i) || [])[1] || null;
    const homeScore = score((body.match(/class=["'][^"']*ticket-hs[^"']*["'][^>]*>(\d+)</i) || [])[1]);
    const awayScore = score((body.match(/class=["'][^"']*ticket-as[^"']*["'][^>]*>(\d+)</i) || [])[1]);
    const classes = (attrs.match(/class=["']([^"']+)/i) || [])[1] || "";
    const status = classes.includes("ticket-ft") ? "FT"
      : classes.includes("ticket-live") ? "LIVE"
      : classes.includes("ticket-pst") ? "PST"
      : classes.includes("ticket-canc") ? "CANC"
      : "NS";
    if (!id || !home || !away || !kickoff) continue;
    output.push({
      source: "FootyNomad",
      external_match_id: id,
      fixture_id: id,
      status_short: status,
      kickoff_at: new Date(kickoff).toISOString(),
      home_team: home,
      away_team: away,
      home_score: status === "FT" ? homeScore : null,
      away_score: status === "FT" ? awayScore : null,
    });
  }
  return output;
}

function escapeRegExp(value: string): string {
  const special = ".*+?^${}()|[]";
  const slash = String.fromCharCode(92);
  return [...value].map((character) => special.includes(character) || character === slash ? slash + character : character).join("");
}

/**
 * FootyNomad's live daily pages expose visible status/team/score text but do not
 * consistently expose stable fixture links or kickoff timestamps. Match only
 * exact D1 team names on the requested Brussels date; ESPN independently
 * confirms kickoff and final score before anything is settled.
 */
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
    const expression = new RegExp(
      "(full" + whitespace + "*time|finished|final|ft|postponed|cancelled|canceled|abandoned|suspended)" + whitespace + "+" +
      home + whitespace + "+(?:(" + digit + "+)" + whitespace + "*[–—-]" + whitespace + "*(" + digit + "+)|vs" + slash + "\.?)" + whitespace + "+" + away,
      "gi",
    );
    const found = [...text.matchAll(expression)];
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
export function parseEspnResults(payload: unknown, league: string): PublicScoreFixture[] {");\n}\n\n/**\n * FootyNomad's live daily pages expose visible status/team/score text but do not\n * consistently expose stable fixture links or kickoff timestamps. Match only\n * exact D1 team names on the requested Brussels date; the independent ESPN feed\n * still has to confirm kickoff and the final score before anything is settled.\n */\nexport function parseFootyNomadResultsForMatches(\n  html: string,\n  date: string,\n  matches: D1ResultMatchIdentity[],\n): PublicScoreFixture[] {\n  const text = cleanHtml(html);\n  const output: PublicScoreFixture[] = [];\n  for (const match of matches) {\n    if (brusselsDay(match.kickoff_at) !== date) continue;\n    const home = escapeRegExp(match.home_team.trim());\n    const away = escapeRegExp(match.away_team.trim());\n    const expression = new RegExp(\n      "(full\\s*time|finished|final|ft|postponed|cancelled|canceled|abandoned|suspended)\\s+" +\n      home + "\\s+(?:(\\d+)\\s*[–—-]\\s*(\\d+)|vs\\.?)\\s+" + away,\n      "gi",\n    );\n    const found = [...text.matchAll(expression)];\n    if (found.length !== 1) continue;\n    const row = found[0];\n    if (!row) continue;\n    const state = String(row[1] ?? "").toLowerCase();\n    const isVoid = /postponed|cancelled|canceled|abandoned|suspended/.test(state);\n    const homeScore = score(row[2]);\n    const awayScore = score(row[3]);\n    const isFinished = /full\\s*time|finished|final|^ft$/.test(state);\n    if (!isVoid && (!isFinished || homeScore === null || awayScore === null)) continue;\n    output.push({\n      source: "FootyNomad",\n      external_match_id: "footynomad:" + match.external_id,\n      fixture_id: "footynomad:" + match.external_id,\n      status_short: isVoid ? "PST" : "FT",\n      kickoff_at: match.kickoff_at,\n      home_team: match.home_team,\n      away_team: match.away_team,\n      home_score: isFinished ? homeScore : null,\n      away_score: isFinished ? awayScore : null,\n    });\n  }\n  return output;\n}\nexport function parseEspnResults(payload: unknown, league: string): PublicScoreFixture[] {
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

function brusselsDay(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function exactFeedMatch(match: D1ResultMatchIdentity, feed: PublicScoreFixture): boolean {
  if (normalizeResultTeam(match.home_team) !== normalizeResultTeam(feed.home_team)) return false;
  if (normalizeResultTeam(match.away_team) !== normalizeResultTeam(feed.away_team)) return false;
  if (brusselsDay(match.kickoff_at) !== brusselsDay(feed.kickoff_at)) return false;
  const matchTime = Date.parse(String(match.kickoff_at ?? ""));
  const feedTime = Date.parse(String(feed.kickoff_at ?? ""));
  return Number.isFinite(matchTime) && Number.isFinite(feedTime) &&
    Math.abs(matchTime - feedTime) <= 6 * 60 * 60 * 1000;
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
  const footyStatus = classifyApiFootballFixtureStatus(footy.status_short);
  const espnStatus = classifyApiFootballFixtureStatus(scoreFeed.status_short);
  if (footyStatus !== espnStatus) return null;
  if (footyStatus === "void") return { home: 0, away: 0, status: "void" };
  if (footyStatus !== "finished") return null;
  if (!score(footy.home_score) && footy.home_score !== 0) return null;
  if (!score(footy.away_score) && footy.away_score !== 0) return null;
  if (!score(scoreFeed.home_score) && scoreFeed.home_score !== 0) return null;
  if (!score(scoreFeed.away_score) && scoreFeed.away_score !== 0) return null;
  if (footy.home_score !== scoreFeed.home_score || footy.away_score !== scoreFeed.away_score) return null;
  return { home: Number(footy.home_score), away: Number(footy.away_score), status: "finished" };
}
