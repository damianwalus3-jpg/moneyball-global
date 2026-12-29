import {
  isEligibleOpenMatchdayGlobalLeague,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { parseGlobalResultsCsvRecords } from "./d1-global-public-results-dataset";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

export interface OpenMatchdayGlobalLeague {
  folder: string;
  country: string;
  competition: string;
  hasNamedOdds: boolean;
}

export interface OpenMatchdayGlobalResult {
  folder: string;
  country: string;
  competition: string;
  season: number;
  season_label: string;
  kickoff_at: string;
  upstream_source: string;
  home_team: string;
  away_team: string;
  fulltime_home: number;
  fulltime_away: number;
  halftime_home: number | null;
  halftime_away: number | null;
}

export interface OpenMatchdayGlobalFeedRow {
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

export interface OpenMatchdayGlobalBatchSummary {
  ok: boolean;
  leagues_checked: number;
  leagues_imported: number;
  expected_leagues: number;
  completed_leagues: number;
  results_saved: number;
  fixtures_saved: number;
  named_bookmakers_embedded: number;
  skipped: number;
  errors: string[];
  source_license: "NON_COMMERCIAL_PERSONAL";
}

const SOURCE_KEY = "open-matchday";
const SOURCE_NAME = "open-matchday";
const SOURCE_LICENSE = "NON_COMMERCIAL_PERSONAL" as const;
const SOURCE_LICENSE_URL = "https://github.com/oladeeayo/open-matchday/blob/master/DISCLAIMER.md";
const SOURCE_MODIFICATIONS =
  "Private non-commercial GLOBAL archive only; tier 1/2 senior men's non-European leagues; Egypt/Europe/UEFA/youth/women excluded; football-data.co.uk sourced result rows excluded; CSV kickoff converted using the source's fixed UTC+1 convention.";
const IMPORT_DATASET = "openmatchday_global_2026_27_v1";
const RAW_BASE = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/";
const REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000;
const ERROR_RETRY_MS = 6 * 60 * 60 * 1000;
const MAX_LEAGUES_PER_RUN = 3;
const MAX_D1_BATCH_SIZE = 40;
const FIXTURE_WINDOW_DAYS = 7;
const FRESH_ODDS_WINDOW_MS = 6 * 60 * 60 * 1000;
const CALENDAR_YEAR_COUNTRIES = new Set([
  "Argentina", "Bolivia", "Brazil", "Chile", "China", "Colombia", "Ecuador", "Japan", "Mexico", "Peru", "United States",
]);

const CANDIDATE_LEAGUES: OpenMatchdayGlobalLeague[] = [
  { folder: "ALG_1_ligue-1", country: "Algeria", competition: "Ligue 1", hasNamedOdds: true },
  { folder: "ARG_1_liga-profesional", country: "Argentina", competition: "Liga Profesional", hasNamedOdds: false },
  { folder: "ARG_2_primera-nacional", country: "Argentina", competition: "Primera Nacional", hasNamedOdds: false },
  { folder: "AUS_1_a-league", country: "Australia", competition: "A-League", hasNamedOdds: false },
  { folder: "BHR_1_premier-league", country: "Bahrain", competition: "Premier League", hasNamedOdds: false },
  { folder: "BOL_1_division-profesional", country: "Bolivia", competition: "División Profesional", hasNamedOdds: false },
  { folder: "BRA_1_serie-a", country: "Brazil", competition: "Brasileirão Série A", hasNamedOdds: false },
  { folder: "BRA_2_serie-b", country: "Brazil", competition: "Brasileirão Série B", hasNamedOdds: false },
  { folder: "CHI_1_primera-division", country: "Chile", competition: "Primera División", hasNamedOdds: false },
  { folder: "CHN_1_super-league", country: "China", competition: "Chinese Super League", hasNamedOdds: false },
  { folder: "COL_1_primera-a", country: "Colombia", competition: "Primera A", hasNamedOdds: false },
  { folder: "CRC_1_primera-division", country: "Costa Rica", competition: "Primera División", hasNamedOdds: true },
  { folder: "ECU_1_liga-pro", country: "Ecuador", competition: "LigaPro Serie A", hasNamedOdds: false },
  { folder: "GHA_1_premier-league", country: "Ghana", competition: "Premier League", hasNamedOdds: false },
  { folder: "HKG_1_premier-league", country: "Hong Kong", competition: "Premier League", hasNamedOdds: false },
  { folder: "IDN_1_liga-1", country: "Indonesia", competition: "Liga 1", hasNamedOdds: false },
  { folder: "IND_1_super-league", country: "India", competition: "Indian Super League", hasNamedOdds: false },
  { folder: "IRQ_1_stars-league", country: "Iraq", competition: "Stars League", hasNamedOdds: true },
  { folder: "JAM_1_premier-league", country: "Jamaica", competition: "Premier League", hasNamedOdds: false },
  { folder: "JOR_1_premier-league", country: "Jordan", competition: "Premier League", hasNamedOdds: true },
  { folder: "JPN_1_j1-league", country: "Japan", competition: "J1 League", hasNamedOdds: false },
  { folder: "KOR_1_k-league-1", country: "South Korea", competition: "K League 1", hasNamedOdds: false },
  { folder: "KUW_1_premier-league", country: "Kuwait", competition: "Premier League", hasNamedOdds: false },
  { folder: "MAR_1_botola-pro", country: "Morocco", competition: "Botola Pro", hasNamedOdds: true },
  { folder: "MEX_1_liga-mx", country: "Mexico", competition: "Liga MX", hasNamedOdds: false },
  { folder: "MEX_2_liga-expansion", country: "Mexico", competition: "Liga de Expansión MX", hasNamedOdds: false },
  { folder: "NGA_1_npfl", country: "Nigeria", competition: "Nigeria Premier League", hasNamedOdds: false },
  { folder: "PER_1_liga-1", country: "Peru", competition: "Liga 1", hasNamedOdds: false },
  { folder: "RSA_1_premiership", country: "South Africa", competition: "Premiership", hasNamedOdds: false },
  { folder: "SAU_1_pro-league", country: "Saudi Arabia", competition: "Saudi Pro League", hasNamedOdds: false },
  { folder: "TAN_1_ligi-kuu-bara", country: "Tanzania", competition: "Ligi Kuu Bara", hasNamedOdds: true },
  { folder: "THA_1_thai-league-1", country: "Thailand", competition: "Thai League 1", hasNamedOdds: false },
  { folder: "UAE_1_uae-league", country: "United Arab Emirates", competition: "UAE Pro League", hasNamedOdds: true },
  { folder: "USA_1_mls", country: "United States", competition: "Major League Soccer", hasNamedOdds: false },
  { folder: "USA_2_usl-championship", country: "United States", competition: "USL Championship", hasNamedOdds: false },
];

const GLOBAL_OPENMATCHDAY_LEAGUES = CANDIDATE_LEAGUES
  .filter(league => isEligibleOpenMatchdayGlobalLeague(league.folder, league.country, league.competition))
  // Feed the seven leagues with actual named 1X2 bookmaker rows first. This
  // gets usable market evidence into G4 early without admitting empty odds files.
  .sort((left, right) => Number(right.hasNamedOdds) - Number(left.hasNamedOdds));

function value(record: string[], columns: Map<string, number>, name: string): string {
  const index = columns.get(name);
  return index == null ? "" : String(record[index] ?? "").trim();
}

function safeInteger(valueText: string, maximum = 30): number | null {
  if (!/^\d{1,2}$/.test(valueText)) return null;
  const number = Number(valueText);
  return Number.isInteger(number) && number >= 0 && number <= maximum ? number : null;
}

function safeOdds(valueText: string): number | null {
  const number = Number(valueText);
  return Number.isFinite(number) && number > 1 && number <= 1000 ? number : null;
}

function parseCETKickoff(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const parsed = Date.parse(date + "T" + time + ":00+01:00");
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function brusselsDayKey(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function slug(valueText: string): string {
  return valueText.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function teamKey(valueText: string): string {
  return slug(valueText).replace(/-/g, "");
}

function seasonForResult(league: OpenMatchdayGlobalLeague, kickoffAt: string): { season: number; label: string } {
  const year = Number(kickoffAt.slice(0, 4));
  return CALENDAR_YEAR_COUNTRIES.has(league.country)
    ? { season: year, label: String(year) }
    : { season: 2026, label: "2026-2027" };
}

export function getOpenMatchdayGlobalManifest(): OpenMatchdayGlobalLeague[] {
  return GLOBAL_OPENMATCHDAY_LEAGUES.map(league => ({ ...league }));
}

export function parseOpenMatchdayGlobalResults(
  csv: string,
  league: OpenMatchdayGlobalLeague,
  now = new Date(),
): OpenMatchdayGlobalResult[] {
  if (!isEligibleOpenMatchdayGlobalLeague(league.folder, league.country, league.competition)) return [];
  const records = parseGlobalResultsCsvRecords(csv);
  if (records.length < 2) return [];
  const headers = records[0]!.map(header => header.trim());
  const columns = new Map(headers.map((header, index) => [header, index]));
  const required = ["date", "time", "home", "away", "ft_home", "ft_away", "source"];
  if (required.some(column => !columns.has(column))) throw new Error("OPEN_MATCHDAY_GLOBAL_RESULTS_COLUMNS_MISSING");
  const rows = new Map<string, OpenMatchdayGlobalResult>();
  const nowMs = now.getTime();

  for (const record of records.slice(1)) {
    if (record.length < headers.length) continue;
    const upstreamSource = value(record, columns, "source").toLowerCase();
    // football-data.co.uk explicitly disallows automated/AI use of its data.
    // The app only imports the named Soccerway/ESPN/OpenLigaDB/fixture-download rows.
    if (!["soccerway", "espn", "openligadb", "fixturedl"].includes(upstreamSource)) continue;
    const kickoffAt = parseCETKickoff(value(record, columns, "date"), value(record, columns, "time"));
    if (!kickoffAt || Date.parse(kickoffAt) > nowMs) continue;
    const year = Number(kickoffAt.slice(0, 4));
    // Every source path is explicitly the 2026/27 season file. Keep its full
    // calendar-year coverage (some approved leagues begin their 2026 season
    // before July) while refusing any dates outside the 2026/27 file window.
    if (year < 2026 || year > 2027) continue;
    const home = value(record, columns, "home");
    const away = value(record, columns, "away");
    const homeScore = safeInteger(value(record, columns, "ft_home"));
    const awayScore = safeInteger(value(record, columns, "ft_away"));
    if (!home || !away || teamKey(home) === teamKey(away) ||
        homeScore == null || awayScore == null ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.competition)) continue;
    const htHome = safeInteger(value(record, columns, "ht_home"));
    const htAway = safeInteger(value(record, columns, "ht_away"));
    const season = seasonForResult(league, kickoffAt);
    const row: OpenMatchdayGlobalResult = {
      folder: league.folder,
      country: league.country,
      competition: league.competition,
      season: season.season,
      season_label: season.label,
      kickoff_at: kickoffAt,
      upstream_source: upstreamSource,
      home_team: home,
      away_team: away,
      fulltime_home: homeScore,
      fulltime_away: awayScore,
      halftime_home: htHome == null || htAway == null ? null : htHome,
      halftime_away: htHome == null || htAway == null ? null : htAway,
    };
    const dedupe = [
      row.season_label, row.kickoff_at, teamKey(row.home_team), teamKey(row.away_team),
    ].join("|");
    rows.set(dedupe, row);
  }

  return [...rows.values()].sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.home_team.localeCompare(right.home_team) ||
    left.away_team.localeCompare(right.away_team),
  );
}

interface OddsFixture {
  match_id: string;
  kickoff_at: string;
  home: string;
  away: string;
  update_utc: string;
  event_id: string;
}

interface NamedBookmakerOdds {
  bookmaker: string;
  home: number;
  draw: number;
  away: number;
  home_open: number | null;
  draw_open: number | null;
  away_open: number | null;
}

export function parseOpenMatchdayGlobalFixtures(
  fixturesCsv: string,
  oddsFixturesCsv: string,
  odds1x2Csv: string,
  league: OpenMatchdayGlobalLeague,
  now = new Date(),
  windowDays = FIXTURE_WINDOW_DAYS,
): OpenMatchdayGlobalFeedRow[] {
  if (!isEligibleOpenMatchdayGlobalLeague(league.folder, league.country, league.competition)) return [];
  const fixtureRecords = parseGlobalResultsCsvRecords(fixturesCsv);
  if (fixtureRecords.length < 2) return [];
  const fixtureHeaders = fixtureRecords[0]!.map(header => header.trim());
  const fixtureColumns = new Map(fixtureHeaders.map((header, index) => [header, index]));
  if (["date", "time", "home", "away"].some(column => !fixtureColumns.has(column))) {
    throw new Error("OPEN_MATCHDAY_GLOBAL_FIXTURE_COLUMNS_MISSING");
  }

  const oddsFixtureMap = new Map<string, OddsFixture[]>();
  if (oddsFixturesCsv.trim()) {
    const records = parseGlobalResultsCsvRecords(oddsFixturesCsv);
    if (records.length > 1) {
      const headers = records[0]!.map(header => header.trim());
      const columns = new Map(headers.map((header, index) => [header, index]));
      for (const record of records.slice(1)) {
        const matchId = value(record, columns, "match_id");
        const kickoffAt = value(record, columns, "kickoff_utc");
        const home = value(record, columns, "home");
        const away = value(record, columns, "away");
        const updateUtc = value(record, columns, "update_utc");
        const kickoffMs = Date.parse(kickoffAt);
        if (!matchId || !home || !away || !Number.isFinite(kickoffMs)) continue;
        const key = teamKey(home) + "|" + teamKey(away);
        const bucket = oddsFixtureMap.get(key) ?? [];
        bucket.push({
          match_id: matchId,
          kickoff_at: new Date(kickoffMs).toISOString(),
          home,
          away,
          update_utc: updateUtc,
          event_id: value(record, columns, "event_id"),
        });
        oddsFixtureMap.set(key, bucket);
      }
    }
  }

  const oddsByMatch = new Map<string, NamedBookmakerOdds[]>();
  if (odds1x2Csv.trim()) {
    const records = parseGlobalResultsCsvRecords(odds1x2Csv);
    if (records.length > 1) {
      const headers = records[0]!.map(header => header.trim());
      const columns = new Map(headers.map((header, index) => [header, index]));
      for (const record of records.slice(1)) {
        const matchId = value(record, columns, "match_id");
        const bookmaker = value(record, columns, "bookmaker");
        const home = safeOdds(value(record, columns, "home"));
        const draw = safeOdds(value(record, columns, "draw"));
        const away = safeOdds(value(record, columns, "away"));
        if (!matchId || !bookmaker || /^(consensus|unknown|n\/a|null)$/i.test(bookmaker) ||
            home == null || draw == null || away == null) continue;
        const bucket = oddsByMatch.get(matchId) ?? [];
        bucket.push({
          bookmaker,
          home,
          draw,
          away,
          home_open: safeOdds(value(record, columns, "home_open")),
          draw_open: safeOdds(value(record, columns, "draw_open")),
          away_open: safeOdds(value(record, columns, "away_open")),
        });
        oddsByMatch.set(matchId, bucket);
      }
    }
  }

  const nowMs = now.getTime();
  const windowEnd = nowMs + Math.max(1, Math.min(7, Math.trunc(windowDays))) * 24 * 60 * 60 * 1000;
  const output = new Map<string, OpenMatchdayGlobalFeedRow>();
  const fixturesUrl = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/" + league.folder + "/fixtures_2627.csv";
  const oddsFixturesUrl = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/" + league.folder + "/odds_fixtures_2627.csv";
  const oddsUrl = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/" + league.folder + "/odds_1x2_2627.csv";

  for (const record of fixtureRecords.slice(1)) {
    const home = value(record, fixtureColumns, "home");
    const away = value(record, fixtureColumns, "away");
    const date = value(record, fixtureColumns, "date");
    const time = value(record, fixtureColumns, "time");
    const roughKickoff = parseCETKickoff(date, time);
    if (!roughKickoff || !home || !away || home === away ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.competition)) continue;

    const candidates = oddsFixtureMap.get(teamKey(home) + "|" + teamKey(away)) ?? [];
    const matched = candidates.filter(candidate =>
      Math.abs(Date.parse(candidate.kickoff_at) - Date.parse(roughKickoff)) <= 4 * 60 * 60 * 1000
    );
    // Never guess a provider ID if two separate fixtures match the same names/time.
    const exactOddsFixture = matched.length === 1 ? matched[0] : undefined;
    const kickoffAt = exactOddsFixture?.kickoff_at ?? roughKickoff;
    const kickoffMs = Date.parse(kickoffAt);
    if (!Number.isFinite(kickoffMs) || kickoffMs <= nowMs || kickoffMs > windowEnd) continue;

    const externalId = exactOddsFixture?.match_id ??
      "OM_" + league.folder + "_" + date + "_" + slug(home) + "_vs_" + slug(away);
    if (output.has(externalId)) continue;

    const updateMs = Date.parse(String(exactOddsFixture?.update_utc ?? ""));
    const updateFresh = Number.isFinite(updateMs) &&
      updateMs <= nowMs && nowMs - updateMs <= FRESH_ODDS_WINDOW_MS &&
      updateMs < kickoffMs;
    const quoteRows = exactOddsFixture && updateFresh
      ? (oddsByMatch.get(exactOddsFixture.match_id) ?? [])
      : [];
    const namedQuotes = quoteRows.map(quote => ({
      ...quote,
      price_timestamp: new Date(updateMs).toISOString(),
    }));
    const raw = JSON.stringify({
      source: SOURCE_NAME,
      source_license: SOURCE_LICENSE,
      source_license_url: SOURCE_LICENSE_URL,
      fixtures_source_url: fixturesUrl,
      odds_fixtures_source_url: exactOddsFixture ? oddsFixturesUrl : null,
      odds_source_url: namedQuotes.length ? oddsUrl : null,
      odds_update_utc: updateFresh ? new Date(updateMs).toISOString() : null,
      odds_event_id: exactOddsFixture?.event_id ?? null,
      odds_status: namedQuotes.length ? "FRESH_NAMED_BOOKMAKER_1X2" : "NO_FRESH_NAMED_BOOKMAKER_ODDS",
      odds_quotes: namedQuotes,
    });
    const kickoffIso = new Date(kickoffMs).toISOString();
    output.set(externalId, {
      scan_date: brusselsDayKey(kickoffIso),
      external_id: externalId,
      source: "Open-Matchday",
      competition: league.competition,
      country: league.country,
      gender: "men",
      home_team: home,
      away_team: away,
      kickoff_at: kickoffIso,
      status: "scheduled",
      raw,
    });
  }

  return [...output.values()].sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.external_id.localeCompare(right.external_id),
  );
}

async function fetchCsv(fetcher: typeof fetch, url: string): Promise<string> {
  const response = await fetcher(url, {
    headers: {
      "Accept": "text/csv,text/plain;q=0.9,*/*;q=0.8",
      "User-Agent": "Moneyball-Global/2.0 (private non-commercial use; attribution to open-matchday)",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("HTTP_" + response.status);
  return response.text();
}

function leagueDatasetKey(folder: string): string {
  return IMPORT_DATASET + ":" + folder;
}

function rotateQueue<T extends { folder: string }>(items: T[], lastFolder: string | null): T[] {
  if (!items.length) return [];
  const lastIndex = lastFolder ? items.findIndex(item => item.folder === lastFolder) : -1;
  const start = lastIndex < 0 ? 0 : (lastIndex + 1) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

async function saveResults(
  db: D1DatabaseBinding,
  rows: OpenMatchdayGlobalResult[],
  importedAt: string,
): Promise<void> {
  const statements = rows.map(row => db.prepare(
    "INSERT INTO mb_open_matchday_global_results " +
    "(source_key,source_name,source_license,source_license_url,source_modifications,source_url,upstream_source,league_key,country,competition,season,season_label,kickoff_at,status_short,home_team,away_team,fulltime_home,fulltime_away,halftime_home,halftime_away,imported_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'FT',?,?,?,?,?,?,?) " +
    "ON CONFLICT(source_key,league_key,season_label,kickoff_at,home_team,away_team) DO UPDATE SET " +
    "source_name=excluded.source_name,source_license=excluded.source_license,source_license_url=excluded.source_license_url," +
    "source_modifications=excluded.source_modifications,source_url=excluded.source_url,upstream_source=excluded.upstream_source," +
    "country=excluded.country,competition=excluded.competition,season=excluded.season,status_short=excluded.status_short," +
    "fulltime_home=excluded.fulltime_home,fulltime_away=excluded.fulltime_away,halftime_home=excluded.halftime_home," +
    "halftime_away=excluded.halftime_away,imported_at=excluded.imported_at"
  ).bind(
    SOURCE_KEY, SOURCE_NAME, SOURCE_LICENSE, SOURCE_LICENSE_URL, SOURCE_MODIFICATIONS,
    "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/" + row.folder + "/results_2627.csv",
    row.upstream_source, row.folder, row.country, row.competition, row.season, row.season_label,
    row.kickoff_at, row.home_team, row.away_team, row.fulltime_home, row.fulltime_away,
    row.halftime_home, row.halftime_away, importedAt,
  ));
  for (let offset = 0; offset < statements.length; offset += MAX_D1_BATCH_SIZE) {
    const batch = statements.slice(offset, offset + MAX_D1_BATCH_SIZE);
    const results = await db.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("OPEN_MATCHDAY_GLOBAL_RESULTS_D1_BATCH_FAILED");
    }
  }
}

async function saveFixtures(
  db: D1DatabaseBinding,
  rows: OpenMatchdayGlobalFeedRow[],
  fetchedAt: string,
): Promise<void> {
  const statements = rows.map(row => db.prepare(
    "INSERT INTO moneyball_global_fixture_feed " +
    "(scan_date,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,home_score,away_score,fetched_at,raw) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?) " +
    "ON CONFLICT(scan_date,external_id) DO UPDATE SET " +
    "source=excluded.source,competition=excluded.competition,country=excluded.country,gender=excluded.gender," +
    "home_team=excluded.home_team,away_team=excluded.away_team,kickoff_at=excluded.kickoff_at,status=excluded.status," +
    "fetched_at=excluded.fetched_at,raw=excluded.raw"
  ).bind(
    row.scan_date, row.external_id, row.source, row.competition, row.country, row.gender,
    row.home_team, row.away_team, row.kickoff_at, row.status, fetchedAt, row.raw,
  ));
  for (let offset = 0; offset < statements.length; offset += MAX_D1_BATCH_SIZE) {
    const batch = statements.slice(offset, offset + MAX_D1_BATCH_SIZE);
    const results = await db.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("OPEN_MATCHDAY_GLOBAL_FEED_D1_BATCH_FAILED");
    }
  }
}

export async function runD1OpenMatchdayGlobalBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxLeagues = MAX_LEAGUES_PER_RUN,
): Promise<OpenMatchdayGlobalBatchSummary> {
  const db = (rawEnv as D1WorkerEnv).DB;
  if (!db) throw new Error("OPEN_MATCHDAY_GLOBAL_D1_UNAVAILABLE");
  const summary: OpenMatchdayGlobalBatchSummary = {
    ok: true,
    leagues_checked: 0,
    leagues_imported: 0,
    expected_leagues: GLOBAL_OPENMATCHDAY_LEAGUES.length,
    completed_leagues: 0,
    results_saved: 0,
    fixtures_saved: 0,
    named_bookmakers_embedded: 0,
    skipped: 0,
    errors: [],
    source_license: SOURCE_LICENSE,
  };
  const nowIso = now.toISOString();
  const refreshBefore = now.getTime() - REFRESH_INTERVAL_MS;
  const cursor = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(IMPORT_DATASET).first<{ last_id: string | null }>();
  const ordered = rotateQueue(GLOBAL_OPENMATCHDAY_LEAGUES, cursor?.last_id ?? null);
  const stateRows = await db.prepare(
    "SELECT dataset,last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state " +
    "WHERE dataset LIKE ?",
  ).bind(IMPORT_DATASET + ":%").all<{
    dataset: string; last_id: string | null; status: string;
    imported_rows: number; expected_rows: number; updated_at: string | null;
  }>();
  const stateByFolder = new Map<string, {
    last_id: string | null; status: string; imported_rows: number; expected_rows: number; updated_at: string | null;
  } | null>();
  for (const league of GLOBAL_OPENMATCHDAY_LEAGUES) {
    const row = (stateRows.results ?? []).find(item => item.dataset === leagueDatasetKey(league.folder));
    stateByFolder.set(league.folder, row ?? null);
  }
  const freshComplete = (league: OpenMatchdayGlobalLeague) => {
    const row = stateByFolder.get(league.folder);
    const updated = Date.parse(String(row?.updated_at ?? ""));
    return row?.status === "complete" && Number(row.imported_rows) > 0 &&
      Number.isFinite(updated) && updated > refreshBefore;
  };
  const limit = Number.isFinite(maxLeagues)
    ? Math.max(0, Math.min(5, Math.trunc(maxLeagues)))
    : MAX_LEAGUES_PER_RUN;
  let importAttempts = 0;
  // Persist the actual queue cursor. Previously the aggregate row was reset
  // to ordered[0] after each batch, so the next 15-minute run rescanned the
  // already-processed prefix before reaching new leagues.
  let lastProcessedFolder = cursor?.last_id ?? null;

  for (const league of ordered) {
    if (importAttempts >= limit) break;
    summary.leagues_checked += 1;
    lastProcessedFolder = league.folder;
    if (freshComplete(league)) {
      summary.skipped += 1;
      continue;
    }
    const previous = stateByFolder.get(league.folder);
    const previousAt = Date.parse(String(previous?.updated_at ?? ""));
    if (previous?.status === "error" && Number.isFinite(previousAt) &&
        now.getTime() - previousAt < ERROR_RETRY_MS) {
      summary.skipped += 1;
      continue;
    }
    importAttempts++;
    const base = RAW_BASE + league.folder + "/";
    try {
      const [resultsCsv, fixturesCsv, oddsFixturesCsv, odds1x2Csv] = await Promise.all([
        fetchCsv(fetcher, base + "results_2627.csv"),
        fetchCsv(fetcher, base + "fixtures_2627.csv"),
        league.hasNamedOdds ? fetchCsv(fetcher, base + "odds_fixtures_2627.csv") : Promise.resolve(""),
        league.hasNamedOdds ? fetchCsv(fetcher, base + "odds_1x2_2627.csv") : Promise.resolve(""),
      ]);
      const results = parseOpenMatchdayGlobalResults(resultsCsv, league, now);
      const fixtures = parseOpenMatchdayGlobalFixtures(
        fixturesCsv, oddsFixturesCsv, odds1x2Csv, league, now,
      );
      if (!results.length && !fixtures.length) {
        throw new Error("OPEN_MATCHDAY_GLOBAL_NO_ELIGIBLE_ROWS");
      }
      if (results.length) await saveResults(db, results, nowIso);
      if (fixtures.length) await saveFixtures(db, fixtures, nowIso);
      const namedQuotes = fixtures.reduce((total, fixture) => {
        try {
          const raw = JSON.parse(fixture.raw) as Record<string, unknown>;
          return total + (Array.isArray(raw["odds_quotes"]) ? raw["odds_quotes"].length : 0);
        } catch { return total; }
      }, 0);
      const importedRows = results.length + fixtures.length;
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,?,?,'complete',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
        "status='complete',updated_at=excluded.updated_at"
      ).bind(leagueDatasetKey(league.folder), league.folder, importedRows, importedRows, nowIso).run();
      summary.leagues_imported += 1;
      summary.results_saved += results.length;
      summary.fixtures_saved += fixtures.length;
      summary.named_bookmakers_embedded += namedQuotes;
      stateByFolder.set(league.folder, {
        last_id: league.folder, status: "complete", imported_rows: importedRows,
        expected_rows: importedRows, updated_at: nowIso,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 220) : "OPEN_MATCHDAY_GLOBAL_IMPORT_FAILED";
      summary.ok = false;
      summary.errors.push(league.folder + ": " + message);
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,0,1,'error',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,status='error',updated_at=excluded.updated_at"
      ).bind(leagueDatasetKey(league.folder), message.slice(0, 100), nowIso).run().catch(() => undefined);
      stateByFolder.set(league.folder, {
        last_id: message.slice(0, 100), status: "error", imported_rows: 0,
        expected_rows: 1, updated_at: nowIso,
      });
    }
    await db.prepare(
      "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES(?,?,0,?,'active',?) ON CONFLICT(dataset) DO UPDATE SET " +
      "last_id=excluded.last_id,expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at"
    ).bind(IMPORT_DATASET, league.folder, GLOBAL_OPENMATCHDAY_LEAGUES.length, nowIso).run();
  }

  const completed = GLOBAL_OPENMATCHDAY_LEAGUES.filter(freshComplete);
  summary.completed_leagues = completed.length;
  const aggregate = await db.prepare(
    "SELECT COALESCE(SUM(imported_rows),0) AS rows FROM moneyball_import_state WHERE dataset LIKE ? AND status='complete'",
  ).bind(IMPORT_DATASET + ":%").first<{ rows: number }>();
  await db.prepare(
    "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES(?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET " +
    "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
    "status=excluded.status,updated_at=excluded.updated_at"
  ).bind(
    IMPORT_DATASET, lastProcessedFolder, Number(aggregate?.rows ?? 0),
    GLOBAL_OPENMATCHDAY_LEAGUES.length, completed.length === GLOBAL_OPENMATCHDAY_LEAGUES.length ? "complete" : "active", nowIso,
  ).run();

  return summary;
}
