import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
  type D1Statement,
} from "../../../../utils/d1-auth";
import { D1_MATCHES_SELECT, d1MatchesSelectBindings } from "../../../../utils/d1-match-page";
import { readD1ScanCompletion } from "../../../../utils/d1-scan-completion";
import {
  EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
  mergeEuropeanArchiveHistory,
  readD1EuropeanArchiveHistory,
} from "../../../../utils/d1-european-archive-history";
import {
  getOwnerVerifiedHistorySources,
  getOwnerVerifiedHistoryStartAt,
  isEligibleOwnerVerifiedHistoryRecord,
} from "../../../../utils/d1-owner-history-eligibility";
import {
  calculatePoissonPicks,
  modelCoverage,
  summarizeTeamForm,
  type HistoricalMatchRow,
  type TeamFormSummary,
} from "../../../../utils/d1-prediction-engine";
import {
  findFrozenPredictionQuote,
  type ExistingPredictionQuote,
} from "../../../../utils/d1-odds-lock";
import { classifyD1ScanMarketDecision } from "../../../../utils/d1-scan-market-diagnostics";
import {
  compareProviderQuoteRecency,
  isFreshConfirmedProviderQuote,
  selectLatestFreshProviderQuote,
  type ProviderOddsQuote,
} from "../../../../../supabase/functions/_shared/provider-odds-validation";
import { selectConfirmedPrematchProviderQuoteForExpectedValue } from "../../../../../supabase/functions/_shared/coupon-quote-freshness";
import { loadLatestConfirmedPrematchQuoteObservations } from "../../../../utils/d1-historical-coupon-odds";
import {
  isActiveCouponGenerationModelVersion,
  isEligibleEuropeanMatch,
  isKickoffToday,
} from "../../../../../src/lib/domain";
import { brusselsDayKey } from "../../../../../src/lib/time";
import { classifyD1ApiFootballCooldownReadError, getSafeD1ApiFootballCooldownErrorDetail } from "../../../../utils/d1-api-football-circuit-breaker";
import { calculateQuoteMetrics } from "../../../../../src/lib/quote-metrics";
import { withD1PreflightReadRetry } from "../../../../utils/d1-preflight-read-retry";
import { buildD1CouponLinkedPredictionsQuery } from "../../../../utils/d1-coupon-linked-predictions-query";
import {
  buildEuropeanPendingPredictionQuery,
  EUROPEAN_COUPON_MODEL_VERSION,
} from "../../../../utils/d1-european-pending-predictions";

const MODEL_VERSION = EUROPEAN_COUPON_MODEL_VERSION;
const MODEL_RECENCY_HALF_LIFE_DAYS = 730;
const STAKE_EUR = 5;
const MAX_MATCH_IDS_PER_QUERY = 20;
const MAX_COUPON_LINK_IDS_PER_QUERY = 40;
const MAX_QUOTES_PER_MATCH_QUERY = 2000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;


type MatchRow = Record<string, unknown> & {
  id: string;
  source: string;
  competition: string | null;
  country: string | null;
  gender: string | null;
  home_team: string;
  away_team: string;
  kickoff_at: string | null;
  status: string;
};

type PredictionRow = ExistingPredictionQuote & Record<string, unknown> & {
  owner_id: string;
  confidence: string | null;
  rationale: string | null;
  data_source: string | null;
  decision_status: string | null;
  source_class: string | null;
  prediction_type?: string | null;
  pick?: string | null;
  selection_status?: string | null;
  stake?: number | null;
  potential_return?: number | null;
  scan_run_id?: string | null;
};

type ProviderOddsRow = ProviderOddsQuote & {
  id: string;
  match_id: string;
  odds: number;
  provider: string;
  bookmaker: string;
  phase: string;
  suspended: number | boolean;
  mapped_market: string;
  mapped_selection: string;
  captured_at: string;
  provider_polled_at: string;
  price_timestamp: string;
  source_quote_id?: string | null;
  record_kind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" | null;
};

type PredictionStore = {
  name: "main" | "a" | "b";
  db: D1DatabaseBinding;
};

function parseCoverage(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Invalid legacy JSON is treated as empty evidence and rebuilt below.
    }
  }
  return {};
}

function formSnapshot(form: TeamFormSummary): Record<string, unknown> {
  return Object.fromEntries(Object.entries(form).filter(([key]) => key !== "recent_matches"));
}

function formLabel(form: TeamFormSummary): string {
  return form.wins + "W-" + form.draws + "D-" + form.losses + "L, gole " +
    form.goals_for + ":" + form.goals_against + " (" + form.matches + " meczów)";
}

function quoteOption(quote: ProviderOddsRow) {
  return {
    id: String(quote.id),
    odds: Number(quote.odds),
    provider: String(quote.provider),
    bookmaker: String(quote.bookmaker),
    phase: String(quote.phase),
    suspended: quote.suspended === true || Number(quote.suspended) === 1,
    mapped_market: String(quote.mapped_market),
    mapped_selection: String(quote.mapped_selection),
    captured_at: String(quote.captured_at),
    provider_polled_at: String(quote.provider_polled_at),
    price_timestamp: String(quote.price_timestamp),
    ...(quote.source_quote_id ? { source_quote_id: String(quote.source_quote_id) } : {}),
    ...(quote.record_kind === "BASELINE_CACHE" || quote.record_kind === "LIVE_OBSERVATION"
      ? { record_kind: quote.record_kind }
      : {}),
  };
}

function quoteFingerprint(options: ReturnType<typeof quoteOption>[]): string {
  return JSON.stringify(options.map(option => [
    option.id, option.odds, option.provider, option.bookmaker, option.phase,
    option.suspended, option.mapped_market, option.mapped_selection,
    option.captured_at, option.provider_polled_at, option.price_timestamp,
    option.source_quote_id ?? null, option.record_kind ?? null,
  ]));
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function readVerifiedHistory(
  db: D1DatabaseBinding,
  ownerId: string,
): Promise<HistoricalMatchRow[]> {
  const sources = getOwnerVerifiedHistorySources("europe");
  const sourcePlaceholders = sources.map(() => "?").join(",");
  const historyStartAt = getOwnerVerifiedHistoryStartAt("europe");
  const result = await db.prepare(
    "SELECT m.id,m.source,m.external_id,m.gender,m.home_team,m.away_team,m.competition,m.country," +
      "COALESCE(r.finished_at,m.kickoff_at) AS kickoff_at,r.home_score,r.away_score " +
      "FROM match_results r JOIN matches m ON m.id=r.match_id AND m.owner_id=r.owner_id " +
      "WHERE r.owner_id=? AND r.verified=1 AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL " +
      "AND lower(trim(COALESCE(m.gender,''))) IN ('men','male','m','mens','men senior') " +
      "AND lower(trim(COALESCE(m.source,''))) IN (" + sourcePlaceholders + ") " +
      "AND m.country IS NOT NULL AND trim(m.country)!='' AND m.competition IS NOT NULL AND trim(m.competition)!='' " +
      "AND (r.finished_at>=? OR (r.finished_at IS NULL AND m.kickoff_at>=?)) " +
      "ORDER BY COALESCE(r.finished_at,m.kickoff_at) DESC LIMIT 5000",
  ).bind(ownerId, ...sources, historyStartAt, historyStartAt).all<Record<string, unknown>>();

  return (result.results ?? [])
    .filter(isEligibleOwnerVerifiedHistoryRecord)
    .map(row => ({
      id: String(row["id"]),
      home_team: String(row["home_team"]),
      away_team: String(row["away_team"]),
      competition: String(row["competition"]),
      country: String(row["country"]),
      kickoff_at: row["kickoff_at"] == null ? null : String(row["kickoff_at"]),
      home_score: Number(row["home_score"]),
      away_score: Number(row["away_score"]),
      source_type: "OWNER_VERIFIED" as const,
    }));
}

async function readCurrentQuotes(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
  nowMs: number,
): Promise<Map<string, ProviderOddsRow[]>> {
  const output = new Map<string, ProviderOddsRow[]>();
  const capturedSince = new Date(nowMs - SIX_HOURS_MS).toISOString();
  for (let offset = 0; offset < matchIds.length; offset += MAX_MATCH_IDS_PER_QUERY) {
    const chunk = matchIds.slice(offset, offset + MAX_MATCH_IDS_PER_QUERY);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => "?").join(",");
    let pageOffset = 0;
    while (true) {
      const result = await oddsDb.prepare(
        "SELECT id,match_id,provider,bookmaker,odds,suspended,phase,price_timestamp,provider_polled_at," +
          "captured_at,mapped_market,mapped_selection FROM provider_odds " +
          "WHERE owner_id=? AND match_id IN (" + placeholders + ") AND captured_at>=? " +
          "ORDER BY match_id,captured_at DESC,id DESC LIMIT " + MAX_QUOTES_PER_MATCH_QUERY + " OFFSET ?",
      ).bind(ownerId, ...chunk, capturedSince, pageOffset).all<ProviderOddsRow>();
      const rows = result.results ?? [];
      for (const row of rows) {
        const quote = {
          ...row,
          suspended: row.suspended === false || Number(row.suspended) === 0 ? false : true,
        } as ProviderOddsRow;
        if (!isFreshConfirmedProviderQuote(quote, nowMs)) continue;
        const current = output.get(row.match_id) ?? [];
        current.push(quote);
        output.set(row.match_id, current);
      }
      if (rows.length < MAX_QUOTES_PER_MATCH_QUERY) break;
      pageOffset += rows.length;
    }
  }
  for (const quotes of output.values()) quotes.sort(compareProviderQuoteRecency);
  return output;
}

async function readPredictionRows(
  stores: PredictionStore[],
  ownerId: string,
  matchIds: string[],
  onStoreRead?: (storeName: PredictionStore["name"]) => void,
): Promise<Array<PredictionRow & { storage: PredictionStore["name"] }>> {
  const output: Array<PredictionRow & { storage: PredictionStore["name"] }> = [];
  for (let offset = 0; offset < matchIds.length; offset += MAX_MATCH_IDS_PER_QUERY) {
    const chunk = matchIds.slice(offset, offset + MAX_MATCH_IDS_PER_QUERY);
    if (!chunk.length) continue;
    const query = buildEuropeanPendingPredictionQuery(ownerId, chunk);
    if (!query) continue;
    // Read one prediction shard at a time. Parallel reads across main/A/B
    // caused a burst on the same D1 account immediately after a scan.
    for (let storeIndex = 0; storeIndex < stores.length; storeIndex += 1) {
      const store = stores[storeIndex]!;
      onStoreRead?.(store.name);
      const rows = await withD1PreflightReadRetry(async () => {
        const result = await store.db.prepare(query.sql)
          .bind(...query.bindings).all<Record<string, unknown>>();
        if (!result.success) {
          const failed = result as typeof result & { error?: string };
          throw new Error(String(failed.error ?? "D1_PENDING_PREDICTIONS_QUERY_FAILED"));
        }
        return result;
      });
      output.push(...(rows.results ?? []).map(row => ({
        ...row,
        id: String(row["id"]),
        owner_id: String(row["owner_id"]),
        match_id: String(row["match_id"]),
        model_version: String(row["model_version"] ?? ""),
        market: String(row["market"] ?? ""),
        selection: String(row["selection"] ?? "—"),
        probability: row["probability"] == null ? null : Number(row["probability"]),
        confidence: row["confidence"] == null ? null : String(row["confidence"]),
        verdict: String(row["verdict"] ?? "ODRZUCONY"),
        rejection_reason: row["rejection_reason"] == null ? null : String(row["rejection_reason"]),
        rationale: row["rationale"] == null ? null : String(row["rationale"]),
        created_at: String(row["created_at"] ?? ""),
        odds: row["odds"] == null ? null : Number(row["odds"]),
        settlement_status: String(row["settlement_status"] ?? "pending"),
        verified: row["verified"] === true || Number(row["verified"]) === 1,
        data_coverage: row["data_coverage"] as Record<string, unknown> | string | null,
        data_source: row["data_source"] == null ? null : String(row["data_source"]),
        decision_status: row["decision_status"] == null ? null : String(row["decision_status"]),
        source_class: row["source_class"] == null ? null : String(row["source_class"]),
        prediction_type: row["prediction_type"] == null ? null : String(row["prediction_type"]),
        pick: row["pick"] == null ? null : String(row["pick"]),
        selection_status: row["selection_status"] == null ? null : String(row["selection_status"]),
        stake: row["stake"] == null ? null : Number(row["stake"]),
        potential_return: row["potential_return"] == null ? null : Number(row["potential_return"]),
        scan_run_id: row["scan_run_id"] == null ? null : String(row["scan_run_id"]),
        storage: store.name,
      })) as Array<PredictionRow & { storage: PredictionStore["name"] }>);
      if (storeIndex < stores.length - 1 || offset + chunk.length < matchIds.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  }
  return output;
}

async function readCouponLinkedPredictionIds(
  db: D1DatabaseBinding,
  ownerId: string,
  predictionIds: string[],
): Promise<Set<string>> {
  const linked = new Set<string>();
  const uniqueIds = [...new Set(predictionIds.map(value => String(value).trim()).filter(Boolean))];
  for (let offset = 0; offset < uniqueIds.length; offset += MAX_COUPON_LINK_IDS_PER_QUERY) {
    const chunk = uniqueIds.slice(offset, offset + MAX_COUPON_LINK_IDS_PER_QUERY);
    const query = buildD1CouponLinkedPredictionsQuery(ownerId, chunk);
    if (!query) continue;
    const result = await withD1PreflightReadRetry(async () => {
      const current = await db.prepare(query.sql).bind(...query.bindings)
        .all<{ prediction_id: string }>();
      if (!current.success) {
        const failed = current as typeof current & { error?: string };
        throw new Error(String(failed.error ?? "D1_COUPON_LINKS_QUERY_FAILED"));
      }
      return current;
    });
    for (const row of result.results ?? []) {
      const id = String(row.prediction_id ?? "").trim();
      if (id) linked.add(id);
    }
    if (offset + chunk.length < uniqueIds.length) {
      // The coupon-link read shares the main D1 database with matches/history.
      // Pace chunks so a just-completed scan can release its resource window.
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  return linked;
}

function predictionMarketType(market: string): string {
  return market === "DOUBLE_CHANCE" ? "DC" : market;
}

function rejectionMessage(reason: string | null): string | null {
  if (!reason) return null;
  const messages: Record<string, string> = {
    MODEL_NOT_CALCULATED: "Brak minimum 3 zweryfikowanych wyników każdej drużyny — model nie wyliczył prognozy.",
    INSUFFICIENT_HISTORY: "Za mało zweryfikowanej historii: wymagane minimum 10 meczów każdej drużyny i pokrycie co najmniej 55%.",
    PROBABILITY_BELOW_THRESHOLD: "Prawdopodobieństwo modelu nie przekracza 65%.",
    NO_FRESH_QUOTE: "Nie znaleziono nowej aktualizacji kursu dla dokładnego rynku i selekcji; skan EUROPA może nadal użyć ostatniej potwierdzonej obserwacji sprzed rozpoczęcia meczu.",
    EV_BELOW_THRESHOLD: "Nowa wycena nie zapewnia wymaganego EV +3%; zachowany kurs przedmeczowy nadal pozostaje dostępny do oceny kuponu.",
  };
  return messages[reason] ?? reason;
}

function buildRetryQuoteFields(
  existingCoverage: Record<string, unknown>,
  matchingQuotes: ProviderOddsRow[],
  market: string,
  selection: string,
  kickoffAt: string,
  now: string,
) {
  // Select the latest confirmed prematch observation across every bookmaker,
  // not merely quotes captured in the last six hours. Fresh provider-cache rows
  // and immutable historical rows are compared by source timestamps together.
  const selected = matchingQuotes.length
    ? selectConfirmedPrematchProviderQuoteForExpectedValue(
        matchingQuotes, 100, kickoffAt, 0, 1, Date.parse(now),
      ) as ProviderOddsRow | null
    : null;
  const orderedOptions = matchingQuotes.map(quoteOption);
  const primary = selected ? quoteOption(selected) : null;
  const options = primary
    ? [primary, ...orderedOptions.filter(option => option.id !== primary.id)].slice(0, 30)
    : [];
  const fingerprint = quoteFingerprint(options);
  const previousFingerprint = String(existingCoverage["coupon_retry_quote_fingerprint"] ?? "");
  const checkedAt = previousFingerprint === fingerprint
    ? String(existingCoverage["coupon_retry_quote_checked_at"] ?? now)
    : now;

  return {
    selected,
    coverage: {
      coupon_retry_quote_status: selected
        ? selected.record_kind ? "CONFIRMED_PREMATCH" : "FRESH_CONFIRMED"
        : "NO_FRESH_QUOTE",
      coupon_retry_quote_source: "D1_PROVIDER_ODDS_REFRESH_V1",
      coupon_retry_quote_market: market,
      coupon_retry_quote_selection: selection,
      coupon_retry_quote_checked_at: checkedAt,
      coupon_retry_quote_fingerprint: fingerprint,
      coupon_retry_quote_options_complete: matchingQuotes.length <= 30,
      coupon_retry_quote_options: options,
      coupon_retry_quote_id: selected ? String(selected.id) : null,
      coupon_retry_quote_odds: selected ? Number(selected.odds) : null,
      coupon_retry_quote_provider: selected ? String(selected.provider) : null,
      coupon_retry_quote_bookmaker: selected ? String(selected.bookmaker) : null,
      coupon_retry_quote_captured_at: selected ? String(selected.captured_at) : null,
      coupon_retry_quote_provider_polled_at: selected ? String(selected.provider_polled_at) : null,
      coupon_retry_quote_price_timestamp: selected ? String(selected.price_timestamp) : null,
      coupon_retry_quote_phase: selected ? String(selected.phase) : null,
      coupon_retry_quote_suspended: selected ? false : null,
    },
  };
}

function buildPredictionCoverage(
  existing: Record<string, unknown>,
  home: TeamFormSummary,
  away: TeamFormSummary,
  coveragePercent: number,
  pick: ReturnType<typeof calculatePoissonPicks>[number],
  retryQuoteCoverage: Record<string, unknown>,
  firstQuote: ProviderOddsRow | null,
  now: string,
): Record<string, unknown> {
  const current = { ...existing };
  const existingLocked = Boolean(current["odds_locked"]) ||
    (typeof current["odds_quote_id"] === "string" && String(current["odds_quote_id"]).trim().length > 0);
  const newFirstQuote = !existingLocked && firstQuote;
  const lockFields = newFirstQuote ? {
    market_odds: true,
    odds_status: "CONFIRMED",
    odds_source: String(firstQuote.provider),
    odds_bookmaker: String(firstQuote.bookmaker),
    odds_bookmaker_selection_policy: "LATEST_FRESH_PREMATCH_ACROSS_BOOKMAKERS",
    odds_captured_at: String(firstQuote.captured_at),
    odds_provider_polled_at: String(firstQuote.provider_polled_at),
    odds_price_timestamp: String(firstQuote.price_timestamp),
    odds_phase: String(firstQuote.phase),
    odds_suspended: false,
    odds_source_url: null,
    odds_locked: true,
    odds_lock_policy: "FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
    odds_locked_at: now,
    odds_quote_id: String(firstQuote.id),
  } : {};

  return {
    ...current,
    fixture_scope: "europe",
    global_analysis_only: false,
    history_scope_policy: "EUROPEAN_COUNTRY_SCOPE",
    model_source_type: "D1_VERIFIED_HISTORY_POISSON",
    model_method: pick.model_method,
    model_coverage: coveragePercent,
    home_history_matches: home.matches,
    away_history_matches: away.matches,
    home_form: formSnapshot(home),
    away_form: formSnapshot(away),
    history_source: (home.archive_matches + away.archive_matches) > 0
      ? "D1_VERIFIED_MATCH_RESULTS+EUROPEAN_SEASON_ARCHIVE"
      : "D1_VERIFIED_MATCH_RESULTS",
    history_start_date: getOwnerVerifiedHistoryStartAt("europe").slice(0, 10),
    history_matches_per_team: EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
    home_archive_history_matches: home.archive_matches,
    away_archive_history_matches: away.archive_matches,
    expected_home_goals: pick.expected_home_goals,
    expected_away_goals: pick.expected_away_goals,
    expected_total_goals: pick.expected_total_goals,
    ev_percent: newFirstQuote ? calculateQuoteMetrics(pick.probability, Number(firstQuote.odds), STAKE_EUR).ev_percent : current["ev_percent"] ?? null,
    ...lockFields,
    ...retryQuoteCoverage,
  };
}

export default defineHandler(async event => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !oddsDb || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  let diagnosticStage = "SESSION_LOOKUP";
  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const body = await parseJson<Record<string, unknown>>(request);
    const scanRunId = String(body?.["scan_run_id"] ?? "").trim();
    if (!scanRunId) return jsonResponse({ ok: false, error: "SCAN_RUN_ID_REQUIRED" }, 400);

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const today = brusselsDayKey(new Date(nowMs));
    diagnosticStage = "SCAN_RUN_LOOKUP";
    const scan = await db.prepare(
      "SELECT id,source,status,scan_date,notes FROM scan_runs WHERE owner_id=? AND id=? LIMIT 1",
    ).bind(user.id, scanRunId).first<Record<string, unknown>>();
    if (!scan || String(scan["scan_date"] ?? "") !== today ||
        String(scan["source"] ?? "") !== "API-Football Europe + D1 Poisson" ||
        String(scan["status"] ?? "").toLowerCase() !== "completed" ||
        !readD1ScanCompletion(scan["notes"], scan["status"], "europe").automaticCouponGenerationReady) {
      return jsonResponse({ ok: false, error: "EUROPE_SCAN_NOT_READY" }, 409);
    }

    diagnosticStage = "MATCHES_QUERY";
    const matchResult = await db.prepare(D1_MATCHES_SELECT)
      .bind(...d1MatchesSelectBindings(user.id, today)).all<Record<string, unknown>>();
    const matches = (matchResult.results ?? [])
      .filter(row => isEligibleEuropeanMatch(row as never))
      .filter(row => String(row["status"] ?? "").toLowerCase() === "scheduled")
      .filter(row => typeof row["kickoff_at"] === "string" &&
        Date.parse(String(row["kickoff_at"])) > nowMs && isKickoffToday(String(row["kickoff_at"]), nowMs)) as MatchRow[];
    if (!matches.length) {
      return jsonResponse({
        ok: true, scan_run_id: scanRunId, matches_checked: 0,
        predictions_checked: 0, predictions_refreshed: 0, predictions_created: 0,
        predictions_linked_to_coupons_skipped: 0, history_ready_matches: 0,
        history_blocked_matches: 0, retry_quotes_available: 0, updated_at: now,
      });
    }

    const matchIds = [...new Set(matches.map(match => match.id))];
    const stores: PredictionStore[] = [
      { name: "main", db },
      { name: "a", db: predictionsA },
      { name: "b", db: predictionsB },
    ];
    // Serialize the main-D1 history reads. This endpoint runs immediately
    // after a scan in some flows; launching the owner history, archive CTE and
    // main prediction-shard read concurrently can exceed the shared D1
    // resource window even though every query is individually bounded.
    diagnosticStage = "OWNER_VERIFIED_HISTORY";
    const ownerHistory = await readVerifiedHistory(db, user.id);
    diagnosticStage = "EUROPEAN_ARCHIVE_HISTORY";
    const archiveHistory = await readD1EuropeanArchiveHistory(
      db, matches, "EUROPEAN_ARCHIVE", EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
    );
    diagnosticStage = "PENDING_PREDICTIONS_QUERY";
    const predictionRows = await readPredictionRows(
      stores, user.id, matchIds,
      storeName => { diagnosticStage = "PENDING_PREDICTIONS_QUERY_" + storeName.toUpperCase(); },
    );
    const mergedHistory = mergeEuropeanArchiveHistory(ownerHistory, archiveHistory.rows);
    const history = mergedHistory.rows;
    diagnosticStage = "CURRENT_QUOTES_QUERY";
    const currentQuotes = await readCurrentQuotes(oddsDb, user.id, matchIds, nowMs);
    diagnosticStage = "HISTORICAL_PREMATCH_QUOTES_QUERY";
    const historicalQuotes = await loadLatestConfirmedPrematchQuoteObservations(
      oddsDb, user.id, matches.map(match => ({ id: match.id, kickoff_at: match.kickoff_at })), nowMs,
    );
    for (const [matchId, historyRows] of historicalQuotes) {
      const merged = [...(currentQuotes.get(matchId) ?? []), ...historyRows];
      const unique = new Map<string, ProviderOddsRow>();
      for (const quote of merged) {
        const identity = quote.record_kind
          ? "observation:" + String(quote.id)
          : "cache:" + String(quote.id);
        unique.set(identity, quote);
      }
      const ordered = [...unique.values()].sort(compareProviderQuoteRecency);
      currentQuotes.set(matchId, ordered);
    }
    diagnosticStage = "COUPON_LINKS_QUERY";
    const linkedPredictionIds = await readCouponLinkedPredictionIds(
      db, user.id, predictionRows.map(row => row.id),
    );
    diagnosticStage = "REBUILD_PREDICTIONS";
    const predictionsByKey = new Map<string, Array<PredictionRow & { storage: PredictionStore["name"] }>>();
    const placeholdersByMatchMarket = new Map<string, Array<PredictionRow & { storage: PredictionStore["name"] }>>();
    for (const row of predictionRows) {
      if (!isActiveCouponGenerationModelVersion(row.model_version, "europe") ||
          row.model_version !== MODEL_VERSION ||
          String(parseCoverage(row.data_coverage)["global_analysis_only"] ?? "").toLowerCase() === "true") continue;
      const key = row.match_id + "|" + row.market.toUpperCase() + "|" + row.selection.toUpperCase();
      const bucket = predictionsByKey.get(key) ?? [];
      bucket.push(row);
      predictionsByKey.set(key, bucket);
      if (row.selection === "—") {
        const placeholderKey = row.match_id + "|" + row.market.toUpperCase();
        const placeholders = placeholdersByMatchMarket.get(placeholderKey) ?? [];
        placeholders.push(row);
        placeholdersByMatchMarket.set(placeholderKey, placeholders);
      }
    }
    for (const rows of predictionsByKey.values()) {
      rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    }
    const usedPredictionIds = new Set<string>();
    const statementsByStore: Record<PredictionStore["name"], D1Statement[]> = {
      main: [], a: [], b: [],
    };
    let predictionsChecked = 0;
    let predictionsRefreshed = 0;
    let predictionsCreated = 0;
    let linkedSkipped = 0;
    let historyReadyMatches = 0;
    let historyBlockedMatches = 0;
    let retryQuotesAvailable = 0;

    for (const match of matches) {
      const home = summarizeTeamForm(
        history, match.home_team, String(match.kickoff_at), undefined, match.country,
        EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
      );
      const away = summarizeTeamForm(
        history, match.away_team, String(match.kickoff_at), undefined, match.country,
        EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
      );
      const coveragePercent = modelCoverage(home, away);
      const picks = calculatePoissonPicks(home, away, {
        recency_half_life_days: MODEL_RECENCY_HALF_LIFE_DAYS,
      });
      const hasCouponHistory = home.matches >= 10 && away.matches >= 10 && coveragePercent >= 55;
      if (hasCouponHistory) historyReadyMatches++;
      else historyBlockedMatches++;
      const available = currentQuotes.get(match.id) ?? [];

      for (const pick of picks) {
        if (pick.probability == null || pick.selection === "—") continue;
        const key = match.id + "|" + pick.market.toUpperCase() + "|" + pick.selection.toUpperCase();
        const previousRows = predictionsByKey.get(key) ?? [];
        const linkedForPick = previousRows.some(row => linkedPredictionIds.has(row.id));
        if (linkedForPick) {
          linkedSkipped++;
          continue;
        }
        let target = [...previousRows].reverse().find(row =>
          !usedPredictionIds.has(row.id) && row.settlement_status === "pending" &&
          !linkedPredictionIds.has(row.id),
        );
        if (!target) {
          const placeholderKey = match.id + "|" + pick.market.toUpperCase();
          target = (placeholdersByMatchMarket.get(placeholderKey) ?? []).find(row =>
            !usedPredictionIds.has(row.id) && row.settlement_status === "pending" &&
            !linkedPredictionIds.has(row.id),
          );
        }
        const matchingQuotes = available.filter(quote =>
          String(quote.mapped_market).toUpperCase() === pick.market.toUpperCase() &&
          String(quote.mapped_selection).toUpperCase() === pick.selection.toUpperCase(),
        );
        const selectedQuote = matchingQuotes.length
          ? selectLatestFreshProviderQuote(matchingQuotes, nowMs) as ProviderOddsRow | null
          : null;
        const firstQuote = selectedQuote;
        const existingCoverage = parseCoverage(target?.data_coverage);
        const retryQuote = buildRetryQuoteFields(
          existingCoverage, matchingQuotes, pick.market, pick.selection,
          String(match.kickoff_at ?? ""), now,
        );
        if (retryQuote.selected) retryQuotesAvailable++;

        const previousRowsForLock = target ? [
          ...previousRows,
          ...(target.selection === "—" ? [target] : []),
        ] as ExistingPredictionQuote[] : [];
        const frozen = target
          ? findFrozenPredictionQuote(previousRowsForLock, match.id, pick.market, pick.selection, MODEL_VERSION)
          : null;
        const lockedCoverage = frozen ? parseCoverage(frozen.data_coverage) : existingCoverage;
        const hasExistingLock = Boolean(
          lockedCoverage["odds_locked"] === true ||
          Number(lockedCoverage["odds_locked"]) === 1 ||
          String(lockedCoverage["odds_quote_id"] ?? "").trim(),
        );
        const firstQuoteForLock = !hasExistingLock ? firstQuote : null;
        const lockedOdds = frozen?.odds ??
          (hasExistingLock ? (target?.odds == null ? null : Number(target.odds)) :
            firstQuoteForLock ? Number(firstQuoteForLock.odds) : target?.odds == null ? null : Number(target.odds));
        const nextCoverage = buildPredictionCoverage(
          lockedCoverage, home, away, coveragePercent, pick, retryQuote.coverage,
          firstQuoteForLock, now,
        );
        const rejectionReason = classifyD1ScanMarketDecision({
          probability: Number(pick.probability),
          homeMatches: home.matches,
          awayMatches: away.matches,
          coveragePercent,
          freshQuoteAvailable: Boolean(retryQuote.selected),
          expectedValuePercent: retryQuote.selected
            ? (Number(pick.probability) / 100 * Number(retryQuote.selected.odds) - 1) * 100
            : null,
        });
        const verdict = rejectionReason ? "ODRZUCONY" : "WYBRANY";
        const marketType = predictionMarketType(pick.market);
        const rationale = "Poisson z maksymalnie " + EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM +
          " wcześniejszych wyników na drużynę od " + getOwnerVerifiedHistoryStartAt("europe").slice(0, 10) +
          ", z zachowaniem odcięcia chronologicznego. Historia łączy zweryfikowane wyniki D1 ze wspólnym archiwum sezonów europejskich. " +
          "Gospodarze: " + formLabel(home) + ". Goście: " + formLabel(away) +
          ". Oczekiwane gole " + Number(pick.expected_home_goals).toFixed(2) + ":" +
          Number(pick.expected_away_goals).toFixed(2) +
          ". To odświeżenie używa wyłącznie już zapisanych w D1 wyników i kursów; nie wykonuje nowego skanu dostawcy.";

        const expectedPotentialReturn = verdict === "WYBRANY" && lockedOdds != null
          ? calculateQuoteMetrics(Number(pick.probability), lockedOdds, STAKE_EUR).potential_return
          : null;
        const newFields = {
          probability: Number(pick.probability),
          confidence: null,
          verdict,
          rationale,
          odds: lockedOdds,
          data_source: "D1_VERIFIED_HISTORY_POISSON",
          data_coverage: nextCoverage,
          prediction_type: marketType,
          pick: pick.selection,
          selection_status: verdict,
          rejection_reason: rejectionMessage(rejectionReason),
          stake: STAKE_EUR,
          potential_return: expectedPotentialReturn,
          decision_status: verdict === "WYBRANY" ? "FINAL" : "REJECTED",
          source_class: "MODEL",
        };
        const before = target ? {
          probability: target["probability"],
          confidence: target.confidence,
          verdict: target.verdict,
          rationale: target.rationale,
          odds: target.odds,
          data_source: target.data_source,
          data_coverage: parseCoverage(target.data_coverage),
          prediction_type: target.prediction_type,
          pick: target.pick,
          selection_status: target.selection_status,
          rejection_reason: target.rejection_reason,
          stake: target.stake,
          potential_return: target.potential_return,
          decision_status: target.decision_status,
          source_class: target.source_class,
        } : null;
        const changed = !before || !sameJson(before, {
          ...newFields,
          data_coverage: nextCoverage,
        });
        if (target) {
          usedPredictionIds.add(target.id);
          if (!changed) continue;
          const statement = stores.find(store => store.name === target.storage)!.db.prepare(
            "UPDATE predictions SET market=?,selection=?,probability=?,confidence=?,verdict=?,rationale=?,odds=?," +
              "data_source=?,data_coverage=?,prediction_type=?,pick=?,selection_status=?,rejection_reason=?,stake=?," +
              "potential_return=?,decision_status=?,source_class='MODEL' " +
              "WHERE id=? AND owner_id=? AND match_id=? AND model_version=? AND settlement_status='pending' AND verified=0",
          ).bind(
            pick.market, pick.selection, newFields.probability, newFields.confidence, newFields.verdict,
            newFields.rationale, newFields.odds, newFields.data_source, JSON.stringify(newFields.data_coverage),
            newFields.prediction_type, newFields.pick, newFields.selection_status, newFields.rejection_reason,
            newFields.stake, newFields.potential_return, newFields.decision_status,
            target.id, user.id, match.id, MODEL_VERSION,
          );
          statementsByStore[target.storage].push(statement);
          predictionsRefreshed++;
        } else {
          const id = crypto.randomUUID();
          const createdAt = now;
          const statement = db.prepare(
            "INSERT INTO predictions (id,owner_id,match_id,model_version,market,selection,probability,confidence,verdict," +
              "rationale,created_at,group_name,odds,settlement_status,verified,data_source,data_coverage,prediction_type,pick," +
              "selection_status,rejection_reason,result_status,scan_run_id,stake,potential_return,decision_status,source_class) " +
              "VALUES (?,?,?,?,?,?,?,?,?,?,?,'MODEL',?,'pending',0,?,?,?,?,?,?,'pending',?,?,?,?,'MODEL')",
          ).bind(
            id, user.id, match.id, MODEL_VERSION, pick.market, pick.selection, newFields.probability,
            newFields.confidence, newFields.verdict, newFields.rationale, createdAt, newFields.odds,
            newFields.data_source, JSON.stringify(newFields.data_coverage), newFields.prediction_type,
            newFields.pick, newFields.selection_status, newFields.rejection_reason, scanRunId,
            newFields.stake, newFields.potential_return, newFields.decision_status,
          );
          statementsByStore.main.push(statement);
          predictionsCreated++;
          const createdRow = {
            id, owner_id: user.id, match_id: match.id, model_version: MODEL_VERSION,
            market: pick.market, selection: pick.selection, probability: newFields.probability,
            confidence: null, verdict, rejection_reason: newFields.rejection_reason,
            rationale, created_at: createdAt, odds: newFields.odds, settlement_status: "pending",
            verified: false, data_coverage: nextCoverage, data_source: newFields.data_source,
            decision_status: newFields.decision_status, source_class: "MODEL",
            prediction_type: marketType, pick: pick.selection, selection_status: verdict,
            stake: STAKE_EUR, potential_return: expectedPotentialReturn, scan_run_id: scanRunId,
            storage: "main" as const,
          };
          const nextBucket = predictionsByKey.get(key) ?? [];
          nextBucket.push(createdRow as PredictionRow & { storage: PredictionStore["name"] });
          predictionsByKey.set(key, nextBucket);
        }
        if (target) {
          const updatedRow = {
            ...target,
            ...newFields,
            selection: pick.selection,
            market: pick.market,
            data_coverage: nextCoverage,
          } as PredictionRow & { storage: PredictionStore["name"] };
          const currentBucket = predictionsByKey.get(key) ?? [];
          currentBucket.push(updatedRow);
          predictionsByKey.set(key, currentBucket);
        }
      }
    }

    for (const store of stores) {
      diagnosticStage = "WRITE_PREDICTIONS_" + store.name.toUpperCase();
      const batch = statementsByStore[store.name];
      for (let offset = 0; offset < batch.length; offset += 40) {
        const slice = batch.slice(offset, offset + 40);
        const results = await store.db.batch(slice);
        if (results.some(result => !result.success)) {
          return jsonResponse({
            ok: false,
            error: "EUROPA_EVIDENCE_WRITE_FAILED",
            diagnostic_stage: diagnosticStage,
            diagnostic_code: "D1_BATCH_FAILED",
          }, 503);
        }
      }
    }

    return jsonResponse({
      ok: true,
      scan_run_id: scanRunId,
      matches_checked: matches.length,
      predictions_checked: predictionsRefreshed + predictionsCreated + linkedSkipped,
      predictions_refreshed: predictionsRefreshed,
      predictions_created: predictionsCreated,
      predictions_linked_to_coupons_skipped: linkedSkipped,
      history_ready_matches: historyReadyMatches,
      history_blocked_matches: historyBlockedMatches,
      retry_quotes_available: retryQuotesAvailable,
      current_provider_quotes: [...currentQuotes.values()].reduce((total, rows) => total + rows.length, 0),
      updated_at: now,
    });
  } catch (error) {
    const diagnosticCode = classifyD1ApiFootballCooldownReadError(error);
    const diagnosticDetail = getSafeD1ApiFootballCooldownErrorDetail(error);
    console.error("[d1-europa-coupon-evidence] refresh failed", {
      stage: diagnosticStage,
      diagnostic_code: diagnosticCode,
      diagnostic_detail: diagnosticDetail,
    });
    return jsonResponse({
      ok: false,
      error: "EUROPA_EVIDENCE_REFRESH_FAILED",
      diagnostic_stage: diagnosticStage,
      diagnostic_code: diagnosticCode,
    }, 503);
  }
});
