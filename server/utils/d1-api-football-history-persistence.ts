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

export interface D1ApiFootballHistoryPersistenceWarning {
  external_fixture_id: string;
  stage: "MATCHES" | "RESULTS";
  code: "FOREIGN_KEY_CONSTRAINT" | "MATCH_PARENT_MISSING" | "RESULT_ROW_MISSING";
  statement_offset?: number;
  detail?: string;
}

export interface D1ApiFootballHistoryPersistenceStats {
  fixtures_requested: number;
  results_saved: number;
  fixtures_skipped: number;
  persistence_warnings: D1ApiFootballHistoryPersistenceWarning[];
}

/** Persist independently keyed provider archive fixtures; isolate and skip only bad FK rows. */
export async function persistD1ApiFootballHistoryRows(
  db: D1DatabaseBinding,
  ownerId: string,
  rows: Map<string, D1ApiFootballHistoryRow>,
  historySource: D1ApiFootballHistorySource,
  createId: () => string = () => crypto.randomUUID(),
  onStage: (stage: "MATCHES" | "RESULTS") => void = () => undefined,
): Promise<D1ApiFootballHistoryPersistenceStats> {
  const stats: D1ApiFootballHistoryPersistenceStats = {
    fixtures_requested: rows.size,
    results_saved: 0,
    fixtures_skipped: 0,
    persistence_warnings: [],
  };
  if (rows.size === 0) return stats;

  const skipped = new Set<string>();
  const warnings = new Map<string, D1ApiFootballHistoryPersistenceWarning>();
  const addWarning = (warning: D1ApiFootballHistoryPersistenceWarning) => {
    skipped.add(warning.external_fixture_id);
    if (!warnings.has(warning.external_fixture_id)) warnings.set(warning.external_fixture_id, warning);
  };

  // Set a precise stage before even the preflight reads, so a thrown D1
  // exception cannot fall back to the broad outer scan stage.
  onStage("MATCHES");
  const owner = await db.prepare(
    "SELECT id FROM app_users WHERE id=? LIMIT 1",
  ).bind(ownerId).first<{ id: string }>();
  if (!owner) throw new Error("D1_HISTORY_FK_OWNER_MISSING");

  // Resolve only the provider fixture IDs in this bounded chunk. A full
  // owner/source history scan here would reread every historical API-Football
  // match for every 250-row import chunk and amplify D1 reads on retry.
  const requestedExternalIds = [...rows.keys()];
  const byExternal = new Map<string, string>();
  for (let offset = 0; offset < requestedExternalIds.length; offset += 80) {
    const chunk = requestedExternalIds.slice(offset, offset + 80);
    const existing = await db.prepare(
      "SELECT id,external_id FROM matches WHERE owner_id=? AND source=? AND external_id IN (" +
        chunk.map(() => "?").join(",") + ")",
    ).bind(ownerId, historySource, ...chunk).all<Record<string, unknown>>();
    for (const row of existing.results ?? []) {
      byExternal.set(String(row["external_id"]), String(row["id"]));
    }
  }

  const now = new Date().toISOString();
  const matchStatements: D1Statement[] = [];
  const matchStatementExternalIds: string[] = [];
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
      matchStatementExternalIds.push(externalId);
    }
    matchIdByExternal.set(externalId, matchId);
  }

  const matchBatch = await runD1StatementBatches(db, matchStatements, {
    batchSize: 40,
    pauseMs: 75,
    isolateForeignKeyFailures: true,
    continueOnIsolatedForeignKeyFailures: true,
    operationName: "history_matches",
  });
  for (const failure of matchBatch.failedStatements) {
    const externalId = matchStatementExternalIds[failure.statementOffset];
    if (externalId) {
      addWarning({
        external_fixture_id: externalId,
        stage: "MATCHES",
        code: "FOREIGN_KEY_CONSTRAINT",
        statement_offset: failure.statementOffset,
        detail: failure.error.slice(0, 180),
      });
    }
  }

  // Verify parents after every bounded write. A missing parent is isolated to
  // its fixture, so no result insert is attempted for that fixture.
  const allPairs = [...matchIdByExternal.entries()];
  const persistedMatchOwners = new Map<string, string>();
  for (let offset = 0; offset < allPairs.length; offset += 80) {
    const chunk = allPairs.slice(offset, offset + 80);
    const ids = chunk.map(([, id]) => id);
    const persisted = await db.prepare(
      "SELECT id,owner_id FROM matches WHERE id IN (" + ids.map(() => "?").join(",") + ")",
    ).bind(...ids).all<{ id: string; owner_id: string }>();
    for (const row of persisted.results ?? []) persistedMatchOwners.set(row.id, row.owner_id);
  }

  const validPairs: Array<[string, string]> = [];
  for (const [externalId, matchId] of allPairs) {
    if (skipped.has(externalId)) continue;
    if (persistedMatchOwners.get(matchId) !== ownerId) {
      addWarning({
        external_fixture_id: externalId,
        stage: "MATCHES",
        code: "MATCH_PARENT_MISSING",
      });
      continue;
    }
    validPairs.push([externalId, matchId]);
  }

  onStage("RESULTS");
  const resultStatements: D1Statement[] = [];
  const resultStatementExternalIds: string[] = [];
  for (const [externalId, matchId] of validPairs) {
    const row = rows.get(externalId);
    if (!row) continue;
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
    resultStatementExternalIds.push(externalId);
  }

  const resultBatch = await runD1StatementBatches(db, resultStatements, {
    batchSize: 40,
    pauseMs: 75,
    isolateForeignKeyFailures: true,
    continueOnIsolatedForeignKeyFailures: true,
    operationName: "history_results",
  });
  for (const failure of resultBatch.failedStatements) {
    const externalId = resultStatementExternalIds[failure.statementOffset];
    if (externalId) {
      addWarning({
        external_fixture_id: externalId,
        stage: "RESULTS",
        code: "FOREIGN_KEY_CONSTRAINT",
        statement_offset: failure.statementOffset,
        detail: failure.error.slice(0, 180),
      });
    }
  }

  // Confirm each expected result. The failed statements are excluded even if an
  // older result row exists, because the latest provider observation was not
  // proven to have been persisted.
  const expectedResults = validPairs.filter(([externalId]) => !skipped.has(externalId));
  const persistedResults = new Set<string>();
  for (let offset = 0; offset < expectedResults.length; offset += 80) {
    const chunk = expectedResults.slice(offset, offset + 80);
    const ids = chunk.map(([, id]) => id);
    const result = await db.prepare(
      "SELECT match_id FROM match_results WHERE owner_id=? AND match_id IN (" +
        ids.map(() => "?").join(",") + ")",
    ).bind(ownerId, ...ids).all<{ match_id: string }>();
    for (const row of result.results ?? []) persistedResults.add(row.match_id);
  }

  for (const [externalId, matchId] of expectedResults) {
    if (skipped.has(externalId)) continue;
    if (!persistedResults.has(matchId)) {
      addWarning({
        external_fixture_id: externalId,
        stage: "RESULTS",
        code: "RESULT_ROW_MISSING",
      });
    } else {
      stats.results_saved += 1;
    }
  }

  stats.fixtures_skipped = skipped.size;
  stats.persistence_warnings = [...warnings.values()].slice(0, 10);
  return stats;
}
