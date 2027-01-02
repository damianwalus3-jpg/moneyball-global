import type { D1DatabaseBinding } from "./d1-auth";
import { isConfirmedPrematchProviderQuoteForKickoff } from "../../supabase/functions/_shared/coupon-quote-freshness";
import type { ProviderOddsQuote } from "../../supabase/functions/_shared/provider-odds-validation";
import { isOddsPapiStoredQuoteMappingValid } from "./d1-oddspapi";
import { withD1PreflightReadRetry } from "./d1-preflight-read-retry";

export interface HistoricalPrematchQuoteRow extends Record<string, unknown>, ProviderOddsQuote {
  id: string;
  source_quote_id: string;
  match_id: string;
  odds: number;
  provider: string;
  bookmaker: string;
  suspended: number | boolean;
  phase: string;
  price_timestamp: string;
  provider_polled_at: string;
  captured_at: string;
  mapped_market: string;
  mapped_selection: string;
  raw_quote: string | null;
  record_kind: "BASELINE_CACHE" | "LIVE_OBSERVATION";
}

export const D1_PREMATCH_QUOTE_MATCH_ID_CHUNK_SIZE = 35;

export interface HistoricalPrematchMatch {
  id: string;
  kickoff_at: string | null;
}

/**
 * Load the latest immutable, confirmed pre-match observation for each exact
 * fixture/provider/bookmaker/market/selection tuple.
 *
 * Unlike provider_odds, this append-only history survives quote-cache refreshes.
 * A later suspended/live record supersedes an older pre-match price for the
 * same bookmaker and selection, so an old price is never revived after a
 * recorded suspension. No six-hour freshness limit is applied: every accepted
 * observation must still predate kickoff and have complete, non-future source
 * timestamps.
 */
export async function loadLatestConfirmedPrematchQuoteObservations(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  matches: readonly HistoricalPrematchMatch[],
  nowMs = Date.now(),
): Promise<Map<string, HistoricalPrematchQuoteRow[]>> {
  const output = new Map<string, HistoricalPrematchQuoteRow[]>();
  const kickoffByMatchId = new Map(
    matches
      .filter((match) => {
        const kickoffMs = Date.parse(String(match.kickoff_at ?? ""));
        return Boolean(match.id) && Number.isFinite(kickoffMs) && kickoffMs > nowMs;
      })
      .map((match) => [match.id, String(match.kickoff_at)] as const),
  );
  const matchIds = [...kickoffByMatchId.keys()];
  if (!ownerId || matchIds.length === 0) return output;

  const checkedAt = new Date(nowMs).toISOString();
  for (let offset = 0; offset < matchIds.length; offset += D1_PREMATCH_QUOTE_MATCH_ID_CHUNK_SIZE) {
    const chunk = matchIds.slice(offset, offset + D1_PREMATCH_QUOTE_MATCH_ID_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    let pageOffset = 0;
    while (true) {
      const result = await withD1PreflightReadRetry(() =>
        oddsDb.prepare(
          "WITH ranked_observations AS (" +
            "SELECT o.observation_id AS id,o.source_quote_id,o.match_id,o.provider,o.bookmaker,o.odds," +
              "o.suspended,o.phase,o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote," +
              "o.mapped_market,o.mapped_selection,o.record_kind," +
              "ROW_NUMBER() OVER (" +
                "PARTITION BY o.match_id,o.mapped_market,o.mapped_selection,o.bookmaker,o.provider " +
                "ORDER BY o.provider_polled_at DESC,o.captured_at DESC,o.price_timestamp DESC,o.observation_id DESC" +
              ") AS latest_rank " +
            "FROM provider_odds_observations o INDEXED BY provider_odds_observations_owner_match_latest_idx " +
            "JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
            "WHERE o.owner_id=? AND o.match_id IN (" + placeholders + ") " +
              "AND o.record_kind IN ('BASELINE_CACHE','LIVE_OBSERVATION') " +
              "AND o.captured_at IS NOT NULL AND o.captured_at<=? AND o.captured_at<m.kickoff_at" +
          ") " +
          "SELECT id,source_quote_id,match_id,provider,bookmaker,odds,suspended,phase,price_timestamp," +
            "provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,record_kind " +
          "FROM ranked_observations WHERE latest_rank=1 " +\n            "ORDER BY match_id,mapped_market,mapped_selection,bookmaker,provider,provider_polled_at DESC,captured_at DESC,price_timestamp DESC,id DESC LIMIT 2000 OFFSET ?",
        ).bind(ownerId, ...chunk, checkedAt, pageOffset).all<HistoricalPrematchQuoteRow>(),
      );

      const rows = result.results ?? [];
      for (const row of rows) {
        const kickoffAt = kickoffByMatchId.get(row.match_id);
        if (!kickoffAt) continue;
        const quote = {
          ...row,
          suspended: row.suspended === false || Number(row.suspended) === 0 ? false : true,
        } as HistoricalPrematchQuoteRow;
        if (!isConfirmedPrematchProviderQuoteForKickoff(quote, kickoffAt, nowMs)) continue;
        if (
          String(quote.provider).trim().toLowerCase() === "oddspapi" &&
          !isOddsPapiStoredQuoteMappingValid(quote.raw_quote, quote.mapped_market, quote.mapped_selection)
        ) continue;

        const list = output.get(row.match_id) ?? [];
        list.push(quote);
        output.set(row.match_id, list);
      }

      if (rows.length < 2000) break;
      pageOffset += rows.length;
    }
  }

  for (const list of output.values()) {
    list.sort(comparePrematchObservationRecency);
  }
  return output;
}


/** Compare observed quotes only by timestamps and a stable ID; bookmaker identity has no priority. */
function comparePrematchObservationRecency(
  left: ProviderOddsQuote & { id?: string },
  right: ProviderOddsQuote & { id?: string },
): number {
  const timestamp = (value: unknown) => {
    const parsed = Date.parse(String(value ?? ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return timestamp(right.provider_polled_at) - timestamp(left.provider_polled_at) ||
    timestamp(right.captured_at) - timestamp(left.captured_at) ||
    timestamp(right.price_timestamp) - timestamp(left.price_timestamp) ||
    String(left.id ?? "").localeCompare(String(right.id ?? ""));
}

/**
 * Select the newest confirmed, unsuspended pre-match observation for the
 * exact fixture/market/selection, across every bookmaker. The EV and minimum
 * odds checks are deliberately applied AFTER selection: an older, better
 * looking price must never replace a newer real quote just to pass a gate.
 * This keeps the displayed/decision price honest; coupon eligibility remains
 * controlled by the unchanged probability, odds and EV policy downstream.
 */
export function selectLatestConfirmedPrematchQuoteForExpectedValue<T extends ProviderOddsQuote & { id?: string }>(
  rows: readonly T[],
  probabilityPercent: number,
  kickoffAt: string,
  minimumExpectedValue = 0.03,
  minimumOdds = 1,
  nowMs = Date.now(),
): T | null {
  const valid = rows.filter((row) =>
    isConfirmedPrematchProviderQuoteForKickoff(row, kickoffAt, nowMs),
  );
  if (!Number.isFinite(probabilityPercent) || probabilityPercent <= 0 ||
      probabilityPercent > 100 || !Number.isFinite(minimumExpectedValue) ||
      minimumExpectedValue < 0 || !Number.isFinite(minimumOdds) || minimumOdds < 1) {
    return null;
  }
  valid.sort(comparePrematchObservationRecency);
  return valid[0] ?? null;
}
