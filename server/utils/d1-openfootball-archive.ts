import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

type OpenFootballLeagueFile = { path: string; country: string; league: string; season: number; current: boolean };

const OPENFOOTBALL_FILES: OpenFootballLeagueFile[] = [
  ...["at.1","be.1","de.1","de.2","en.1","en.2","en.3","en.4","es.1","es.2","fr.1","fr.2","gr.1","it.1","it.2","nl.1","pt.1","sco.1","tr.1"].map((code) => ({
    path: "2024-25/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2024, current: false,
  })),
  ...["at.1","be.1","de.1","de.2","en.1","en.2","en.3","en.4","es.1","es.2","fr.1","fr.2","gr.1","it.1","it.2","nl.1","pt.1","sco.1","tr.1"].map((code) => ({
    path: "2025-26/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2025, current: false,
  })),
  ...["de.1","en.1","en.2","es.1","fr.1","it.1","nl.1","pt.1"].map((code) => ({
    path: "2026-27/" + code + ".json", country: countryForCode(code), league: leagueForCode(code), season: 2026, current: true,
  })),
];

function countryForCode(code: string): string {
  const key = code.split(".")[0];
  const countries: Record<string,string> = {
    at: "Austria", be: "Belgium", de: "Germany", en: "England", es: "Spain",
    fr: "France", gr: "Greece", it: "Italy", nl: "Netherlands", pt: "Portugal",
    sco: "Scotland", tr: "Türkiye",
  };
  return countries[key] ?? "Unknown";
}

function leagueForCode(code: string): string {
  const [country, tier] = code.split(".");
  const names: Record<string,string> = {
    "at.1": "Austrian Bundesliga", "be.1": "Belgian Pro League",
    "de.1": "Bundesliga", "de.2": "2. Bundesliga",
    "en.1": "Premier League", "en.2": "Championship", "en.3": "League One", "en.4": "League Two",
    "es.1": "La Liga", "es.2": "Segunda División", "fr.1": "Ligue 1", "fr.2": "Ligue 2",
    "gr.1": "Super League Greece", "it.1": "Serie A", "it.2": "Serie B",
    "nl.1": "Eredivisie", "pt.1": "Primeira Liga", "sco.1": "Scottish Premiership", "tr.1": "Süper Lig",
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

/** Stable negative IDs keep public-source records separate from API-Football fixture/league IDs. */
function stableNegativeId(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const id = (hash >>> 0) & 0x7fffffff;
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
}

export function parseOpenFootballMatches(raw: unknown, file: OpenFootballLeagueFile): OpenFootballArchiveFixture[] {
  if (!isRecord(raw) || !Array.isArray(raw["matches"])) return [];
  const leagueId = stableNegativeId(file.path);
  const output = new Map<number, OpenFootballArchiveFixture>();
  for (const candidate of raw["matches"]) {
    if (!isRecord(candidate)) continue;
    const date = safeText(candidate["date"], 10);
    const home = safeText(candidate["team1"]);
    const away = safeText(candidate["team2"]);
    const score = isRecord(candidate["score"]) ? candidate["score"] : {};
    const fulltime = safeScorePair(score["ft"]);
    const halftime = safeScorePair(score["ht"]);
    if (!date || !/^\\d{4}-\\d{2}-\\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + "T12:00:00.000Z")) || new Date(date + "T12:00:00.000Z").toISOString().slice(0, 10) !== date ||
        !home || !away || home === away || !fulltime ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) || isWomensTeam(home + " " + away + " " + file.league)) continue;
    const fixtureId = stableNegativeId(file.path + "|" + date + "|" + home.toLocaleLowerCase() + "|" + away.toLocaleLowerCase());
    const round = safeText(candidate["round"], 120);
    output.set(fixtureId, {
      fixture_id: fixtureId, league_id: leagueId, season: file.season,
      // OpenFootball supplies local kickoff times without a timezone. Noon UTC preserves the match date
      // for chronological training without inventing a timezone or pretending to know the kickoff instant.
      kickoff_at: date + "T12:00:00.000Z", status_short: "FT", status_long: "Match Finished",
      elapsed: null, round, home_team_id: null, home_team: home, away_team_id: null, away_team: away,
      home_score: fulltime[0], away_score: fulltime[1],
      halftime_home: halftime?.[0] ?? null, halftime_away: halftime?.[1] ?? null,
      fulltime_home: fulltime[0], fulltime_away: fulltime[1],
      extratime_home: null, extratime_away: null, penalty_home: null, penalty_away: null,
      venue_name: null, venue_city: null, referee: null,
    });
  }
  return [...output.values()];
}

async function saveOpenFootballFixtures(db: D1DatabaseBinding, rows: OpenFootballArchiveFixture[], fetchedAt: string): Promise<void> {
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

export interface OpenFootballArchiveBatchSummary {
  ok: boolean;
  files_checked: number;
  files_imported: number;
  fixtures_saved: number;
  skipped: number;
  errors: string[];
}

/**
 * Imports a small number of public JSON season files per scheduled run.
 * This path does not use API-Football, a proxy, a secret, or the user's network.
 */
export async function runD1OpenFootballArchiveBatch(rawEnv: unknown, now = new Date()): Promise<OpenFootballArchiveBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("OPENFOOTBALL_D1_UNAVAILABLE");
  const summary: OpenFootballArchiveBatchSummary = { ok: true, files_checked: 0, files_imported: 0, fixtures_saved: 0, skipped: 0, errors: [] };
  const nowIso = now.toISOString();
  const currentSeasonStart = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const batchFiles = OPENFOOTBALL_FILES.filter((file) => !file.current || file.season === currentSeasonStart).slice(0, 3);

  for (const file of batchFiles) {
    summary.files_checked += 1;
    const leagueId = stableNegativeId(file.path);
    const existing = await db.prepare(
      "SELECT status,last_synced_at FROM mb_european_archive_seasons WHERE league_id=? AND season=? LIMIT 1",
    ).bind(leagueId, file.season).first<{ status: string; last_synced_at: string | null }>();
    const lastSynced = Date.parse(String(existing?.last_synced_at ?? ""));
    const isFresh = existing?.status === "complete" && Number.isFinite(lastSynced) &&
      (!file.current || now.getTime() - lastSynced < 24 * 60 * 60 * 1000);
    if (isFresh) { summary.skipped += 1; continue; }

    try {
      const response = await fetch("https://raw.githubusercontent.com/openfootball/football.json/master/" + file.path, {
        headers: { "Accept": "application/json", "User-Agent": "Moneyball-Global/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error("HTTP_" + response.status);
      const raw: unknown = await response.json();
      const matches = isRecord(raw) && Array.isArray(raw["matches"]) ? raw["matches"] : null;
      if (!matches || matches.length === 0) throw new Error("INVALID_OR_EMPTY_SEASON_FILE");
      const rows = parseOpenFootballMatches(raw, file);
      if (rows.length === 0) throw new Error("NO_VALID_COMPLETED_MATCHES");

      await db.prepare(
        "INSERT INTO mb_european_archive_catalog (season,status,next_page,pages_total,leagues_seen,leagues_imported,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
        "VALUES (?,'complete',1,1,1,1,?,NULL,NULL,?,?) ON CONFLICT(season) DO NOTHING",
      ).bind(file.season, nowIso, nowIso, nowIso).run();

      await db.prepare(
        "INSERT INTO mb_european_archive_seasons " +
        "(league_id,season,league_name,country,country_code,season_start,season_end,is_current,fixtures_coverage,standings_coverage,standings_status,standings_synced_at,standings_next_attempt_at,standings_last_error_code,status,next_page,pages_total,fixtures_count,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
        "VALUES (?,?,?,?,?,?,?, ?,1,0,'unsupported',NULL,NULL,NULL,'complete',1,1,0,NULL,NULL,NULL,?,?) " +
        "ON CONFLICT(league_id,season) DO UPDATE SET league_name=excluded.league_name,country=excluded.country," +
        "country_code=excluded.country_code,season_start=excluded.season_start,season_end=excluded.season_end,is_current=excluded.is_current," +
        "fixtures_coverage=1,standings_coverage=0,standings_status='unsupported',status='running',updated_at=excluded.updated_at",
      ).bind(
        leagueId,file.season,file.league,file.country,file.path.startsWith("2024") ? "2024" : file.path.startsWith("2025") ? "2025" : "2026",
        file.season + "-07-01",(file.season + 1) + "-06-30",file.current ? 1 : 0,nowIso,nowIso,
      ).run();

      await saveOpenFootballFixtures(db, rows, nowIso);
      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status='complete',fixtures_count=?,last_synced_at=?,next_attempt_at=NULL,last_error_code=NULL,updated_at=? WHERE league_id=? AND season=?",
      ).bind(rows.length,nowIso,nowIso,leagueId,file.season).run();
      summary.files_imported += 1;
      summary.fixtures_saved += rows.length;
    } catch (error) {
      summary.ok = false;
      summary.errors.push(file.path + ": " + (error instanceof Error ? error.message.slice(0, 120) : "IMPORT_FAILED"));
      await db.prepare(
        "UPDATE mb_european_archive_seasons SET status='error',last_error_code='OPENFOOTBALL_IMPORT_FAILED',updated_at=? WHERE league_id=? AND season=?",
      ).bind(nowIso,leagueId,file.season).run().catch(() => undefined);
    }
  }
  return summary;
}
