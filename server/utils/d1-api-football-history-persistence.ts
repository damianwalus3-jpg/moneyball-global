import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";

export interface D1ApiFootballHistoryRow {
  competition: string;
  country: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  home_score: number;
  away_score: number;
}
export type D1ApiFootballHistorySource = "API-Football-History" | "API-Football-Global-History";

/** Persist provider archive fixtures independently from the daily scan, with explicit FK preflight. */
export async function persistD1ApiFootballHistoryRows(
  db: D1DatabaseBinding,
  ownerId: string,
  rows: Map<string, D1ApiFootballHistoryRow>,
  historySource: D1ApiFootballHistorySource,
  createId: () => string = () => crypto.randomUUID(),
  onStage: (stage: "MATCHES" | "RESULTS") => void = () => undefined,
): Promise<number> {
  if (rows.size === 0) return 0;

  // Set a precise stage before even the preflight reads, so a thrown D1
  // exception cannot fall back to the broad outer scan stage.
  onStage("MATCHES");
  const owner = await db.prepare(
    "SELECT id FROM app_users WHERE id=? LIMIT 1",
  ).bind(ownerId).first<{ id: string }>();
  if (!owner) throw new Error("D1_HISTORY_FK_OWNER_MISSING");

  const existing = await db.prepare(
    "SELECT id,external_id FROM matches WHERE owner_id=? AND source=?",
  ).bind(ownerId, historySource).all<Record<string, unknown>>();
  const byExternal = new Map(
    (existing.results ?? []).map(row => [String(row["external_id"]), String(row["id"])]),
  );

  const now = new Date().toISOString();
  const matchStatements: D1Statement[] = [];
  const resultStatements: D1Statement[] = [];
  const matchIdByExternal = new Map<string, string>();

  for (const [externalId, row] of rows) {
    let matchId = byExternal.get(externalId);
    if (!matchId) {
      matchId = createId();
      const localDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date(row.kickoff_at));
      matchStatements.push(db.prepare(
        "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) " +
        "SELECT ?,u.id,NULL,?,?,?,?,?,?,?,?,?,?,?,?,? FROM app_users u WHERE u.id=?",
      ).bind(
        matchId, externalId, historySource, row.competition, row.country,
        "men", row.home_team, row.away_team, row.kickoff_at, "finished",
        now, now, row.competition, localDate, ownerId,
      ));
    }
    matchIdByExternal.set(externalId, matchId);
    const outcome = row.home_score > row.away_score ? "1" : row.home_score < row.away_score ? "2" : "X";
    resultStatements.push(db.prepare(
      "INSERT INTO match_results (id,owner_id,match_id,home_score,away_score,outcome_1x2,verified,source,finished_at,verified_at,created_at,home_goals,away_goals) " +
      "SELECT ?,m.owner_id,m.id,?,?,?,1,?,?,?,?,?,? FROM matches m WHERE m.id=? AND m.owner_id=? " +
      "ON CONFLICT(owner_id,match_id) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score,outcome_1x2=excluded.outcome_1x2,verified=1,source=excluded.source,finished_at=excluded.finished_at,verified_at=excluded.verified_at,home_goals=excluded.home_goals,away_goals=excluded.away_goals",
    ).bind(
      createId(), row.home_score, row.away_score, outcome,
      historySource, row.kickoff_at, now, now, row.home_score, row.away_score,
      matchId, ownerId,
    ));
  }

  await runD1StatementBatches(db, matchStatements, {
    batchSize: 40,
    pauseMs: 75,
    isolateForeignKeyFailures: true,
    operationName: "history_matches",
  });

  const allMatchIds = [...new Set(matchIdByExternal.values())];
  for (let offset = 0; offset < allMatchIds.length; offset += 80) {
    const chunk = allMatchIds.slice(offset, offset + 80);
    const persisted = await db.prepare(
      "SELECT id,owner_id FROM matches WHERE id IN (" + chunk.map(() => "?").join(",") + ")",
    ).bind(...chunk).all<{ id: string; owner_id: string }>();
    const found = new Map((persisted.results ?? []).map(row => [row.id, row.owner_id]));
    if (chunk.some(id => found.get(id) !== ownerId)) {
      throw new Error("D1_HISTORY_FK_MATCH_PARENT_MISSING");
    }
  }

  onStage("RESULTS");
  await runD1StatementBatches(db, resultStatements, {
    batchSize: 40,
    pauseMs: 75,
    isolateForeignKeyFailures: true,
    operationName: "history_results",
  });

  // The INSERT..SELECT guard above makes a missing/deleted parent a no-op
  // instead of a transaction-wide FK exception. Verify every expected result
  // so a skipped row is surfaced explicitly and can be safely retried.
  for (let offset = 0; offset < allMatchIds.length; offset += 80) {
    const chunk = allMatchIds.slice(offset, offset + 80);
    const persisted = await db.prepare(
      "SELECT match_id FROM match_results WHERE owner_id=? AND match_id IN (" + chunk.map(() => "?").join(",") + ")",
    ).bind(ownerId, ...chunk).all<{ match_id: string }>();
    const found = new Set((persisted.results ?? []).map(row => row.match_id));
    if (chunk.some(id => !found.has(id))) {
      throw new Error("D1_HISTORY_FK_RESULT_PARENT_MISSING");
    }
  }
  return rows.size;
}
