import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../../utils/d1-auth";
import { persistD1ApiFootballHistoryRows } from "../../../../../utils/d1-api-football-history-persistence";
import {
  D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX,
  normalizeD1EuropeanHistoryChunk,
} from "../../../../../utils/d1-european-history-chunk";

export default defineHandler(async event => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!env || !db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const input = await parseJson<{
      scan_date?: string;
      batch_index?: number;
      items?: unknown[];
    }>(request);
    const scanDate = String(input?.scan_date ?? "");
    const batchIndex = Number(input?.batch_index);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(scanDate) ||
      !Number.isSafeInteger(batchIndex) ||
      batchIndex < 0 ||
      batchIndex > 500 ||
      !Array.isArray(input?.items) ||
      input.items.length === 0 ||
      input.items.length > D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX
    ) {
      return jsonResponse({ ok: false, error: "D1_EUROPEAN_HISTORY_CHUNK_INVALID" }, 400);
    }

    const normalized = normalizeD1EuropeanHistoryChunk(input.items);
    const persistenceRows = new Map([...normalized.rows.entries()].map(([externalId, row]) => [
      externalId,
      {
        competition: row.competition,
        country: row.country,
        home_team: row.home_team,
        away_team: row.away_team,
        kickoff_at: row.kickoff_at,
        home_score: row.home_score,
        away_score: row.away_score,
      },
    ]));
    const persisted = await persistD1ApiFootballHistoryRows(
      db,
      user.id,
      persistenceRows,
      "API-Football-History",
    );
    return jsonResponse({
      ok: true,
      scan_date: scanDate,
      batch_index: batchIndex,
      fixtures_received: normalized.fixtures_received,
      eligible_fixtures: normalized.eligible_fixtures,
      results_saved: persisted.results_saved,
      fixtures_skipped: persisted.fixtures_skipped,
      persistence_warnings: persisted.persistence_warnings,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "D1_EUROPEAN_HISTORY_IMPORT_FAILED";
    return jsonResponse({
      ok: false,
      error: "D1_EUROPEAN_HISTORY_IMPORT_FAILED",
      message: message.slice(0, 250),
    }, 503);
  }
});
