import Papa from "papaparse";
import {
  normalizeResultTeam,
  type D1ResultMatchIdentity,
} from "./d1-results-settlement";
import type { PublicScoreFixture } from "./d1-results-public-feeds";
import { openMatchdayCET1ToIso } from "../../supabase/functions/_shared/openmatchday-time";

interface OpenMatchdayRow {
  date?: string;
  time?: string;
  home?: string;
  away?: string;
  ft_home?: string | number | null;
  ft_away?: string | number | null;
  source?: string;
}

type OpenMatchdayIndependentSource = "fixturedl" | "soccerway" | "fd.co.uk";

const OPEN_MATCHDAY_BASE =
  "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/";
const OPEN_MATCHDAY_SEASON = "2627";
const ALLOWED_INDEPENDENT_SOURCES = new Set<OpenMatchdayIndependentSource>([
  "fixturedl",
  "soccerway",
  "fd.co.uk",
]);

const LEAGUE_RULES: Array<{
  country: string;
  competitions: string[];
  folder: string;
}> = [
  { country: "england", competitions: ["premier league"], folder: "ENG_1_premier-league" },
  { country: "england", competitions: ["championship", "efl championship"], folder: "ENG_2_championship" },
  { country: "england", competitions: ["league one", "efl league one"], folder: "ENG_3_league-one" },
  { country: "england", competitions: ["league two", "efl league two"], folder: "ENG_4_league-two" },
  { country: "england", competitions: ["national league"], folder: "ENG_5_national-league" },
  { country: "england", competitions: ["national league north"], folder: "ENG_6_national-league-north" },
  { country: "england", competitions: ["national league south"], folder: "ENG_6_national-league-south" },
  { country: "england", competitions: ["northern premier league"], folder: "ENG_7_northern-premier-league" },
  { country: "england", competitions: ["fa cup"], folder: "ENG_CUP_fa-cup" },
  { country: "england", competitions: ["efl cup", "carabao cup", "league cup"], folder: "ENG_CUP_efl-cup" },
  { country: "england", competitions: ["fa trophy"], folder: "ENG_CUP_fa-trophy" },
  { country: "scotland", competitions: ["premiership", "scottish premiership"], folder: "SCO_1_premiership" },
  { country: "scotland", competitions: ["championship", "scottish championship"], folder: "SCO_2_championship" },
  { country: "scotland", competitions: ["league one", "scottish league one"], folder: "SCO_3_league-one" },
  { country: "scotland", competitions: ["league two", "scottish league two"], folder: "SCO_4_league-two" },
  { country: "scotland", competitions: ["scottish cup"], folder: "SCO_CUP_scottish-cup" },
  { country: "scotland", competitions: ["league cup", "scottish league cup"], folder: "SCO_CUP_league-cup" },
  { country: "spain", competitions: ["la liga", "primera division"], folder: "ESP_1_la-liga" },
  { country: "spain", competitions: ["segunda division", "la liga 2"], folder: "ESP_2_segunda-division" },
  { country: "spain", competitions: ["primera federacion group 1"], folder: "ESP_3_primera-federacion-group-1" },
  { country: "spain", competitions: ["primera federacion group 2"], folder: "ESP_3_primera-federacion-group-2" },
  { country: "spain", competitions: ["copa del rey"], folder: "ESP_CUP_copa-del-rey" },
  { country: "italy", competitions: ["serie a"], folder: "ITA_1_serie-a" },
  { country: "italy", competitions: ["serie b"], folder: "ITA_2_serie-b" },
  { country: "italy", competitions: ["coppa italia"], folder: "ITA_CUP_coppa-italia" },
  { country: "germany", competitions: ["bundesliga", "1 bundesliga"], folder: "GER_1_bundesliga" },
  { country: "germany", competitions: ["2 bundesliga", "bundesliga 2"], folder: "GER_2_2-bundesliga" },
  { country: "germany", competitions: ["3 liga"], folder: "GER_3_3-liga" },
  { country: "germany", competitions: ["dfb pokal"], folder: "GER_CUP_dfb-pokal" },
  { country: "france", competitions: ["ligue 1"], folder: "FRA_1_ligue-1" },
  { country: "france", competitions: ["ligue 2"], folder: "FRA_2_ligue-2" },
  { country: "france", competitions: ["ligue 3", "national 1"], folder: "FRA_3_ligue-3" },
  { country: "france", competitions: ["coupe de france"], folder: "FRA_CUP_coupe-de-france" },
  { country: "netherlands", competitions: ["eredivisie"], folder: "NED_1_eredivisie" },
  { country: "netherlands", competitions: ["eerste divisie"], folder: "NED_2_eerste-divisie" },
  { country: "netherlands", competitions: ["knvb beker", "knvb cup"], folder: "NED_CUP_knvb-beker" },
  { country: "belgium", competitions: ["pro league", "jupiler pro league", "belgian pro league"], folder: "BEL_1_pro-league" },
  { country: "belgium", competitions: ["challenger pro league"], folder: "BEL_2_challenger-pro-league" },
  { country: "belgium", competitions: ["pro league u21"], folder: "BEL_U21_pro-league" },
  { country: "portugal", competitions: ["primeira liga", "liga portugal"], folder: "POR_1_primeira-liga" },
  { country: "portugal", competitions: ["liga portugal 2", "segunda liga"], folder: "POR_2_liga-portugal-2" },
  { country: "portugal", competitions: ["taca de portugal"], folder: "POR_CUP_taca-de-portugal" },
  { country: "turkey", competitions: ["super lig", "super league"], folder: "TUR_1_super-lig" },
  { country: "turkey", competitions: ["1 lig", "1 lig turkey"], folder: "TUR_2_1-lig" },
  { country: "greece", competitions: ["super league", "super league greece"], folder: "GRE_1_super-league" },
  { country: "greece", competitions: ["super league 2"], folder: "GRE_2_super-league-2" },
  { country: "switzerland", competitions: ["super league", "swiss super league"], folder: "SUI_1_super-league" },
  { country: "switzerland", competitions: ["swiss cup"], folder: "SUI_CUP_swiss-cup" },
  { country: "austria", competitions: ["bundesliga", "austrian bundesliga"], folder: "AUT_1_bundesliga" },
  { country: "austria", competitions: ["ofb cup"], folder: "AUT_CUP_ofb-cup" },
  { country: "denmark", competitions: ["superliga", "danish superliga"], folder: "DEN_1_superliga" },
  { country: "sweden", competitions: ["allsvenskan"], folder: "SWE_1_allsvenskan" },
  { country: "norway", competitions: ["eliteserien"], folder: "NOR_1_eliteserien" },
  { country: "romania", competitions: ["liga i", "liga 1"], folder: "ROU_1_liga-1" },
  { country: "russia", competitions: ["premier liga", "russian premier league"], folder: "RUS_1_premier-liga" },
  { country: "republic of ireland", competitions: ["premier division", "league of ireland premier division"], folder: "IRE_1_premier-division" },
  { country: "ireland", competitions: ["premier division", "league of ireland premier division"], folder: "IRE_1_premier-division" },
  { country: "ireland", competitions: ["first division"], folder: "IRE_2_first-division" },
  { country: "ireland", competitions: ["national league"], folder: "IRE_3_national-league" },
  { country: "iceland", competitions: ["besta deild karla"], folder: "ISL_1_besta-deild-karla" },
  { country: "hungary", competitions: ["nemzeti bajnoksag i", "nb i"], folder: "HUN_1_nb-i" },
  { country: "albania", competitions: ["superliga", "abissnet superiore", "kategoria superiore", "albanian superliga"], folder: "ALB_1_abissnet-superiore" },
  { country: "bosnia", competitions: ["premijer liga", "wwin liga", "wwin liga bih", "bosnian premier league"], folder: "BIH_1_wwin-liga" },
  { country: "bulgaria", competitions: ["efbet liga"], folder: "BUL_1_efbet-liga" },
  { country: "north macedonia", competitions: ["1 mfl"], folder: "MKD_1_1-mfl" },
  { country: "croatia", competitions: ["hnl"], folder: "CRO_1_hnl" },
  { country: "czech republic", competitions: ["chance liga"], folder: "CZE_1_chance-liga" },
  { country: "ukraine", competitions: ["ukrainian premier league", "premier league"], folder: "UKR_1_premier-league" },
  { country: "cyprus", competitions: ["first division", "cyprus league"], folder: "CYP_1_first-division" },
  { country: "slovakia", competitions: ["nike liga"], folder: "SVK_1_nike-liga" },
  { country: "slovenia", competitions: ["prva liga"], folder: "SVN_1_prva-liga" },
  { country: "finland", competitions: ["veikkausliiga"], folder: "FIN_1_veikkausliiga" },
  { country: "kazakhstan", competitions: ["premier league", "kazakhstan premier league"], folder: "KAZ_1_premier-league" },
  { country: "poland", competitions: ["ekstraklasa"], folder: "POL_1_ekstraklasa" },
  { country: "poland", competitions: ["i liga", "division 1"], folder: "POL_2_division-1" },
  { country: "poland", competitions: ["ii liga", "division 2"], folder: "POL_3_division-2" },
  { country: "wales", competitions: ["cymru premier"], folder: "WAL_1_cymru-premier" },
  { country: "wales", competitions: ["cymru north"], folder: "WAL_2_cymru-north" },
  { country: "wales", competitions: ["cymru south"], folder: "WAL_3_cymru-south" },
  { country: "israel", competitions: ["premier league", "israeli premier league"], folder: "ISR_1_premier-league" },
  { country: "uefa", competitions: ["champions league", "uefa champions league"], folder: "UEFA_1_champions-league" },
  { country: "uefa", competitions: ["europa league", "uefa europa league"], folder: "UEFA_1_europa-league" },
  { country: "uefa", competitions: ["conference league", "uefa conference league", "europa conference league", "uefa europa conference league"], folder: "UEFA_1_conference-league" },
];

const COUNTRY_ALIASES: Record<string, string> = {
  "eng": "england",
  "scotland": "scotland",
  "spain": "spain",
  "germany": "germany",
  "italy": "italy",
  "france": "france",
  "holland": "netherlands",
  "the netherlands": "netherlands",
  "republic of ireland": "republic of ireland",
  "czechia": "czech republic",
  "turkiye": "turkey",
  "macedonia": "north macedonia",
  "bosnia and herzegovina": "bosnia",
  "bih": "bosnia",
  "uefa": "uefa",
  "europe": "uefa",
};

const TEAM_ALIASES: Record<string, string> = {
  "oh leuven": "oud heverlee leuven",
  "st truiden": "sint truiden",
  "sint truidense": "sint truiden",
  "st gilloise": "union st gilloise",
  "union sg": "union st gilloise",
};

function normalizeName(value: unknown): string {
  const normalized = normalizeResultTeam(value);
  return TEAM_ALIASES[normalized] ?? normalized;
}

function normalizedCountry(value: unknown): string {
  const country = normalizeName(value);
  return COUNTRY_ALIASES[country] ?? country;
}

function normalizedCompetition(value: unknown): string {
  const competition = normalizeName(value);
  return competition
    .replace(/^uefa /, "")
    .replace(/^the /, "")
    .replace(/\s+/g, " ");
}

export function selectOpenMatchdayFolder(
  match: Pick<D1ResultMatchIdentity, "home_team" | "away_team"> & { country?: string; competition?: string },
): string | null {
  const competition = normalizedCompetition(match.competition);
  const country = /^(champions league|europa league|conference league|europa conference league)$/.test(competition)
    ? "uefa"
    : normalizedCountry(match.country);
  const rule = LEAGUE_RULES.find((candidate) =>
    candidate.country === country && candidate.competitions.some((name) => normalizeName(name) === competition)
  );
  return rule?.folder ?? null;
}

function parseScore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function brusselsDay(value: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(date);
}

function isAllowedSource(value: unknown): value is OpenMatchdayIndependentSource {
  return ALLOWED_INDEPENDENT_SOURCES.has(String(value ?? "").trim().toLowerCase() as OpenMatchdayIndependentSource);
}

export function parseOpenMatchdayResultsCsv(
  csv: string,
  matches: Array<D1ResultMatchIdentity & { country?: string; competition?: string }>,
  folder: string,
): PublicScoreFixture[] {
  const parsed = Papa.parse<OpenMatchdayRow>(csv.trim(), {
    header: true,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
    transformHeader: (header) => header.trim().toLowerCase(),
  });
  if (parsed.errors.length > 0) {
    throw new Error("OpenMatchday CSV parse error: " + parsed.errors[0]?.message);
  }
  const requiredHeaders = ["date", "time", "home", "away", "ft_home", "ft_away", "source"];
  const headerSet = new Set(parsed.meta.fields ?? []);
  const missing = requiredHeaders.filter((header) => !headerSet.has(header));
  if (missing.length > 0) throw new Error("OpenMatchday CSV missing headers: " + missing.join(", "));

  const eligible = matches.filter((match) => selectOpenMatchdayFolder(match) === folder);
  const output: PublicScoreFixture[] = [];
  for (const row of parsed.data) {
    if (!isAllowedSource(row.source)) continue;
    const home = String(row.home ?? "").trim();
    const away = String(row.away ?? "").trim();
    if (!home || !away) continue;
    const homeScore = parseScore(row.ft_home);
    const awayScore = parseScore(row.ft_away);
    if (homeScore === null || awayScore === null) continue;
    const kickoff = openMatchdayCET1ToIso(String(row.date ?? "").trim(), String(row.time ?? "").trim());
    if (!kickoff) continue;

    const rowHome = normalizeName(home);
    const rowAway = normalizeName(away);
    const candidateMatches = eligible.filter((match) => {
      if (normalizeName(match.home_team) !== rowHome || normalizeName(match.away_team) !== rowAway) return false;
      const matchDay = brusselsDay(String(match.kickoff_at ?? ""));
      const rowDay = brusselsDay(kickoff);
      if (!matchDay || !rowDay || matchDay !== rowDay) return false;
      const matchTime = Date.parse(String(match.kickoff_at ?? ""));
      const rowTime = Date.parse(kickoff);
      return Number.isFinite(matchTime) && Number.isFinite(rowTime) &&
        Math.abs(matchTime - rowTime) <= 6 * 60 * 60 * 1000;
    });
    if (candidateMatches.length !== 1) continue;
    const source = String(row.source).trim().toLowerCase() as OpenMatchdayIndependentSource;
    const date = String(row.date).trim();
    const time = String(row.time).trim();
    const identity = [
      "openmatchday",
      folder,
      date,
      time,
      normalizeName(home).replace(/\s+/g, "-"),
      normalizeName(away).replace(/\s+/g, "-"),
    ].join(":");
    output.push({
      source: source === "fixturedl" ? "OpenMatchday-fixturedl"
        : source === "soccerway" ? "OpenMatchday-soccerway"
          : "OpenMatchday-fd.co.uk",
      external_match_id: identity,
      fixture_id: identity,
      status_short: "FT",
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    });
  }
  return output;
}

export type OpenMatchdayObservationSelection = {
  fixture: PublicScoreFixture | null;
  failure: "OPENMATCHDAY_MATCH_NOT_UNIQUE" | "OPENMATCHDAY_SOURCE_CONFLICT" | null;
};

/**
 * Some OpenMatchday CSVs can contain the same fixture from two independent
 * upstreams. Agreeing, one-per-source rows are treated as one usable
 * observation; repeated rows from one source or conflicting values are not.
 */
export function selectOpenMatchdayObservation(
  fixtures: PublicScoreFixture[],
): OpenMatchdayObservationSelection {
  if (fixtures.length === 0) return { fixture: null, failure: null };

  const sourceNames = fixtures.map((fixture) => fixture.source);
  if (new Set(sourceNames).size !== sourceNames.length) {
    return { fixture: null, failure: "OPENMATCHDAY_MATCH_NOT_UNIQUE" };
  }

  const first = fixtures[0];
  if (!first) return { fixture: null, failure: "OPENMATCHDAY_MATCH_NOT_UNIQUE" };
  const agrees = fixtures.every((fixture) =>
    fixture.status_short === first.status_short &&
    fixture.home_score === first.home_score &&
    fixture.away_score === first.away_score &&
    fixture.kickoff_at === first.kickoff_at
  );
  if (!agrees) return { fixture: null, failure: "OPENMATCHDAY_SOURCE_CONFLICT" };

  const priority: Record<string, number> = {
    "OpenMatchday-fixturedl": 0,
    "OpenMatchday-soccerway": 1,
    "OpenMatchday-fd.co.uk": 2,
  };
  const selected = [...fixtures].sort(
    (a, b) => (priority[a.source] ?? 99) - (priority[b.source] ?? 99),
  )[0] ?? null;
  return { fixture: selected, failure: null };
}

export async function fetchOpenMatchdayResults(
  matches: Array<D1ResultMatchIdentity & { country?: string; competition?: string }>,
  rotationSlot: number,
  maxFiles = 8,
  fetcher: typeof fetch = fetch,
  priorityMatches: Array<D1ResultMatchIdentity & { country?: string; competition?: string }> = [],
): Promise<{ fixtures: PublicScoreFixture[]; competitionsQueried: string[]; errors: string[] }> {
  const errors: string[] = [];
  const groups = new Map<string, Array<D1ResultMatchIdentity & { country?: string; competition?: string }>>();
  for (const match of matches) {
    const folder = selectOpenMatchdayFolder(match);
    if (!folder) continue;
    const group = groups.get(folder) ?? [];
    group.push(match);
    groups.set(folder, group);
  }

  const folders = [...groups.keys()].sort();
  const priorityFolders = [...new Set(priorityMatches
    .map((match) => selectOpenMatchdayFolder(match))
    .filter((folder): folder is string => Boolean(folder && groups.has(folder))))];
  const remainingFolders = folders.filter((folder) => !priorityFolders.includes(folder));
  const safeLimit = Number.isFinite(maxFiles) ? Math.max(0, Math.trunc(maxFiles)) : 8;
  const priorityLimit = Math.min(priorityFolders.length, safeLimit);
  // Coupon-linked competitions are considered first. If there are more priority
  // leagues than the per-run budget, rotate within that queue so one stale coupon
  // cannot permanently block the other competitions.
  const selectedPriorityFolders = rotateWindow(priorityFolders, rotationSlot, priorityLimit);
  const remainingLimit = Math.max(0, safeLimit - selectedPriorityFolders.length);
  const selectedRemainingFolders = rotateWindow(remainingFolders, rotationSlot, remainingLimit);
  const selectedFolders = [...selectedPriorityFolders, ...selectedRemainingFolders];
  const requests = await Promise.allSettled(selectedFolders.map(async (folder) => {
    const url = OPEN_MATCHDAY_BASE + folder + "/results_" + OPEN_MATCHDAY_SEASON + ".csv";
    const response = await fetcher(url, {
      headers: {
        "Accept": "text/csv,text/plain;q=0.9,*/*;q=0.1",
        "User-Agent": "MoneyballGlobal/2.0 (personal non-commercial use; attribution: open-matchday)",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const csv = await response.text();
    return { folder, fixtures: parseOpenMatchdayResultsCsv(csv, groups.get(folder) ?? [], folder) };
  }));

  const fixtures: PublicScoreFixture[] = [];
  for (let index = 0; index < requests.length; index += 1) {
    const result = requests[index];
    const folder = selectedFolders[index];
    if (!result || !folder) continue;
    if (result.status === "fulfilled") fixtures.push(...result.value.fixtures);
    else errors.push("OpenMatchday " + folder + ": " + (result.reason instanceof Error ? result.reason.message : "request_failed"));
  }
  return { fixtures, competitionsQueried: selectedFolders, errors };
}

function rotateWindow<T>(items: T[], rotationSlot: number, limit: number): T[] {
  if (items.length === 0 || limit < 1) return [];
  const count = Math.min(items.length, Math.trunc(limit));
  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  const start = (slot * count) % items.length;
  return Array.from({ length: count }, (_, index) => items[(start + index) % items.length]!);
}
