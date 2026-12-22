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

export type D1ApiFootballHistorySource =
  | "API-Football-History"
  | "API-Football-Global-History";

/**
 * Store provider history as archive fixtures, not as children of the current
 * daily scan. Persist parent match rows in completed batches before writing
 * their dependent match_results rows, so every FK target is committed first.
 */
export async function persistD1ApiFootballHistoryRows(
  db: D1DatabaseBinding,
  owner: string,
  rows: Map<string, D1ApiFootballHistoryRow>,
  historySource: D1ApiFootballHistorySource,
  createId: () => string = () => crypto.randomUUID(),
  onStage: (stage: string) => void = () => undefined,
): Promise<number> {
  if (rows.size === 0) return 0;

  onStage("READ_EXISTING_HISTORY_MATCHES");
  const existing = await db.prepare(
    "SELECT id,external_id FROM matches WHERE owner_id=? AND source=?",
  ).bind(owner, historySource).all<Record<string, unknown>>();
  const byExternal = new Map(
    (existing.results ?? []).map(row => [String(row["external_id"]), String(row["id"])]),
  );

  const now = new Date().toISOString();
  const matchStatements: D1Statement[] = [];
  const resultStatements: D1Statement[] = [];
  const matchIds: string[] = [];

  for (const [externalId, row] of rows) {
    let matchId = byExternal.get(externalId);
    if (!matchId) {
      matchId = createId();
      const localDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Brussels",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(row.kickoff_at));

      // Historical archive rows have no single daily-scan parent.
      matchStatements.push(db.prepare(
        "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        matchId, owner, externalId, historySource, row.competition, row.country,
        "men", row.home_team, row.away_team, row.kickoff_at, "finished",
        now, now, row.competition, localDate,
      ));
    }

    matchIds.push(matchId);
    const outcome = row.home_score > row.away_score ? "1"
      : row.home_score < row.away_score ? "2" : "X";
    resultStatements.push(db.prepare(
      "INSERT INTO match_results (id,owner_id,match_id,home_score,away_score,outcome_1x2,verified,source,finished_at,verified_at,created_at,home_goals,away_goals) VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?) ON CONFLICT(owner_id,match_id) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score,outcome_1x2=excluded.outcome_1x2,verified=1,source=excluded.source,finished_at=excluded.finished_at,verified_at=excluded.verified_at,home_goals=excluded.home_goals,away_goals=excluded.away_goals",
    ).bind(
      createId(), owner, matchId, row.home_score, row.away_score, outcome,
      historySource, row.kickoff_at, now, now, row.home_score, row.away_score,
    ));
  }

  onStage("INSERT_HISTORY_MATCHES");
  await runD1StatementBatches(db, matchStatements, { batchSize: 40, pauseMs: 75 });

  onStage("VERIFY_HISTORY_MATCH_PARENTS");
  for (let offset = 0; offset < matchIds.length; offset += 80) {
    const chunk = [...new Set(matchIds.slice(offset, offset + 80))];
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const found = await db.prepare(
      "SELECT id FROM matches WHERE owner_id=? AND id IN (" + placeholders + ")",
    ).bind(owner, ...chunk).all<{ id: string }>();
    const foundIds = new Set((found.results ?? []).map(row => String(row.id)));
    const missing = chunk.filter(id => !foundIds.has(id));
    if (missing.length) {
      throw new Error("HISTORY_MATCH_PARENT_MISSING_AFTER_INSERT: " + missing.length);
    }
  }

  onStage("INSERT_HISTORY_RESULTS");
  await runD1StatementBatches(db, resultStatements, { batchSize: 40, pauseMs: 75 });
  return rows.size;
}
