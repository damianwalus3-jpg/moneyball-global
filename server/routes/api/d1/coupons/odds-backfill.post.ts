import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";
import { withD1PreflightReadRetry } from "../../../../utils/d1-preflight-read-retry";
import {
  selectHistoricalCouponOddsBackfillQuote,
  normalizeCouponOddsBackfillMarket,
} from "../../../../utils/d1-coupon-odds-backfill";
import type { HistoricalPrematchQuoteRow } from "../../../../utils/d1-historical-coupon-odds";

const EUROPA_SCAN_SOURCE = "API-Football Europe + D1 Poisson";
const LEGACY_COUPON_NOTE = "%EUROPA_NATIVE_TYPE_NO_PRICE_V1%";
const MAX_LEGS_PER_RUN = 100;

interface CouponOddsBackfillCursor {
  coupon_created_at: string;
  coupon_id: string;
  leg_number: number;
}

interface CouponOddsBackfillTarget extends Record<string, unknown> {
  coupon_id: string;
  coupon_created_at: string;
  coupon_type: string;
  coupon_notes: string;
  leg_id: string;
  match_id: string;
  market: string | null;
  selection: string | null;
  kickoff_at: string;
  leg_number: number;
}

async function readTargets(
  db: D1DatabaseBinding,
  ownerId: string,
  cursor: CouponOddsBackfillCursor | null,
): Promise<CouponOddsBackfillTarget[]> {
  const cursorSql = cursor
    ? "AND (c.created_at>? OR (c.created_at=? AND c.id>?) OR " +
      "(c.created_at=? AND c.id=? AND l.leg_number>?)) "
    : "";
  const bindings: (string | number)[] = [ownerId, LEGACY_COUPON_NOTE, EUROPA_SCAN_SOURCE];
  if (cursor) {
    bindings.push(
      cursor.coupon_created_at,
      cursor.coupon_created_at,
      cursor.coupon_id,
      cursor.coupon_created_at,
      cursor.coupon_id,
      cursor.leg_number,
    );
  }
  bindings.push(MAX_LEGS_PER_RUN + 1);
  const result = await withD1PreflightReadRetry(() => db.prepare(
    "SELECT c.id AS coupon_id,c.created_at AS coupon_created_at,c.coupon_type," +
      "COALESCE(c.notes,'') AS coupon_notes,l.id AS leg_id," +
      "COALESCE(NULLIF(l.match_id,''),p.match_id) AS match_id," +
      "COALESCE(NULLIF(upper(trim(l.prediction_type)),''),NULLIF(upper(trim(p.market)),'')) AS market," +
      "COALESCE(NULLIF(NULLIF(upper(trim(l.pick)),''),'—')," +
        "NULLIF(NULLIF(upper(trim(p.selection)),''),'—')) AS selection," +
      "m.kickoff_at,l.leg_number " +
    "FROM coupons c " +
    "JOIN scan_runs sr ON sr.id=c.scan_run_id AND sr.owner_id=c.owner_id " +
    "JOIN coupon_legs l ON l.coupon_id=c.id AND l.owner_id=c.owner_id " +
    "LEFT JOIN predictions p ON p.id=l.prediction_id AND p.owner_id=l.owner_id " +
    "JOIN matches m ON m.id=COALESCE(NULLIF(l.match_id,''),p.match_id) AND m.owner_id=c.owner_id " +
    "WHERE c.owner_id=? AND upper(trim(COALESCE(c.source_class,'')))='PAPER' " +
      "AND c.coupon_type IN ('MAIN','MEGA','JACKPOT','TADZIA') " +
      "AND c.notes LIKE ? AND sr.source=? AND l.odds IS NULL " +
      "AND c.created_at IS NOT NULL AND m.kickoff_at IS NOT NULL " +
      cursorSql +
    "ORDER BY c.created_at ASC,c.id ASC,l.leg_number ASC LIMIT ?",
  ).bind(...bindings).all<CouponOddsBackfillTarget>());

  return result.results ?? [];
}

async function readCouponCreationTimeObservations(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  targets: readonly CouponOddsBackfillTarget[],
): Promise<Map<string, HistoricalPrematchQuoteRow[]>> {
  const matchIds = [...new Set(targets.map(target => target.match_id).filter(Boolean))];
  const output = new Map<string, HistoricalPrematchQuoteRow[]>();
  if (!matchIds.length) return output;

  const createdAt = String(targets[0]?.coupon_created_at ?? "");
  const createdAtMs = Date.parse(createdAt);
  if (!Number.isFinite(createdAtMs)) return output;

  // This is intentionally an as-of query. A later suspension, live quote or
  // price refresh must not rewrite what was knowable when the legacy coupon
  // was created. We rank each bookmaker independently, then compare books.
  for (let offset = 0; offset < matchIds.length; offset += 35) {
    const chunk = matchIds.slice(offset, offset + 35);
    const placeholders = chunk.map(() => "?").join(",");
    const result = await withD1PreflightReadRetry(() => oddsDb.prepare(
      "WITH ranked_observations AS (" +
        "SELECT o.observation_id AS id,o.source_quote_id,o.match_id,o.provider,o.bookmaker,o.odds," +
          "o.suspended,o.phase,o.price_timestamp,o.provider_polled_at,o.captured_at,o.raw_quote," +
          "o.mapped_market,o.mapped_selection,o.record_kind," +
          "ROW_NUMBER() OVER (" +
            "PARTITION BY o.match_id,o.mapped_market,o.mapped_selection,o.bookmaker,o.provider " +
            "ORDER BY o.provider_polled_at DESC,o.captured_at DESC,o.price_timestamp DESC,o.observation_id DESC" +
          ") AS latest_rank " +
        "FROM provider_odds_observations o INDEXED BY provider_odds_observations_owner_match_time_idx " +
        "JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
        "WHERE o.owner_id=? AND o.match_id IN (" + placeholders + ") " +
          "AND o.record_kind IN ('BASELINE_CACHE','LIVE_OBSERVATION') " +
          "AND o.captured_at IS NOT NULL AND o.captured_at<=?" +
      ") " +
      "SELECT id,source_quote_id,match_id,provider,bookmaker,odds,suspended,phase,price_timestamp," +
        "provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,record_kind " +
      "FROM ranked_observations WHERE latest_rank=1 " +
      "ORDER BY match_id,mapped_market,mapped_selection,provider_polled_at DESC,captured_at DESC," +
        "price_timestamp DESC,id DESC LIMIT 2000",
    ).bind(ownerId, ...chunk, createdAt).all<HistoricalPrematchQuoteRow>());

    for (const raw of result.results ?? []) {
      const row = {
        ...raw,
        id: String(raw.id ?? ""),
        source_quote_id: String(raw.source_quote_id ?? ""),
        match_id: String(raw.match_id ?? ""),
        odds: Number(raw.odds),
        provider: String(raw.provider ?? ""),
        bookmaker: String(raw.bookmaker ?? ""),
        suspended: raw.suspended === false || Number(raw.suspended) === 0 ? false : true,
        phase: String(raw.phase ?? ""),
        price_timestamp: String(raw.price_timestamp ?? ""),
        provider_polled_at: String(raw.provider_polled_at ?? ""),
        captured_at: String(raw.captured_at ?? ""),
        mapped_market: String(raw.mapped_market ?? ""),
        mapped_selection: String(raw.mapped_selection ?? ""),
        raw_quote: raw.raw_quote == null ? null : String(raw.raw_quote),
        record_kind: raw.record_kind,
      } as HistoricalPrematchQuoteRow;
      if (!row.id || !row.match_id) continue;
      const list = output.get(row.match_id) ?? [];
      list.push(row);
      output.set(row.match_id, list);
    }
  }
  return output;
}

async function persistBackfillQuote(
  db: D1DatabaseBinding,
  ownerId: string,
  target: CouponOddsBackfillTarget,
  quote: HistoricalPrematchQuoteRow,
): Promise<boolean> {
  const quoteId = String(quote.source_quote_id ?? "").trim() || String(quote.id);
  const policy = "EUROPA_HISTORICAL_AT_COUPON_CREATION_V1:" + quote.record_kind;
  const result = await db.prepare(
    "UPDATE coupon_legs SET odds=?,odds_source=?,odds_bookmaker=?,odds_quote_id=?," +
      "odds_captured_at=?,odds_provider_polled_at=?,odds_price_timestamp=?," +
      "odds_snapshot_policy=? " +
    "WHERE owner_id=? AND id=? AND coupon_id=? AND odds IS NULL " +
      "AND COALESCE(NULLIF(coupon_legs.match_id,'')," +
        "(SELECT p.match_id FROM predictions p WHERE p.owner_id=coupon_legs.owner_id " +
          "AND p.id=coupon_legs.prediction_id LIMIT 1))=? " +
      "AND EXISTS (" +
        "SELECT 1 FROM coupons c JOIN scan_runs sr ON sr.id=c.scan_run_id AND sr.owner_id=c.owner_id " +
        "WHERE c.id=coupon_legs.coupon_id AND c.owner_id=coupon_legs.owner_id " +
          "AND upper(trim(COALESCE(c.source_class,'')))='PAPER' " +
          "AND c.coupon_type IN ('MAIN','MEGA','JACKPOT','TADZIA') " +
          "AND c.notes LIKE ? AND sr.source=? AND c.created_at=?" +
      ")",
  ).bind(
    Number(quote.odds),
    String(quote.provider),
    String(quote.bookmaker),
    quoteId,
    String(quote.captured_at),
    String(quote.provider_polled_at),
    String(quote.price_timestamp),
    policy,
    ownerId,
    target.leg_id,
    target.coupon_id,
    target.match_id,
    LEGACY_COUPON_NOTE,
    EUROPA_SCAN_SOURCE,
    target.coupon_created_at,
  ).run();

  if (!result.success) {
    throw new Error(String(result.error ?? "COUPON_ODDS_BACKFILL_WRITE_FAILED"));
  }
  return Number(result.meta?.changes ?? 0) === 1;
}

export default defineHandler(async event => {
  const request = event.req as unknown as Request;
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const body = await parseJson<Record<string, unknown>>(request);
    const rawCursor = body?.["cursor"];
    let cursor: CouponOddsBackfillCursor | null = null;
    if (rawCursor != null) {
      if (!rawCursor || typeof rawCursor !== "object" || Array.isArray(rawCursor)) {
        return jsonResponse({ ok: false, error: "INVALID_BACKFILL_CURSOR" }, 400);
      }
      const value = rawCursor as Record<string, unknown>;
      const createdAt = String(value["coupon_created_at"] ?? "").trim();
      const couponId = String(value["coupon_id"] ?? "").trim();
      const legNumber = Number(value["leg_number"]);
      if (!Number.isFinite(Date.parse(createdAt)) || !couponId ||
          !Number.isInteger(legNumber) || legNumber < 0) {
        return jsonResponse({ ok: false, error: "INVALID_BACKFILL_CURSOR" }, 400);
      }
      cursor = { coupon_created_at: createdAt, coupon_id: couponId, leg_number: legNumber };
    }

    const targetsWithSentinel = await readTargets(db, user.id, cursor);
    const hasMore = targetsWithSentinel.length > MAX_LEGS_PER_RUN;
    const targets = targetsWithSentinel.slice(0, MAX_LEGS_PER_RUN);
    const lastTarget = targets[targets.length - 1];
    const nextCursor = hasMore && lastTarget ? {
      coupon_created_at: lastTarget.coupon_created_at,
      coupon_id: lastTarget.coupon_id,
      leg_number: Number(lastTarget.leg_number),
    } : null;
    if (!targets.length) {
      return jsonResponse({
        ok: true,
        eligible_legs: 0,
        checked_legs: 0,
        updated_legs: 0,
        no_historical_quote: 0,
        invalid_market: 0,
        already_filled: 0,
        write_errors: 0,
        has_more: false,
        next_cursor: null,
        combined_odds_recalculated: false,
        bankroll_changed: false,
        settlement_status_changed: false,
      });
    }

    const groups = new Map<string, CouponOddsBackfillTarget[]>();
    for (const target of targets) {
      const group = groups.get(target.coupon_id) ?? [];
      group.push(target);
      groups.set(target.coupon_id, group);
    }

    let updatedLegs = 0;
    let noHistoricalQuote = 0;
    let invalidMarket = 0;
    let alreadyFilled = 0;
    let writeErrors = 0;

    // One bounded historical read per coupon gives every leg the same exact
    // coupon-created-at cutoff and avoids per-leg provider/database fan-out.
    for (const group of groups.values()) {
      let observations: Map<string, HistoricalPrematchQuoteRow[]>;
      try {
        observations = await readCouponCreationTimeObservations(oddsDb, user.id, group);
      } catch {
        writeErrors += group.length;
        continue;
      }

      for (const target of group) {
        const market = normalizeCouponOddsBackfillMarket(target.market);
        const selection = String(target.selection ?? "").trim().toUpperCase();
        if (!market || !selection) {
          invalidMarket++;
          continue;
        }
        const quote = selectHistoricalCouponOddsBackfillQuote(
          observations.get(target.match_id) ?? [],
          {
            market,
            selection,
            kickoff_at: target.kickoff_at,
            coupon_created_at: target.coupon_created_at,
          },
        );
        if (!quote) {
          noHistoricalQuote++;
          continue;
        }
        try {
          const saved = await persistBackfillQuote(db, user.id, target, quote);
          if (saved) updatedLegs++;
          else alreadyFilled++;
        } catch {
          writeErrors++;
        }
      }
    }

    return jsonResponse({
      ok: true,
      eligible_legs: targets.length,
      checked_legs: targets.length,
      updated_legs: updatedLegs,
      no_historical_quote: noHistoricalQuote,
      invalid_market: invalidMarket,
      already_filled: alreadyFilled,
      write_errors: writeErrors,
      has_more: hasMore,
      next_cursor: nextCursor,
      combined_odds_recalculated: false,
      bankroll_changed: false,
      settlement_status_changed: false,
    });
  } catch (error) {
    console.error("[coupon-odds-backfill] request failed", {
      detail: error instanceof Error ? error.message.slice(0, 180) : "unknown",
    });
    return jsonResponse({ ok: false, error: "COUPON_ODDS_BACKFILL_FAILED" }, 503);
  }
});
