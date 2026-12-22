import {
  normalizeResultTeam,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";
import type { PublicScoreFixture } from "./d1-results-public-feeds";

interface SportScoreMatch {
  id?: string | number;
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
  date?: string;
  count?: number;
  matches?: SportScoreMatch[];
}

interface SportScoreWidgetEnvelope {
  sport?: string;
  count?: number;
  matches?: SportScoreMatch[];
  updated?: string;
}

type SportScoreDueMatch = D1ResultMatchIdentity & {
  country?: string;
  competition?: string;
};

const NON_SENIOR_MEN_MARKERS = /\b(?:women|woman|female|girls?|youth|academy|reserves?|university|junior|under\s*\d{2}|u\s*\d{2})\b/i;
const COUNTRY_PREFIXES = [
  "english", "spanish", "german", "italian", "french", "belgian",
  "dutch", "portuguese", "scottish", "turkish", "romanian", "greek",
  "austrian", "swiss", "danish", "swedish", "norwegian", "polish",
];

function normalizeCompetition(value: unknown): string {
  let normalized = normalizeResultTeam(value);
  for (const prefix of COUNTRY_PREFIXES) {
    if (normalized.startsWith(prefix + " ")) {
      normalized = normalized.slice(prefix.length + 1);
      break;
    }
  }
  return normalized;
}

function normalizeCountry(value: unknown): string {
  const normalized = normalizeResultTeam(value);
  const aliases: Record<string, string> = {
    "united states": "usa",
    "united states of america": "usa",
    "czechia": "czech republic",
    "turkiye": "turkey",
    "bosnia and herzegovina": "bosnia",
    "republic of ireland": "ireland",
  };
  return aliases[normalized] ?? normalized;
}

function parseScore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseKickoff(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function mapStatus(value: unknown): string {
  const status = String(value ?? "").trim().toLowerCase();
  if (["finished", "full time", "ft", "aet", "pen"].includes(status)) return "FT";
  if (["postponed", "postponed/cancelled"].includes(status)) return "PST";
  if (["cancelled", "canceled"].includes(status)) return "CANC";
  if (["abandoned", "aborted"].includes(status)) return "ABD";
  if (["live", "in progress", "in-play", "half time"].includes(status)) return "LIVE";
  if (["upcoming", "scheduled", "not started", "ns"].includes(status)) return "NS";
  return "NS";
}

function canonicalFixtureKey(match: SportScoreDueMatch): string {
  return [
    normalizeCountry(match.country),
    normalizeCompetition(match.competition),
    normalizeResultTeam(match.home_team),
    normalizeResultTeam(match.away_team),
    new Date(String(match.kickoff_at ?? "")).toISOString(),
  ].join("|");
}

/**
 * Parses SportScore's documented date-specific public API.
 * A row is retained only when country, competition, ordered teams and kickoff
 * uniquely identify exactly one senior men's Moneyball fixture. The public
 * endpoint has no API-Football fixture ID, so no fuzzy or name-only mapping is
 * allowed. Unmatched/ambiguous rows are ignored.
 */
export function parseSportScoreResults(
  payload: unknown,
  matches: SportScoreDueMatch[],
  requestedUtcDate: string,
): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const envelope = payload as SportScoreEnvelope;
  if (String(envelope.sport ?? "").toLowerCase() !== "football") return [];
  if (envelope.date !== requestedUtcDate) return [];
  if (!Array.isArray(envelope.matches) || envelope.matches.length > 200) return [];
  if (!Number.isSafeInteger(envelope.count) || envelope.count !== envelope.matches.length || envelope.count > 200) return [];

  const output: PublicScoreFixture[] = [];
  for (const row of envelope.matches) {
    const home = String(row?.home ?? "").trim();
    const away = String(row?.away ?? "").trim();
    const country = String(row?.country ?? "").trim();
    const competition = String(row?.competition ?? "").trim();
    const kickoff = parseKickoff(row?.time);
    if (!home || !away || !country || !competition || !kickoff) continue;
    if (NON_SENIOR_MEN_MARKERS.test([home, away, competition].join(" "))) continue;
    if (kickoff.slice(0, 10) !== requestedUtcDate) continue;

    const homeKey = normalizeResultTeam(home);
    const awayKey = normalizeResultTeam(away);
    const countryKey = normalizeCountry(country);
    const competitionKey = normalizeCompetition(competition);
    if (!homeKey || !awayKey || !countryKey || !competitionKey) continue;

    const candidateKeys = new Set<string>();
    for (const match of matches) {
      if (!match.kickoff_at || !match.country || !match.competition) continue;
      if (normalizeResultTeam(match.home_team) !== homeKey) continue;
      if (normalizeResultTeam(match.away_team) !== awayKey) continue;
      if (normalizeCountry(match.country) !== countryKey) continue;
      if (normalizeCompetition(match.competition) !== competitionKey) continue;
      const matchTime = Date.parse(match.kickoff_at);
      const eventTime = Date.parse(kickoff);
      if (!Number.isFinite(matchTime) || !Number.isFinite(eventTime)) continue;
      if (Math.abs(matchTime - eventTime) > 3 * 60 * 60 * 1000) continue;
      try {
        candidateKeys.add(canonicalFixtureKey(match));
      } catch {
        // An invalid Moneyball kickoff is never a match candidate.
      }
    }
    if (candidateKeys.size !== 1) continue;

    const status = mapStatus(row.status);
    const homeScore = parseScore(row.home_score);
    const awayScore = parseScore(row.away_score);
    const slugId = String(row.url ?? "").split("/").filter(Boolean).at(-1) ?? "";
    const id = String(row.id ?? slugId).trim();
    output.push({
      source: "SportScore",
      external_match_id: id || countryKey + ":" + competitionKey + ":" + homeKey + ":" + awayKey + ":" + kickoff,
      fixture_id: id || countryKey + ":" + competitionKey + ":" + homeKey + ":" + awayKey + ":" + kickoff,
      status_short: status,
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    });
  }

  return output;
}

/**
 * Parses the documented live/recent widget feed. Widget events are grouped by
 * their own UTC date and then passed through the same strict country,
 * competition, ordered-team, kickoff and senior-men matcher as daily pages.
 */
export function parseSportScoreWidgetResults(
  payload: unknown,
  matches: SportScoreDueMatch[],
): PublicScoreFixture[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const envelope = payload as SportScoreWidgetEnvelope;
  if (String(envelope.sport ?? "").toLowerCase() !== "football") return [];
  if (!Array.isArray(envelope.matches) || envelope.matches.length > 50) return [];
  if (!Number.isSafeInteger(envelope.count) || envelope.count !== envelope.matches.length || envelope.count > 50) return [];

  const byDate = new Map<string, SportScoreMatch[]>();
  for (const row of envelope.matches) {
    const kickoff = parseKickoff(row?.time);
    if (!kickoff) continue;
    const date = kickoff.slice(0, 10);
    const group = byDate.get(date) ?? [];
    group.push(row);
    byDate.set(date, group);
  }

  const output: PublicScoreFixture[] = [];
  for (const [date, events] of byDate) {
    const dailyMatches = matches.filter((match) => {
      const timestamp = Date.parse(String(match.kickoff_at ?? ""));
      return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
    });
    output.push(...parseSportScoreResults({
      sport: "football",
      date,
      count: events.length,
      matches: events,
    }, dailyMatches, date));
  }
  return output;
}

/**
 * Fetches one daily page for every UTC day represented by the due matches.
 * The free SportScore API allows up to 200 matches per day, ~10,000 calls/day
 * per IP, and requires visible "Powered by SportScore" attribution.
 */
export async function fetchSportScoreResults(
  matches: SportScoreDueMatch[],
  fetcher: typeof fetch = fetch,
): Promise<{
  fixtures: PublicScoreFixture[];
  datesQueried: string[];
  errors: string[];
  widgetQueried: boolean;
  widgetFixturesReceived: number;
}> {
  const dates = [...new Set(matches.flatMap((match) => {
    const timestamp = Date.parse(String(match.kickoff_at ?? ""));
    return Number.isFinite(timestamp) ? [new Date(timestamp).toISOString().slice(0, 10)] : [];
  }))].sort();
  const errors: string[] = [];
  const fixtures: PublicScoreFixture[] = [];

  for (const date of dates) {
    try {
      const url = new URL("https://sportscore.com/api/v1/fixtures/");
      url.searchParams.set("sport", "football");
      url.searchParams.set("date", date);
      url.searchParams.set("limit", "200");
      url.searchParams.set("src", "moneyball-global");
      const response = await fetcher(url.toString(), {
        headers: {
          "Accept": "application/json",
          "User-Agent": "MoneyballGlobal/2.0 (+https://github.com/damianwalus3-jpg/moneyball-global)",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("invalid_daily_response");
      }
      const envelope = payload as SportScoreEnvelope;
      if (
        envelope.sport !== "football" ||
        envelope.date !== date ||
        !Array.isArray(envelope.matches) ||
        !Number.isSafeInteger(envelope.count) ||
        envelope.count !== envelope.matches.length ||
        envelope.count > 200
      ) {
        throw new Error("incomplete_or_mismatched_daily_response");
      }
      fixtures.push(...parseSportScoreResults(
        payload,
        matches.filter((match) => match.kickoff_at && new Date(match.kickoff_at).toISOString().slice(0, 10) === date),
        date,
      ));
    } catch (error) {
      errors.push(
        "SportScore " + date + ": " +
        (error instanceof Error ? error.message.slice(0, 200) : "request_failed"),
      );
    }
  }

  let widgetQueried = false;
  let widgetFixtures: PublicScoreFixture[] = [];
  if (matches.length > 0) {
    widgetQueried = true;
    try {
      const url = new URL("https://sportscore.com/api/widget/matches/");
      url.searchParams.set("sport", "football");
      url.searchParams.set("limit", "50");
      url.searchParams.set("src", "moneyball-global");
      const response = await fetcher(url.toString(), {
        headers: {
          "Accept": "application/json",
          "User-Agent": "MoneyballGlobal/2.0 (+https://github.com/damianwalus3-jpg/moneyball-global)",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      widgetFixtures = parseSportScoreWidgetResults(await response.json(), matches);
    } catch (error) {
      errors.push(
        "SportScore live widget: " +
        (error instanceof Error ? error.message.slice(0, 200) : "request_failed"),
      );
    }
  }

  // The same match can occur in both daily and widget feeds. Collapse only
  // byte-equivalent observations; preserve conflicting duplicates so the
  // settlement selector fails closed instead of hiding a disagreement.
  const combined = [...fixtures];
  for (const candidate of widgetFixtures) {
    const sameId = combined.filter((item) => item.fixture_id === candidate.fixture_id);
    const fingerprint = (item: PublicScoreFixture) => JSON.stringify([
      item.status_short, item.kickoff_at, item.home_team, item.away_team,
      item.home_score, item.away_score,
    ]);
    if (sameId.some((item) => fingerprint(item) === fingerprint(candidate))) continue;
    combined.push(candidate);
  }

  return {
    fixtures: combined,
    datesQueried: dates,
    errors,
    widgetQueried,
    widgetFixturesReceived: widgetFixtures.length,
  };
}
