import type { D1DatabaseBinding } from "./d1-auth";
import { chunkD1QueryValues, D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";
import { withD1PreflightReadRetry } from "./d1-preflight-read-retry";

export interface D1MarketOddsAuditObservation extends Record<string, unknown> {
  observation_id: string;
  source_quote_id: string;
  match_id: string;
  kickoff_at: string | null;
  home_team: string | null;
  away_team: string | null;
  competition: string | null;
}

interface AuditMatchRow extends Record<string, unknown> {
  id: string;
  kickoff_at: string | null;
  home_team: string | null;
  away_team: string | null;
  competition: string | null;
}

/**
 * Read the day's fixture metadata from the operational DB, then read immutable
 * price observations from the separate ODDS DB. These are separate Cloudflare
 * D1 databases: joining ODDS.provider_odds_observations to DB.matches in a
 * single SQL statement is impossible and causes MARKET_ODDS_AUDIT_QUERY_FAILED.
 *
 * The observation query is owner-scoped, bounded to the requested fixtures,
 * chunked under D1's 100-bind limit, and retried only for idempotent 7429 reads.
 */
export async function readD1MarketOddsAudit(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  date: string,
  limit: number,
): Promise<D1MarketOddsAuditObservation[]> {
  const safeLimit = Math.max(50, Math.min(5000, Math.trunc(limit) || 3000));
  const matchesResult = await withD1PreflightReadRetry(() =>
    db.prepare(
      "SELECT id,kickoff_at,home_team,away_team,competition " +
      "FROM matches WHERE owner_id=? AND kickoff_date=? " +
      "ORDER BY kickoff_at ASC,id ASC LIMIT 5000",
    ).bind(ownerId, date).all<AuditMatchRow>(),
  );
  const matches = new Map<string, AuditMatchRow>();
  for (const match of matchesResult.results ?? []) {
    const id = String(match.id ?? "").trim();
    if (id) matches.set(id, match);
  }
  const matchIds = [...matches.keys()];
  if (!matchIds.length) return [];

  const output: D1MarketOddsAuditObservation[] = [];
  for (const ids of chunkD1QueryValues(matchIds)) {
    const placeholders = ids.map(() => "?").join(",");
    const result = await withD1PreflightReadRetry(() =>
      oddsDb.prepare(
        "SELECT observation_id,source_quote_id,match_id,provider,bookmaker,odds,phase,suspended," +
        "mapped_market,mapped_selection,price_timestamp,provider_polled_at,captured_at,record_kind " +
        "FROM provider_odds_observations WHERE owner_id=? AND match_id IN (" + placeholders + ") " +
        "AND record_kind='LIVE_OBSERVATION' ORDER BY captured_at DESC,observation_id DESC LIMIT " + safeLimit,
      ).bind(ownerId, ...ids).all<Record<string, unknown>>(),
    );
    for (const observation of result.results ?? []) {
      const match = matches.get(String(observation["match_id"] ?? ""));
      if (!match) continue;
      output.push({
        ...observation,
        observation_id: String(observation["observation_id"] ?? ""),
        source_quote_id: String(observation["source_quote_id"] ?? ""),
        match_id: String(observation["match_id"] ?? ""),
        kickoff_at: match.kickoff_at ?? null,
        home_team: match.home_team ?? null,
        away_team: match.away_team ?? null,
        competition: match.competition ?? null,
      });
    }
  }

  return output
    .sort((a, b) =>
      Date.parse(String(b["captured_at"] ?? "")) - Date.parse(String(a["captured_at"] ?? "")) ||
      b.observation_id.localeCompare(a.observation_id),
    )
    .slice(0, safeLimit);
}

/** Keep the relationship between the SQL placeholder count and D1's bind cap explicit. */
export const D1_MARKET_ODDS_AUDIT_MAX_MATCH_IDS_PER_QUERY = D1_QUERY_CHUNK_SIZE;
