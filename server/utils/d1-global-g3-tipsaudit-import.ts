import type { G3ArchiveCsvQuote } from "./global-g3-archive-csv-import";

export interface TipsAuditTargetMatch {
  id: string;
  external_id?: string | null;
  source?: string | null;
  gender?: string | null;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  home_score?: number | null;
  away_score?: number | null;
}

function normalize(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().replace(/\s+/g, " ");
}

function competitionMatches(sourceCountry: string, sourceCompetition: string, targetCompetition: string): boolean {
  const country = normalize(sourceCountry);
  const source = normalize(sourceCompetition);
  const target = normalize(targetCompetition);
  if (!source || !target) return false;
  if (source === target) return true;
  // Some public archives qualify a league with its country ("Libya Premier
  // League") while API-Football stores just the competition label. Only strip
  // a leading exact country token; never use substring/fuzzy league matching.
  const unqualified = source.startsWith(country + " ")
    ? source.slice(country.length).trim()
    : source;
  return unqualified === target;
}

/**
 * Strictly link a TipsAudit 1X2 row to one owner fixture.
 * Country + exact (optionally country-qualified) competition + ordered teams
 * must agree, and kickoff timestamps must be within six hours. Both IDs are
 * preserved by the caller; this function never mutates data or selects the
 * first of multiple candidates.
 */
export function findUniqueTipsAuditTarget<T extends TipsAuditTargetMatch>(
  quote: Pick<G3ArchiveCsvQuote,
    "country" | "competition" | "home_team" | "away_team" | "source_match_date"
  >,
  targets: T[],
): { target: T | null; ambiguous: boolean } {
  const sourceCountry = normalize(quote.country);
  const sourceHome = normalize(quote.home_team);
  const sourceAway = normalize(quote.away_team);
  const sourceKickoff = Date.parse(String(quote.source_match_date ?? ""));
  if (!sourceCountry || !sourceHome || !sourceAway || sourceHome === sourceAway ||
      !Number.isFinite(sourceKickoff)) {
    return { target: null, ambiguous: false };
  }

  const candidates = targets.filter(target => {
    const targetKickoff = Date.parse(String(target.kickoff_at ?? ""));
    return normalize(target.country) === sourceCountry &&
      competitionMatches(String(quote.country), String(quote.competition), String(target.competition)) &&
      normalize(target.home_team) === sourceHome &&
      normalize(target.away_team) === sourceAway &&
      Number.isFinite(targetKickoff) &&
      Math.abs(targetKickoff - sourceKickoff) <= 6 * 60 * 60 * 1000;
  });
  return candidates.length === 1
    ? { target: candidates[0]!, ambiguous: false }
    : { target: null, ambiguous: candidates.length > 1 };
}
