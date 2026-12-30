import {
  parseGlobalPublicResultsCsv,
  type GlobalResultsDatasetLeague,
  type GlobalPublicResultRow,
} from "./d1-global-public-results-dataset";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import type { D1WorkerEnv } from "./d1-auth";

const SOURCE_NAME = "Football Results Dataset by ddevetak";
const SOURCE_LICENSE = "CC BY 4.0" as const;
const SOURCE_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const SOURCE_BASE = "https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/";
const IMPORT_DATASET = "football_results_dataset_cc_by_4_europe_v1";
const LEAGUE_STATE_PREFIX = IMPORT_DATASET + ":";
const REFRESH_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const MAX_FILES_PER_RUN = 1;
const MAX_ROWS_PER_BATCH = 40;

export interface EuropeanPublicResultsLeague extends GlobalResultsDatasetLeague {}
export interface EuropeanPublicResultRow extends GlobalPublicResultRow {}
export interface EuropeanPublicResultsBatchSummary {
  ok: boolean;
  files_checked: number;
  files_imported: number;
  results_saved: number;
  skipped: number;
  completed_files: number;
  expected_files: number;
  errors: string[];
  source_license: "CC BY 4.0";
  history_start_at: string;
}

/** Explicitly allow-listed senior-men European divisions present in the upstream index. */
export const EUROPEAN_PUBLIC_RESULTS_LEAGUES: EuropeanPublicResultsLeague[] = [
  { key: "austria2", file: "leagues/austria-2-liga.csv", country: "Austria", competition: "2. Liga" },
  { key: "austria1", file: "leagues/austria-bundesliga.csv", country: "Austria", competition: "Bundesliga" },
  { key: "belgium1", file: "leagues/belgium-jupiler-pro-league.csv", country: "Belgium", competition: "Jupiler Pro League" },
  { key: "bulgaria1", file: "leagues/bulgaria-parva-liga.csv", country: "Bulgaria", competition: "Parva liga" },
  { key: "czech3a", file: "leagues/czech-republic-3-cfl-group-a.csv", country: "Czech Republic", competition: "3. CFL - Group A" },
  { key: "czech3b", file: "leagues/czech-republic-3-cfl-group-b.csv", country: "Czech Republic", competition: "3. CFL - Group B" },
  { key: "czech2", file: "leagues/czech-republic-chnl.csv", country: "Czech Republic", competition: "ChNL" },
  { key: "czech1", file: "leagues/czech-republic-chance-liga.csv", country: "Czech Republic", competition: "Chance Liga" },
  { key: "denmark2", file: "leagues/denmark-1st-division.csv", country: "Denmark", competition: "1st Division" },
  { key: "denmark1", file: "leagues/denmark-superliga.csv", country: "Denmark", competition: "Superliga" },
  { key: "cha", file: "leagues/england-championship.csv", country: "England", competition: "Championship" },
  { key: "eng1", file: "leagues/england-league-one.csv", country: "England", competition: "League One" },
  { key: "eng2", file: "leagues/england-league-two.csv", country: "England", competition: "League Two" },
  { key: "national", file: "leagues/england-national-league.csv", country: "England", competition: "National League" },
  { key: "north", file: "leagues/england-national-league-north.csv", country: "England", competition: "National League North" },
  { key: "south", file: "leagues/england-national-league-south.csv", country: "England", competition: "National League South" },
  { key: "premier", file: "leagues/england-premier-league.csv", country: "England", competition: "Premier League" },
  { key: "estonia", file: "leagues/estonia-meistriliiga.csv", country: "Estonia", competition: "Meistriliiga" },
  { key: "finland1", file: "leagues/finland-veikkausliiga.csv", country: "Finland", competition: "Veikkausliiga" },
  { key: "finland2", file: "leagues/finland-ykkonen.csv", country: "Finland", competition: "Ykkonen" },
  { key: "france1", file: "leagues/france-ligue-1.csv", country: "France", competition: "Ligue 1" },
  { key: "france2", file: "leagues/france-ligue-2.csv", country: "France", competition: "Ligue 2" },
  { key: "france3", file: "leagues/france-national.csv", country: "France", competition: "National" },
  { key: "germany2", file: "leagues/germany-2-bundesliga.csv", country: "Germany", competition: "2. Bundesliga" },
  { key: "germany3", file: "leagues/germany-3-liga.csv", country: "Germany", competition: "3. Liga" },
  { key: "germany1", file: "leagues/germany-bundesliga.csv", country: "Germany", competition: "Bundesliga" },
  { key: "germany-north", file: "leagues/germany-regionalliga-north.csv", country: "Germany", competition: "Regionalliga North" },
  { key: "greece1", file: "leagues/greece-super-league.csv", country: "Greece", competition: "Super League" },
  { key: "greece2", file: "leagues/greece-super-league-2.csv", country: "Greece", competition: "Super League 2" },
  { key: "hungary2", file: "leagues/hungary-merkantil-bank-liga.csv", country: "Hungary", competition: "Merkantil Bank Liga" },
  { key: "hungary1", file: "leagues/hungary-nb-i.csv", country: "Hungary", competition: "NB I." },
  { key: "ireland2", file: "leagues/ireland-division-1.csv", country: "Ireland", competition: "Division 1" },
  { key: "ireland1", file: "leagues/ireland-premier-division.csv", country: "Ireland", competition: "Premier Division" },
  { key: "italy1", file: "leagues/italy-serie-a.csv", country: "Italy", competition: "Serie A" },
  { key: "italy2", file: "leagues/italy-serie-b.csv", country: "Italy", competition: "Serie B" },
  { key: "italy3a", file: "leagues/italy-serie-c-group-a.csv", country: "Italy", competition: "Serie C - Group A" },
  { key: "italy3b", file: "leagues/italy-serie-c-group-b.csv", country: "Italy", competition: "Serie C - Group B" },
  { key: "latvia", file: "leagues/latvia-virsliga.csv", country: "Latvia", competition: "Virsliga" },
  { key: "lithuania", file: "leagues/lithuania-a-lyga.csv", country: "Lithuania", competition: "A Lyga" },
  { key: "holland2", file: "leagues/netherlands-eerste-divisie.csv", country: "Netherlands", competition: "Eerste Divisie" },
  { key: "holland1", file: "leagues/netherlands-eredivisie.csv", country: "Netherlands", competition: "Eredivisie" },
  { key: "holland3", file: "leagues/netherlands-tweede-divisie.csv", country: "Netherlands", competition: "Tweede Divisie" },
  { key: "norway", file: "leagues/norway-eliteserien.csv", country: "Norway", competition: "Eliteserien" },
  { key: "poland2", file: "leagues/poland-division-1.csv", country: "Poland", competition: "Division 1" },
  { key: "poland1", file: "leagues/poland-ekstraklasa.csv", country: "Poland", competition: "Ekstraklasa" },
  { key: "portugal1", file: "leagues/portugal-liga-portugal.csv", country: "Portugal", competition: "Liga Portugal" },
  { key: "portugal2", file: "leagues/portugal-liga-portugal-2.csv", country: "Portugal", competition: "Liga Portugal 2" },
  { key: "romania1", file: "leagues/romania-liga-1.csv", country: "Romania", competition: "Liga 1" },
  { key: "russia", file: "leagues/russia-premier-league.csv", country: "Russia", competition: "Premier League" },
  { key: "scot-champ", file: "leagues/scotland-championship.csv", country: "Scotland", competition: "Championship" },
  { key: "scot1", file: "leagues/scotland-league-one.csv", country: "Scotland", competition: "League One" },
  { key: "scot2", file: "leagues/scotland-league-two.csv", country: "Scotland", competition: "League Two" },
  { key: "scot-premier", file: "leagues/scotland-premiership.csv", country: "Scotland", competition: "Premiership" },
  { key: "serbia", file: "leagues/serbia.csv", country: "Serbia", competition: "Serbia", source_league_key: "serbia1" },
  { key: "slovenia1", file: "leagues/slovenia-prva-liga.csv", country: "Slovenia", competition: "Prva liga" },
  { key: "spain1", file: "leagues/spain-la-liga.csv", country: "Spain", competition: "La Liga" },
  { key: "spain2", file: "leagues/spain-la-liga2.csv", country: "Spain", competition: "La Liga2" },
  { key: "primera1", file: "leagues/spain-primera-rfef-group-1.csv", country: "Spain", competition: "Primera RFEF - Group 1" },
  { key: "primera2", file: "leagues/spain-primera-rfef-group-2.csv", country: "Spain", competition: "Primera RFEF - Group 2" },
  { key: "segunda1", file: "leagues/spain-segunda-division-b-group-1.csv", country: "Spain", competition: "Segunda Division B - Group 1" },
  { key: "segunda2", file: "leagues/spain-segunda-division-b-group-2.csv", country: "Spain", competition: "Segunda Division B - Group 2" },
  { key: "segunda3", file: "leagues/spain-segunda-division-b-group-3.csv", country: "Spain", competition: "Segunda Division B - Group 3" },
  { key: "segunda4", file: "leagues/spain-segunda-division-b-group-4.csv", country: "Spain", competition: "Segunda Division B - Group 4" },
  { key: "segunda5", file: "leagues/spain-segunda-division-b-group-5.csv", country: "Spain", competition: "Segunda Division B - Group 5" },
  { key: "sweden1", file: "leagues/sweden-allsvenskan.csv", country: "Sweden", competition: "Allsvenskan" },
  { key: "sweden2", file: "leagues/sweden-superettan.csv", country: "Sweden", competition: "Superettan" },
  { key: "swiss2", file: "leagues/switzerland-challenge-league.csv", country: "Switzerland", competition: "Challenge League" },
  { key: "swiss1", file: "leagues/switzerland-super-league.csv", country: "Switzerland", competition: "Super League" },
];

export function getEuropeanPublicResultsManifest(): EuropeanPublicResultsLeague[] {
  return EUROPEAN_PUBLIC_RESULTS_LEAGUES.map(league => ({ ...league }));
}

export function parseEuropeanPublicResultsCsv(csv: string, league: EuropeanPublicResultsLeague, now = new Date()): EuropeanPublicResultRow[] {
  if (!isGeographicEuropeCountry(league.country)) throw new Error("EUROPEAN_PUBLIC_RESULTS_COUNTRY_OUT_OF_SCOPE");
  const nowMs = now.getTime();
  return parseGlobalPublicResultsCsv(csv, league).filter(row => {
    const kickoff = Date.parse(row.kickoff_at);
    return Number.isFinite(kickoff) && kickoff >= Date.parse(HISTORY_START_AT) && kickoff < nowMs;
  });
}

function importStateKey(key: string): string { return LEAGUE_STATE_PREFIX + key; }
function rotateQueue<T extends { key: string }>(items: T[], lastKey: string | null): T[] {
  if (!items.length) return [];
  const last = lastKey ? items.findIndex(item => item.key === lastKey) : -1;
  const start = last < 0 ? 0 : (last + 1) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

async function saveRows(db: NonNullable<D1WorkerEnv["DB"]>, rows: EuropeanPublicResultRow[], importedAt: string): Promise<void> {
  const leagueByKey = new Map(EUROPEAN_PUBLIC_RESULTS_LEAGUES.map(league => [league.key, league]));
  for (let offset = 0; offset < rows.length; offset += MAX_ROWS_PER_BATCH) {
    const chunk = rows.slice(offset, offset + MAX_ROWS_PER_BATCH);
    const statements = chunk.map(row => db.prepare(
      "INSERT INTO mb_european_public_results " +
      "(league_key,country,competition,season,season_label,kickoff_at,status_short,home_team,away_team,fulltime_home,fulltime_away,halftime_home,halftime_away,source_name,source_license,source_url,imported_at) " +
      "VALUES(?,?,?,?,?,?,'FT',?,?,?,?,?,?,?,?,?,?) " +
      "ON CONFLICT(league_key,season_label,kickoff_at,home_team,away_team) DO UPDATE SET " +
      "fulltime_home=excluded.fulltime_home,fulltime_away=excluded.fulltime_away,halftime_home=excluded.halftime_home,halftime_away=excluded.halftime_away,imported_at=excluded.imported_at"
    ).bind(
      row.league_key,row.country,row.competition,row.season,row.season_label,row.kickoff_at,
      row.home_team,row.away_team,row.fulltime_home,row.fulltime_away,row.halftime_home,row.halftime_away,
      SOURCE_NAME,SOURCE_LICENSE,SOURCE_BASE+leagueByKey.get(row.league_key)!.file,importedAt,
    ));
    for (let index = 0; index < statements.length; index += 20) {
      const result = await db.batch(statements.slice(index,index+20));
      if (result.some(item => item.success !== true)) throw new Error("EUROPEAN_PUBLIC_RESULTS_D1_BATCH_FAILED");
    }
  }
}

export async function runD1EuropeanPublicResultsDatasetBatch(
  rawEnv: unknown,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxFiles = MAX_FILES_PER_RUN,
): Promise<EuropeanPublicResultsBatchSummary> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  if (!db) throw new Error("EUROPEAN_PUBLIC_RESULTS_D1_UNAVAILABLE");
  const summary: EuropeanPublicResultsBatchSummary = {
    ok:true,files_checked:0,files_imported:0,results_saved:0,skipped:0,completed_files:0,
    expected_files:EUROPEAN_PUBLIC_RESULTS_LEAGUES.length,errors:[],source_license:SOURCE_LICENSE,history_start_at:HISTORY_START_AT,
  };
  const nowIso = now.toISOString();
  const refreshBefore = now.getTime()-REFRESH_INTERVAL_MS;
  const cursor = await db.prepare("SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1").bind(IMPORT_DATASET).first<{last_id:string|null}>();
  const ordered = rotateQueue(EUROPEAN_PUBLIC_RESULTS_LEAGUES,cursor?.last_id??null);
  const stateRows = await db.prepare(
    "SELECT dataset,last_id,status,imported_rows,updated_at FROM moneyball_import_state WHERE dataset IN (" +
      EUROPEAN_PUBLIC_RESULTS_LEAGUES.map(() => "?").join(",") + ")",
  ).bind(...EUROPEAN_PUBLIC_RESULTS_LEAGUES.map(league => importStateKey(league.key)))
    .all<{ dataset:string; last_id:string|null; status:string; imported_rows:number; updated_at:string|null }>();
  const stateByKey = new Map<string,{last_id:string|null;status:string;imported_rows:number;updated_at:string|null}>();
  for (const row of stateRows.results ?? []) {
    const key = row.dataset.startsWith(LEAGUE_STATE_PREFIX) ? row.dataset.slice(LEAGUE_STATE_PREFIX.length) : "";
    if (key) stateByKey.set(key,row);
  }
  const freshComplete = (league: EuropeanPublicResultsLeague) => {
    const state = stateByKey.get(league.key);
    const updated = Date.parse(String(state?.updated_at??""));
    return state?.status==="complete" && Number(state.imported_rows)>0 && Number.isFinite(updated) && updated>refreshBefore;
  };
  const requestLimit = Number.isFinite(maxFiles)?Math.max(0,Math.min(3,Math.trunc(maxFiles))):MAX_FILES_PER_RUN;
  for (const league of ordered) {
    if (summary.files_imported>=requestLimit) break;
    summary.files_checked++;
    if (freshComplete(league)) { summary.skipped++; continue; }
    const prior=stateByKey.get(league.key);
    const priorAt=Date.parse(String(prior?.updated_at??""));
    const priorError=String(prior?.last_id??"");
    // A prior empty-result error can become retryable after a source-key or
    // allow-list correction; retry it on the next cursor pass instead of
    // preserving a six-hour delay. Other provider errors keep their cooldown.
    const retryDelay=priorError.includes("HTTP_404")?24*60*60*1000:
      priorError==="EUROPEAN_PUBLIC_RESULTS_NO_ELIGIBLE_ROWS"?0:6*60*60*1000;
    if(prior?.status==="error"&&Number.isFinite(priorAt)&&now.getTime()-priorAt<retryDelay){summary.skipped++;continue;}
    try {
      const response=await fetcher(SOURCE_BASE+league.file,{
        headers:{"Accept":"text/csv,text/plain;q=0.9,*/*;q=0.8","User-Agent":"Moneyball-EUROPA/2.0 (CC BY 4.0 public historical results)"},
        signal:AbortSignal.timeout(20_000),
      });
      if(!response.ok) throw new Error("HTTP_"+response.status);
      const rows=parseEuropeanPublicResultsCsv(await response.text(),league,now);
      if(!rows.length) throw new Error("EUROPEAN_PUBLIC_RESULTS_NO_ELIGIBLE_ROWS");
      await saveRows(db,rows,nowIso);
      await db.prepare("INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,?,?, 'complete',?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status='complete',updated_at=excluded.updated_at")
        .bind(importStateKey(league.key),league.key,rows.length,rows.length,nowIso).run();
      stateByKey.set(league.key,{last_id:league.key,status:"complete",imported_rows:rows.length,updated_at:nowIso});
      summary.files_imported++; summary.results_saved+=rows.length;
    } catch(error) {
      const message=error instanceof Error?error.message.slice(0,220):"EUROPEAN_PUBLIC_RESULTS_IMPORT_FAILED";
      summary.ok=false; summary.errors.push(league.key+": "+message);
      await db.prepare("INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
        "VALUES(?,?,0,1,'error',?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,status='error',updated_at=excluded.updated_at")
        .bind(importStateKey(league.key),message,nowIso).run().catch(()=>undefined);
      stateByKey.set(league.key,{last_id:message,status:"error",imported_rows:0,updated_at:nowIso});
    }
    await db.prepare("INSERT INTO moneyball_import_state(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES(?,?,0,?,'active',?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id,expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at")
      .bind(IMPORT_DATASET,league.key,EUROPEAN_PUBLIC_RESULTS_LEAGUES.length,nowIso).run();
    break;
  }
  summary.completed_files=[...stateByKey.values()].filter(row=>row.status==="complete"&&Number(row.imported_rows)>0).length;
  return summary;
}

export async function readD1EuropeanPublicResultsDatasetStatus(db: D1WorkerEnv["DB"]): Promise<Record<string,unknown>> {
  if(!db) return {status:"unavailable",source_name:SOURCE_NAME,source_license:SOURCE_LICENSE};
  try {
    const [cursor,rows,progress]=await Promise.all([
      db.prepare("SELECT last_id,status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1").bind(IMPORT_DATASET).first<{last_id:string|null;status:string;updated_at:string|null}>(),
      db.prepare("SELECT COUNT(*) AS results,COUNT(DISTINCT league_key) AS leagues,COUNT(DISTINCT country) AS countries,MAX(imported_at) AS last_import_at FROM mb_european_public_results WHERE kickoff_at>=?").bind(HISTORY_START_AT).first<{results:number;leagues:number;countries:number;last_import_at:string|null}>(),
      db.prepare("SELECT COUNT(*) AS completed FROM moneyball_import_state WHERE dataset LIKE ? AND status='complete' AND imported_rows>0")
        .bind(LEAGUE_STATE_PREFIX + "%").first<{completed:number}>(),
    ]);
    const completed = Number(progress?.completed ?? 0);
    return {
      status:completed>=EUROPEAN_PUBLIC_RESULTS_LEAGUES.length?"complete":cursor?.status==="active"?"in_progress":String(cursor?.status??"not_started"),
      source:"football-results-dataset",source_name:SOURCE_NAME,source_license:SOURCE_LICENSE,
      source_license_url:SOURCE_LICENSE_URL,expected_leagues:EUROPEAN_PUBLIC_RESULTS_LEAGUES.length,completed_leagues:completed,
      last_processed_league:cursor?.last_id??null,results:Number(rows?.results??0),leagues:Number(rows?.leagues??0),
      countries:Number(rows?.countries??0),history_start_at:HISTORY_START_AT,last_import_at:rows?.last_import_at??null,
      updated_at:cursor?.updated_at??null,
    };
  } catch {
    return {status:"unavailable",source_name:SOURCE_NAME,source_license:SOURCE_LICENSE};
  }
}
