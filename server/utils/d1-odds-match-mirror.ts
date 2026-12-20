import type { D1DatabaseBinding } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";

export interface D1OddsMirrorMatch {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  competition: string | null;
  country: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: string;
}

/**
 * The ODDS database has its own matches table and provider_odds.match_id FK.
 * Newly scanned fixtures must be mirrored before provider quotes are inserted.
 * The scan run is intentionally null because scan_runs live only in the main DB.
 */
export async function mirrorD1MatchesToOdds(
  oddsDb: D1DatabaseBinding,
  matches: D1OddsMirrorMatch[],
  now = new Date().toISOString(),
): Promise<number> {
  const columns = [
    "id", "owner_id", "scan_run_id", "external_id", "source", "competition",
    "country", "gender", "home_team", "away_team", "kickoff_at", "status",
    "created_at", "updated_at", "league", "kickoff_date",
  ];
  const sql = "INSERT INTO matches (" + columns.join(",") + ") VALUES (" +
    columns.map(() => "?").join(",") + ") ON CONFLICT(id) DO UPDATE SET " +
    "external_id=excluded.external_id, source=excluded.source, " +
    "competition=excluded.competition, country=excluded.country, gender=excluded.gender, " +
    "home_team=excluded.home_team, away_team=excluded.away_team, " +
    "kickoff_at=excluded.kickoff_at, status=excluded.status, " +
    "updated_at=excluded.updated_at, league=excluded.league, kickoff_date=excluded.kickoff_date " +
    "WHERE matches.owner_id=excluded.owner_id AND (" +
    "matches.external_id IS NOT excluded.external_id OR matches.source IS NOT excluded.source OR " +
    "matches.competition IS NOT excluded.competition OR matches.country IS NOT excluded.country OR " +
    "matches.gender IS NOT excluded.gender OR matches.home_team IS NOT excluded.home_team OR " +
    "matches.away_team IS NOT excluded.away_team OR matches.kickoff_at IS NOT excluded.kickoff_at OR " +
    "matches.status IS NOT excluded.status OR matches.league IS NOT excluded.league OR " +
    "matches.kickoff_date IS NOT excluded.kickoff_date)";

  const statements = matches.map((match) => oddsDb.prepare(sql).bind(
    match.id,
    match.owner_id,
    null,
    match.external_id,
    match.source,
    match.competition,
    match.country,
    match.gender,
    match.home_team,
    match.away_team,
    match.kickoff_at,
    match.status,
    now,
    now,
    match.competition,
    match.kickoff_date,
  ));
  try {
    await runD1StatementBatches(oddsDb, statements, { batchSize: 40, pauseMs: 75 });
  } catch {
    throw new Error("Nie udało się zsynchronizować meczów z bazą kursów D1.");
  }

  return matches.length;
}
