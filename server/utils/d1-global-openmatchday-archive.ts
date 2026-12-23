import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { normalizeTeamName } from "./api-football-team-matching";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

const OPENMATCHDAY_INDEX_URL = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/LEAGUE_INDEX.md";
const OPENMATCHDAY_RAW_BASE = "https://raw.githubusercontent.com/oladeeayo/open-matchday/master/data/";
const OPENMATCHDAY_HISTORY_SEASONS = [2026, 2025] as const;
const OPENMATCHDAY_DATASET = "global_openmatchday_archive_v1";
const HISTORY_START_DATE = "2025-01-01";
const MAX_FILES_PER_RUN = 3;
const MAX_BATCH_ROWS = 40;
const FRESH_FOR_MS = 20 * 60 * 60 * 1000;
const HISTORICAL_SEASON_FRESH_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_RUNNING_MS = 60 * 60 * 1000;
const GENERIC_COUNTRIES = new Set([
  "world", "international", "international clubs", "europe", "uefa", "unknown",
  "asia", "africa", "north america", "south america", "central america",
  "oceania", "caribbean", "caf", "afc", "concacaf", "ofc",
]);
const EXCLUDED_COMPETITION = /\b(?:women|womens|female|frauen|feminine|femminile|femenina|ladies|girls|youth|academy|reserves?|u(?:1[5-9]|2[0-3]))\b/i;

export interface GlobalOpenMatchdayCompetition {
  folder: string;
  competition: string;
  country: string;
  competition_type: "League" | "Cup";
  season: number;
}

export interface GlobalOpenMatchdayFixture {
  external_id: string;
  folder: string;
  season: number;
  kickoff_at: string;
  competition: string;
  country: string;
  competition_type: "League" | "Cup";
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
  home_expected_goals: number | null;
  away_expected_goals: number | null;
  source_provider: string | null;
}

export interface GlobalOpenMatchdayPriorityTarget {
  country: string | null;
  competition: string | null;
}

export interface GlobalOpenMatchdayArchiveBatchSummary {
  ok: boolean;
  index_rows: number;
  eligible_competitions: number;
  files_checked: number;
  files_imported: number;
  fixtures_saved: number;
  skipped: number;
  errors: string[];
}

function validString(value: unknown, maximum = 180): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maximum) : null;
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function normalizeCountry(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function stableFixtureId(folder: string, season: number, date: string, home: string, away: string): string {
  return [
    "openmatchday",
    folder,
    String(season),
    date,
    normalizeTeamName(home),
    normalizeTeamName(away),
  ].join("|");
}

/** RFC 4180 CSV parser: handles CRLF, commas and escaped quotes inside fields. */
export function parseOpenMatchdayCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      inQuotes = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else {
      field += character;
    }
  }

  if (inQuotes) throw new Error("OPENMATCHDAY_CSV_UNCLOSED_QUOTE");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

/** Parse the upstream 2026/27 index but admit only the same reviewed GLOBAL scope as the live scan. */
export function parseGlobalOpenMatchdayIndex(markdown: string, season = 2026): GlobalOpenMatchdayCompetition[] {
  const matches = [...markdown.matchAll(/^\|\s*`([A-Za-z0-9_-]+)`\s*\|\s*([^|]+)\|\s*([^|]+)\|/gm)];
  const output = new Map<string, GlobalOpenMatchdayCompetition>();

  for (const match of matches) {
    const folder = String(match[1] ?? "").trim();
    const competition = String(match[2] ?? "").trim();
    const country = String(match[3] ?? "").trim();
    if (!folder || !competition || !country || EXCLUDED_COMPETITION.test(folder + " " + competition)) continue;

    const leagueFolder = folder.match(/^([A-Z]{3})_([1-9][0-9]*)_[A-Za-z0-9-]+$/i);
    const isDomesticCupFolder = /^([A-Z]{3})_CUP_[A-Za-z0-9-]+$/i.test(folder);
    const competitionType: "League" | "Cup" = isDomesticCupFolder
      ? "Cup"
      : getGlobalCompetitionTypeFromName(competition);
    const isApprovedContinentalCup = competitionType === "Cup" &&
      getGlobalCompetitionTypeFromName(competition) === "Cup";
    const isEligibleFolder = isDomesticCupFolder
      ? isApprovedContinentalCup
      : Boolean(leagueFolder && Number(leagueFolder[2]) >= 1 && Number(leagueFolder[2]) <= 2) ||
        isApprovedContinentalCup;
    if (!isEligibleFolder) continue;
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, competitionType)) continue;

    output.set(folder, { folder, competition, country, competition_type: competitionType, season });
  }

  return [...output.values()].sort((left, right) =>
    left.country.localeCompare(right.country) ||
    left.competition.localeCompare(right.competition) ||
    left.folder.localeCompare(right.folder),
  );
}

function parseNullableExpectedGoals(value: string | undefined): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) && number >= 0 && number <= 15 ? number : null;
}

/** Import only valid finished results. Date-only timestamps are placed at UTC day-end to prevent same-day leakage. */
export function parseGlobalOpenMatchdayResultsCsv(
  text: string,
  competition: GlobalOpenMatchdayCompetition,
  historyStartDate = HISTORY_START_DATE,
): GlobalOpenMatchdayFixture[] {
  const rows = parseOpenMatchdayCsv(text);
  if (!rows.length) throw new Error("OPENMATCHDAY_RESULTS_HEADER_MISSING");
  const headers = rows[0]!.map((cell, index) =>
    (index === 0 ? cell.replace(/^\\uFEFF/, "") : cell).trim().toLowerCase()
  );
  const column = (name: string) => headers.indexOf(name);
  for (const required of ["date", "home", "away", "ft_home", "ft_away"]) {
    if (column(required) < 0) throw new Error("OPENMATCHDAY_RESULTS_COLUMN_MISSING:" + required);
  }

  const output = new Map<string, GlobalOpenMatchdayFixture>();
  for (const cells of rows.slice(1)) {
    const at = (name: string) => {
      const index = column(name);
      return index < 0 ? "" : String(cells[index] ?? "").trim();
    };
    const date = at("date");
    const home = validString(at("home"));
    const away = validString(at("away"));
    const rawHomeScore = at("ft_home");
    const rawAwayScore = at("ft_away");
    const homeScore = rawHomeScore === "" ? Number.NaN : Number(rawHomeScore);
    const awayScore = rawAwayScore === "" ? Number.NaN : Number(rawAwayScore);

    if (!isValidDateOnly(date) || date < historyStartDate || !home || !away || home === away ||
        !Number.isSafeInteger(homeScore) || homeScore < 0 || homeScore > 30 ||
        !Number.isSafeInteger(awayScore) || awayScore < 0 || awayScore > 30 ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition.competition)) continue;

    const externalId = stableFixtureId(competition.folder, competition.season, date, home, away);
    output.set(externalId, {
      external_id: externalId,
      folder: competition.folder,
      season: competition.season,
      kickoff_at: date + "T23:59:59.999Z",
      competition: competition.competition,
      country: competition.country,
      competition_type: competition.competition_type,
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
      home_expected_goals: parseNullableExpectedGoals(at("home_xg")),
      away_expected_goals: parseNullableExpectedGoals(at("away_xg")),
      source_provider: validString(at("source"), 80),
    });
  }

  return [...output.values()];
}

export function rotateGlobalOpenMatchdayQueue(
  competitions: GlobalOpenMatchdayCompetition[],
  lastFolder: string | null,
): GlobalOpenMatchdayCompetition[] {
  if (!competitions.length) return [];
  const index = lastFolder
    ? competitions.findIndex((item) => item.folder + "|" + item.season === lastFolder || item.folder === lastFolder)
    : -1;
  const start = index < 0 ? 0 : (index + 1) % competitions.length;
  return [...competitions.slice(start), ...competitions.slice(0, start)];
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

async function saveImportCursor(
  db: D1DatabaseBinding,
  folder: string,
  expectedRows: number,
  nowIso: string,
): Promise<void> {
  await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,0,?,'active',?) ON CONFLICT(dataset) DO UPDATE SET " +
    "last_id=excluded.last_id,expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at",
  ).bind(OPENMATCHDAY_DATASET, folder, expectedRows, nowIso).run();
}

async function saveCompetitionStatus(
  db: D1DatabaseBinding,
  competition: GlobalOpenMatchdayCompetition,
  status: "running" | "complete" | "error",
  nowIso: string,
  values: { fixturesCount?: number; nextAttemptAt?: string | null; errorCode?: string | null } = {},
): Promise<void> {
  await db.prepare(
    "INSERT INTO mb_global_openmatchday_competitions " +
    "(folder,season,competition,country,competition_type,status,fixtures_count,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
    "VALUES (?,?,?,?,?,?,?, ?,?,?,?,?) " +
    "ON CONFLICT(folder,season) DO UPDATE SET competition=excluded.competition,country=excluded.country," +
    "competition_type=excluded.competition_type,status=excluded.status,fixtures_count=excluded.fixtures_count," +
    "last_synced_at=CASE WHEN excluded.status='complete' THEN excluded.last_synced_at ELSE mb_global_openmatchday_competitions.last_synced_at END," +
    "next_attempt_at=excluded.next_attempt_at,last_error_code=excluded.last_error_code,updated_at=excluded.updated_at",
  ).bind(
    competition.folder,
    competition.season,
    competition.competition,
    competition.country,
    competition.competition_type,
    status,
    Math.max(0, values.fixturesCount ?? 0),
    status === "complete" ? nowIso : null,
    values.nextAttemptAt ?? null,
    values.errorCode ?? null,
    nowIso,
    nowIso,
  ).run();
}

async function saveFixtures(
  db: D1DatabaseBinding,
  rows: GlobalOpenMatchdayFixture[],
  fetchedAt: string,
): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += MAX_BATCH_ROWS) {
    const batch = rows.slice(offset, offset + MAX_BATCH_ROWS).map((row) => db.prepare(
      "INSERT INTO mb_global_openmatchday_fixtures " +
      "(external_id,folder,season,kickoff_at,competition,country,competition_type,home_team,away_team,home_score,away_score,home_expected_goals,away_expected_goals,source_provider,fetched_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(external_id) DO UPDATE SET " +
      "kickoff_at=excluded.kickoff_at,competition=excluded.competition,country=excluded.country," +
      "competition_type=excluded.competition_type,home_team=excluded.home_team,away_team=excluded.away_team," +
      "home_score=excluded.home_score,away_score=excluded.away_score,home_expected_goals=excluded.home_expected_goals," +
      "away_expected_goals=excluded.away_expected_goals,source_provider=excluded.source_provider,fetched_at=excluded.fetched_at",
    ).bind(
      row.external_id,row.folder,row.season,row.kickoff_at,row.competition,row.country,row.competition_type,
      row.home_team,row.away_team,row.home_score,row.away_score,row.home_expected_goals,row.away_expected_goals,
      row.source_provider,fetchedAt,
    ));
    const result = await db.batch(batch);
    if (result.length !== batch.length || result.some((item) => item.success !== true)) {
      throw new Error("GLOBAL_OPENMATCHDAY_D1_BATCH_FAILED");
    }
  }
}

async function fetchResultsCsv(
  fetcher: typeof fetch,
  competition: GlobalOpenMatchdayCompetition,
): Promise<string> {
  const seasonSuffix = String(competition.season).slice(-2) + String(competition.season + 1).slice(-2);
  const paths = [
    competition.folder + "/results_" + seasonSuffix + ".csv",
    competition.folder + "/results_" + competition.season + ".csv",
  ];
  let lastError = "OPENMATCHDAY_RESULTS_FETCH_FAILED";
  for (const path of paths) {
    const response = await fetcher(OPENMATCHDAY_RAW_BASE + path, {
      headers: { "Accept": "text/csv", "User-Agent": "MONEYBALL-GLOBAL/2.0 (personal non-commercial football analysis; OpenMatchday attribution)" },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 404) {
      lastError = "HTTP_404";
      continue;
    }
    if (!response.ok) throw new Error("HTTP_" + response.status);
    return await response.text();
  }
  throw new Error(lastError);
}

/**
 * Imports a small rotating slice of the free OpenMatchday result catalogue.
 * It runs on the existing Worker cron, never calls API-Football, and writes only
 * a separate shared model-history archive (not owner results or settlement rows).
 *
 * OpenMatchday is for personal/research/non-commercial use with attribution.
 */
export async function runD1GlobalOpenMatchdayArchiveBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxFiles = MAX_FILES_PER_RUN,
  priorityTargets: GlobalOpenMatchdayPriorityTarget[] = [],
): Promise<GlobalOpenMatchdayArchiveBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("GLOBAL_OPENMATCHDAY_D1_UNAVAILABLE");

  const summary: GlobalOpenMatchdayArchiveBatchSummary = {
    ok: true, index_rows: 0, eligible_competitions: 0, files_checked: 0,
    files_imported: 0, fixtures_saved: 0, skipped: 0, errors: [],
  };
  const nowIso = now.toISOString();
  const indexResponse = await fetcher(OPENMATCHDAY_INDEX_URL, {
    headers: { "Accept": "text/plain", "User-Agent": "MONEYBALL-GLOBAL/2.0 (OpenMatchday history index)" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!indexResponse.ok) throw new Error("GLOBAL_OPENMATCHDAY_INDEX_HTTP_" + indexResponse.status);
  const indexText = await indexResponse.text();
  const currentSeason = 2026;
  const competitions = OPENMATCHDAY_HISTORY_SEASONS.flatMap((season) => parseGlobalOpenMatchdayIndex(indexText, season));
  summary.index_rows = [...indexText.matchAll(/^\|\s*`[A-Za-z0-9_-]+`\s*\|/gm)].length;
  summary.eligible_competitions = competitions.length;
  if (!competitions.length) throw new Error("GLOBAL_OPENMATCHDAY_NO_ELIGIBLE_COMPETITIONS");

  const cursor = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(OPENMATCHDAY_DATASET).first<{ last_id: string | null }>();
  const rotated = rotateGlobalOpenMatchdayQueue(competitions, cursor?.last_id ?? null);
  const priorityKeys = new Set(priorityTargets
    .map((target) => normalized(clean(target.country)) + "|" + normalized(clean(target.competition)))
    .filter((key) => key !== "|"));
  const ordered = [...rotated].sort((left, right) => {
    const leftPriority = priorityKeys.has(normalized(left.country) + "|" + normalized(left.competition)) ? 0 : 1;
    const rightPriority = priorityKeys.has(normalized(right.country) + "|" + normalized(right.competition)) ? 0 : 1;
    return leftPriority - rightPriority;
  });
  const requestLimit = Number.isFinite(maxFiles)
    ? Math.max(0, Math.min(8, Math.trunc(maxFiles)))
    : MAX_FILES_PER_RUN;
  const maxInspections = Math.min(48, Math.max(requestLimit, requestLimit * 4));
  let inspections = 0;

  for (const competition of ordered) {
    if (summary.files_checked >= requestLimit || inspections >= maxInspections) break;
    inspections += 1;
    const existing = await db.prepare(
      "SELECT status,last_synced_at,next_attempt_at,updated_at,fixtures_count FROM mb_global_openmatchday_competitions WHERE folder=? AND season=? LIMIT 1",
    ).bind(competition.folder, competition.season).first<{
      status: string; last_synced_at: string | null; next_attempt_at: string | null; updated_at: string | null; fixtures_count: number;
    }>();

    const syncedAt = Date.parse(String(existing?.last_synced_at ?? ""));
    const freshnessWindow = competition.season === currentSeason ? FRESH_FOR_MS : HISTORICAL_SEASON_FRESH_FOR_MS;
    const isFresh = existing?.status === "complete" && Number.isFinite(syncedAt) &&
      now.getTime() - syncedAt >= 0 && now.getTime() - syncedAt < freshnessWindow;
    const retryAtMs = Date.parse(String(existing?.next_attempt_at ?? ""));
    const retryDeferred = existing?.status === "error" && Number.isFinite(retryAtMs) && retryAtMs > now.getTime();
    const runningAt = Date.parse(String(existing?.updated_at ?? ""));
    const activeRun = existing?.status === "running" && Number.isFinite(runningAt) &&
      now.getTime() - runningAt >= 0 && now.getTime() - runningAt < STALE_RUNNING_MS;

    if (isFresh || retryDeferred || activeRun) {
      summary.skipped += 1;
      await saveImportCursor(db, competition.folder + "|" + competition.season, competitions.length, nowIso);
      continue;
    }

    summary.files_checked += 1;
    try {
      const previousFixtureCount = Math.max(0, Number(existing?.fixtures_count ?? 0) || 0);
      await saveCompetitionStatus(db, competition, "running", nowIso, {
        fixturesCount: previousFixtureCount,
      });
      const csv = await fetchResultsCsv(fetcher, competition);
      const fixtures = parseGlobalOpenMatchdayResultsCsv(csv, competition);
      await saveFixtures(db, fixtures, nowIso);
      await saveCompetitionStatus(db, competition, "complete", nowIso, { fixturesCount: fixtures.length });
      summary.files_imported += 1;
      summary.fixtures_saved += fixtures.length;
    } catch (error) {
      summary.ok = false;
      const message = error instanceof Error ? error.message.slice(0, 240) : "IMPORT_FAILED";
      summary.errors.push(competition.folder + ": " + message);
      await saveCompetitionStatus(db, competition, "error", nowIso, {
        fixturesCount: Math.max(0, Number(existing?.fixtures_count ?? 0) || 0),
        nextAttemptAt: retryAt(error, now),
        errorCode: message.slice(0, 120),
      }).catch(() => undefined);
    }
    await saveImportCursor(db, competition.folder, competitions.length, nowIso);
  }

  return summary;
}
