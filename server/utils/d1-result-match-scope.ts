import { isEligibleEuropeanMatch } from "../../src/lib/domain";

/**
 * Result sync must cover the same European senior men's fixtures that the
 * coupon generator can approve. That includes domestic leagues/cups and UEFA
 * club competitions (Champions League, Europa League and Conference League).
 * A narrower domestic-league-only gate silently stranded valid UEFA coupons.
 */
export function partitionD1ResultMatches<
  T extends {
    country?: unknown;
    competition?: unknown;
    league?: unknown;
    gender?: unknown;
    home_team?: unknown;
    away_team?: unknown;
    source?: unknown;
    external_id?: unknown;
  },
>(
  matches: T[],
): { eligible: T[]; excluded: T[] } {
  const eligible: T[] = [];
  const excluded: T[] = [];
  for (const match of matches) {
    const allowed = isEligibleEuropeanMatch({
      country: typeof match.country === "string" ? match.country : null,
      competition: typeof match.competition === "string" ? match.competition : null,
      league: typeof match.league === "string" ? match.league : null,
      gender: typeof match.gender === "string"
        ? match.gender as "men" | "women" | "mixed" | "unknown"
        : null,
      home_team: String(match.home_team ?? ""),
      away_team: String(match.away_team ?? ""),
      source: typeof match.source === "string" ? match.source : "",
      external_id: typeof match.external_id === "string" ? match.external_id : null,
    });
    (allowed ? eligible : excluded).push(match);
  }
  return { eligible, excluded };
}
