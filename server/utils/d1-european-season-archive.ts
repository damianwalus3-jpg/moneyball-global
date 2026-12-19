import {
  isEligibleApiFootballDomesticSeniorLeague,
} from "../../supabase/functions/_shared/domestic-league-scope";
import {
  isExcludedSeniorTeam,
  isWomensTeam,
} from "../../supabase/functions/_shared/team-normalization";
import {
  classifyApiFootballFailure,
  classifyApiFootballNetworkFailure,
  fetchApiFootball,
  safeApiFootballErrorDetail,
} from "./api-football";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

export const EUROPEAN_ARCHIVE_CRON = "5,20,35,50 * * * *";
// One API request every 15 minutes preserves the previous 4/hour (96/day) budget.
export const EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN = 1;
const API_REQUEST_GAP_MS = 300;
const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const RATE_LIMIT_RETRY_DELAY_MS = 12 * 60 * 60 * 1000;
const CURRENT_SEASON_REFRESH_MS = 24 * 60 * 60 * 1000;

type RecordValue = Record<string, unknown>;
type ArchiveProviderError = { code: string; message: string; http_status: number | null; detail: string | null };

export interface EuropeanArchiveLeagueSeason {
  league_id: number;
  season: number;
  league_name: string;
  country: string;
  country_code: string | null;
  season_start: string | null;
  season_end: string | null;
  is_current: boolean;
  fixtures_coverage: boolean | null;
  standings_coverage: boolean | null;
}

export interface EuropeanArchiveStanding {
  league_id: number;
  season: number;
  group_name: string;
  rank: number;
  team_id: number;
  team_name: string;
  points: number | null;
  goals_diff: number | null;
  played: number | null;
  wins: number | null;
  draws: number | null;
  loses: number | null;
  goals_for: number | null;
  goals_against: number | null;
  form: string | null;
  description: string | null;
  updated_at: string | null;
}

export interface EuropeanArchiveFixture {
  fixture_id: number;
  league_id: number;
  season: number;
  kickoff_at: string;
  status_short: string;
  status_long: string | null;
  elapsed: number | null;
  round: string | null;
  home_team_id: number | null;
  home_team: string;
  away_team_id: number | null;
  away_team: string;
  home_score: number | null;
  away_score: number | null;
  halftime_home: number | null;
  halftime_away: number | null;
  fulltime_home: number | null;
  fulltime_away: number | null;
  extratime_home: number | null;
  extratime_away: number | null;
  penalty_home: number | null;
  penalty_away: number | null;
  venue_name: string | null;
  venue_city: string | null;
  referee: string | null;
}

export interface EuropeanArchiveBatchSummary {
  ok: boolean;
  api_requests: number;
  catalog_pages_saved: number;
  competitions_registered: number;
  fixture_pages_saved: number;
  fixtures_saved: number;
  errors: ArchiveProviderError[];
}

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown, maximum = 240): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maximum) : null;
}

function asInt(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function asBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function readCoverage(season: RecordValue, key: string): boolean | null {
  const coverage = isRecord(season["coverage"]) ? season["coverage"] : {};
  const value = coverage[key];
  if (key === "fixtures" && isRecord(value)) return true;
  return asBool(value);
}

/** Parse only provider catalogues explicitly classified as European domestic senior men's leagues. */
export function parseEuropeanArchiveLeagueSeasons(raw: unknown, seasonYear: number): EuropeanArchiveLeagueSeason[] {
  if (!Array.isArray(raw)) return [];
  const output = new Map<number, EuropeanArchiveLeagueSeason>();
  for (const candidate of raw) {
    if (!isRecord(candidate)) continue;
    const league = isRecord(candidate["league"]) ? candidate["league"] : {};
    const country = isRecord(candidate["country"]) ? candidate["country"] : {};
    const leagueId = asInt(league["id"]);
    const leagueName = asString(league["name"]);
    const leagueType = asString(league["type"], 30);
    const countryName = asString(country["name"], 100);
    if (!leagueId || !leagueName || !countryName ||
        !isEligibleApiFootballDomesticSeniorLeague(countryName, leagueName, leagueType)) continue;
    const seasons = Array.isArray(candidate["seasons"]) ? candidate["seasons"] : [];
    const matchingSeason = seasons.find((value) => isRecord(value) && asInt(value["year"]) === seasonYear);
    if (!isRecord(matchingSeason)) continue;
    output.set(leagueId, {
      league_id: leagueId,
      season: seasonYear,
      league_name: leagueName,
      country: countryName,
      country_code: asString(country["code"], 8),
      season_start: asString(matchingSeason["start"], 20),
      season_end: asString(matchingSeason["end"], 20),
      is_current: matchingSeason["current"] === true,
      fixtures_coverage: readCoverage(matchingSeason, "fixtures"),
      standings_coverage: readCoverage(matchingSeason, "standings"),
    });
  }
  return [...output.values()].sort((a, b) => a.country.localeCompare(b.country) || a.league_name.localeCompare(b.league_name));
}

function parseScorePair(value: unknown): { home: number | null; away: number | null } {
  const row = isRecord(value) ? value : {};
  return { home: asInt(row["home"]), away: asInt(row["away"]) };
}

/** Parse one API-Football fixtures page and reject any out-of-scope fixture or team. */
export function parseEuropeanArchiveFixtures(
  raw: unknown,
  leagueSeason: EuropeanArchiveLeagueSeason,
): EuropeanArchiveFixture[] {
  if (!Array.isArray(raw)) return [];
  const output = new Map<number, EuropeanArchiveFixture>();
  for (const candidate of raw) {
    if (!isRecord(candidate)) continue;
    const fixture = isRecord(candidate["fixture"]) ? candidate["fixture"] : {};
    const league = isRecord(candidate["league"]) ? candidate["league"] : {};
    const teams = isRecord(candidate["teams"]) ? candidate["teams"] : {};
    const home = isRecord(teams["home"]) ? teams["home"] : {};
    const away = isRecord(teams["away"]) ? teams["away"] : {};
    const goals = isRecord(candidate["goals"]) ? candidate["goals"] : {};
    const score = isRecord(candidate["score"]) ? candidate["score"] : {};
    const venue = isRecord(fixture["venue"]) ? fixture["venue"] : {};
    const status = isRecord(fixture["status"]) ? fixture["status"] : {};
    const homeName = asString(home["name"], 160);
    const awayName = asString(away["name"], 160);
    const competition = asString(league["name"], 240) ?? leagueSeason.league_name;
    const country = asString(league["country"], 100) ?? leagueSeason.country;
    const kickoff = asString(fixture["date"], 50);
    const fixtureId = asInt(fixture["id"]);
    const providerLeagueId = asInt(league["id"]);
    const providerSeason = asInt(league["season"]);
    const kickoffMs = kickoff ? Date.parse(kickoff) : Number.NaN;
    if (!fixtureId || !homeName || !awayName || homeName === awayName ||
        !kickoff || !Number.isFinite(kickoffMs) ||
        (providerLeagueId != null && providerLeagueId !== leagueSeason.league_id) ||
        (providerSeason != null && providerSeason !== leagueSeason.season) ||
        !isEligibleApiFootballDomesticSeniorLeague(country, competition, "league") ||
        isExcludedSeniorTeam(homeName) || isExcludedSeniorTeam(awayName) ||
        isWomensTeam(homeName + " " + awayName + " " + competition)) continue;

    const halftime = parseScorePair(score["halftime"]);
    const fulltime = parseScorePair(score["fulltime"]);
    const extratime = parseScorePair(score["extratime"]);
    const penalties = parseScorePair(score["penalty"]);
    output.set(fixtureId, {
      fixture_id: fixtureId,
      league_id: leagueSeason.league_id,
      season: leagueSeason.season,
      kickoff_at: new Date(kickoffMs).toISOString(),
      status_short: asString(status["short"], 20) ?? "NS",
      status_long: asString(status["long"], 80),
      elapsed: asInt(status["elapsed"]),
      round: asString(league["round"], 120),
      home_team_id: asInt(home["id"]),
      home_team: homeName,
      away_team_id: asInt(away["id"]),
      away_team: awayName,
      home_score: asInt(goals["home"]),
      away_score: asInt(goals["away"]),
      halftime_home: halftime.home,
      halftime_away: halftime.away,
      fulltime_home: fulltime.home,
      fulltime_away: fulltime.away,
      extratime_home: extratime.home,
      extratime_away: extratime.away,
      penalty_home: penalties.home,
      penalty_away: penalties.away,
      venue_name: asString(venue["name"], 180),
      venue_city: asString(venue["city"], 120),
      referee: asString(fixture["referee"], 160),
    });
  }
  return [...output.values()];
}

/** Parse historical group tables returned by API-Football's /standings endpoint. */
export function parseEuropeanArchiveStandings(
  raw: unknown,
  leagueSeason: EuropeanArchiveLeagueSeason,
): EuropeanArchiveStanding[] {
  if (!Array.isArray(raw)) return [];
  const output = new Map<string, EuropeanArchiveStanding>();
  for (const candidate of raw) {
    if (!isRecord(candidate)) continue;
    const league = isRecord(candidate["league"]) ? candidate["league"] : {};
    const providerLeagueId = asInt(league["id"]);
    const providerSeason = asInt(league["season"]);
    if ((providerLeagueId != null && providerLeagueId !== leagueSeason.league_id) ||
        (providerSeason != null && providerSeason !== leagueSeason.season)) continue;
    const groups = Array.isArray(league["standings"]) ? league["standings"] : [];
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const rawRow of group) {
        if (!isRecord(rawRow)) continue;
        const team = isRecord(rawRow["team"]) ? rawRow["team"] : {};
        const all = isRecord(rawRow["all"]) ? rawRow["all"] : {};
        const goals = isRecord(all["goals"]) ? all["goals"] : {};
        const teamId = asInt(team["id"]);
        const teamName = asString(team["name"], 160);
        const rank = asInt(rawRow["rank"]);
        if (!teamId || !teamName || !rank || isExcludedSeniorTeam(teamName) || isWomensTeam(teamName)) continue;
        const groupName = asString(rawRow["group"], 160) ?? "";
        output.set(groupName + ":" + teamId, {
          league_id: leagueSeason.league_id,
          season: leagueSeason.season,
          group_name: groupName,
          rank,
          team_id: teamId,
          team_name: teamName,
          points: asInt(rawRow["points"]),
          goals_diff: asInt(rawRow["goalsDiff"]),
          played: asInt(all["played"]),
          wins: asInt(all["win"]),
          draws: asInt(all["draw"]),
          loses: asInt(all["lose"]),
          goals_for: asInt(goals["for"]),
          goals_against: asInt(goals["against"]),
          form: asString(rawRow["form"], 30),
          description: asString(rawRow["description"], 180),
          updated_at: asString(rawRow["update"], 60),
        });
      }
    }
  }
  return [...output.values()].sort((a,b)=>a.group_name.localeCompare(b.group_name)||a.rank-b.rank);
}

function providerMessage(response: Response, payload: unknown): ArchiveProviderError {
  const errors = isRecord(payload) ? payload["errors"] : undefined;
  const failure = classifyApiFootballFailure(response.status, errors);
  return { code: failure.code, message: failure.message, http_status: failure.http_status, detail: safeApiFootballErrorDetail(errors, response.status) };
}

function apiFailure(error: unknown): ArchiveProviderError {
  const diagnostic = (error as Error & { diagnostic?: ArchiveProviderError })?.diagnostic;
  if (diagnostic) return diagnostic;
  const failure = classifyApiFootballNetworkFailure();
  return { code: failure.code, message: failure.message, http_status: failure.http_status, detail: error instanceof Error ? error.message.slice(0, 180) : "Network request failed" };
}

async function requestApiFootball(
  env: D1WorkerEnv,
  path: string,
): Promise<{ payload: RecordValue; pagesTotal: number }> {
  const response = await fetchApiFootball({
    apiKey: env.API_FOOTBALL_API_KEY || env.API_FOOTBALL_KEY || "",
    proxyUrl: env.API_FOOTBALL_PROXY_URL,
    proxyToken: env.API_FOOTBALL_PROXY_TOKEN,
  }, path, 25_000);
  const payload: unknown = await response.json().catch(() => null);
  if (!isRecord(payload)) throw new Error("INVALID_API_RESPONSE");
  const errors = payload["errors"];
  const hasErrors = errors != null && errors !== "" && errors !== false &&
    (Array.isArray(errors) ? errors.length > 0 : isRecord(errors) ? Object.keys(errors).length > 0 : true);
  if (!response.ok || hasErrors) {
    const error = new Error("API_FOOTBALL_PROVIDER_ERROR");
    Object.assign(error, { diagnostic: providerMessage(response, payload) });
    throw error;
  }
  if (!Array.isArray(payload["response"])) throw new Error("INVALID_API_RESPONSE");
  const paging = isRecord(payload["paging"]) ? payload["paging"] : {};
  const pagesTotal = Math.max(1, asInt(paging["total"]) ?? 1);
  return { payload, pagesTotal };
}

function retryAt(code: string, now: Date): string {
  const delay = code === "RATE_LIMIT" ? RATE_LIMIT_RETRY_DELAY_MS : RETRY_DELAY_MS;
  return new Date(now.getTime() + delay).toISOString();
}

function assertBatchSuccess(results: Array<{ success: boolean }>): void {
  if (results.some((result) => !result.success)) throw new Error("EUROPEAN_ARCHIVE_D1_BATCH_FAILED");
}

async function saveCatalogPage(
  db: D1DatabaseBinding,
  season: number,
  rows: EuropeanArchiveLeagueSeason[],
  nowIso: string,
): Promise<void> {
  const statements = rows.map((row) => db.prepare(
    "INSERT INTO mb_european_archive_seasons " +
    "(league_id,season,league_name,country,country_code,season_start,season_end,is_current,fixtures_coverage,standings_coverage,standings_status,standings_synced_at,standings_next_attempt_at,standings_last_error_code,status,next_page,pages_total,fixtures_count,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,0,NULL,NULL,NULL,?,?) " +
    "ON CONFLICT(league_id,season) DO UPDATE SET " +
    "league_name=excluded.league_name,country=excluded.country,country_code=excluded.country_code," +
    "season_start=excluded.season_start,season_end=excluded.season_end,is_current=excluded.is_current," +
    "fixtures_coverage=excluded.fixtures_coverage,standings_coverage=excluded.standings_coverage," +
    "standings_status=CASE WHEN excluded.standings_coverage=0 THEN 'unsupported' " +
    "WHEN mb_european_archive_seasons.standings_status='complete' THEN 'complete' ELSE 'queued' END," +
    "standings_synced_at=CASE WHEN mb_european_archive_seasons.standings_status='complete' THEN mb_european_archive_seasons.standings_synced_at ELSE NULL END," +
    "standings_next_attempt_at=NULL,standings_last_error_code=NULL," +
    "status=CASE WHEN mb_european_archive_seasons.status='complete' THEN 'complete' " +
    "WHEN excluded.fixtures_coverage=0 THEN 'unsupported' ELSE 'queued' END," +
    "next_attempt_at=NULL,last_error_code=NULL,updated_at=excluded.updated_at",
  ).bind(
    row.league_id,row.season,row.league_name,row.country,row.country_code,row.season_start,row.season_end,
    row.is_current?1:0,row.fixtures_coverage==null?null:row.fixtures_coverage?1:0,
    row.standings_coverage==null?null:row.standings_coverage?1:0,
    row.standings_coverage===false?"unsupported":"queued",
    null,null,null,
    row.fixtures_coverage===false?"unsupported":"queued",nowIso,nowIso,
  ));
  for (let offset=0;offset<statements.length;offset+=50) {
    assertBatchSuccess(await db.batch(statements.slice(offset,offset+50)));
  }
}

async function saveFixturePage(
  db: D1DatabaseBinding,
  fixtures: EuropeanArchiveFixture[],
  fetchedAt: string,
): Promise<void> {
  const statements = fixtures.map((row) => db.prepare(
    "INSERT INTO mb_european_archive_fixtures " +
    "(fixture_id,league_id,season,kickoff_at,status_short,status_long,elapsed,round,home_team_id,home_team,away_team_id,away_team,home_score,away_score,halftime_home,halftime_away,fulltime_home,fulltime_away,extratime_home,extratime_away,penalty_home,penalty_away,venue_name,venue_city,referee,source,fetched_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'API-Football',?) " +
    "ON CONFLICT(fixture_id) DO UPDATE SET league_id=excluded.league_id,season=excluded.season," +
    "kickoff_at=excluded.kickoff_at,status_short=excluded.status_short,status_long=excluded.status_long," +
    "elapsed=excluded.elapsed,round=excluded.round,home_team_id=excluded.home_team_id,home_team=excluded.home_team," +
    "away_team_id=excluded.away_team_id,away_team=excluded.away_team,home_score=excluded.home_score,away_score=excluded.away_score," +
    "halftime_home=excluded.halftime_home,halftime_away=excluded.halftime_away,fulltime_home=excluded.fulltime_home,fulltime_away=excluded.fulltime_away," +
    "extratime_home=excluded.extratime_home,extratime_away=excluded.extratime_away,penalty_home=excluded.penalty_home,penalty_away=excluded.penalty_away," +
    "venue_name=excluded.venue_name,venue_city=excluded.venue_city,referee=excluded.referee,source=excluded.source,fetched_at=excluded.fetched_at",
  ).bind(
    row.fixture_id,row.league_id,row.season,row.kickoff_at,row.status_short,row.status_long,row.elapsed,row.round,
    row.home_team_id,row.home_team,row.away_team_id,row.away_team,row.home_score,row.away_score,
    row.halftime_home,row.halftime_away,row.fulltime_home,row.fulltime_away,row.extratime_home,row.extratime_away,
    row.penalty_home,row.penalty_away,row.venue_name,row.venue_city,row.referee,fetchedAt,
  ));
  for (let offset=0;offset<statements.length;offset+=50) {
    assertBatchSuccess(await db.batch(statements.slice(offset,offset+50)));
  }
}

async function saveStandingsPage(
  db: D1DatabaseBinding,
  standings: EuropeanArchiveStanding[],
  fetchedAt: string,
): Promise<void> {
  const statements = standings.map((row) => db.prepare(
    "INSERT INTO mb_european_archive_standings " +
    "(league_id,season,group_name,rank,team_id,team_name,points,goals_diff,played,wins,draws,loses,goals_for,goals_against,form,description,updated_at,fetched_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) " +
    "ON CONFLICT(league_id,season,group_name,team_id) DO UPDATE SET " +
    "rank=excluded.rank,team_name=excluded.team_name,points=excluded.points,goals_diff=excluded.goals_diff," +
    "played=excluded.played,wins=excluded.wins,draws=excluded.draws,loses=excluded.loses," +
    "goals_for=excluded.goals_for,goals_against=excluded.goals_against,form=excluded.form," +
    "description=excluded.description,updated_at=excluded.updated_at,fetched_at=excluded.fetched_at",
  ).bind(
    row.league_id,row.season,row.group_name,row.rank,row.team_id,row.team_name,row.points,row.goals_diff,
    row.played,row.wins,row.draws,row.loses,row.goals_for,row.goals_against,row.form,row.description,row.updated_at,fetchedAt,
  ));
  for (let offset=0;offset<statements.length;offset+=50) {
    assertBatchSuccess(await db.batch(statements.slice(offset,offset+50)));
  }
}

async function refreshDueCurrentSeasons(db: D1DatabaseBinding, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - CURRENT_SEASON_REFRESH_MS).toISOString();
  await db.prepare(
    "UPDATE mb_european_archive_seasons SET status='queued',next_page=1,pages_total=0,next_attempt_at=NULL,last_error_code=NULL,updated_at=? " +
    "WHERE archive_source='API-Football' AND is_current=1 AND status='complete' AND (last_synced_at IS NULL OR last_synced_at<=?)",
  ).bind(now.toISOString(),cutoff).run();
  await db.prepare(
    "UPDATE mb_european_archive_seasons SET standings_status='queued',standings_next_attempt_at=NULL,standings_last_error_code=NULL,updated_at=? " +
    "WHERE archive_source='API-Football' AND is_current=1 AND status='complete' AND standings_coverage IS NOT 0 AND standings_status='complete' " +
    "AND (standings_synced_at IS NULL OR standings_synced_at<=?)",
  ).bind(now.toISOString(),cutoff).run();
}

export async function runD1EuropeanArchiveBatch(
  rawEnv: unknown,
  now = new Date(),
): Promise<EuropeanArchiveBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  const summary: EuropeanArchiveBatchSummary = {
    ok: true,api_requests:0,catalog_pages_saved:0,competitions_registered:0,
    fixture_pages_saved:0,fixtures_saved:0,errors:[],
  };
  if (!db) throw new Error("EUROPEAN_ARCHIVE_D1_UNAVAILABLE");
  if (!(env.API_FOOTBALL_API_KEY || env.API_FOOTBALL_KEY || (env.API_FOOTBALL_PROXY_URL && env.API_FOOTBALL_PROXY_TOKEN && env.API_FOOTBALL_PROXY_TOKEN.length >= 32))) {
    summary.ok=false;
    summary.errors.push({code:"API_KEY_MISSING",message:"Brak klucza API-Football w ustawieniach serwera.",http_status:null,detail:null});
    return summary;
  }

  await refreshDueCurrentSeasons(db,now);
  let lastRequestAt=0;
  let catalogRequests=0;
  for (let requestNumber=0;requestNumber<EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN;requestNumber++) {
    const nowIso=now.toISOString();
    const catalog=catalogRequests<1?await db.prepare(
      "SELECT season,next_page FROM mb_european_archive_catalog " +
      "WHERE status IN ('queued','error') AND (next_attempt_at IS NULL OR next_attempt_at<=?) " +
      "ORDER BY season ASC LIMIT 1",
    ).bind(nowIso).first<{season:number;next_page:number}>():null;

    if (catalog) {
      catalogRequests++;
      try {
        if (lastRequestAt) await new Promise<void>((resolve)=>setTimeout(resolve,API_REQUEST_GAP_MS));
        lastRequestAt=Date.now();
        const page=Math.max(1,Number(catalog.next_page)||1);
        const result=await requestApiFootball(env,"/leagues?season="+catalog.season+"&page="+page);
        summary.api_requests++;
        const parsed=parseEuropeanArchiveLeagueSeasons(result.payload["response"],Number(catalog.season));
        await saveCatalogPage(db,Number(catalog.season),parsed,nowIso);
        const importedCount=await db.prepare(
          "SELECT COUNT(*) AS count FROM mb_european_archive_seasons WHERE season=?",
        ).bind(catalog.season).first<{count:number}>();
        const paging=isRecord(result.payload["paging"])?result.payload["paging"]:{};
        const pageCurrent=Math.max(1,asInt(paging["current"])??page);
        const complete=pageCurrent>=result.pagesTotal;
        await db.prepare(
          "UPDATE mb_european_archive_catalog SET status=?,next_page=?,pages_total=?,leagues_seen=leagues_seen+?,leagues_imported=?,last_synced_at=?,next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=? WHERE season=?",
        ).bind(complete?"complete":"queued",complete?page:pageCurrent+1,result.pagesTotal,
          Array.isArray(result.payload["response"])?result.payload["response"].length:0,
          Number(importedCount?.count??0),nowIso,nowIso,catalog.season).run();
        summary.catalog_pages_saved++;
        summary.competitions_registered+=parsed.length;
        continue;
      } catch (error) {
        const failure=apiFailure(error);
        summary.ok=false;
        summary.errors.push(failure);
        await db.prepare(
          "UPDATE mb_european_archive_catalog SET status='error',next_attempt_at=?,last_error_code=?,last_error_detail=?,updated_at=? WHERE season=?",
        ).bind(retryAt(failure.code,now),failure.code,failure.detail,nowIso,catalog.season).run();
        break;
      }
    }

    const seasonRow=await db.prepare(
      "SELECT league_id,season,league_name,country,country_code,season_start,season_end,is_current,fixtures_coverage,standings_coverage,next_page " +
      "FROM mb_european_archive_seasons WHERE archive_source='API-Football' AND status IN ('queued','error') " +
      "AND (next_attempt_at IS NULL OR next_attempt_at<=?) AND fixtures_coverage IS NOT 0 " +
      "ORDER BY COALESCE(last_synced_at,''),season,league_id LIMIT 1",
    ).bind(nowIso).first<RecordValue>();
    if (!seasonRow) {
      const standingsRow=await db.prepare(
        "SELECT league_id,season,league_name,country,country_code,season_start,season_end,is_current,fixtures_coverage,standings_coverage " +
        "FROM mb_european_archive_seasons WHERE archive_source='API-Football' AND status='complete' AND standings_coverage IS NOT 0 " +
        "AND standings_status IN ('queued','error') AND (standings_next_attempt_at IS NULL OR standings_next_attempt_at<=?) " +
        "ORDER BY COALESCE(standings_synced_at,''),season,league_id LIMIT 1",
      ).bind(nowIso).first<RecordValue>();
      if (!standingsRow) break;
      const leagueSeason:EuropeanArchiveLeagueSeason={
        league_id:Number(standingsRow["league_id"]),season:Number(standingsRow["season"]),
        league_name:String(standingsRow["league_name"]),country:String(standingsRow["country"]),
        country_code:asString(standingsRow["country_code"],8),season_start:asString(standingsRow["season_start"],20),
        season_end:asString(standingsRow["season_end"],20),is_current:Number(standingsRow["is_current"])===1,
        fixtures_coverage:standingsRow["fixtures_coverage"]==null?null:Number(standingsRow["fixtures_coverage"])===1,
        standings_coverage:standingsRow["standings_coverage"]==null?null:Number(standingsRow["standings_coverage"])===1,
      };
      try {
        if (lastRequestAt) await new Promise<void>((resolve)=>setTimeout(resolve,API_REQUEST_GAP_MS));
        lastRequestAt=Date.now();
        const result=await requestApiFootball(env,"/standings?league="+leagueSeason.league_id+"&season="+leagueSeason.season);
        summary.api_requests++;
        const parsed=parseEuropeanArchiveStandings(result.payload["response"],leagueSeason);
        if (parsed.length) await saveStandingsPage(db,parsed,nowIso);
        await db.prepare(
          "UPDATE mb_european_archive_seasons SET standings_status=?,standings_synced_at=?,standings_next_attempt_at=NULL,standings_last_error_code=NULL,standings_last_error_detail=NULL,updated_at=? WHERE league_id=? AND season=?",
        ).bind(parsed.length>0?"complete":"unsupported",nowIso,nowIso,leagueSeason.league_id,leagueSeason.season).run();
      } catch (error) {
        const failure=apiFailure(error);
        summary.ok=false;
        summary.errors.push(failure);
        await db.prepare(
          "UPDATE mb_european_archive_seasons SET standings_status='error',standings_next_attempt_at=?,standings_last_error_code=?,standings_last_error_detail=?,updated_at=? WHERE league_id=? AND season=?",
        ).bind(retryAt(failure.code,now),failure.code,failure.detail,nowIso,leagueSeason.league_id,leagueSeason.season).run();
        break;
      }
      continue;
    }

    const leagueSeason:EuropeanArchiveLeagueSeason={
      league_id:Number(seasonRow["league_id"]),season:Number(seasonRow["season"]),
      league_name:String(seasonRow["league_name"]),country:String(seasonRow["country"]),
      country_code:asString(seasonRow["country_code"],8),season_start:asString(seasonRow["season_start"],20),
      season_end:asString(seasonRow["season_end"],20),is_current:Number(seasonRow["is_current"])===1,
      fixtures_coverage:seasonRow["fixtures_coverage"]==null?null:Number(seasonRow["fixtures_coverage"])===1,
      standings_coverage:seasonRow["standings_coverage"]==null?null:Number(seasonRow["standings_coverage"])===1,
    };
    const page=Math.max(1,Number(seasonRow["next_page"])||1);
    try {
      if (lastRequestAt) await new Promise<void>((resolve)=>setTimeout(resolve,API_REQUEST_GAP_MS));
      lastRequestAt=Date.now();
      const path="/fixtures?league="+leagueSeason.league_id+"&season="+leagueSeason.season+
        "&page="+page+"&timezone=Europe%2FBrussels";
      const result=await requestApiFootball(env,path);
      summary.api_requests++;
      const parsed=parseEuropeanArchiveFixtures(result.payload["response"],leagueSeason);
      await saveFixturePage(db,parsed,nowIso);
      const paging=isRecord(result.payload["paging"])?result.payload["paging"]:{};
      const pageCurrent=Math.max(1,asInt(paging["current"])??page);
      const complete=pageCurrent>=result.pagesTotal;
      const count=await db.prepare(
        "SELECT COUNT(*) AS count FROM mb_european_archive_fixtures WHERE league_id=? AND season=?",
      ).bind(leagueSeason.league_id,leagueSeason.season).first<{count:number}>();
      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status=?,next_page=?,pages_total=?,fixtures_count=?,last_synced_at=?,next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=? WHERE league_id=? AND season=?",
      ).bind(complete?"complete":"queued",complete?page:pageCurrent+1,result.pagesTotal,
        Number(count?.count??0),nowIso,nowIso,leagueSeason.league_id,leagueSeason.season).run();
      summary.fixture_pages_saved++;
      summary.fixtures_saved+=parsed.length;
    } catch (error) {
      const failure=apiFailure(error);
      summary.ok=false;
      summary.errors.push(failure);
      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status='error',next_attempt_at=?,last_error_code=?,last_error_detail=?,updated_at=? WHERE league_id=? AND season=?",
      ).bind(retryAt(failure.code,now),failure.code,failure.detail,nowIso,leagueSeason.league_id,leagueSeason.season).run();
      break;
    }
  }
  return summary;
}
