import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

export interface OpenFootballLeagueFile {
  path: string;
  country: string;
  league: string;
  season: number;
  current: boolean;
  /** Calendar-year datasets use January–December, not a July–June season window. */
  calendarYear?: boolean;
  repository?: "world" | "europe";
}

const OPENFOOTBALL_FILES: OpenFootballLeagueFile[] = [
  // OpenFootball/world Football.TXT sources broaden the shared archive beyond
  // the JSON collection. Files are pinned to explicit senior men's competitions.
  { path: "north-america/mexico/2024-25_mx1.txt", repository: "world", country: "Mexico", league: "Liga MX", season: 2024, current: false },
  { path: "north-america/mexico/2024-25_mx2expansion.txt", repository: "world", country: "Mexico", league: "Liga de Expansión MX", season: 2024, current: false },
  { path: "pacific/australia/2024-25_au1.txt", repository: "world", country: "Australia", league: "A-League Men", season: 2024, current: false },
  { path: "africa/morocco/2024-25_ma1.txt", repository: "world", country: "Morocco", league: "Botola Pro 1", season: 2024, current: false },
  { path: "africa/algeria/2024-25_dz1.txt", repository: "world", country: "Algeria", league: "Algerian Ligue 1", season: 2024, current: false },
  { path: "africa/nigeria/2025-26_ng1.txt", repository: "world", country: "Nigeria", league: "Nigeria Premier League", season: 2025, current: false },
  { path: "africa/south-africa/2024-25_za1.txt", repository: "world", country: "South Africa", league: "Premier Soccer League", season: 2024, current: false },
  { path: "middle-east/saudi-arabia/2024-25_sa1.txt", repository: "world", country: "Saudi Arabia", league: "Saudi Pro League", season: 2024, current: false },
  { path: "middle-east/israel/2024-25_il1.txt", repository: "world", country: "Israel", league: "Premier League", season: 2024, current: false },
  { path: "middle-east/israel/2024-25_il2.txt", repository: "world", country: "Israel", league: "Israeli National League", season: 2024, current: false },
  { path: "central-america/costa-rica/2024-25_cr1.txt", repository: "world", country: "Costa Rica", league: "Primera Division Costa Rica", season: 2024, current: false },
  // Additional public-domain worldwide senior results. These files are shared
  // with every account through D1 and require no API key or paid data provider.
  { path: "2025/ar.1.json", country: "Argentina", league: "Primera División Argentina", season: 2025, current: false, calendarYear: true },
  { path: "2025/br.1.json", country: "Brazil", league: "Brasileirao Serie A", season: 2025, current: false, calendarYear: true },
  { path: "2025/br.2.json", country: "Brazil", league: "Brasileirao Serie B", season: 2025, current: false, calendarYear: true },
  { path: "2025/cn.1.json", country: "China", league: "Chinese Super League", season: 2025, current: false, calendarYear: true },
  { path: "2025/co.1.json", country: "Colombia", league: "Primera A Colombia", season: 2025, current: false, calendarYear: true },
  { path: "2025/jp.1.json", country: "Japan", league: "J1 League", season: 2025, current: false, calendarYear: true },
  { path: "2025/mls.json", country: "United States", league: "Major League Soccer", season: 2025, current: false, calendarYear: true },
  { path: "2025/copa.l.json", country: "World", league: "Copa Libertadores", season: 2025, current: false, calendarYear: true },
  { path: "2026/br.1.json", country: "Brazil", league: "Brasileirao Serie A", season: 2026, current: true, calendarYear: true },
  { path: "2025-26/tr.1.json", country: "Turkey", league: "Super Lig", season: 2025, current: false },
  ...["at.1","at.2","be.1","de.1","de.2","en.1","en.2","en.3","en.4","es.1","es.2","fr.1","fr.2","gr.1","it.1","it.2","nl.1","pt.1","sco.1"].map((code) => ({
    path: "2024-25/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2024, current: false,
  })),
  ...["at.1","at.2","be.1","de.1","de.2","en.1","en.2","en.3","en.4","es.1","es.2","fr.1","fr.2","gr.1","it.1","it.2","nl.1","pt.1","sco.1"].map((code) => ({
    path: "2025-26/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2025, current: false,
  })),
  ...["de.1","en.1","en.2","es.1","fr.1","it.1","nl.1","pt.1"].map((code) => ({
    path: "2026-27/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2026, current: true,
  })),
];

// Additional CC0 senior men's results from the dedicated OpenFootball Europe
// and World repositories. The older JSON catalog above remains unchanged.
const EUROPE_OPENFOOTBALL_FILES: OpenFootballLeagueFile[] = [
  { path: "albania/2024-25_al1.txt", repository: "europe", country: "Albania", league: "Abissnet Superiore", season: 2024, current: false },
  { path: "andorra/2024-25_ad1.txt", repository: "europe", country: "Andorra", league: "Primera Divisio", season: 2024, current: false },
  { path: "armenia/2024-25_am1.txt", repository: "europe", country: "Armenia", league: "Armenian Premier League", season: 2024, current: false },
  { path: "azerbaijan/2024-25_az1.txt", repository: "europe", country: "Azerbaijan", league: "Azerbaijan Premier League", season: 2024, current: false },
  { path: "belarus/2025_by1.txt", repository: "europe", country: "Belarus", league: "Belarusian Premier League", season: 2025, current: false, calendarYear: true },
  { path: "bosnia-herzegovina/2024-25_ba1.txt", repository: "europe", country: "Bosnia-Herzegovina", league: "Premier League of Bosnia and Herzegovina", season: 2024, current: false },
  { path: "bulgaria/2024-25_bg1.txt", repository: "europe", country: "Bulgaria", league: "First Professional League", season: 2024, current: false },
  { path: "croatia/2024-25_hr1.txt", repository: "europe", country: "Croatia", league: "HNL", season: 2024, current: false },
  { path: "cyprus/2024-25_cy1.txt", repository: "europe", country: "Cyprus", league: "Cyprus First Division", season: 2024, current: false },
  { path: "czech-republic/2024-25_cz1.txt", repository: "europe", country: "Czech Republic", league: "Czech First League", season: 2024, current: false },
  { path: "czech-republic/2024-25_cz2.txt", repository: "europe", country: "Czech Republic", league: "Czech Second League", season: 2024, current: false },
  { path: "denmark/2024-25_dk1.txt", repository: "europe", country: "Denmark", league: "Superliga", season: 2024, current: false },
  { path: "denmark/2024-25_dk2.txt", repository: "europe", country: "Denmark", league: "1st Division", season: 2024, current: false },
  { path: "estonia/2025_ee1.txt", repository: "europe", country: "Estonia", league: "Meistriliiga", season: 2025, current: false, calendarYear: true },
  { path: "faroe-islands/2025_fo1.txt", repository: "europe", country: "Faroe Islands", league: "Premier League", season: 2025, current: false, calendarYear: true },
  { path: "finland/2025_fi1.txt", repository: "europe", country: "Finland", league: "Veikkausliiga", season: 2025, current: false, calendarYear: true },
  { path: "georgia/2025_ge1.txt", repository: "europe", country: "Georgia", league: "Erovnuli Liga", season: 2025, current: false, calendarYear: true },
  { path: "gibraltar/2024-25_gi1.txt", repository: "europe", country: "Gibraltar", league: "Gibraltar Football League", season: 2024, current: false },
  { path: "hungary/2024-25_hu1.txt", repository: "europe", country: "Hungary", league: "NB I", season: 2024, current: false },
  { path: "iceland/2025_is1.txt", repository: "europe", country: "Iceland", league: "Besta deild", season: 2025, current: false, calendarYear: true },
  { path: "ireland/2025_ie1.txt", repository: "europe", country: "Ireland", league: "Premier Division", season: 2025, current: false, calendarYear: true },
  { path: "kosovo/2024-25_kos1.txt", repository: "europe", country: "Kosovo", league: "Superliga Kosovo", season: 2024, current: false },
  { path: "latvia/2025_lv1.txt", repository: "europe", country: "Latvia", league: "Virsliga", season: 2025, current: false, calendarYear: true },
  { path: "lithuania/2025_lt1.txt", repository: "europe", country: "Lithuania", league: "A Lyga", season: 2025, current: false, calendarYear: true },
  { path: "luxembourg/2024-25_lu1.txt", repository: "europe", country: "Luxembourg", league: "National Division", season: 2024, current: false },
  { path: "malta/2024-25_mt1.txt", repository: "europe", country: "Malta", league: "Malta Premier League", season: 2024, current: false },
  { path: "moldova/2024-25_md1.txt", repository: "europe", country: "Moldova", league: "Super Liga", season: 2024, current: false },
  { path: "montenegro/2024-25_me1.txt", repository: "europe", country: "Montenegro", league: "Montenegro First League", season: 2024, current: false },
  { path: "north-macedonia/2024-25_mk1.txt", repository: "europe", country: "North Macedonia", league: "First Macedonian Football League", season: 2024, current: false },
  { path: "northern-ireland/2024-25_nir1.txt", repository: "europe", country: "Northern Ireland", league: "NIFL Premiership", season: 2024, current: false },
  { path: "norway/2025_no1.txt", repository: "europe", country: "Norway", league: "Eliteserien", season: 2025, current: false, calendarYear: true },
  { path: "norway/2025_no2.txt", repository: "europe", country: "Norway", league: "1st Division", season: 2025, current: false, calendarYear: true },
  { path: "poland/2024-25_pl1.txt", repository: "europe", country: "Poland", league: "Ekstraklasa", season: 2024, current: false },
  { path: "poland/2024-25_pl2.txt", repository: "europe", country: "Poland", league: "I Liga", season: 2024, current: false },
  { path: "romania/2024-25_ro1.txt", repository: "europe", country: "Romania", league: "Liga I", season: 2024, current: false },
  { path: "russia/2024-25_ru1.txt", repository: "europe", country: "Russia", league: "Russian Premier League", season: 2024, current: false },
  { path: "san-marino/2024-25_sm1.txt", repository: "europe", country: "San Marino", league: "Campionato Sammarinese", season: 2024, current: false },
  { path: "serbia/2024-25_rs1.txt", repository: "europe", country: "Serbia", league: "SuperLiga Serbia", season: 2024, current: false },
  { path: "slovakia/2024-25_sk1.txt", repository: "europe", country: "Slovakia", league: "Slovak Super Liga", season: 2024, current: false },
  { path: "slovenia/2024-25_si1.txt", repository: "europe", country: "Slovenia", league: "PrvaLiga", season: 2024, current: false },
  { path: "sweden/2025_se1.txt", repository: "europe", country: "Sweden", league: "Allsvenskan", season: 2025, current: false, calendarYear: true },
  { path: "sweden/2025_se2.txt", repository: "europe", country: "Sweden", league: "Superettan", season: 2025, current: false, calendarYear: true },
  { path: "switzerland/2024-25_ch1.txt", repository: "europe", country: "Switzerland", league: "Swiss Super League", season: 2024, current: false },
  { path: "switzerland/2024-25_ch2.txt", repository: "europe", country: "Switzerland", league: "Swiss Challenge League", season: 2024, current: false },
  { path: "ukraine/2024-25_ua1.txt", repository: "europe", country: "Ukraine", league: "Ukrainian Premier League", season: 2024, current: false },
  { path: "wales/2024-25_wal1.txt", repository: "europe", country: "Wales", league: "Cymru Premier", season: 2024, current: false },
  // Current 2026/27 Europe TXT seasons absent from the football.json catalog.
  { path: "czech-republic/2026-27_cz1.txt", repository: "europe", country: "Czech Republic", league: "Czech First League", season: 2026, current: true },
  { path: "greece/2026-27_gr1.txt", repository: "europe", country: "Greece", league: "Super League Greece", season: 2026, current: true },
  { path: "scotland/2026-27_sco1.txt", repository: "europe", country: "Scotland", league: "Scottish Premiership", season: 2026, current: true },
  { path: "switzerland/2026-27_ch1.txt", repository: "europe", country: "Switzerland", league: "Swiss Super League", season: 2026, current: true },
  { path: "turkey/2026-27_tr1.txt", repository: "europe", country: "Turkey", league: "Super Lig", season: 2026, current: true },
];

const EXTRA_WORLD_OPENFOOTBALL_FILES: OpenFootballLeagueFile[] = [
  { path: "africa/ghana/2024-25_gh1.txt", repository: "world", country: "Ghana", league: "Ghana Premier League", season: 2024, current: false },
  { path: "africa/ghana/2025-26_gh1.txt", repository: "world", country: "Ghana", league: "Ghana Premier League", season: 2025, current: false },
  { path: "africa/kenya/2024-25_ke1.txt", repository: "world", country: "Kenya", league: "Kenya Premier League", season: 2024, current: false },
  { path: "africa/kenya/2025-26_ke1.txt", repository: "world", country: "Kenya", league: "Kenya Premier League", season: 2025, current: false },
  { path: "africa/malawi/2025_mw1.txt", repository: "world", country: "Malawi", league: "Malawi Super League", season: 2025, current: false, calendarYear: true },
  { path: "africa/nigeria/2024-25_ng2.txt", repository: "world", country: "Nigeria", league: "Nigeria National League", season: 2024, current: false },
  { path: "africa/nigeria/2025-26_ng2.txt", repository: "world", country: "Nigeria", league: "Nigeria National League", season: 2025, current: false },
  { path: "africa/rwanda/2024-25_rw1.txt", repository: "world", country: "Rwanda", league: "Rwanda Premier League", season: 2024, current: false },
  { path: "africa/rwanda/2025-26_rw1.txt", repository: "world", country: "Rwanda", league: "Rwanda Premier League", season: 2025, current: false },
  { path: "africa/senegal/2024-25_sn1.txt", repository: "world", country: "Senegal", league: "Senegal Premier League", season: 2024, current: false },
  { path: "africa/senegal/2025-26_sn1.txt", repository: "world", country: "Senegal", league: "Senegal Premier League", season: 2025, current: false },
  { path: "africa/tanzania/2024-25_tz1.txt", repository: "world", country: "Tanzania", league: "Tanzania Premier League", season: 2024, current: false },
  { path: "africa/tanzania/2025-26_tz1.txt", repository: "world", country: "Tanzania", league: "Tanzanian Premier League", season: 2025, current: false },
  { path: "africa/uganda/2024-25_ug1.txt", repository: "world", country: "Uganda", league: "Uganda Premier League", season: 2024, current: false },
  { path: "africa/uganda/2025-26_ug1.txt", repository: "world", country: "Uganda", league: "Uganda Premier League", season: 2025, current: false },
  { path: "africa/zambia/2024-25_zm1.txt", repository: "world", country: "Zambia", league: "Zambian Super League", season: 2024, current: false },
  { path: "africa/zambia/2025-26_zm1.txt", repository: "world", country: "Zambia", league: "Zambian Super League", season: 2025, current: false },
  { path: "africa/zimbabwe/2025_zw1.txt", repository: "world", country: "Zimbabwe", league: "Zimbabwe Premier Soccer League", season: 2025, current: false, calendarYear: true },
  // Additional verified completed seasons in current GLOBAL target regions.
  // These are match-result history only (not bookmaker odds or G3 market evidence).
  { path: "africa/ethiopia/2024-25_et1.txt", repository: "world", country: "Ethiopia", league: "Ethiopian Premier League", season: 2024, current: false },
  { path: "africa/ethiopia/2025-26_et1.txt", repository: "world", country: "Ethiopia", league: "Ethiopian Premier League", season: 2025, current: false },
  { path: "africa/mauritania/2024-25_mr1.txt", repository: "world", country: "Mauritania", league: "Ligue 1 Mauritania", season: 2024, current: false },
  { path: "africa/mauritania/2025-26_mr1.txt", repository: "world", country: "Mauritania", league: "Ligue 1 Mauritania", season: 2025, current: false },
  { path: "africa/algeria/2025-26_dz1.txt", repository: "world", country: "Algeria", league: "Algerian Ligue Professionnelle 1", season: 2025, current: false },
  { path: "africa/zimbabwe/2024_zw1.txt", repository: "world", country: "Zimbabwe", league: "Zimbabwe Premier Soccer League", season: 2024, current: false, calendarYear: true },
  { path: "africa/zimbabwe/2026_zw1.txt", repository: "world", country: "Zimbabwe", league: "Zimbabwe Premier Soccer League", season: 2026, current: false, calendarYear: true },
  { path: "asia/kazakhstan/2025_kz1.txt", repository: "world", country: "Kazakhstan", league: "Kazakhstan Premier League", season: 2025, current: false, calendarYear: true },
  { path: "africa/champions-league/2024-25_cafcl.txt", repository: "world", country: "World", league: "CAF Champions League", season: 2024, current: false },
  { path: "north-america/champions-league/2025_concacafcl.txt", repository: "world", country: "World", league: "CONCACAF Champions Cup", season: 2025, current: false, calendarYear: true },
];

const OPENFOOTBALL_ALL_FILES: OpenFootballLeagueFile[] = [
  ...OPENFOOTBALL_FILES,
  ...EUROPE_OPENFOOTBALL_FILES,
  ...EXTRA_WORLD_OPENFOOTBALL_FILES,
];

export function getOpenFootballArchiveManifest(): OpenFootballLeagueFile[] {
  return OPENFOOTBALL_ALL_FILES.map(file => ({ ...file }));
}

const OPENFOOTBALL_IMPORT_DATASET = "openfootball_global_archive_v4";
const OPENFOOTBALL_PARSER_VERSION_DATASET = "openfootball_global_archive_parser_version_v1";
const OPENFOOTBALL_PARSER_VERSION = "score-before-teams-numeric-dates-and-real-indentation-v3";
const OPENFOOTBALL_RAW_BASE = "https://raw.githubusercontent.com/openfootball/football.json/master/";
const OPENFOOTBALL_WORLD_RAW_BASE = "https://raw.githubusercontent.com/openfootball/world/master/";
const OPENFOOTBALL_EUROPE_RAW_BASE = "https://raw.githubusercontent.com/openfootball/europe/master/";
const MAX_FILES_PER_RUN = 3;

/**
 * Preview may run the public archive importer for isolated verification.
 * Production stays disabled unless the operator explicitly sets the Worker
 * variable OPENFOOTBALL_ARCHIVE_ENABLED to the literal string "true".
 */
export function isOpenFootballArchiveCronEnabled(
  env: Pick<D1WorkerEnv, "APP_ENV" | "OPENFOOTBALL_ARCHIVE_ENABLED"> | null | undefined,
): boolean {
  return env?.APP_ENV === "preview" || env?.OPENFOOTBALL_ARCHIVE_ENABLED === "true";
}
const CURRENT_SEASON_REFRESH_MS = 24 * 60 * 60 * 1000;
const STALE_RUNNING_MS = 60 * 60 * 1000;

function countryForCode(code: string): string {
  const key = code.split(".")[0] ?? "";
  const countries: Record<string,string> = {
    at: "Austria", be: "Belgium", de: "Germany", en: "England", es: "Spain",
    fr: "France", gr: "Greece", it: "Italy", nl: "Netherlands", pt: "Portugal",
    sco: "Scotland", ar: "Argentina", br: "Brazil", cn: "China", co: "Colombia",
    jp: "Japan", tr: "Turkey", mls: "United States", copa: "World",
  };
  return countries[key] ?? "Unknown";
}

function leagueForCode(code: string): string {
  const [country, tier] = code.split(".");
  const names: Record<string,string> = {
    "at.1": "Austrian Bundesliga", "at.2": "2. Liga",
    "be.1": "Belgian Pro League",
    "de.1": "Bundesliga", "de.2": "2. Bundesliga",
    "en.1": "Premier League", "en.2": "Championship", "en.3": "League One", "en.4": "League Two",
    "es.1": "La Liga", "es.2": "Segunda División", "fr.1": "Ligue 1", "fr.2": "Ligue 2",
    "gr.1": "Super League Greece", "it.1": "Serie A", "it.2": "Serie B",
    "nl.1": "Eredivisie", "pt.1": "Primeira Liga", "sco.1": "Scottish Premiership",
    "ar.1": "Primera División Argentina", "br.1": "Brasileirao Serie A",
    "br.2": "Brasileirao Serie B", "cn.1": "Chinese Super League",
    "co.1": "Primera A Colombia", "jp.1": "J1 League", "tr.1": "Super Lig",
    "mls.undefined": "Major League Soccer", "copa.l": "Copa Libertadores",
  };
  return names[country + "." + tier] ?? (country + "." + tier);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeText(value: unknown, maximum = 160): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maximum) : null;
}

function safeScorePair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const home = value[0];
  const away = value[1];
  if (!Number.isSafeInteger(home) || !Number.isSafeInteger(away) || home < 0 || away < 0 || home > 30 || away > 30) return null;
  return [home, away];
}

/** Stable negative safe-integer IDs isolate this source from positive API-Football IDs. */
function stableNegativeId(value: string): number {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  const id = Number(hash & BigInt(Number.MAX_SAFE_INTEGER));
  return -(id || 1);
}

export interface OpenFootballArchiveFixture {
  fixture_id: number;
  league_id: number;
  season: number;
  kickoff_at: string;
  status_short: "FT";
  status_long: string;
  elapsed: number | null;
  round: string | null;
  home_team_id: null;
  home_team: string;
  away_team_id: null;
  away_team: string;
  home_score: number;
  away_score: number;
  halftime_home: number | null;
  halftime_away: number | null;
  fulltime_home: number;
  fulltime_away: number;
  extratime_home: null;
  extratime_away: null;
  penalty_home: null;
  penalty_away: null;
  venue_name: null;
  venue_city: null;
  referee: null;
  source: "OpenFootball";
}

function openFootballLeagueId(path: string): number {
  const filename = path.split("/").pop() ?? path;
  const leagueCode = filename.replace(/\.(?:json|txt)$/i, "");
  return stableNegativeId("openfootball-league|" + leagueCode);
}

export function parseOpenFootballMatches(raw: unknown, file: OpenFootballLeagueFile): OpenFootballArchiveFixture[] {
  if (!isRecord(raw) || !Array.isArray(raw["matches"])) return [];
  const leagueId = openFootballLeagueId(file.path);
  const output = new Map<number, OpenFootballArchiveFixture>();

  for (const candidate of raw["matches"]) {
    if (!isRecord(candidate)) continue;
    const date = safeText(candidate["date"], 10);
    const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? new Date(date + "T12:00:00.000Z")
      : null;
    const validDate = Boolean(parsedDate && Number.isFinite(parsedDate.getTime())
      && parsedDate.toISOString().slice(0, 10) === date);
    const home = safeText(candidate["team1"]);
    const away = safeText(candidate["team2"]);
    const score = isRecord(candidate["score"]) ? candidate["score"] : {};
    const fulltime = safeScorePair(Array.isArray(candidate["score"]) ? candidate["score"] : score["ft"]);
    const halftime = safeScorePair(score["ht"]);

    if (!validDate || !date || !home || !away || home === away || !fulltime
      || isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away)
      || isWomensTeam(home + " " + away + " " + file.league)) continue;

    const fixtureId = stableNegativeId(file.path + "|" + date + "|" + home.toLocaleLowerCase() + "|" + away.toLocaleLowerCase());
    const round = safeText(candidate["round"], 120);
    output.set(fixtureId, {
      fixture_id: fixtureId,
      league_id: leagueId,
      season: file.season,
      // The source date is usable, but its local kickoff time has no reliable timezone contract.
      // End-of-day UTC prevents any same-day result from entering a pre-match history cutoff.
      kickoff_at: date + "T23:59:59.999Z",
      status_short: "FT",
      status_long: "Match Finished",
      elapsed: null,
      round,
      home_team_id: null,
      home_team: home,
      away_team_id: null,
      away_team: away,
      home_score: fulltime[0],
      away_score: fulltime[1],
      halftime_home: halftime?.[0] ?? null,
      halftime_away: halftime?.[1] ?? null,
      fulltime_home: fulltime[0],
      fulltime_away: fulltime[1],
      extratime_home: null,
      extratime_away: null,
      penalty_home: null,
      penalty_away: null,
      venue_name: null,
      venue_city: null,
      referee: null,
      source: "OpenFootball",
    });
  }

  return [...output.values()];
}

/**
 * Parses the public Football.TXT format used by openfootball/world. Scores are
 * imported only when a final score is present; postponed/abandoned fixtures
 * and rows without a date remain unavailable. Local kickoff times are omitted
 * because the text files do not declare a consistent timezone.
 */
export function parseOpenFootballTextMatches(text: string, file: OpenFootballLeagueFile): OpenFootballArchiveFixture[] {
  const monthNumbers: Record<string, string> = {
    Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
    Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
  };
  const matches: Array<Record<string, unknown>> = [];
  let currentDate = "";
  let currentYear = file.season;
  let previousMonth = -1;
  let round = "";

  for (const line of text.split(/\r?\n/)) {
    const roundMatch = line.match(/^\s*▪\s*(.+)$/u);
    if (roundMatch?.[1]) {
      round = roundMatch[1].trim().slice(0, 120);
      continue;
    }
    const namedDate = line.match(/^\s*(?:[A-Z][a-z]{2}\s+)?([A-Z][a-z]{2})\s+(\d{1,2})(?:\s+(\d{4}))?\s*$/);
    const numericDate = line.match(/^\s*(\d{1,2})\.(\d{1,2})\.\s*$/);
    if (namedDate || numericDate) {
      const day = Number(namedDate?.[2] ?? numericDate?.[1]);
      const month = namedDate
        ? monthNumbers[namedDate[1] ?? ""]
        : String(Number(numericDate?.[2])).padStart(2, "0");
      if (!month || !Number.isInteger(day) || day < 1 || day > 31 ||
          !Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12) {
        currentDate = "";
        continue;
      }
      const monthIndex = Number(month);
      if (namedDate?.[3]) {
        currentYear = Number(namedDate[3]);
      } else if (previousMonth >= 0 && monthIndex < previousMonth - 6) {
        currentYear += 1;
      }
      previousMonth = monthIndex;
      const date = currentYear + "-" + month + "-" + String(day).padStart(2, "0");
      const parsed = new Date(date + "T12:00:00.000Z");
      currentDate = Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
        ? date : "";
      continue;
    }
    if (!currentDate) continue;

    const fixtureMatch = line.match(/^\s{2,}(?:(?:\d{1,2}:\d{2})\s+)?(.+?)\s+v\s+(.+?)\s+(\d{1,2})\s*-\s*(\d{1,2})(?:\s+\((\d{1,2})\s*-\s*(\d{1,2})\))?\s*$/);
    if (fixtureMatch) {
      matches.push({
        date: currentDate,
        team1: fixtureMatch[1]?.trim(),
        team2: fixtureMatch[2]?.trim(),
        score: {
          ft: [Number(fixtureMatch[3]), Number(fixtureMatch[4])],
          ...(fixtureMatch[5] != null && fixtureMatch[6] != null
            ? { ht: [Number(fixtureMatch[5]), Number(fixtureMatch[6])] }
            : {}),
        },
        round,
      });
      continue;
    }

    // Some official Europe Football.TXT sources place the score between the
    // home and away names: "Home Team 2-1 (1-0) Away Team". The prior parser
    // only accepted the "Home v Away 2-1" convention and silently imported
    // zero rows from these otherwise valid current-season files.
    const scoreBeforeTeams = line.match(/^\s{2,}(?:(?:\d{1,2}:\d{2})\s+)?(.+?)\s+(\d{1,2})\s*-\s*(\d{1,2})(?:\s+\((\d{1,2})\s*-\s*(\d{1,2})\))?\s+(.+?)\s*$/);
    if (!scoreBeforeTeams) continue;
    matches.push({
      date: currentDate,
      team1: scoreBeforeTeams[1]?.trim(),
      team2: scoreBeforeTeams[6]?.trim(),
      score: {
        ft: [Number(scoreBeforeTeams[2]), Number(scoreBeforeTeams[3])],
        ...(scoreBeforeTeams[4] != null && scoreBeforeTeams[5] != null
          ? { ht: [Number(scoreBeforeTeams[4]), Number(scoreBeforeTeams[5])] }
          : {}),
      },
      round,
    });
  }

  return parseOpenFootballMatches({ matches }, file);
}

/** Resume immediately after the last stored path and wrap around without restarting at file 1. */
export function rotateOpenFootballQueue(
  files: OpenFootballLeagueFile[],
  lastProcessedPath: string | null,
): OpenFootballLeagueFile[] {
  if (files.length === 0) return [];
  const lastIndex = lastProcessedPath ? files.findIndex((file) => file.path === lastProcessedPath) : -1;
  const start = lastIndex < 0 ? 0 : (lastIndex + 1) % files.length;
  return [...files.slice(start), ...files.slice(0, start)];
}

async function saveOpenFootballFixtures(
  db: D1DatabaseBinding,
  rows: OpenFootballArchiveFixture[],
  fetchedAt: string,
): Promise<void> {
  if (rows.length === 0) return;
  const statements = rows.map((row) => db.prepare(
    "INSERT INTO mb_european_archive_fixtures " +
    "(fixture_id,league_id,season,kickoff_at,status_short,status_long,elapsed,round,home_team_id,home_team,away_team_id,away_team,home_score,away_score,halftime_home,halftime_away,fulltime_home,fulltime_away,extratime_home,extratime_away,penalty_home,penalty_away,venue_name,venue_city,referee,source,fetched_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'OpenFootball',?) " +
    "ON CONFLICT(fixture_id) DO UPDATE SET league_id=excluded.league_id,season=excluded.season,kickoff_at=excluded.kickoff_at," +
    "status_short=excluded.status_short,status_long=excluded.status_long,round=excluded.round,home_team=excluded.home_team," +
    "away_team=excluded.away_team,home_score=excluded.home_score,away_score=excluded.away_score," +
    "halftime_home=excluded.halftime_home,halftime_away=excluded.halftime_away,fulltime_home=excluded.fulltime_home," +
    "fulltime_away=excluded.fulltime_away,source=excluded.source,fetched_at=excluded.fetched_at",
  ).bind(
    row.fixture_id,row.league_id,row.season,row.kickoff_at,row.status_short,row.status_long,row.elapsed,row.round,
    row.home_team_id,row.home_team,row.away_team_id,row.away_team,row.home_score,row.away_score,
    row.halftime_home,row.halftime_away,row.fulltime_home,row.fulltime_away,row.extratime_home,row.extratime_away,
    row.penalty_home,row.penalty_away,row.venue_name,row.venue_city,row.referee,fetchedAt,
  ));

  for (let offset = 0; offset < statements.length; offset += 40) {
    const results = await db.batch(statements.slice(offset, offset + 40));
    if (results.some((result) => !result.success)) throw new Error("OPENFOOTBALL_D1_BATCH_FAILED");
  }
}

async function ensureSeasonParents(db: D1DatabaseBinding, season: number, nowIso: string): Promise<void> {
  // The catalogue row stays queued for API-Football's independent provider catalogue job.
  // Never mark that shared row complete merely because one OpenFootball season file was fetched.
  await db.prepare(
    "INSERT INTO mb_european_archive_catalog " +
    "(season,status,next_page,pages_total,leagues_seen,leagues_imported,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
    "VALUES (?,'queued',1,0,0,0,NULL,NULL,NULL,?,?) ON CONFLICT(season) DO NOTHING",
  ).bind(season, nowIso, nowIso).run();
}

async function markSeasonRunning(
  db: D1DatabaseBinding,
  file: OpenFootballLeagueFile,
  leagueId: number,
  nowIso: string,
): Promise<void> {
  await ensureSeasonParents(db, file.season, nowIso);
  await db.prepare(
    "INSERT INTO mb_european_archive_seasons " +
    "(league_id,season,league_name,country,country_code,season_start,season_end,is_current,fixtures_coverage,standings_coverage,standings_status,standings_synced_at,standings_next_attempt_at,standings_last_error_code,status,next_page,pages_total,fixtures_count,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at,archive_source) " +
    "VALUES (?,?,?,?,NULL,?,?,?,1,0,'unsupported',NULL,NULL,NULL,'running',1,1,0,NULL,NULL,NULL,?,?, 'OpenFootball') " +
    "ON CONFLICT(league_id,season) DO UPDATE SET league_name=excluded.league_name,country=excluded.country," +
    "season_start=excluded.season_start,season_end=excluded.season_end,is_current=excluded.is_current," +
    "fixtures_coverage=1,standings_coverage=0,standings_status='unsupported',status='running'," +
    "next_attempt_at=NULL,last_error_code=NULL,updated_at=excluded.updated_at",
  ).bind(
    leagueId,file.season,file.league,file.country,
    file.calendarYear ? file.season + "-01-01" : file.season + "-07-01",
    file.calendarYear ? file.season + "-12-31" : (file.season + 1) + "-06-30",
    file.current ? 1 : 0,nowIso,nowIso,
  ).run();
}

async function saveImportCursor(
  db: D1DatabaseBinding,
  lastProcessedPath: string,
  expectedFiles: number,
  nowIso: string,
): Promise<void> {
  await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,0,?,'active',?) " +
    "ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,expected_rows=excluded.expected_rows," +
    "status='active',updated_at=excluded.updated_at",
  ).bind(OPENFOOTBALL_IMPORT_DATASET,lastProcessedPath,expectedFiles,nowIso).run();
}

function retryAt(error: unknown, now: Date): string {
  const message = error instanceof Error ? error.message : String(error);
  const delay = /HTTP_404/.test(message)
    ? 24 * 60 * 60 * 1000
    : /HTTP_429|HTTP_5\d\d|timeout|network|fetch failed/i.test(message)
      ? 6 * 60 * 60 * 1000
      : 12 * 60 * 60 * 1000;
  return new Date(now.getTime() + delay).toISOString();
}

/**
 * Requeue only rows that failed because the older parser could not recognize
 * valid Football.TXT formats. The version marker makes this a one-time,
 * idempotent retry after a parser upgrade; existing result rows are preserved
 * and upserted by their stable source IDs during the normal bounded cron run.
 */
async function requeueRowsFailedByPreviousParser(
  db: D1DatabaseBinding,
  nowIso: string,
): Promise<void> {
  const marker = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(OPENFOOTBALL_PARSER_VERSION_DATASET).first<{ last_id: string | null }>();
  if (marker?.last_id === OPENFOOTBALL_PARSER_VERSION) return;

  await db.prepare(
    "UPDATE mb_european_archive_seasons SET status='queued',next_attempt_at=NULL," +
    "last_error_code=NULL,last_error_detail=NULL,updated_at=? " +
    "WHERE archive_source='OpenFootball' AND status='error' " +
    "AND last_error_detail='INVALID_OR_EMPTY_SEASON_FILE'",
  ).bind(nowIso).run();

  await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,0,0,'complete',?) " +
    "ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,status='complete',updated_at=excluded.updated_at",
  ).bind(OPENFOOTBALL_PARSER_VERSION_DATASET, OPENFOOTBALL_PARSER_VERSION, nowIso).run();
}

function currentEuropeanSeasonStart(now: Date): number {
  const month = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Brussels",
    month: "numeric",
  }).format(now));
  const year = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Brussels",
    year: "numeric",
  }).format(now));
  return month >= 7 ? year : year - 1;
}

export interface OpenFootballArchiveBatchSummary {
  ok: boolean;
  files_checked: number;
  files_imported: number;
  fixtures_saved: number;
  skipped: number;
  errors: string[];
}

/**
 * Imports up to three public JSON or Football.TXT source files per scheduled run.
 * This path uses direct HTTPS from Cloudflare Workers: no API key, proxy, or user network.
 */
export async function runD1OpenFootballArchiveBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxFiles = MAX_FILES_PER_RUN,
): Promise<OpenFootballArchiveBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("OPENFOOTBALL_D1_UNAVAILABLE");

  const summary: OpenFootballArchiveBatchSummary = {
    ok: true,
    files_checked: 0,
    files_imported: 0,
    fixtures_saved: 0,
    skipped: 0,
    errors: [],
  };
  const nowIso = now.toISOString();
  await requeueRowsFailedByPreviousParser(db, nowIso);
  const seasonStart = currentEuropeanSeasonStart(now);
  const eligibleFiles = OPENFOOTBALL_ALL_FILES.filter((file) => !file.current || file.season === seasonStart);
  const cursor = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(OPENFOOTBALL_IMPORT_DATASET).first<{ last_id: string | null }>();
  const orderedFiles = rotateOpenFootballQueue(eligibleFiles, cursor?.last_id ?? null);
  const requestLimit = Number.isFinite(maxFiles) ? Math.max(0, Math.min(10, Math.trunc(maxFiles))) : MAX_FILES_PER_RUN;

  for (const file of orderedFiles) {
    if (summary.files_imported + summary.errors.length >= requestLimit) break;
    summary.files_checked += 1;

    const leagueId = openFootballLeagueId(file.path);
    const existing = await db.prepare(
      "SELECT status,last_synced_at,next_attempt_at,updated_at FROM mb_european_archive_seasons WHERE league_id=? AND season=? LIMIT 1",
    ).bind(leagueId, file.season).first<{
      status: string;
      last_synced_at: string | null;
      next_attempt_at: string | null;
      updated_at: string | null;
    }>();

    const lastSynced = Date.parse(String(existing?.last_synced_at ?? ""));
    const isFresh = existing?.status === "complete"
      && Number.isFinite(lastSynced)
      && (!file.current || now.getTime() - lastSynced < CURRENT_SEASON_REFRESH_MS);
    const retryTime = Date.parse(String(existing?.next_attempt_at ?? ""));
    const retryDeferred = existing?.status === "error" && Number.isFinite(retryTime) && retryTime > now.getTime();
    const runningSince = Date.parse(String(existing?.updated_at ?? ""));
    const activeRun = existing?.status === "running" && Number.isFinite(runningSince)
      && now.getTime() - runningSince < STALE_RUNNING_MS;

    if (isFresh || retryDeferred || activeRun) {
      summary.skipped += 1;
      await saveImportCursor(db, file.path, eligibleFiles.length, nowIso);
      continue;
    }

    try {
      await markSeasonRunning(db, file, leagueId, nowIso);
      const sourceBase = file.repository === "world" ? OPENFOOTBALL_WORLD_RAW_BASE : file.repository === "europe" ? OPENFOOTBALL_EUROPE_RAW_BASE : OPENFOOTBALL_RAW_BASE;
      const sourceUrl = sourceBase + file.path;
      const response = await fetcher(sourceUrl, {
        headers: {
          "Accept": file.repository === "world" || file.repository === "europe" ? "text/plain" : "application/json",
          "User-Agent": "Moneyball-Global/2.0 (OpenFootball public historical archive)",
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error("HTTP_" + response.status);

      const rows = file.repository === "world" || file.repository === "europe"
        ? parseOpenFootballTextMatches(await response.text(), file)
        : parseOpenFootballMatches(await response.json().catch(() => null), file);
      if (!rows.length) throw new Error("INVALID_OR_EMPTY_SEASON_FILE");
      await saveOpenFootballFixtures(db, rows, nowIso);
      const existingCount = rows.length > 0
        ? rows.length
        : Number((await db.prepare(
          "SELECT COUNT(*) AS count FROM mb_european_archive_fixtures WHERE league_id=? AND season=? AND source='OpenFootball'",
        ).bind(leagueId,file.season).first<{ count: number }>())?.count ?? 0);

      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status='complete',fixtures_count=?,last_synced_at=?," +
        "next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=? WHERE league_id=? AND season=?",
      ).bind(existingCount,nowIso,nowIso,leagueId,file.season).run();

      summary.files_imported += 1;
      summary.fixtures_saved += rows.length;
    } catch (error) {
      summary.ok = false;
      const message = error instanceof Error ? error.message.slice(0, 240) : "IMPORT_FAILED";
      summary.errors.push(file.path + ": " + message);
      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status='error',next_attempt_at=?," +
        "last_error_code='OPENFOOTBALL_IMPORT_FAILED',last_error_detail=?,updated_at=? WHERE league_id=? AND season=?",
      ).bind(retryAt(error,now),message.slice(0, 500),nowIso,leagueId,file.season).run().catch(() => undefined);
    }

    await saveImportCursor(db, file.path, eligibleFiles.length, nowIso);
  }

  return summary;
}