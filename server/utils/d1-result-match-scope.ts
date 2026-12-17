import { isEligibleDomesticSeniorLeague } from "../../supabase/functions/_shared/domestic-league-scope";

/**
 * Result settlement is deliberately narrower than fixture discovery: it is
 * limited to senior men's domestic leagues in geographic Europe. The source
 * catalog can also contain cups, international fixtures and non-European
 * fixtures; those must never generate ESPN lookup failures or settlements.
 */
export function partitionD1ResultMatches<T extends { country?: unknown; competition?: unknown }>(
  matches: T[],
): { eligible: T[]; excluded: T[] } {
  const eligible: T[] = [];
  const excluded: T[] = [];
  for (const match of matches) {
    (isEligibleDomesticSeniorLeague(match.country, match.competition) ? eligible : excluded).push(match);
  }
  return { eligible, excluded };
}
