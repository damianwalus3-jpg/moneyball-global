import { isExcludedSeniorTeam } from "../../supabase/functions/_shared/team-normalization";

const PREFIXES = new Set(["fk", "ofk", "nk", "fc", "cf", "sc", "ac", "afc", "club"]);
const GENERIC = new Set(["the", "team", "football", "club", "city", "united", "town", "athletic", "sporting"]);
const CYRILLIC: Record<string, string> = {
  а:"a", б:"b", в:"v", г:"g", д:"d", ђ:"dj", е:"e", ж:"z", з:"z", и:"i",
  ј:"j", к:"k", л:"l", љ:"lj", м:"m", н:"n", њ:"nj", о:"o", п:"p",
  р:"r", с:"s", т:"t", ћ:"c", у:"u", ф:"f", х:"h", ц:"c", ч:"c",
  џ:"dz", ш:"s",
};

function latinize(value: string): string {
  return value
    .replace(/[а-яђжљњћџА-ЯЂЖЉЊЋЏ]/g, (char) => {
      const lower = char.toLowerCase();
      const mapped = CYRILLIC[lower] ?? lower;
      return char === lower ? mapped : mapped.toUpperCase();
    })
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeTeamName(value: unknown): string {
  const tokens = latinize(String(value ?? ""))
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length && PREFIXES.has(tokens[0]!)) tokens.shift();
  while (tokens.length && PREFIXES.has(tokens[tokens.length - 1]!)) tokens.pop();
  return tokens.join(" ");
}

function acronymMatches(shortTokens: string[], longTokens: string[]): boolean {
  if (!shortTokens.length || !longTokens.length) return false;
  const compact = shortTokens.join("");
  if (compact.length < 2 || compact.length > 5) return false;
  for (let start = 0; start < longTokens.length; start += 1) {
    for (let end = start + 2; end <= Math.min(longTokens.length, start + 5); end += 1) {
      const phrase = longTokens.slice(start, end);
      if (phrase.some((token) => token.length < 3 || GENERIC.has(token))) continue;
      if (phrase.map((token) => token[0]).join("") === compact) return true;
    }
  }
  return false;
}

/**
 * Conservative cross-provider team-name comparison.
 * Handles prefixes (FK/NK/FC), diacritics, Serbian Cyrillic and initials such as
 * "Metalac GM" ↔ "Metalac Gornji Milanovac", without accepting generic suffixes.
 */
export function teamNamesMatch(left: unknown, right: unknown): boolean {
  const a = normalizeTeamName(left);
  const b = normalizeTeamName(right);
  if (!a || !b || isExcludedSeniorTeam(left) || isExcludedSeniorTeam(right)) return false;
  if (a === b) return true;

  const leftTokens = a.split(" ").filter(Boolean);
  const rightTokens = b.split(" ").filter(Boolean);
  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const shared = leftTokens.filter((token) => rightSet.has(token));
  const distinctShared = shared.filter((token) => token.length >= 4 && !GENERIC.has(token));

  if (distinctShared.length === 0) return false;
  const leftRemainder = leftTokens.filter((token) => !rightSet.has(token));
  const rightRemainder = rightTokens.filter((token) => !leftSet.has(token));

  if (leftRemainder.length === 0 || rightRemainder.length === 0) {
    const shorter = leftRemainder.length === 0 ? leftTokens : rightTokens;
    return shorter.length >= 2 && distinctShared.length >= 1;
  }
  return acronymMatches(leftRemainder, rightRemainder) ||
    acronymMatches(rightRemainder, leftRemainder);
}

export function findMatchingTeamFixture<T extends {
  home_team: unknown;
  away_team: unknown;
  kickoff_at: unknown;
}>(providerHome: unknown, providerAway: unknown, providerKickoffMs: number, matches: T[], toleranceMs = 4 * 60 * 60 * 1000): T | null {
  let best: T | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const match of matches) {
    if (!teamNamesMatch(match.home_team, providerHome) || !teamNamesMatch(match.away_team, providerAway)) continue;
    const matchKickoff = Date.parse(String(match.kickoff_at ?? ""));
    if (!Number.isFinite(matchKickoff)) continue;
    const delta = Math.abs(matchKickoff - providerKickoffMs);
    if (delta > toleranceMs || delta >= bestDelta) continue;
    best = match;
    bestDelta = delta;
  }
  return best;
}

export function hasSameTeamsNearKickoff<T extends {
  home_team: string;
  away_team: string;
  kickoff_at: string;
}>(providerHome: unknown, providerAway: unknown, providerKickoffMs: number, matches: T[], toleranceMs = 24 * 60 * 60 * 1000): boolean {
  return matches.some((match) =>
    teamNamesMatch(match.home_team, providerHome) &&
    teamNamesMatch(match.away_team, providerAway) &&
    Math.abs(Date.parse(match.kickoff_at) - providerKickoffMs) <= toleranceMs
  );
}


function normalizeFixtureScope(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Exact country + competition scope required before a name/time fallback can bind odds. */
export function sameFixtureCompetitionScope(
  match: { country?: unknown; competition?: unknown },
  providerCountry: unknown,
  providerCompetition: unknown,
): boolean {
  const matchCountry = normalizeFixtureScope(match.country);
  const matchCompetition = normalizeFixtureScope(match.competition);
  const sourceCountry = normalizeFixtureScope(providerCountry);
  const sourceCompetition = normalizeFixtureScope(providerCompetition);
  return Boolean(matchCountry && matchCompetition && sourceCountry && sourceCompetition &&
    matchCountry === sourceCountry && matchCompetition === sourceCompetition);
}

/**
 * Cross-provider fixture reconciliation must match the country and competition
 * before fuzzy team-name and kickoff matching. This prevents a same-named fixture
 * in another league/country from inheriting the wrong match ID and its odds/history.
 */
export function findMatchingTeamFixtureInScope<T extends {
  home_team: unknown;
  away_team: unknown;
  kickoff_at: unknown;
  country?: unknown;
  competition?: unknown;
}>(
  providerHome: unknown,
  providerAway: unknown,
  providerKickoffMs: number,
  providerCountry: unknown,
  providerCompetition: unknown,
  matches: T[],
  toleranceMs = 4 * 60 * 60 * 1000,
): T | null {
  const scoped = matches.filter(match =>
    sameFixtureCompetitionScope(match, providerCountry, providerCompetition)
  );
  return findMatchingTeamFixture(providerHome, providerAway, providerKickoffMs, scoped, toleranceMs);
}

/** Scheduled fixtures need a future kickoff; same-day TBD fixtures remain analyzable. */
export function isUpcomingPreMatchFixture(status: unknown, kickoffAt: unknown, nowMs = Date.now()): boolean {
  const normalizedStatus = String(status ?? "").trim().toLowerCase();
  const kickoff = Date.parse(String(kickoffAt ?? ""));
  if (!Number.isFinite(kickoff)) return false;
  if (normalizedStatus === "scheduled") return kickoff > nowMs;
  if (normalizedStatus !== "time_to_be_defined" && normalizedStatus !== "tbd") return false;

  const dateInBrussels = (value: number) => new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
  // A TBD fixture may use midnight as a placeholder rather than a real
  // kickoff. Keep it in today's analysis until its local date has passed.
  return dateInBrussels(kickoff) >= dateInBrussels(nowMs);
}
