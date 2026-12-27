import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { teamNamesMatch } from "./api-football-team-matching";
import { GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS } from "./d1-global-owner-history-benchmark";

export interface VigArchiveG3Dataset {
  slug: string;
  source_country: string;
  source_competition: string;
  target_country_aliases: string[];
  target_competition_aliases: string[];
  canonical_competition: string;
  sample_matches: number;
  dataset_version: 2;
  license: "MIT";
}

export const VIGARCHIVE_G3_DATASETS: readonly VigArchiveG3Dataset[] = [
  {
    slug: "football-odds-japan-sample",
    source_country: "Japan",
    source_competition: "Japan J1 League",
    target_country_aliases: ["Japan"],
    target_competition_aliases: ["J1 League", "Japan J1 League"],
    canonical_competition: "J1 League",
    sample_matches: 380,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-brazil-sample",
    source_country: "Brazil",
    source_competition: "Brazil Serie A",
    target_country_aliases: ["Brazil"],
    target_competition_aliases: ["Brazil Serie A", "Serie A", "Brasileirao Serie A", "Campeonato Brasileiro Serie A"],
    canonical_competition: "Brazil Serie A",
    sample_matches: 380,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-americas-sample",
    source_country: "Brazil",
    source_competition: "Brazil Serie B",
    target_country_aliases: ["Brazil"],
    target_competition_aliases: ["Brazil Serie B", "Serie B", "Brasileirao Serie B", "Campeonato Brasileiro Serie B"],
    canonical_competition: "Brazil Serie B",
    sample_matches: 380,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-argentina-sample",
    source_country: "Argentina",
    source_competition: "Argentine Division 1",
    target_country_aliases: ["Argentina"],
    target_competition_aliases: [
      "Argentina Primera Division", "Argentine Division 1", "Primera Division Argentina",
      "Liga Profesional Argentina", "Primera Division", "Liga Profesional",
    ],
    canonical_competition: "Argentina Primera Division",
    sample_matches: 510,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-china-sample",
    source_country: "China",
    source_competition: "Chinese Super League",
    target_country_aliases: ["China"],
    target_competition_aliases: ["Chinese Super League", "China Super League"],
    canonical_competition: "Chinese Super League",
    sample_matches: 240,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-colombia-sample",
    source_country: "Colombia",
    source_competition: "Categoria Primera A",
    target_country_aliases: ["Colombia"],
    target_competition_aliases: ["Primera A Colombia", "Primera A", "Categoria Primera A", "Liga BetPlay", "Colombia Primera A"],
    canonical_competition: "Primera A Colombia",
    sample_matches: 451,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-united-states-sample",
    source_country: "United States",
    source_competition: "USA Major League Soccer",
    target_country_aliases: ["United States", "USA"],
    target_competition_aliases: ["Major League Soccer", "USA Major League Soccer", "MLS"],
    canonical_competition: "Major League Soccer",
    sample_matches: 540,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-south-korea-sample",
    source_country: "South Korea",
    source_competition: "K League 1",
    target_country_aliases: ["South Korea"],
    target_competition_aliases: ["K League 1", "K-League 1", "K1 League"],
    canonical_competition: "K League 1",
    sample_matches: 232,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-thailand-sample",
    source_country: "Thailand",
    source_competition: "Thai League 1",
    target_country_aliases: ["Thailand"],
    target_competition_aliases: ["Thai League 1", "Thailand Thai League 1"],
    canonical_competition: "Thai League 1",
    sample_matches: 240,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-australia-sample",
    source_country: "Australia",
    source_competition: "Australia A-League",
    target_country_aliases: ["Australia"],
    target_competition_aliases: ["A-League", "Australia A-League", "A League"],
    canonical_competition: "A-League",
    sample_matches: 163,
    dataset_version: 2,
    license: "MIT",
  },
  {
    slug: "football-odds-mexico-sample",
    source_country: "Mexico",
    source_competition: "Primera Division Liga MX",
    target_country_aliases: ["Mexico"],
    target_competition_aliases: ["Liga MX", "Primera Division Liga MX", "Mexico Liga MX"],
    canonical_competition: "Liga MX",
    sample_matches: 337,
    dataset_version: 2,
    license: "MIT",
  },
] as const;

export interface VigArchiveG3Target {
  id: string;
  owner_id?: string;
  external_id?: string;
  source?: string;
  country: string;
  competition: string;
  gender?: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
}

export interface VigArchiveG3Quote {
  target: VigArchiveG3Target;
  source_match_id: string;
  source_match_kickoff: string;
  bookmaker: string;
  quote_time_utc: string;
  sequence: number;
  odds_1: number;
  odds_x: number;
  odds_2: number;
}

export interface VigArchiveG3DatasetStats {
  source_matches: number;
  source_odds_rows: number;
  eligible_source_matches: number;
  exact_targets_matched: number;
  ambiguous_source_matches: number;
  unmatched_source_matches: number;
  pre_kickoff_triplets_selected: number;
  rejected_quote_rows: number;
  quote_rows_insertable: number;
}

function normalize(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

/** Small RFC-4180 compatible CSV reader for the publisher's plain UTF-8 exports. */
export function parseVigArchiveCsv(csv: string, maxRows = 250_000): string[][] {
  if (new TextEncoder().encode(csv).byteLength > 20 * 1024 * 1024) {
    throw new Error("VIGARCHIVE_CSV_TOO_LARGE");
  }
  const input = csv.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]!;
    if (char === '"') {
      if (quoted && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some(value => value.trim() !== "")) {
        rows.push(row);
        if (rows.length > maxRows + 1) throw new Error("VIGARCHIVE_TOO_MANY_CSV_ROWS");
      }
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("VIGARCHIVE_CSV_UNCLOSED_QUOTE");
  if (field.length || row.length) {
    row.push(field);
    if (row.some(value => value.trim() !== "")) rows.push(row);
  }
  if (rows.length < 2) throw new Error("VIGARCHIVE_CSV_EMPTY");
  if (rows.length - 1 > maxRows) throw new Error("VIGARCHIVE_TOO_MANY_CSV_ROWS");
  return rows;
}

function columnMap(header: string[]): Map<string, number> {
  const result = new Map<string, number>();
  header.forEach((value, index) => {
    const key = normalize(value).replace(/ /g, "_");
    if (key) result.set(key, index);
  });
  return result;
}

function cell(row: string[], columns: Map<string, number>, key: string): string {
  const index = columns.get(key);
  return index == null ? "" : String(row[index] ?? "").trim();
}

function parseUtcTimestamp(value: string): number {
  const raw = value.trim();
  if (!raw) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw)) {
    return Date.parse(raw.replace(" ", "T") + "Z");
  }
  return Date.parse(raw);
}

function parseDecimal(value: string): number | null {
  const number = Number(value.trim());
  return Number.isFinite(number) && number > 1 && number <= 1000 ? number : null;
}

function isTargetWithinDatasetScope(
  target: VigArchiveG3Target,
  dataset: VigArchiveG3Dataset,
): boolean {
  const targetCountry = normalize(target.country);
  const targetCompetition = normalize(target.competition);
  if (!dataset.target_country_aliases.some(value => normalize(value) === targetCountry)) return false;
  if (!dataset.target_competition_aliases.some(value => normalize(value) === targetCompetition)) return false;
  if (isGeographicEuropeCountry(target.country) || targetCountry === "egypt") return false;
  if (isExcludedSeniorTeam(target.home_team) || isExcludedSeniorTeam(target.away_team) ||
      isWomensTeam(target.home_team + " " + target.away_team + " " + target.competition)) return false;
  return isEligibleApiFootballGlobalTargetCompetition(
    target.country,
    dataset.canonical_competition,
    "League",
  ) && isEligibleApiFootballGlobalTargetCompetition(
    target.country,
    target.competition,
    getGlobalCompetitionTypeFromName(target.competition),
  );
}

interface SourceMatch {
  match_id: string;
  country: string;
  competition: string;
  kickoff_utc: string;
  kickoff_ms: number;
  home_team: string;
  away_team: string;
}

function readSourceMatches(
  csv: string,
  dataset: VigArchiveG3Dataset,
): SourceMatch[] {
  const rows = parseVigArchiveCsv(csv, 2_000);
  const columns = columnMap(rows[0]!);
  const required = ["match_id", "country", "competition", "kickoff_utc", "home_team", "away_team"];
  if (required.some(key => !columns.has(key))) throw new Error("VIGARCHIVE_MATCH_COLUMNS_MISSING");
  const output: SourceMatch[] = [];
  const matchIds = new Set<string>();
  for (const row of rows.slice(1)) {
    const id = cell(row, columns, "match_id");
    const country = cell(row, columns, "country");
    const competition = cell(row, columns, "competition");
    const kickoff = cell(row, columns, "kickoff_utc");
    const kickoffMs = parseUtcTimestamp(kickoff);
    const home = cell(row, columns, "home_team");
    const away = cell(row, columns, "away_team");
    if (!id || matchIds.has(id) || country !== dataset.source_country ||
        competition !== dataset.source_competition || !Number.isFinite(kickoffMs) ||
        !home || !away || home === away || isExcludedSeniorTeam(home) ||
        isExcludedSeniorTeam(away) || isWomensTeam(home + " " + away + " " + competition)) continue;
    const canonical = isEligibleApiFootballGlobalTargetCompetition(
      country,
      dataset.canonical_competition,
      "League",
    );
    if (!canonical || isGeographicEuropeCountry(country) || normalize(country) === "egypt") continue;
    matchIds.add(id);
    output.push({
      match_id: id,
      country,
      competition,
      kickoff_utc: new Date(kickoffMs).toISOString(),
      kickoff_ms: kickoffMs,
      home_team: home,
      away_team: away,
    });
  }
  return output;
}

function matchTargets(
  sourceMatches: SourceMatch[],
  targets: VigArchiveG3Target[],
  dataset: VigArchiveG3Dataset,
): { bySourceMatchId: Map<string, VigArchiveG3Target>; stats: Pick<VigArchiveG3DatasetStats, "eligible_source_matches" | "exact_targets_matched" | "ambiguous_source_matches" | "unmatched_source_matches"> } {
  const eligibleTargets = targets.filter(target => isTargetWithinDatasetScope(target, dataset));
  const bySourceMatchId = new Map<string, VigArchiveG3Target>();
  const targetUse = new Map<string, string>();
  let ambiguous = 0;
  let unmatched = 0;
  for (const source of sourceMatches) {
    const candidates = eligibleTargets.filter(target =>
      teamNamesMatch(target.home_team, source.home_team) &&
      teamNamesMatch(target.away_team, source.away_team) &&
      Math.abs(Date.parse(target.kickoff_at) - source.kickoff_ms) <= 4 * 60 * 60 * 1000,
    );
    if (candidates.length !== 1) {
      if (candidates.length > 1) ambiguous += 1;
      else unmatched += 1;
      continue;
    }
    const target = candidates[0]!;
    const usedSource = targetUse.get(target.id);
    if (usedSource && usedSource !== source.match_id) {
      bySourceMatchId.delete(usedSource);
      ambiguous += 2;
      continue;
    }
    targetUse.set(target.id, source.match_id);
    bySourceMatchId.set(source.match_id, target);
  }
  return {
    bySourceMatchId,
    stats: {
      eligible_source_matches: sourceMatches.length,
      exact_targets_matched: bySourceMatchId.size,
      ambiguous_source_matches: ambiguous,
      unmatched_source_matches: unmatched,
    },
  };
}

export function selectVigArchivePreKickoffTriplets(
  matchesCsv: string,
  oddsCsv: string,
  targets: VigArchiveG3Target[],
  dataset: VigArchiveG3Dataset,
  now = new Date(),
): { quotes: VigArchiveG3Quote[]; stats: VigArchiveG3DatasetStats } {
  const sourceMatches = readSourceMatches(matchesCsv, dataset);
  const matched = matchTargets(sourceMatches, targets, dataset);
  const sourceMatchesById = new Map(sourceMatches.map(match => [match.match_id, match]));
  if (matched.bySourceMatchId.size === 0) {
    return {
      quotes: [],
      stats: {
        source_matches: sourceMatches.length,
        source_odds_rows: 0,
        eligible_source_matches: matched.stats.eligible_source_matches,
        exact_targets_matched: 0,
        ambiguous_source_matches: matched.stats.ambiguous_source_matches,
        unmatched_source_matches: matched.stats.unmatched_source_matches,
        pre_kickoff_triplets_selected: 0,
        rejected_quote_rows: 0,
        quote_rows_insertable: 0,
      },
    };
  }
  const oddsRows = parseVigArchiveCsv(oddsCsv, 250_000);
  const columns = columnMap(oddsRows[0]!);
  const required = ["match_id", "bookmaker", "sequence", "quote_time_utc", "home_odds", "draw_odds", "away_odds"];
  if (required.some(key => !columns.has(key))) throw new Error("VIGARCHIVE_ODDS_COLUMNS_MISSING");

  const latest = new Map<string, VigArchiveG3Quote>();
  const bookmakerAllowlist = new Set(["pinnacle", "singbet", "sbobet", "bet365"]);
  let rejected = 0;
  for (const row of oddsRows.slice(1)) {
    const sourceMatchId = cell(row, columns, "match_id");
    const target = matched.bySourceMatchId.get(sourceMatchId);
    if (!target) continue;
    const sourceMatch = sourceMatchesById.get(sourceMatchId);
    if (!sourceMatch) continue;
    const bookmaker = cell(row, columns, "bookmaker");
    const bookmakerKey = normalize(bookmaker);
    if (!bookmakerAllowlist.has(bookmakerKey)) {
      rejected += 1;
      continue;
    }
    const quoteRaw = cell(row, columns, "quote_time_utc");
    const quoteMs = parseUtcTimestamp(quoteRaw);
    const sequence = Number(cell(row, columns, "sequence"));
    const targetKickoffMs = Date.parse(target.kickoff_at);
    const sourceKickoffMs = sourceMatch.kickoff_ms;
    const age = targetKickoffMs - quoteMs;
    const odds1 = parseDecimal(cell(row, columns, "home_odds"));
    const oddsX = parseDecimal(cell(row, columns, "draw_odds"));
    const odds2 = parseDecimal(cell(row, columns, "away_odds"));
    if (!Number.isFinite(quoteMs) || !Number.isFinite(targetKickoffMs) ||
        quoteMs >= sourceKickoffMs || quoteMs >= targetKickoffMs ||
        age < 0 || age > GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS ||
        !Number.isSafeInteger(sequence) || odds1 == null || oddsX == null || odds2 == null) {
      rejected += 1;
      continue;
    }
    const quote: VigArchiveG3Quote = {
      target,
      source_match_id: sourceMatchId,
      source_match_kickoff: sourceMatch.kickoff_utc,
      bookmaker,
      quote_time_utc: new Date(quoteMs).toISOString(),
      sequence,
      odds_1: odds1,
      odds_x: oddsX,
      odds_2: odds2,
    };
    const key = sourceMatchId + "|" + bookmakerKey;
    const previous = latest.get(key);
    const previousMs = previous ? Date.parse(previous.quote_time_utc) : Number.NEGATIVE_INFINITY;
    if (!previous || quoteMs > previousMs ||
        (quoteMs === previousMs && sequence > previous.sequence)) {
      latest.set(key, quote);
    }
  }
  const quotes = [...latest.values()];
  return {
    quotes,
    stats: {
      source_matches: sourceMatches.length,
      source_odds_rows: oddsRows.length - 1,
      eligible_source_matches: matched.stats.eligible_source_matches,
      exact_targets_matched: matched.stats.exact_targets_matched,
      ambiguous_source_matches: matched.stats.ambiguous_source_matches,
      unmatched_source_matches: matched.stats.unmatched_source_matches,
      pre_kickoff_triplets_selected: quotes.length,
      rejected_quote_rows: rejected,
      quote_rows_insertable: quotes.length * 3,
    },
  };
}
