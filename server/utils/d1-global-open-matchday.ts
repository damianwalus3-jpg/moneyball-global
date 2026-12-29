import { parseGlobalResultsCsvRecords } from "./d1-global-public-results-dataset";
import { runD1StatementBatches } from "./d1-write-batches";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

export interface OpenMatchdayGlobalLeague {
  key: string;
  folder: string;
  country: string;
  competition: string;
}

export interface OpenMatchdayGlobalResult {
  league_key: string;
  country: string;
  competition: string;
  season: number;
  season_label: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  fulltime_home: number;
  fulltime_away: number;
  halftime_home: number | null;
  halftime_away: number | null;
}

export interface OpenMatchdayGlobalFixture {
  scan_date: string;
  external_id: string;
  source: "Open-Matchday";
  competition: string;
  country: string;
  gender: "men";
  home_team: string;
  away_team: string;
  kickoff_at: string;
  status: "scheduled";
  raw: string;
}

export interface OpenMatchdayReferenceOdds {
  id: string;
  league_key: string;
  match_id: string;
  event_id: string | null;
  country: string;
  competition: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  bookmaker: string;
  selection: "1" | "X" | "2";
  odds: number;
  source_update_utc: string | null;
  source_file_url: string;
}

export interface OpenMatchdayGlobalBatchSummary {
  ok: boolean;
  leagues_checked: number;
  leagues_imported: number;
  leagues_completed: number;
  expected_leagues: number;
  results_saved: number;
  fixtures_saved: number;
  reference_odds_saved: number;
  optional_odds_files: number;
  skipped: number;
  errors: string[];
  source: "open-matchday";
  attribution_required: true;
  reference_odds_timestamp_policy: "FEED_ROW_UPDATE_IS_NOT_PRICE_CAPTURE";
}

const SOURCE_KEY = "open-matchday";
const SOURCE_NAME = "open-matchday contributors";
const SOURCE_TERMS = "NON_COMMERCIAL_ATTRIBUTION";
const SOURCE_TERMS_URL = "https://github.com/oladeeayo/open-matchday/blob/master/DISCLAIMER.md";
const SOURCE_REPOSITORY_URL = "https://github.com/oladeeayo/open-matchday";
const RAW_BASE = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/";
const DATASET_KEY = "open_matchday_global_archive_v1";
const SEASON = 2026;
const SEASON_LABEL = "2026-27";
const MAX_LEAGUES_PER_RUN = 3;
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const FIXTURE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Reviewed non-European senior men's top-tier competitions with current 2026/27
 * result/fixture files in Open-Matchday. Europe, UEFA and Egypt are deliberately
 * absent: EUROPA remains a separate product and Egypt is explicitly excluded.
 */
const OPEN_MATCHDAY_GLOBAL_LEAGUES: OpenMatchdayGlobalLeague[] = [
  { key: "algeria1", folder: "ALG_1_ligue-1", country: "Algeria", competition: "Ligue 1" },
  { key: "argentina1", folder: "ARG_1_liga-profesional", country: "Argentina", competition: "Liga Profesional" },
  { key: "argentina2", folder: "ARG_2_primera-nacional", country: "Argentina", competition: "Primera Nacional" },
  { key: "australia1", folder: "AUS_1_a-league", country: "Australia", competition: "A-League Men" },
  { key: "bahrain1", folder: "BHR_1_premier-league", country: "Bahrain", competition: "Premier League" },
  { key: "bolivia1", folder: "BOL_1_division-profesional", country: "Bolivia", competition: "División Profesional" },
  { key: "brazil1", folder: "BRA_1_serie-a", country: "Brazil", competition: "Brasileirão Série A" },
  { key: "brazil2", folder: "BRA_2_serie-b", country: "Brazil", competition: "Brasileirão Série B" },
  { key: "chile1", folder: "CHI_1_primera-division", country: "Chile", competition: "Primera División" },
  { key: "china1", folder: "CHN_1_super-league", country: "China", competition: "Chinese Super League" },
  { key: "colombia1", folder: "COL_1_primera-a", country: "Colombia", competition: "Primera A" },
  { key: "costarica1", folder: "CRC_1_primera-division", country: "Costa Rica", competition: "Primera División" },
  { key: "ecuador1", folder: "ECU_1_liga-pro", country: "Ecuador", competition: "LigaPro Serie A" },
  { key: "ghana1", folder: "GHA_1_premier-league", country: "Ghana", competition: "Ghana Premier League" },
  { key: "hongkong1", folder: "HKG_1_premier-league", country: "Hong Kong", competition: "Premier League" },
  { key: "india1", folder: "IND_1_super-league", country: "India", competition: "Indian Super League" },
  { key: "indonesia1", folder: "IDN_1_liga-1", country: "Indonesia", competition: "Liga 1" },
  { key: "iraq1", folder: "IRQ_1_stars-league", country: "Iraq", competition: "Iraq Stars League" },
  { key: "jamaica1", folder: "JAM_1_premier-league", country: "Jamaica", competition: "Jamaica Premier League" },
  { key: "japan1", folder: "JPN_1_j1-league", country: "Japan", competition: "J1 League" },
  { key: "jordan1", folder: "JOR_1_premier-league", country: "Jordan", competition: "Premier League" },
  { key: "kuwait1", folder: "KUW_1_premier-league", country: "Kuwait", competition: "Premier League" },
  { key: "morocco1", folder: "MAR_1_botola-pro", country: "Morocco", competition: "Botola Pro" },
  { key: "mexico1", folder: "MEX_1_liga-mx", country: "Mexico", competition: "Liga MX" },
  { key: "mexico2", folder: "MEX_2_liga-expansion", country: "Mexico", competition: "Liga de Expansión MX" },
  { key: "nigeria1", folder: "NGA_1_npfl", country: "Nigeria", competition: "Nigeria Premier League" },
  { key: "peru1", folder: "PER_1_liga-1", country: "Peru", competition: "Liga 1" },
  { key: "southafrica1", folder: "RSA_1_premiership", country: "South Africa", competition: "South African Premiership" },
  { key: "saudi1", folder: "SAU_1_pro-league", country: "Saudi Arabia", competition: "Saudi Pro League" },
  { key: "tanzania1", folder: "TAN_1_ligi-kuu-bara", country: "Tanzania", competition: "Ligi Kuu Bara" },
  { key: "thailand1", folder: "THA_1_thai-league-1", country: "Thailand", competition: "Thai League 1" },
  { key: "uae1", folder: "UAE_1_uae-league", country: "United Arab Emirates", competition: "UAE Pro League" },
  { key: "usa1", folder: "USA_1_mls", country: "United States", competition: "Major League Soccer" },
  { key: "usa2", folder: "USA_2_usl-championship", country: "United States", competition: "USL Championship" },
];

function safeString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseScore(value: unknown): number | null {
  const raw = safeString(value);
  if (!/^\d{1,2}$/.test(raw)) return null;
  const score = Number(raw);
  return Number.isInteger(score) && score >= 0 && score <= 30 ? score : null;
}

function parseOptionalHalfTime(home: unknown, away: unknown): [number, number] | null {
  const h = parseScore(home);
  const a = parseScore(away);
  return h == null || a == null ? null : [h, a];
}

function normalizeTeam(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

/** Upstream fixtures use CET-1 (UTC+01:00) wall time; odds_fixtures may supply exact UTC. */
export function parseOpenMatchdayKickoff(date: unknown, time: unknown, kickoffUtc?: unknown): string | null {
  const utc = safeString(kickoffUtc);
  if (utc) {
    const timestamp = Date.parse(utc);
    if (!Number.isFinite(timestamp) || !/Z$/i.test(utc)) return null;
    return new Date(timestamp).toISOString();
  }
  const day = safeString(date);
  const clock = safeString(time);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}(?::\d{2})?$/.test(clock)) return null;
  const normalizedClock = clock.length === 5 ? clock + ":00" : clock;
  const timestamp = Date.parse(day + "T" + normalizedClock + "+01:00");
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function brusselsDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function headersFor(records: string[][]): Map<string, number> {
  return new Map((records[0] ?? []).map((value, index) => [value.trim(), index]));
}

function column(record: string[], headers: Map<string, number>, name: string): string {
  const index = headers.get(name);
  return index == null ? "" : safeString(record[index]);
}

function allowedLeague(league: OpenMatchdayGlobalLeague): boolean {
  return league.country.toLowerCase() !== "egypt" &&
    isEligibleApiFootballGlobalTargetCompetition(league.country, league.competition, "League");
}

export function getOpenMatchdayGlobalManifest(): OpenMatchdayGlobalLeague[] {
  return OPEN_MATCHDAY_GLOBAL_LEAGUES.filter(allowedLeague).map(league => ({ ...league }));
}

export function parseOpenMatchdayResultsCsv(
  csv: string,
  league: OpenMatchdayGlobalLeague,
): OpenMatchdayGlobalResult[] {
  if (!allowedLeague(league)) return [];
  const records = parseGlobalResultsCsvRecords(csv);
  if (records.length < 2) return [];
  const headers = headersFor(records);
  const required = ["date", "time", "home", "away", "ft_home", "ft_away"];
  if (required.some(name => !headers.has(name))) throw new Error("OPEN_MATCHDAY_RESULTS_COLUMNS_MISSING");
  const rows = new Map<string, OpenMatchdayGlobalResult>();
  for (const record of records.slice(1)) {
    const home = column(record, headers, "home");
    const away = column(record, headers, "away");
    const kickoff = parseOpenMatchdayKickoff(column(record, headers, "date"), column(record, headers, "time"));
    const homeScore = parseScore(column(record, headers, "ft_home"));
    const awayScore = parseScore(column(record, headers, "ft_away"));
    if (!kickoff || !home || !away || normalizeTeam(home) === normalizeTeam(away) ||
        homeScore == null || awayScore == null || isExcludedSeniorTeam(home) ||
        isExcludedSeniorTeam(away) || isWomensTeam(home + " " + away + " " + league.competition)) continue;
    const half = parseOptionalHalfTime(column(record, headers, "ht_home"), column(record, headers, "ht_away"));
    const result: OpenMatchdayGlobalResult = {
      league_key: league.key,
      country: league.country,
      competition: league.competition,
      season: SEASON,
      season_label: SEASON_LABEL,
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      fulltime_home: homeScore,
      fulltime_away: awayScore,
      halftime_home: half?.[0] ?? null,
      halftime_away: half?.[1] ?? null,
    };
    rows.set([kickoff, normalizeTeam(home), normalizeTeam(away)].join("|"), result);
  }
  return [...rows.values()].sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at));
}

export function parseOpenMatchdayFixturesCsv(
  csv: string,
  league: OpenMatchdayGlobalLeague,
  now = new Date(),
  oddsFixturesCsv = "",
): OpenMatchdayGlobalFixture[] {
  if (!allowedLeague(league)) return [];
  const records = parseGlobalResultsCsvRecords(csv);
  if (records.length < 2) return [];
  const headers = headersFor(records);
  const required = ["date", "time", "home", "away"];
  if (required.some(name => !headers.has(name))) throw new Error("OPEN_MATCHDAY_FIXTURES_COLUMNS_MISSING");

  const oddsByFixture = new Map<string, Record<string, string>>();
  if (oddsFixturesCsv) {
    const oddsRecords = parseGlobalResultsCsvRecords(oddsFixturesCsv);
    const oddsHeaders = headersFor(oddsRecords);
    for (const record of oddsRecords.slice(1)) {
      const row = Object.fromEntries([...oddsHeaders.keys()].map(name => [name, column(record, oddsHeaders, name)]));
      const key = [
        row["date"], row["time"], normalizeTeam(row["home"] ?? ""), normalizeTeam(row["away"] ?? ""),
      ].join("|");
      if (key !== "|||") oddsByFixture.set(key, row);
    }
  }

  const nowMs = now.getTime();
  const output = new Map<string, OpenMatchdayGlobalFixture>();
  for (const record of records.slice(1)) {
    const date = column(record, headers, "date");
    const time = column(record, headers, "time");
    const home = column(record, headers, "home");
    const away = column(record, headers, "away");
    if (!home || !away || normalizeTeam(home) === normalizeTeam(away) ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.competition)) continue;
    const key = [date, time, normalizeTeam(home), normalizeTeam(away)].join("|");
    const oddsFixture = oddsByFixture.get(key);
    const kickoff = parseOpenMatchdayKickoff(date, time, oddsFixture?.["kickoff_utc"]);
    if (!kickoff) continue;
    const kickoffMs = Date.parse(kickoff);
    if (kickoffMs <= nowMs || kickoffMs > nowMs + FIXTURE_WINDOW_MS) continue;
    const sourceMatchId = safeString(oddsFixture?.["match_id"]);
    const fallbackId = [date, time, normalizeTeam(home), normalizeTeam(away)].join("_").replace(/[^a-z0-9_]+/g, "_");
    const externalId = "OMD:" + league.key + ":" + (sourceMatchId || fallbackId);
    const scanDate = brusselsDate(kickoff);
    const eventId = safeString(oddsFixture?.["event_id"]) || null;
    const raw = JSON.stringify({
      source: SOURCE_NAME,
      source_url: SOURCE_REPOSITORY_URL,
      source_file: RAW_BASE + league.folder + "/fixtures_2627.csv",
      source_terms_url: SOURCE_TERMS_URL,
      source_terms: SOURCE_TERMS,
      league_key: league.key,
      season_label: SEASON_LABEL,
      source_match_id: sourceMatchId || null,
      event_id: eventId,
      odds_feed_update_utc: safeString(oddsFixture?.["update_utc"]) || null,
      odds_timestamp_policy: "FEED_ROW_UPDATE_NOT_PRICE_CAPTURE",
      attribution: "open-matchday — " + SOURCE_REPOSITORY_URL,
    });
    output.set(externalId, {
      scan_date: scanDate,
      external_id: externalId,
      source: "Open-Matchday",
      competition: league.competition,
      country: league.country,
      gender: "men",
      home_team: home,
      away_team: away,
      kickoff_at: kickoff,
      status: "scheduled",
      raw,
    });
  }
  return [...output.values()].sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at));
}

export function parseOpenMatchdayReferenceOddsCsv(
  oddsCsv: string,
  oddsFixturesCsv: string,
  league: OpenMatchdayGlobalLeague,
): OpenMatchdayReferenceOdds[] {
  if (!allowedLeague(league) || !oddsCsv || !oddsFixturesCsv) return [];
  const fixtureRecords = parseGlobalResultsCsvRecords(oddsFixturesCsv);
  const fixtureHeaders = headersFor(fixtureRecords);
  const fixtureById = new Map<string, Record<string, string>>();
  for (const record of fixtureRecords.slice(1)) {
    const row = Object.fromEntries([...fixtureHeaders.keys()].map(name => [name, column(record, fixtureHeaders, name)]));
    if (row["match_id"]) fixtureById.set(row["match_id"], row);
  }

  const records = parseGlobalResultsCsvRecords(oddsCsv);
  if (records.length < 2) return [];
  const headers = headersFor(records);
  const required = ["match_id", "bookmaker", "home", "draw", "away"];
  if (required.some(name => !headers.has(name))) throw new Error("OPEN_MATCHDAY_ODDS_COLUMNS_MISSING");

  const output: OpenMatchdayReferenceOdds[] = [];
  for (const record of records.slice(1)) {
    const matchId = column(record, headers, "match_id");
    const bookmaker = column(record, headers, "bookmaker");
    const fixture = fixtureById.get(matchId);
    if (!matchId || !fixture || !bookmaker || /^(unknown|n\/a|none|null)$/i.test(bookmaker)) continue;
    const home = safeString(fixture["home"]);
    const away = safeString(fixture["away"]);
    const kickoff = parseOpenMatchdayKickoff(fixture["date"], fixture["time"], fixture["kickoff_utc"]);
    if (!kickoff || !home || !away || isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.competition)) continue;
    const eventId = safeString(fixture["event_id"]) || null;
    for (const [selection, field] of [["1", "home"], ["X", "draw"], ["2", "away"]] as const) {
      const odds = Number(column(record, headers, field));
      if (!Number.isFinite(odds) || odds <= 1 || odds > 1000) continue;
      const id = [league.key, matchId, bookmaker.toLowerCase(), selection].map(encodeURIComponent).join("|");
      output.push({
        id,
        league_key: league.key,
        match_id: matchId,
        event_id: eventId,
        country: league.country,
        competition: league.competition,
        kickoff_at: kickoff,
        home_team: home,
        away_team: away,
        bookmaker,
        selection,
        odds,
        source_update_utc: safeString(fixture["update_utc"]) || null,
        source_file_url: RAW_BASE + league.folder + "/odds_1x2_2627.csv",
      });
    }
  }
  return output;
}

async function fetchCsv(
  fetcher: typeof fetch,
  url: string,
  optional = false,
): Promise<string | null> {
  const response = await fetcher(url, {
    headers: {
      "Accept": "text/csv,text/plain;q=0.9,*/*;q=0.8",
      "User-Agent": "MONEYBALL-GLOBAL/2.0 (Open-Matchday non-commercial attributed use)",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (optional && response.status === 404) return null;
  if (!response.ok) {
    if (optional) return null;
    throw new Error("HTTP_" + response.status);
  }
  return response.text();
}

function stateKey(leagueKey: string): string {
  return DATASET_KEY + ":" + leagueKey;
}

function rotateQueue<T extends { key: string }>(items: T[], lastKey: string | null): T[] {
  if (!items.length) return [];
  const lastIndex = lastKey ? items.findIndex(item => item.key === lastKey) : -1;
  const start = lastIndex < 0 ? 0 : (lastIndex + 1) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

async function persistLeagueData(
  db: D1DatabaseBinding,
  league: OpenMatchdayGlobalLeague,
  results: OpenMatchdayGlobalResult[],
  fixtures: OpenMatchdayGlobalFixture[],
  odds: OpenMatchdayReferenceOdds[],
  importedAt: string,
): Promise<void> {
  const resultsUrl = RAW_BASE + league.folder + "/results_2627.csv";
  const termsText = "Non-commercial use with attribution; upstream provider terms apply; no sale or paid redistribution of this data.";
  const resultStatements = results.map(row => db.prepare(
    "INSERT INTO mb_global_open_matchday_results " +
    "(source_key,source_name,source_terms,source_terms_url,source_url,league_key,country,competition,season,season_label,kickoff_at,status_short,home_team,away_team,fulltime_home,fulltime_away,halftime_home,halftime_away,imported_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,'FT',?,?,?,?,?,?,?) " +
    "ON CONFLICT(league_key,season_label,kickoff_at,home_team,away_team) DO UPDATE SET " +
    "source_name=excluded.source_name,source_terms=excluded.source_terms,source_terms_url=excluded.source_terms_url,source_url=excluded.source_url," +
    "country=excluded.country,competition=excluded.competition,season=excluded.season,status_short=excluded.status_short," +
    "fulltime_home=excluded.fulltime_home,fulltime_away=excluded.fulltime_away,halftime_home=excluded.halftime_home," +
    "halftime_away=excluded.halftime_away,imported_at=excluded.imported_at"
  ).bind(
    SOURCE_KEY,SOURCE_NAME,SOURCE_TERMS,SOURCE_TERMS_URL,resultsUrl,row.league_key,row.country,row.competition,row.season,
    row.season_label,row.kickoff_at,row.home_team,row.away_team,row.fulltime_home,row.fulltime_away,
    row.halftime_home,row.halftime_away,importedAt
  ));
  if (resultStatements.length) {
    await runD1StatementBatches(db, resultStatements, { batchSize: 40, pauseMs: 100, operationName: "open_matchday_global_results" });
  }

  const feedStatements = fixtures.map(fixture => db.prepare(
    "INSERT INTO moneyball_global_fixture_feed " +
    "(scan_date,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,home_score,away_score,fetched_at,raw) " +
    "VALUES (?,?,?,?,?,?,?,?,?,'scheduled',NULL,NULL,?,?) " +
    "ON CONFLICT(scan_date,external_id) DO UPDATE SET " +
    "source=excluded.source,competition=excluded.competition,country=excluded.country,gender=excluded.gender," +
    "home_team=excluded.home_team,away_team=excluded.away_team,kickoff_at=excluded.kickoff_at,status=excluded.status," +
    "fetched_at=excluded.fetched_at,raw=excluded.raw " +
    "WHERE moneyball_global_fixture_feed.kickoff_at IS NOT excluded.kickoff_at OR " +
    "moneyball_global_fixture_feed.home_team IS NOT excluded.home_team OR " +
    "moneyball_global_fixture_feed.away_team IS NOT excluded.away_team OR " +
    "moneyball_global_fixture_feed.status IS NOT excluded.status OR moneyball_global_fixture_feed.source IS NOT excluded.source"
  ).bind(
    fixture.scan_date,fixture.external_id,fixture.source,fixture.competition,fixture.country,fixture.gender,
    fixture.home_team,fixture.away_team,fixture.kickoff_at,importedAt,fixture.raw
  ));
  if (feedStatements.length) {
    await runD1StatementBatches(db, feedStatements, { batchSize: 40, pauseMs: 75, operationName: "open_matchday_global_fixtures" });
  }

  const oddsStatements = odds.map(row => db.prepare(
    "INSERT INTO mb_global_open_matchday_odds_reference " +
    "(id,source_key,league_key,match_id,event_id,country,competition,kickoff_at,home_team,away_team,bookmaker,market,selection,odds,source_update_utc,timestamp_semantics,source_file_url,source_terms_url,imported_at) " +
    "VALUES (?,? ,?,?,?,?,?,?,?,?,?,'1X2',?,?,?,?,?,'FEED_ROW_UPDATE_NOT_PRICE_CAPTURE',?,?,?) " +
    "ON CONFLICT(league_key,match_id,bookmaker,selection) DO UPDATE SET " +
    "event_id=excluded.event_id,country=excluded.country,competition=excluded.competition,kickoff_at=excluded.kickoff_at," +
    "home_team=excluded.home_team,away_team=excluded.away_team,odds=excluded.odds,source_update_utc=excluded.source_update_utc," +
    "source_file_url=excluded.source_file_url,source_terms_url=excluded.source_terms_url,imported_at=excluded.imported_at"
  ).bind(
    row.id,SOURCE_KEY,row.league_key,row.match_id,row.event_id,row.country,row.competition,row.kickoff_at,
    row.home_team,row.away_team,row.bookmaker,row.selection,row.odds,row.source_update_utc,
    row.source_file_url,SOURCE_TERMS_URL,importedAt
  ));
  if (oddsStatements.length) {
    await runD1StatementBatches(db, oddsStatements, { batchSize: 40, pauseMs: 75, operationName: "open_matchday_global_odds_reference" });
  }
}

export async function runD1OpenMatchdayGlobalBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxLeagues = MAX_LEAGUES_PER_RUN,
): Promise<OpenMatchdayGlobalBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("OPEN_MATCHDAY_GLOBAL_D1_UNAVAILABLE");
  const manifest = getOpenMatchdayGlobalManifest();
  const summary: OpenMatchdayGlobalBatchSummary = {
    ok: true, leagues_checked: 0, leagues_imported: 0, leagues_completed: 0,
    expected_leagues: manifest.length, results_saved: 0, fixtures_saved: 0,
    reference_odds_saved: 0, optional_odds_files: 0, skipped: 0, errors: [],
    source: SOURCE_KEY, attribution_required: true,
    reference_odds_timestamp_policy: "FEED_ROW_UPDATE_IS_NOT_PRICE_CAPTURE",
  };
  const nowIso = now.toISOString();
  const refreshBefore = now.getTime() - REFRESH_INTERVAL_MS;
  const cursor = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(DATASET_KEY).first<{ last_id: string | null }>();
  const ordered = rotateQueue(manifest, cursor?.last_id ?? null);
  const requestLimit = Number.isFinite(maxLeagues)
    ? Math.max(0, Math.min(5, Math.trunc(maxLeagues)))
    : MAX_LEAGUES_PER_RUN;
  let attempted = 0;
  let lastProcessedKey: string | null = null;

  for (const league of ordered) {
    if (attempted >= requestLimit) break;
    const perLeagueState = await db.prepare(
      "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(stateKey(league.key)).first<{
      last_id: string | null; status: string; imported_rows: number; expected_rows: number; updated_at: string | null;
    }>();
    const updatedAt = Date.parse(String(perLeagueState?.updated_at ?? ""));
    if (perLeagueState?.status === "complete" && Number.isFinite(updatedAt) && updatedAt > refreshBefore) {
      summary.skipped++;
      continue;
    }
    const errorDelay = String(perLeagueState?.last_id ?? "").includes("HTTP_404")
      ? 24 * 60 * 60 * 1000 : RETRY_DELAY_MS;
    if (perLeagueState?.status === "error" && Number.isFinite(updatedAt) && now.getTime() - updatedAt < errorDelay) {
      summary.skipped++;
      continue;
    }

    attempted++;
    summary.leagues_checked++;
    lastProcessedKey = league.key;
    try {
      const root = RAW_BASE + league.folder + "/";
      const [resultsCsv,fixturesCsv,oddsFixturesCsv,oddsCsv] = await Promise.all([
        fetchCsv(fetcher,root + "results_2627.csv"),
        fetchCsv(fetcher,root + "fixtures_2627.csv"),
        fetchCsv(fetcher,root + "odds_fixtures_2627.csv",true),
        fetchCsv(fetcher,root + "odds_1x2_2627.csv",true),
      ]);
      const results = parseOpenMatchdayResultsCsv(resultsCsv ?? "",league);
      const fixtures = parseOpenMatchdayFixturesCsv(fixturesCsv ?? "",league,now,oddsFixturesCsv ?? "");
      const referenceOdds = parseOpenMatchdayReferenceOddsCsv(oddsCsv ?? "",oddsFixturesCsv ?? "",league);
      if (!results.length && !fixtures.length) throw new Error("OPEN_MATCHDAY_NO_RESULTS_OR_NEAR_TERM_FIXTURES");
      await persistLeagueData(db,league,results,fixtures,referenceOdds,nowIso);
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,?,?,'complete',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status='complete',updated_at=excluded.updated_at"
      ).bind(stateKey(league.key),league.key,results.length,results.length,nowIso).run();
      summary.leagues_imported++;
      summary.results_saved += results.length;
      summary.fixtures_saved += fixtures.length;
      summary.reference_odds_saved += referenceOdds.length;
      if (oddsFixturesCsv || oddsCsv) summary.optional_odds_files++;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0,180) : "OPEN_MATCHDAY_GLOBAL_IMPORT_FAILED";
      summary.ok = false;
      summary.errors.push(league.key + ": " + message);
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,0,?,'error',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,status='error',updated_at=excluded.updated_at"
      ).bind(stateKey(league.key),message,1,nowIso).run().catch(() => undefined);
    }
    await db.prepare(
      "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES(?,?,0,?,'active',?) ON CONFLICT(dataset) DO UPDATE SET " +
      "last_id=excluded.last_id,expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at"
    ).bind(DATASET_KEY,league.key,manifest.length,nowIso).run();
  }

  const completedRows = await db.prepare(
    "SELECT COUNT(*) AS count FROM moneyball_import_state WHERE dataset LIKE ? AND status='complete' AND updated_at>=?",
  ).bind(DATASET_KEY + ":%",new Date(refreshBefore).toISOString()).first<{ count: number }>();
  summary.leagues_completed = Math.max(0,Math.min(manifest.length,Number(completedRows?.count ?? 0)));
  await db.prepare(
    "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES(?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET " +
    "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status,updated_at=excluded.updated_at"
  ).bind(DATASET_KEY,lastProcessedKey,summary.leagues_completed,manifest.length,
    summary.leagues_completed === manifest.length ? "complete" : "active",nowIso).run();

  return summary;
}
