import type { D1DatabaseBinding } from "./d1-auth";
import { isConfirmedPrematchProviderQuoteForKickoff } from "../../supabase/functions/_shared/coupon-quote-freshness";
import {
  compareProviderQuotes,
  type ProviderOddsQuote,
} from "../../supabase/functions/_shared/provider-odds-validation";
import { isOddsPapiStoredQuoteMappingValid } from "./d1-oddspapi";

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
  for (let offset = 0; offset < matchIds.length; offset += 70) {
    const chunk = matchIds.slice(offset, offset + 70);
    const placeholders = chunk.map(() => "?").join(",");
    let pageOffset = 0;
    while (true) {
      const result = await oddsDb.prepare(
        "WITH ranked_observations AS (" +
          "SELECT o.observation_id AS id,o.source_quote_id,o.match_id,o.provider,o.bookmaker,o.odds," +
            "o.suspended,o.phase,o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote," +
            "o.mapped_market,o.mapped_selection,o.record_kind," +
            "ROW_NUMBER() OVER (" +
              "PARTITION BY o.match_id,o.provider,o.bookmaker,o.mapped_market,o.mapped_selection " +
              "ORDER BY o.captured_at DESC,o.observation_id DESC" +
            ") AS latest_rank " +
          "FROM provider_odds_observations o " +
          "JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
          "WHERE o.owner_id=? AND o.match_id IN (" + placeholders + ") " +
            "AND o.record_kind IN ('BASELINE_CACHE','LIVE_OBSERVATION') " +
            "AND o.captured_at IS NOT NULL AND o.captured_at<=? AND o.captured_at<m.kickoff_at" +
        ") " +
        "SELECT id,source_quote_id,match_id,provider,bookmaker,odds,suspended,phase,price_timestamp," +
          "provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,record_kind " +
        "FROM ranked_observations WHERE latest_rank=1 " +
        "ORDER BY match_id,captured_at DESC,id DESC LIMIT 2000 OFFSET ?",
      ).bind(ownerId, ...chunk, checkedAt, pageOffset).all<HistoricalPrematchQuoteRow>();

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
    list.sort((left, right) => {
      const timeDelta = Date.parse(String(right.captured_at)) - Date.parse(String(left.captured_at));
      return (Number.isFinite(timeDelta) && timeDelta !== 0 ? timeDelta : 0) ||
        compareProviderQuotes(left, right) ||
        String(left.id).localeCompare(String(right.id));
    });
  }
  return output;
}


/**
 * Select from each bookmaker's latest confirmed pre-match observation for the
 * exact market/selection. EV and MAIN odds floors are unchanged. Recency wins
 * between quotes that clear the financial gates; if none clear, return the
 * newest valid observation so the caller can report the EV/odds rejection
 * without losing the underlying model candidate.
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
  const aboveOddsFloor = valid.filter((row) => Number(row.odds) + Number.EPSILON >= minimumOdds);
  const aboveEvFloor = aboveOddsFloor.filter((row) =>
    (probabilityPercent / 100) * Number(row.odds) - 1 + Number.EPSILON >= minimumExpectedValue,
  );
  const pool = aboveEvFloor.length
    ? aboveEvFloor
    : aboveOddsFloor.length
      ? aboveOddsFloor
      : valid;
  // Keep the existing bookmaker preference first; compareProviderQuotes
  // then prefers the newest observation within the same bookmaker tier.
  pool.sort((left, right) =>
    compareProviderQuotes(left, right) ||
    String(left.id ?? "").localeCompare(String(right.id ?? ""))
  );
  return pool[0] ?? null;
}
