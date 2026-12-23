import { isEligibleEuropeanMatch } from "../../src/lib/domain";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

export type D1ResultScope = "europe" | "global" | "both";

/**
 * Result sync must use the exact same competition/team policy as the coupon
 * writer. Europe and GLOBAL are isolated: unknown competitions fail closed.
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
  scope: D1ResultScope = "europe",
): { eligible: T[]; excluded: T[] } {
  const eligible: T[] = [];
  const excluded: T[] = [];
  for (const match of matches) {
    const country = typeof match.country === "string" ? match.country : "";
    const competition = typeof match.competition === "string" ? match.competition : "";
    const gender = String(match.gender ?? "").trim().toLowerCase();
    const home = String(match.home_team ?? "");
    const away = String(match.away_team ?? "");
    const isSeniorMen = ["men", "male", "m", "mens", "men senior"].includes(gender) &&
      !isWomensTeam(home + " " + away + " " + competition) &&
      !isExcludedSeniorTeam(home) && !isExcludedSeniorTeam(away);

    const allowed = scope === "global"
      ? Boolean(country && competition && isSeniorMen && (
          isEligibleApiFootballGlobalTargetCompetition(country, competition, "League") ||
          isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup")
        ))
      : isEligibleEuropeanMatch({
          country: country || null,
          competition: competition || null,
          league: typeof match.league === "string" ? match.league : null,
          gender: typeof match.gender === "string"
            ? match.gender as "men" | "women" | "mixed" | "unknown"
            : null,
          home_team: home,
          away_team: away,
          source: typeof match.source === "string" ? match.source : "",
          external_id: typeof match.external_id === "string" ? match.external_id : null,
        });
    (allowed ? eligible : excluded).push(match);
  }
  return { eligible, excluded };
}
