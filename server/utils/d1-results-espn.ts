import {
  selectEspnLeagues,
  type EspnLeagueNeed,
} from "../../supabase/functions/moneyball-results-sync/espn-leagues";
import { parseEspnResults, type PublicScoreFixture } from "./d1-results-public-feeds";

// A read-only check of ESPN's 220-item soccer-league catalog on 2026-12-17
// found no Polish (pol.*) league slug. Both site.api and site.web scoreboard
// endpoints returned HTTP 400 for pol.1. Keep the fixture pending rather than
// repeatedly calling a known-invalid slug or guessing a replacement.
const UNAVAILABLE_D1_ESPN_SLUGS = new Set(["pol.1"]);

export function selectD1SupportedEspnLeagues(needs: EspnLeagueNeed[]): string[] {
  return selectEspnLeagues(needs).filter((league) => !UNAVAILABLE_D1_ESPN_SLUGS.has(league));
}

export function mergeD1EspnFixtureObservations(...groups: PublicScoreFixture[][]): PublicScoreFixture[] {
  const output: PublicScoreFixture[] = [];
  const exactById = new Map<string, Set<string>>();
  const fingerprint = (fixture: PublicScoreFixture) => JSON.stringify([
    fixture.status_short,
    fixture.kickoff_at,
    fixture.home_team,
    fixture.away_team,
    fixture.home_score,
    fixture.away_score,
  ]);
  for (const fixture of groups.flat()) {
    const id = String(fixture.fixture_id ?? fixture.external_match_id ?? "");
    const key = id || fingerprint(fixture);
    const known = exactById.get(key) ?? new Set<string>();
    const value = fingerprint(fixture);
    if (known.has(value)) continue;
    known.add(value);
    exactById.set(key, known);
    output.push(fixture);
  }
  return output;
}

function shouldUseEspnHostFallback(status: number): boolean {
  return status === 403 || status === 429 || status >= 500;
}

/** Query ESPN's normal scoreboard host, retrying transient access/rate/server errors on its web host. */
export async function fetchD1EspnScoreboard(
  league: string,
  date: string,
  fetcher: typeof fetch = fetch,
): Promise<PublicScoreFixture[]> {
  const ymd = date.replace(/-/g, "");
  const primaryUrl = "https://site.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard?dates=" + ymd;
  const fallbackUrl = "https://site.web.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard?dates=" + ymd;
  const options: RequestInit = {
    headers: { "User-Agent": "MoneyballGlobal/2.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(10_000),
  };

  let primary: Response | null = null;
  let primaryError: string | null = null;
  try {
    primary = await fetcher(primaryUrl, options);
  } catch (error) {
    primaryError = error instanceof Error ? error.message : "request_failed";
  }

  if (primary?.ok) return parseEspnResults(await primary.json(), league);
  if (primary && !shouldUseEspnHostFallback(primary.status)) {
    throw new Error("ESPN " + league + " HTTP " + primary.status);
  }

  try {
    const fallback = await fetcher(fallbackUrl, options);
    if (!fallback.ok) {
      throw new Error("HTTP " + fallback.status);
    }
    return parseEspnResults(await fallback.json(), league);
  } catch (error) {
    const fallbackError = error instanceof Error ? error.message : "request_failed";
    const primaryDetail = primary ? "HTTP " + primary.status : primaryError ?? "request_failed";
    throw new Error("ESPN " + league + " primary " + primaryDetail + "; web fallback " + fallbackError);
  }
}
