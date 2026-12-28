import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import type { D1WorkerEnv, D1DatabaseBinding } from "./d1-auth";

export interface GlobalResultsDatasetLeague {
  key: string;
  file: string;
  country: string;
  competition: string;
  /** Optional upstream CSV id when one source file contributes multiple season-scoped rows. */
  source_league_key?: string;
  /** Exact season labels to avoid duplicate rows already covered by another public archive. */
  season_labels?: readonly string[];
}

export interface GlobalPublicResultRow {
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

export interface GlobalResultsDatasetBatchSummary {
  ok: boolean;
  files_checked: number;
  files_imported: number;
  results_saved: number;
  skipped: number;
  completed_files: number;
  expected_files: number;
  errors: string[];
  source_license: "CC BY 4.0";
}

const SOURCE_KEY = "football-results-dataset";
const SOURCE_NAME = "Football Results Dataset by ddevetak";
const SOURCE_LICENSE = "CC BY 4.0" as const;
const SOURCE_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const SOURCE_MODIFICATIONS = "Filtered to thirteen allow-listed senior mens GLOBAL competitions and exact non-overlapping seasons starting in 2024; normalized to UTC full-time result rows.";
const IMPORT_DATASET = "football_results_dataset_cc_by4_global_v1";
const RAW_BASE = "https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/";
const MAX_FILES_PER_RUN = 1;
const REFRESH_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;

const GLOBAL_RESULTS_LEAGUES: GlobalResultsDatasetLeague[] = [
  { key: "india1", file: "leagues/india-isl.csv", country: "India", competition: "Indian Super League" },
  { key: "kuwait", file: "leagues/kuwait-premier-league.csv", country: "Kuwait", competition: "Kuwait Premier League" },
  { key: "korea1", file: "leagues/south-korea-k-league-1.csv", country: "South Korea", competition: "K League 1" },
  { key: "korea2", file: "leagues/south-korea-k-league-2.csv", country: "South Korea", competition: "K League 2" },
  { key: "thai1", file: "leagues/thailand-thai-league-1.csv", country: "Thailand", competition: "Thai League 1" },
  // These are exact missing season windows. Seasons already present in OpenFootball
  // are intentionally excluded so the same fixture cannot be counted twice.
  { key: "brazil1-2024", source_league_key: "brazil1", season_labels: ["2024"], file: "leagues/brazil-serie-a-betano.csv", country: "Brazil", competition: "Brasileirão Série A" },
  { key: "brazil2-2024", source_league_key: "brazil2", season_labels: ["2024"], file: "leagues/brazil-serie-b-superbet.csv", country: "Brazil", competition: "Brasileirão Série B" },
  { key: "china-2024", source_league_key: "china", season_labels: ["2024"], file: "leagues/china-super-league.csv", country: "China", competition: "Chinese Super League" },
  { key: "japan1-2024", source_league_key: "japan1", season_labels: ["2024"], file: "leagues/japan-j1-league.csv", country: "Japan", competition: "J1 League" },
  { key: "japan2-2024-2025", source_league_key: "japan2", season_labels: ["2024", "2025"], file: "leagues/japan-j2-league.csv", country: "Japan", competition: "J2 League" },
  { key: "saudi1-2025-26", source_league_key: "saudi1", season_labels: ["2025-2026"], file: "leagues/saudi-arabia-saudi-professional-league.csv", country: "Saudi Arabia", competition: "Saudi Pro League" },
  { key: "saudi2-2024-26", source_league_key: "saudi2", season_labels: ["2024-2025", "2025-2026"], file: "leagues/saudi-arabia-division-1.csv", country: "Saudi Arabia", competition: "Saudi First Division League" },
  { key: "morocco-2025-26", source_league_key: "morocco", season_labels: ["2025-2026"], file: "leagues/morocco-botola-pro.csv", country: "Morocco", competition: "Botola Pro" },
];

function safeString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseIntegerScore(value: unknown): number | null {
  const raw = typeof value === "string" ? value.trim() : String(value ?? "");
  if (!/^\d{1,2}$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 30 ? parsed : null;
}

function parseHalfTime(value: unknown): [number, number] | null {
  const raw = safeString(value);
  const match = raw.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!match) return null;
  const home = parseIntegerScore(match[1]);
  const away = parseIntegerScore(match[2]);
  return home == null || away == null ? null : [home, away];
}

function parseSeason(value: unknown): { season: number; label: string; firstYear: number; lastYear: number } | null {
  const label = safeString(value);
  const match = label.match(/^(\d{4})(?:-(\d{4}))?$/);
  if (!match) return null;
  const firstYear = Number(match[1]);
  const lastYear = match[2] ? Number(match[2]) : firstYear;
  if (!Number.isInteger(firstYear) || firstYear < 2024 || lastYear < firstYear || lastYear > firstYear + 1) return null;
  return { season: firstYear, label, firstYear, lastYear };
}

/** RFC 4180-compatible CSV reader with escaped quotes and embedded newlines. */
export function parseGlobalResultsCsvRecords(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      if (row.some(value => value.trim().length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }

  if (quoted) throw new Error("GLOBAL_RESULTS_CSV_UNCLOSED_QUOTE");
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    if (row.some(value => value.trim().length > 0)) rows.push(row);
  }
  return rows;
}

export function parseGlobalPublicResultsCsv(
  csv: string,
  league: GlobalResultsDatasetLeague,
): GlobalPublicResultRow[] {
  const records = parseGlobalResultsCsvRecords(csv);
  if (records.length < 2) return [];
  const headers = records[0]!.map(value => value.trim());
  const columns = new Map(headers.map((header, index) => [header, index]));
  const required = [
    "league", "country", "season", "kickoff_utc", "home_team", "away_team",
    "ht_result", "home_goals", "away_goals",
  ];
  if (required.some(column => !columns.has(column))) {
    throw new Error("GLOBAL_RESULTS_CSV_REQUIRED_COLUMNS_MISSING");
  }
  const value = (record: string[], name: string) => record[columns.get(name)!] ?? "";
  const output = new Map<string, GlobalPublicResultRow>();

  for (const record of records.slice(1)) {
    if (record.length < headers.length) continue;
    if (safeString(value(record, "league")) !== (league.source_league_key ?? league.key) ||
        safeString(value(record, "country")) !== league.country ||
        league.country.toLowerCase() === "egypt") continue;

    const season = parseSeason(value(record, "season"));
    if (!season || (league.season_labels && !league.season_labels.includes(season.label))) continue;
    const kickoff = safeString(value(record, "kickoff_utc"));
    // The upstream CSV uses second-precision UTC (..:ssZ), without
    // milliseconds. Accept that exact contract and canonical .sssZ values too.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(kickoff)) continue;
    const timestamp = Date.parse(kickoff);
    const canonicalKickoff = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
    const comparableKickoff = kickoff.replace(/Z$/, kickoff.includes(".") ? "Z" : ".000Z");
    if (!canonicalKickoff || canonicalKickoff !== comparableKickoff) continue;
    const kickoffYear = Number(kickoff.slice(0, 4));
    if (kickoffYear < season.firstYear || kickoffYear > season.lastYear) continue;

    const home = safeString(value(record, "home_team"));
    const away = safeString(value(record, "away_team"));
    const homeScore = parseIntegerScore(value(record, "home_goals"));
    const awayScore = parseIntegerScore(value(record, "away_goals"));
    if (!home || !away || home.toLowerCase() === away.toLowerCase() ||
        homeScore == null || awayScore == null ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + league.competition)) continue;

    const halftime = parseHalfTime(value(record, "ht_result"));
    const row: GlobalPublicResultRow = {
      league_key: league.key,
      country: league.country,
      competition: league.competition,
      season: season.season,
      season_label: season.label,
      kickoff_at: new Date(timestamp).toISOString(),
      home_team: home,
      away_team: away,
      fulltime_home: homeScore,
      fulltime_away: awayScore,
      halftime_home: halftime?.[0] ?? null,
      halftime_away: halftime?.[1] ?? null,
    };
    const dedupeKey = [
      row.season_label, row.kickoff_at, row.home_team.toLowerCase(), row.away_team.toLowerCase(),
    ].join("|");
    output.set(dedupeKey, row);
  }

  return [...output.values()].sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.home_team.localeCompare(right.home_team) ||
    left.away_team.localeCompare(right.away_team)
  );
}

export function getGlobalResultsDatasetManifest(): GlobalResultsDatasetLeague[] {
  return GLOBAL_RESULTS_LEAGUES.map(league => ({ ...league }));
}

function rotateQueue<T extends { key: string }>(items: T[], lastKey: string | null): T[] {
  if (!items.length) return [];
  const lastIndex = lastKey ? items.findIndex(item => item.key === lastKey) : -1;
  const start = lastIndex < 0 ? 0 : (lastIndex + 1) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

function leagueDatasetKey(leagueKey: string): string {
  return IMPORT_DATASET + ":" + leagueKey;
}

async function saveGlobalPublicResults(
  db: D1DatabaseBinding,
  rows: GlobalPublicResultRow[],
  league: GlobalResultsDatasetLeague,
  importedAt: string,
): Promise<void> {
  const sourceUrl = RAW_BASE + league.file;
  const statements = rows.map(row => db.prepare(
    "INSERT INTO mb_global_public_results " +
    "(source_key,source_name,source_license,source_license_url,source_modifications,source_url,league_key,country,competition,season,season_label,kickoff_at,status_short,home_team,away_team,fulltime_home,fulltime_away,halftime_home,halftime_away,imported_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'FT',?,?,?,?,?,?,?) " +
    "ON CONFLICT(source_key,league_key,season_label,kickoff_at,home_team,away_team) DO UPDATE SET " +
    "source_name=excluded.source_name,source_license=excluded.source_license,source_license_url=excluded.source_license_url,source_modifications=excluded.source_modifications,source_url=excluded.source_url," +
    "country=excluded.country,competition=excluded.competition,season=excluded.season,status_short=excluded.status_short," +
    "fulltime_home=excluded.fulltime_home,fulltime_away=excluded.fulltime_away,halftime_home=excluded.halftime_home," +
    "halftime_away=excluded.halftime_away,imported_at=excluded.imported_at"
  ).bind(
    SOURCE_KEY,SOURCE_NAME,SOURCE_LICENSE,SOURCE_LICENSE_URL,SOURCE_MODIFICATIONS,sourceUrl,league.key,row.country,row.competition,row.season,
    row.season_label,row.kickoff_at,row.home_team,row.away_team,row.fulltime_home,row.fulltime_away,
    row.halftime_home,row.halftime_away,importedAt
  ));
  for (let offset = 0; offset < statements.length; offset += 40) {
    const results = await db.batch(statements.slice(offset, offset + 40));
    if (results.length !== Math.min(40, statements.length - offset) ||
        results.some(result => result.success !== true)) {
      throw new Error("GLOBAL_PUBLIC_RESULTS_D1_BATCH_FAILED");
    }
  }
}

export async function runD1GlobalPublicResultsDatasetBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxFiles = MAX_FILES_PER_RUN,
): Promise<GlobalResultsDatasetBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("GLOBAL_PUBLIC_RESULTS_D1_UNAVAILABLE");
  const summary: GlobalResultsDatasetBatchSummary = {
    ok: true, files_checked: 0, files_imported: 0, results_saved: 0,
    skipped: 0, completed_files: 0, expected_files: GLOBAL_RESULTS_LEAGUES.length,
    errors: [], source_license: SOURCE_LICENSE,
  };
  const nowIso = now.toISOString();
  const refreshBefore = now.getTime() - REFRESH_INTERVAL_MS;
  const cursor = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(IMPORT_DATASET).first<{ last_id: string | null }>();
  const ordered = rotateQueue(GLOBAL_RESULTS_LEAGUES, cursor?.last_id ?? null);
  const states = await Promise.all(GLOBAL_RESULTS_LEAGUES.map(async league => {
    const row = await db.prepare(
      "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(leagueDatasetKey(league.key)).first<{
      last_id: string | null; status: string; imported_rows: number; expected_rows: number; updated_at: string | null;
    }>();
    return { league, row };
  }));
  const stateByKey = new Map(states.map(state => [state.league.key, state.row]));
  const freshComplete = (league: GlobalResultsDatasetLeague) => {
    const row = stateByKey.get(league.key);
    const updated = Date.parse(String(row?.updated_at ?? ""));
    return row?.status === "complete" && Number(row.imported_rows) > 0 &&
      Number.isFinite(updated) && updated > refreshBefore;
  };
  const requestLimit = Number.isFinite(maxFiles)
    ? Math.max(0, Math.min(5, Math.trunc(maxFiles)))
    : MAX_FILES_PER_RUN;

  for (const league of ordered) {
    if (summary.files_imported >= requestLimit) break;
    summary.files_checked += 1;
    if (freshComplete(league)) {
      summary.skipped += 1;
      continue;
    }
    const retryState = stateByKey.get(league.key);
    const retryUpdatedAt = Date.parse(String(retryState?.updated_at ?? ""));
    const retryDelay = String(retryState?.last_id ?? "").includes("HTTP_404")
      ? 24 * 60 * 60 * 1000
      : 6 * 60 * 60 * 1000;
    if (retryState?.status === "error" && Number.isFinite(retryUpdatedAt) &&
        now.getTime() - retryUpdatedAt < retryDelay) {
      summary.skipped += 1;
      continue;
    }

    const sourceUrl = RAW_BASE + league.file;
    try {
      const response = await fetcher(sourceUrl, {
        headers: {
          "Accept": "text/csv,text/plain;q=0.9,*/*;q=0.8",
          "User-Agent": "Moneyball-Global/2.0 (CC BY 4.0 public match results archive)",
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error("HTTP_" + response.status);
      const rows = parseGlobalPublicResultsCsv(await response.text(), league);
      if (!rows.length) throw new Error("GLOBAL_PUBLIC_RESULTS_NO_ELIGIBLE_ROWS");
      await saveGlobalPublicResults(db, rows, league, nowIso);
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,?,?,'complete',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
        "status='complete',updated_at=excluded.updated_at"
      ).bind(leagueDatasetKey(league.key), league.key, rows.length, rows.length, nowIso).run();
      summary.files_imported += 1;
      summary.results_saved += rows.length;
      stateByKey.set(league.key, {
        last_id: league.key, status: "complete", imported_rows: rows.length, expected_rows: rows.length, updated_at: nowIso,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 240) : "GLOBAL_PUBLIC_RESULTS_IMPORT_FAILED";
      summary.ok = false;
      summary.errors.push(league.key + ": " + message);
      await db.prepare(
        "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,0,?,'error',?) ON CONFLICT(dataset) DO UPDATE SET " +
        "last_id=excluded.last_id,status='error',updated_at=excluded.updated_at"
      ).bind(leagueDatasetKey(league.key), message.slice(0, 120), 1, nowIso).run().catch(() => undefined);
      stateByKey.set(league.key, {
        last_id: message.slice(0, 120), status: "error", imported_rows: 0,
        expected_rows: 1, updated_at: nowIso,
      });
    }
    await db.prepare(
      "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES(?,?,0,?,'active',?) ON CONFLICT(dataset) DO UPDATE SET " +
      "last_id=excluded.last_id,expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at"
    ).bind(IMPORT_DATASET, league.key, GLOBAL_RESULTS_LEAGUES.length, nowIso).run();
    break;
  }

  // Update row-level transformation metadata when the allow-list grows. This
  // keeps already imported records attributed to the same current 13-dataset
  // source policy without refetching or rewriting their scores/kickoff values.
  await db.prepare(
    "UPDATE mb_global_public_results SET source_modifications=? " +
    "WHERE source_key=? AND source_modifications<>?",
  ).bind(SOURCE_MODIFICATIONS, SOURCE_KEY, SOURCE_MODIFICATIONS).run();

  const completed = GLOBAL_RESULTS_LEAGUES.filter(league => freshComplete(league));
  summary.completed_files = completed.length;
  const allComplete = completed.length === GLOBAL_RESULTS_LEAGUES.length;
  const aggregate = await db.prepare(
    "SELECT COALESCE(SUM(imported_rows),0) AS rows FROM moneyball_import_state WHERE dataset LIKE ? AND status='complete'"
  ).bind(IMPORT_DATASET + ":%").first<{ rows: number }>();
  await db.prepare(
    "INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES(?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET " +
    "last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
    "status=excluded.status,updated_at=excluded.updated_at"
  ).bind(IMPORT_DATASET, ordered[0]?.key ?? null, Number(aggregate?.rows ?? 0),
    GLOBAL_RESULTS_LEAGUES.length, allComplete ? "complete" : "active", nowIso).run();

  return summary;
}
