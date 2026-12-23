import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { teamNamesMatch } from "./api-football-team-matching";
import {
  buildEuropeanArchiveTeamSearchVariants,
  EUROPEAN_ARCHIVE_HISTORY_START_AT,
} from "./d1-european-archive-history";
import type { D1DatabaseBinding } from "./d1-auth";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

const GENERIC_GLOBAL_COUNTRIES = new Set([
  "world", "international", "international clubs", "europe", "uefa", "unknown",
  "asia", "africa", "north america", "south america", "central america",
  "oceania", "caribbean", "caf", "afc", "concacaf", "ofc",
]);
const MAX_HISTORY_ROWS = 12_000;
const MAX_MATCHES_PER_TEAM = 80;

export interface GlobalOpenMatchdayHistoryTarget {
  country?: string | null;
  competition?: string | null;
  home_team: string;
  away_team: string;
  kickoff_at?: string | null;
}

export interface GlobalOpenMatchdayHistoryRead {
  rows: HistoricalMatchRow[];
  countries_queried: number;
  search_terms: number;
  search_entries: number;
  fetched_rows: number;
  history_start_date: string;
  max_matches_per_team: number;
}

interface SearchEntry {
  scope: "country" | "generic_competition";
  country: string;
  competition: string | null;
  term: string;
}

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function normalized(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const COUNTRY_ALIAS_GROUPS: Record<string,string[]> = {
  "united states":["United States","USA","United States of America"],
  "turkey":["Turkey","Türkiye"],
  "czechia":["Czechia","Czech Republic"],
  "south korea":["South Korea","Korea Republic","Republic of Korea"],
  "north macedonia":["North Macedonia","Macedonia"],
  "united arab emirates":["United Arab Emirates","UAE"],
  "cote d ivoire":["Côte d'Ivoire","Cote d'Ivoire","Ivory Coast"],
  "bosnia and herzegovina":["Bosnia and Herzegovina","Bosnia"],
  "cabo verde":["Cabo Verde","Cape Verde"],
  "eswatini":["Eswatini","Swaziland"],
  "vietnam":["Vietnam","Viet Nam"],
  "democratic republic of the congo":["Democratic Republic of the Congo","DR Congo","Congo DR"],
};

function canonicalCountry(value: string): string {
  const key=normalized(value);
  for(const [canonical,aliases] of Object.entries(COUNTRY_ALIAS_GROUPS)){
    if(key===normalized(canonical)||aliases.some(alias=>normalized(alias)===key))return canonical;
  }
  return key;
}

function countryAliases(value: string): string[] {
  const canonical=canonicalCountry(value);
  return COUNTRY_ALIAS_GROUPS[canonical]??[value];
}

function validScore(value: unknown): number | null {
  const number = value == null || value === "" ? Number.NaN : Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= 30 ? number : null;
}

function validXg(value: unknown): number | null {
  const number = value == null || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 15 ? number : null;
}

function buildSearchEntries(targets: GlobalOpenMatchdayHistoryTarget[]): SearchEntry[] {
  const output = new Map<string, SearchEntry>();
  for (const target of targets) {
    const country = clean(target.country);
    const competition = clean(target.competition);
    if (!country || !target.home_team || !target.away_team) continue;
    const generic = GENERIC_GLOBAL_COUNTRIES.has(normalized(country));
    if (generic && (
      !competition ||
      getGlobalCompetitionTypeFromName(competition) !== "Cup" ||
      !isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup")
    )) continue;

    const scope = generic ? "generic_competition" : "country";
    const countryValues=generic?[country]:countryAliases(country);
    for (const countryValue of countryValues) {
      for (const team of [target.home_team, target.away_team]) {
        for (const term of new Set(buildEuropeanArchiveTeamSearchVariants(team).flat())) {
          if (!term) continue;
          const entry: SearchEntry = {
            scope,
            country:countryValue,
            competition: generic ? competition : null,
            term,
          };
          output.set([scope, normalized(countryValue), normalized(competition), normalized(term)].join("|"), entry);
        }
      }
    }
  }
  return [...output.values()];
}

/** True for intercontinental/federation country labels that need exact competition scoping. */
export function isGlobalOpenMatchdayGenericCountry(country: string | null | undefined): boolean {
  return GENERIC_GLOBAL_COUNTRIES.has(normalized(String(country ?? "")));
}

/**
 * Read only the shared public archive rows relevant to the current GLOBAL
 * fixtures. Domestic clubs are isolated by exact country; continental clubs
 * are isolated by exact approved competition and generic-country aliases.
 */
export async function readD1GlobalOpenMatchdayHistory(
  db: D1DatabaseBinding,
  targets: GlobalOpenMatchdayHistoryTarget[],
): Promise<GlobalOpenMatchdayHistoryRead> {
  const entries = buildSearchEntries(targets);
  const countries = new Set(targets.filter((target) => target.country && !GENERIC_GLOBAL_COUNTRIES.has(normalized(target.country))).map((target) => canonicalCountry(clean(target.country))));
  const terms = new Set(entries.map((entry) => entry.term));
  const empty: GlobalOpenMatchdayHistoryRead = {
    rows: [],
    countries_queried: countries.size,
    search_terms: terms.size,
    search_entries: entries.length,
    fetched_rows: 0,
    history_start_date: EUROPEAN_ARCHIVE_HISTORY_START_AT.slice(0, 10),
    max_matches_per_team: MAX_MATCHES_PER_TEAM,
  };
  if (!entries.length) return empty;

  const kickoffs = targets
    .map((target) => Date.parse(String(target.kickoff_at ?? "")))
    .filter((timestamp) => Number.isFinite(timestamp));
  if (!kickoffs.length) return empty;
  const before = new Date(Math.max(...kickoffs)).toISOString();

  const result = await db.prepare(
    "SELECT h.external_id,h.kickoff_at,h.competition,h.country,h.home_team,h.away_team," +
      "h.home_score,h.away_score,h.home_expected_goals,h.away_expected_goals " +
    "FROM mb_global_openmatchday_fixtures h " +
    "WHERE h.kickoff_at>=? AND h.kickoff_at<? AND EXISTS (" +
      "SELECT 1 FROM json_each(?) AS target " +
      "WHERE (" +
        "(json_extract(target.value,'$.scope')='country' " +
          "AND lower(h.country)=lower(json_extract(target.value,'$.country'))) " +
        "OR " +
        "(json_extract(target.value,'$.scope')='generic_competition' " +
          "AND lower(h.country) IN ('world','international','international clubs','europe','uefa','unknown'," +
            "'asia','africa','north america','south america','central america','oceania','caribbean'," +
            "'caf','afc','concacaf','ofc'))" +
      ") " +
      "AND (instr(lower(h.home_team),lower(json_extract(target.value,'$.term')))>0 " +
        "OR instr(lower(h.away_team),lower(json_extract(target.value,'$.term')))>0 " +
        "OR instr(h.home_team,json_extract(target.value,'$.term'))>0 " +
        "OR instr(h.away_team,json_extract(target.value,'$.term'))>0)" +
    ") ORDER BY h.kickoff_at DESC,h.external_id DESC LIMIT " + MAX_HISTORY_ROWS,
  ).bind(EUROPEAN_ARCHIVE_HISTORY_START_AT, before, JSON.stringify(entries))
    .all<Record<string, unknown>>();

  const rawRows = result.results ?? [];
  const output = new Map<string, HistoricalMatchRow>();
  const genericTargets = targets.filter((target) => isGlobalOpenMatchdayGenericCountry(target.country));
  const domesticTargets = targets.filter((target) => !isGlobalOpenMatchdayGenericCountry(target.country));

  for (const value of rawRows) {
    const id = clean(value["external_id"]);
    const home = clean(value["home_team"]);
    const away = clean(value["away_team"]);
    const country = clean(value["country"]);
    const competition = clean(value["competition"]);
    const kickoff = clean(value["kickoff_at"]);
    const homeScore = validScore(value["home_score"]);
    const awayScore = validScore(value["away_score"]);
    const kickoffAt = Date.parse(kickoff);
    if (!id || !home || !away || !country || !competition ||
        !Number.isFinite(kickoffAt) || homeScore == null || awayScore == null) continue;

    const rowCountry = normalized(country);
    const rowCompetition = normalized(competition);
    const genericMatch = genericTargets.some((target) =>
      normalized(clean(target.competition)) === rowCompetition &&
      isEligibleApiFootballGlobalTargetCompetition(target.country,target.competition,"Cup") &&
      GENERIC_GLOBAL_COUNTRIES.has(rowCountry) &&
      (teamNamesMatch(home, target.home_team) || teamNamesMatch(away, target.home_team) ||
       teamNamesMatch(home, target.away_team) || teamNamesMatch(away, target.away_team))
    );
    const domesticMatch = domesticTargets.some((target) =>
      canonicalCountry(clean(target.country)) === canonicalCountry(country) &&
      (teamNamesMatch(home, target.home_team) || teamNamesMatch(away, target.home_team) ||
       teamNamesMatch(home, target.away_team) || teamNamesMatch(away, target.away_team))
    );
    if (!genericMatch && !domesticMatch) continue;

    output.set(id, {
      id: "GLOBAL_OPENMATCHDAY:" + id,
      home_team: home,
      away_team: away,
      competition,
      country,
      kickoff_at: new Date(kickoffAt).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      home_expected_goals: validXg(value["home_expected_goals"]),
      away_expected_goals: validXg(value["away_expected_goals"]),
      source_type: "GLOBAL_OPENMATCHDAY_ARCHIVE",
    });
  }

  return { ...empty, rows: [...output.values()], fetched_rows: rawRows.length };
}
