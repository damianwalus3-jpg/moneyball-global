import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import {
  ODDS_API_IO_GLOBAL_HISTORY_DAILY_REQUEST_LIMIT,
  ODDS_API_IO_GLOBAL_HISTORY_REQUEST_DELAY_MS,
  ODDS_API_IO_GLOBAL_HISTORY_STEP_REQUEST_LIMIT,
  ODDS_API_IO_GLOBAL_HISTORY_PROVIDER,
  ODDS_API_IO_GLOBAL_HISTORY_DOCS_URL,
  ODDS_API_IO_GLOBAL_HISTORY_ENDPOINT,
  matchOddsApiIoGlobalHistoricalEvent,
  parseOddsApiIoGlobalHistoricalOdds,
  type OddsApiIoGlobalG3Target,
  type OddsApiIoGlobalHistoricalQuote,
} from "./d1-global-oddsapiio-api-history";
import {
  readGlobalOwnerHistoryRows,
} from "./d1-global-owner-history-benchmark";
import { mirrorD1MatchesToOdds } from "./d1-odds-match-mirror";
import { stableOddsQuoteId } from "./d1-odds-identity";

const STATE_PREFIX = "odds_api_io_global_g3_history_v1:";
const DAILY_BUDGET_PREFIX = "odds_api_io_global_g3_daily_v1:";
const LOCK_PREFIX = "odds_api_io_global_g3_lock_v1:";
const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const OWNER_HISTORY_HARD_LIMIT = 20_000;
const REQUEST_TIMEOUT_MS = 6_000;
const REQUEST_DELAY_MS = ODDS_API_IO_GLOBAL_HISTORY_REQUEST_DELAY_MS;
const REQUEST_STEP_LIMIT = ODDS_API_IO_GLOBAL_HISTORY_STEP_REQUEST_LIMIT;
const DAILY_REQUEST_LIMIT = ODDS_API_IO_GLOBAL_HISTORY_DAILY_REQUEST_LIMIT;
const LEASE_MS = 90_000;
const ODDS_API_BASE = "https://api.odds-api.io/v3";
const FREE_RECREATIONAL_BOOKMAKERS = [
  "Unibet",
  "1xbet",
  "22Bet",
  "888Sport",
  "Betano",
  "Betway",
  "William Hill",
  "Marathonbet",
  "FanDuel",
  "Bwin DE",
] as const;

interface OddsApiIoG3State {
  version: 1;
  owner_id: string;
  created_at: string;
  targets: OddsApiIoGlobalG3Target[];
  processed_target_ids: string[];
  discovered_event_ids: Record<string, string>;
  last_step_at: string | null;
  last_step_status: string;
  last_step_reason: string | null;
  last_step_requests: number;
  last_step_quotes_saved: number;
  requests_total: number;
  quotes_saved_total: number;
  fixtures_discovered_total: number;
  fixtures_with_quotes_total: number;
  no_exact_event_total: number;
  no_quotes_total: number;
  provider_cooldown_until: string | null;
  complete: boolean;
}

interface ProviderRequestResult {
  ok: boolean;
  status: number;
  payload: unknown;
  retry_after_ms: number | null;
  error_code: string | null;
}

function stateDataset(ownerId: string): string {
  return STATE_PREFIX + ownerId;
}

function dailyBudgetDataset(ownerId: string, day: string): string {
  return DAILY_BUDGET_PREFIX + ownerId + ":" + day;
}

function lockDataset(ownerId: string): string {
  return LOCK_PREFIX + ownerId;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function safeParseState(value: unknown, ownerId: string): OddsApiIoG3State | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    const state = object(parsed);
    if (!state || state["version"] !== 1 || state["owner_id"] !== ownerId ||
        !Array.isArray(state["targets"]) || !Array.isArray(state["processed_target_ids"])) {
      return null;
    }
    const discovered = object(state["discovered_event_ids"]) ?? {};
    return {
      version: 1,
      owner_id: ownerId,
      created_at: String(state["created_at"] ?? ""),
      targets: state["targets"] as OddsApiIoGlobalG3Target[],
      processed_target_ids: state["processed_target_ids"].map(String),
      discovered_event_ids: Object.fromEntries(
        Object.entries(discovered).map(([key, value]) => [key, String(value)]),
      ),
      last_step_at: state["last_step_at"] == null ? null : String(state["last_step_at"]),
      last_step_status: String(state["last_step_status"] ?? "ready"),
      last_step_reason: state["last_step_reason"] == null ? null : String(state["last_step_reason"]),
      last_step_requests: Math.max(0, Number(state["last_step_requests"] ?? 0)),
      last_step_quotes_saved: Math.max(0, Number(state["last_step_quotes_saved"] ?? 0)),
      requests_total: Math.max(0, Number(state["requests_total"] ?? 0)),
      quotes_saved_total: Math.max(0, Number(state["quotes_saved_total"] ?? 0)),
      fixtures_discovered_total: Math.max(0, Number(state["fixtures_discovered_total"] ?? 0)),
      fixtures_with_quotes_total: Math.max(0, Number(state["fixtures_with_quotes_total"] ?? 0)),
      no_exact_event_total: Math.max(0, Number(state["no_exact_event_total"] ?? 0)),
      no_quotes_total: Math.max(0, Number(state["no_quotes_total"] ?? 0)),
      provider_cooldown_until: state["provider_cooldown_until"] == null ? null : String(state["provider_cooldown_until"]),
      complete: state["complete"] === true,
    };
  } catch {
    return null;
  }
}

function initialState(ownerId: string, targets: OddsApiIoGlobalG3Target[], now: string): OddsApiIoG3State {
  return {
    version: 1,
    owner_id: ownerId,
    created_at: now,
    targets,
    processed_target_ids: [],
    discovered_event_ids: {},
    last_step_at: null,
    last_step_status: targets.length ? "ready" : "no_targets",
    last_step_reason: targets.length ? null : "NO_VALIDATION_OR_HOLDOUT_TARGETS_IN_PROVIDER_RETENTION",
    last_step_requests: 0,
    last_step_quotes_saved: 0,
    requests_total: 0,
    quotes_saved_total: 0,
    fixtures_discovered_total: 0,
    fixtures_with_quotes_total: 0,
    no_exact_event_total: 0,
    no_quotes_total: 0,
    provider_cooldown_until: null,
    complete: targets.length === 0,
  };
}

async function readState(db: D1DatabaseBinding, ownerId: string): Promise<OddsApiIoG3State | null> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(stateDataset(ownerId)).first<{ last_id: string | null }>();
  return safeParseState(row?.last_id ?? null, ownerId);
}

async function saveState(db: D1DatabaseBinding, state: OddsApiIoG3State): Promise<void> {
  const now = new Date().toISOString();
  const status = state.complete ? "complete" : state.last_step_status || "progress";
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    stateDataset(state.owner_id),
    JSON.stringify(state),
    state.quotes_saved_total,
    state.targets.length,
    status,
    now,
  ).run();
  if (!result.success) throw new Error("ODDS_API_IO_GLOBAL_G3_STATE_SAVE_FAILED");
}

async function acquireLease(db: D1DatabaseBinding, ownerId: string, now: Date): Promise<boolean> {
  const dataset = lockDataset(ownerId);
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + LEASE_MS).toISOString();
  await db.prepare(
    "INSERT OR IGNORE INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?, '{}', 0, 1, 'idle', ?)",
  ).bind(dataset, nowIso).run();
  const updated = await db.prepare(
    "UPDATE moneyball_import_state SET " +
      "last_id=json_set(COALESCE(last_id,'{}'),'$.lease_until',?)," +
      "status='locked',updated_at=? WHERE dataset=? AND (" +
      "json_extract(last_id,'$.lease_until') IS NULL OR " +
      "datetime(json_extract(last_id,'$.lease_until'))<=datetime(?))",
  ).bind(leaseUntil, nowIso, dataset, nowIso).run();
  return Number(updated.meta?.changes ?? 0) > 0;
}

async function releaseLease(db: D1DatabaseBinding, ownerId: string): Promise<void> {
  await db.prepare(
    "UPDATE moneyball_import_state SET last_id=json_remove(COALESCE(last_id,'{}'),'$.lease_until')," +
      "status='idle',updated_at=? WHERE dataset=?",
  ).bind(new Date().toISOString(), lockDataset(ownerId)).run();
}

async function reserveDailyRequest(db: D1DatabaseBinding, ownerId: string, now: Date): Promise<boolean> {
  const day = now.toISOString().slice(0, 10);
  const dataset = dailyBudgetDataset(ownerId, day);
  const nowIso = now.toISOString();
  await db.prepare(
    "INSERT OR IGNORE INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?, '0', 0, ?, 'active', ?)",
  ).bind(dataset, DAILY_REQUEST_LIMIT, nowIso).run();
  // Atomic compare-and-increment. Concurrent cron/manual requests cannot
  // exceed this importer's 150/day budget, even across Worker isolates.
  const updated = await db.prepare(
    "UPDATE moneyball_import_state SET imported_rows=imported_rows+1,updated_at=? " +
      "WHERE dataset=? AND imported_rows<?",
  ).bind(nowIso, dataset, DAILY_REQUEST_LIMIT).run();
  return Number(updated.meta?.changes ?? 0) > 0;
}

async function readDailyRequestCount(db: D1DatabaseBinding, ownerId: string, now: Date): Promise<number> {
  const row = await db.prepare(
    "SELECT imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dailyBudgetDataset(ownerId, now.toISOString().slice(0, 10)))
    .first<{ imported_rows: number }>();
  return Math.max(0, Number(row?.imported_rows ?? 0));
}

function retryAfterMs(response: Response, now: Date): number | null {
  const header = response.headers.get("Retry-After");
  if (!header) return response.status === 429 ? 60 * 60 * 1000 : null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(24 * 60 * 60 * 1000, Math.max(1000, seconds * 1000));
  }
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.min(24 * 60 * 60 * 1000, Math.max(1000, date - now.getTime())) : null;
}

async function fetchProviderJson(
  url: URL,
  now: Date,
): Promise<ProviderRequestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const body = object(payload);
      const errorText = String(body?.["error"] ?? body?.["message"] ?? "").toLowerCase();
      const errorCode = response.status === 401 ? "API_KEY_UNAUTHORIZED"
        : response.status === 403 ? "PLAN_OR_BOOKMAKER_FORBIDDEN"
        : response.status === 429 ? "RATE_LIMIT"
        : response.status >= 500 ? "PROVIDER_TEMPORARY_ERROR"
        : errorText.includes("bookmaker") ? "BOOKMAKER_SELECTION_INVALID"
        : "HISTORICAL_API_REQUEST_FAILED";
      return {
        ok: false,
        status: response.status,
        payload,
        retry_after_ms: retryAfterMs(response, now),
        error_code: errorCode,
      };
    }
    return {
      ok: true,
      status: response.status,
      payload,
      retry_after_ms: null,
      error_code: null,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      payload: null,
      retry_after_ms: 60 * 1000,
      error_code: "PROVIDER_NETWORK_OR_TIMEOUT",
    };
  } finally {
    clearTimeout(timer);
  }
}

function apiKey(env: D1WorkerEnv): string {
  return String(env.ODDS_API_IO_API_KEY ?? env.ODDS_API_KEY ?? "").trim();
}

function buildEventSearchUrl(target: OddsApiIoG3Target, key: string): URL {
  const kickoff = Date.parse(target.kickoff_at);
  const url = new URL(ODDS_API_BASE + "/historical/events/search");
  url.searchParams.set("apiKey", key);
  url.searchParams.set("query", target.home_team);
  url.searchParams.set("sport", "football");
  url.searchParams.set("from", new Date(kickoff - 12 * 60 * 60 * 1000).toISOString());
  url.searchParams.set("to", new Date(kickoff + 12 * 60 * 60 * 1000).toISOString());
  return url;
}

function buildHistoricalOddsUrl(eventId: string, key: string): URL {
  const url = new URL(ODDS_API_BASE + "/historical/odds");
  url.searchParams.set("apiKey", key);
  url.searchParams.set("eventId", eventId);
  url.searchParams.set("bookmakers", FREE_RECREATIONAL_BOOKMAKERS.join(","));
  url.searchParams.set("markets", "ML");
  return url;
}

async function writeHistoricalQuoteRows(
  oddsDb: D1DatabaseBinding,
  target: OddsApiIoG3Target,
  event: Record<string, unknown>,
  quotes: OddsApiIoGlobalHistoricalQuote[],
  capturedAt: string,
): Promise<number> {
  if (!quotes.length) return 0;
  await mirrorD1MatchesToOdds(oddsDb, [{
    id: target.id,
    owner_id: target.owner_id,
    external_id: target.external_id,
    source: target.source,
    competition: target.competition,
    country: target.country,
    gender: target.gender || "men",
    home_team: target.home_team,
    away_team: target.away_team,
    kickoff_at: target.kickoff_at,
    kickoff_date: target.kickoff_at.slice(0, 10),
    status: "finished",
  }], capturedAt);

  const columns = [
    "id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport",
    "market_group_id","market_id","market_name","selection_id","selection_label",
    "selection_side","selection_line","selection_handicap","odds","suspended","phase",
    "price_timestamp","provider_polled_at","captured_at","raw_quote","mapped_market","mapped_selection",
  ];
  const statements = [];
  for (const quote of quotes) {
    const provider = ODDS_API_IO_GLOBAL_HISTORY_PROVIDER;
    const marketGroupId = "match-result";
    const marketId = "ML";
    const closingBatchId = [
      target.owner_id,
      target.id,
      quote.provider_event_id,
      quote.bookmaker.trim().toLowerCase(),
      quote.price_timestamp,
    ].join(":");
    const rawQuoteBase = {
      source: "Odds-API.io historical closing odds API",
      source_url: ODDS_API_IO_GLOBAL_HISTORY_DOCS_URL,
      source_endpoint: ODDS_API_IO_GLOBAL_HISTORY_ENDPOINT,
      import_method: "odds_api_io_historical_api",
      odds_stage: "closing",
      source_cutoff: "scheduled_kickoff",
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      closing_batch_id: closingBatchId,
      timestamp_field: "updatedAt",
      price_timestamp: quote.price_timestamp,
      fixture_scope: "global_non_europe",
      target_match_id: target.id,
      provider_event_id: quote.provider_event_id,
      country: target.country,
      competition: target.competition,
      home_team: target.home_team,
      away_team: target.away_team,
      kickoff_at: target.kickoff_at,
      bookmaker: quote.bookmaker,
      market: quote.market,
      imported_at: capturedAt,
      source_event: event,
      source_market: quote.raw_market,
    };
    for (const [selection, odd] of [
      ["1", quote.odds_1],
      ["X", quote.odds_x],
      ["2", quote.odds_2],
    ] as const) {
      const quoteId = await stableOddsQuoteId({
        provider,
        fixtureId: target.owner_id + ":" + quote.provider_event_id,
        bookmaker: quote.bookmaker,
        marketGroupId,
        marketId,
        mappedMarket: "1X2",
        mappedSelection: selection,
      });
      const rawQuote = JSON.stringify({
        ...rawQuoteBase,
        selection,
        odds: odd,
      });
      statements.push(oddsDb.prepare(
        "INSERT OR IGNORE INTO provider_odds (" + columns.join(",") + ") VALUES (" +
          columns.map(() => "?").join(",") + ")",
      ).bind(
        quoteId,target.owner_id,target.id,provider,quote.provider_event_id,
        quote.bookmaker,"soccer",marketGroupId,marketId,"ML",
        "ML:" + selection,selection,null,null,odd,0,"prematch",
        quote.price_timestamp,capturedAt,capturedAt,rawQuote,"1X2",selection,
      ));
    }
  }

  let insertedRows = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const batch = statements.slice(offset, offset + 40);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("ODDS_API_IO_GLOBAL_G3_ODDS_INSERT_FAILED");
    }
    insertedRows += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return insertedRows;
}

function publicState(
  state: OddsApiIoG3State | null,
  keyConfigured: boolean,
  dailyRequestsUsed: number,
): Record<string, unknown> {
  if (!state) {
    return {
      ok: true,
      source: "Odds-API.io",
      key_configured: keyConfigured,
      status: keyConfigured ? "not_started" : "not_configured",
      phase: "historical_team_search",
      daily_request_limit: DAILY_REQUEST_LIMIT,
      daily_requests_used: dailyRequestsUsed,
      daily_requests_remaining: Math.max(0, DAILY_REQUEST_LIMIT - dailyRequestsUsed),
      targets_total: 0,
      targets_processed: 0,
      targets_pending: 0,
      quotes_saved_total: 0,
      note: keyConfigured
        ? "Darmowy importer historii Odds-API.io jest gotowy. Pierwszy krok przygotuje dokładną próbę walidacyjną i holdout."
        : "Brak sekretu ODDS_API_IO_API_KEY. Nowe darmowe klucze dostawcy są obecnie wstrzymane; istniejący darmowy klucz można dodać jako sekret Cloudflare.",
    };
  }
  const processed = new Set(state.processed_target_ids);
  const validationTotal = state.targets.filter(target => target.split === "validation").length;
  const holdoutTotal = state.targets.filter(target => target.split === "untouched_holdout").length;
  const validationProcessed = state.targets.filter(target =>
    target.split === "validation" && processed.has(target.id)).length;
  const holdoutProcessed = state.targets.filter(target =>
    target.split === "untouched_holdout" && processed.has(target.id)).length;
  return {
    ok: true,
    source: "Odds-API.io",
    key_configured: keyConfigured,
    status: state.complete ? "complete" : state.last_step_status,
    phase: "historical_team_search",
    daily_request_limit: DAILY_REQUEST_LIMIT,
    daily_requests_used: dailyRequestsUsed,
    daily_requests_remaining: Math.max(0, DAILY_REQUEST_LIMIT - dailyRequestsUsed),
    targets_total: state.targets.length,
    targets_processed: processed.size,
    targets_pending: Math.max(0, state.targets.length - processed.size),
    validation_targets_total: validationTotal,
    validation_targets_processed: validationProcessed,
    untouched_holdout_targets_total: holdoutTotal,
    untouched_holdout_targets_processed: holdoutProcessed,
    fixtures_discovered_total: state.fixtures_discovered_total,
    fixtures_with_quotes_total: state.fixtures_with_quotes_total,
    no_exact_event_total: state.no_exact_event_total,
    no_quotes_total: state.no_quotes_total,
    quotes_saved_total: state.quotes_saved_total,
    last_step_requests: state.last_step_requests,
    last_step_quotes_saved: state.last_step_quotes_saved,
    requests_total: state.requests_total,
    provider_cooldown_until: state.provider_cooldown_until,
    last_step_at: state.last_step_at,
    last_step_reason: state.last_step_reason,
    complete: state.complete,
    note: "Źródło dostarcza końcowy kurs bukmachera i timestamp updatedAt. Akceptowane są wyłącznie dokładne mecze GLOBAL i kompletne 1/X/2 z updatedAt przed kickoffem.",
  };
}

export async function readGlobalG3OddsApiIoHistoricalStatus(
  db: D1DatabaseBinding,
  ownerId: string,
  env: D1WorkerEnv,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  const [state, dailyRequestsUsed] = await Promise.all([
    readState(db, ownerId),
    readDailyRequestCount(db, ownerId, nowDate),
  ]);
  return publicState(state, Boolean(apiKey(env)), dailyRequestsUsed);
}

async function initializeState(
  db: D1DatabaseBinding,
  ownerId: string,
  nowDate: Date,
): Promise<OddsApiIoG3State> {
  const now = nowDate.toISOString();
  const rows = await readGlobalOwnerHistoryRows(db, ownerId, HISTORY_START_AT, now, OWNER_HISTORY_HARD_LIMIT);
  if (rows.source_rows_truncated) {
    throw new Error("GLOBAL_G3_OWNER_HISTORY_TRUNCATED");
  }
  const targets = buildOddsApiIoGlobalG3Targets(rows.rows, ownerId);
  const state = initialState(ownerId, targets, now);
  await saveState(db, state);
  return state;
}

async function persistStep(
  db: D1DatabaseBinding,
  state: OddsApiIoG3State,
  status: string,
  reason: string | null,
  nowDate: Date,
): Promise<void> {
  state.last_step_at = nowDate.toISOString();
  state.last_step_status = status;
  state.last_step_reason = reason;
  state.complete = state.targets.every(target => state.processed_target_ids.includes(target.id));
  await saveState(db, state);
}

async function rateLimitedResult(
  state: OddsApiIoG3State,
  result: ProviderRequestResult,
  nowDate: Date,
): Promise<{ status: string; reason: string }> {
  const delay = result.retry_after_ms ?? 60 * 60 * 1000;
  state.provider_cooldown_until = new Date(nowDate.getTime() + delay).toISOString();
  const reason = result.error_code ?? "PROVIDER_TEMPORARY_ERROR";
  return { status: result.status === 429 ? "deferred" : "blocked", reason };
}

/** Run one bounded batch from the free historical event-search + event-odds endpoints. */
export async function runOddsApiIoGlobalG3HistoryStep(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  env: D1WorkerEnv,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  const key = apiKey(env);
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner) return { ok: false, status: "blocked", error: "OWNER_ID_REQUIRED" };
  if (!key) return publicState(await readState(db, safeOwner), false, await readDailyRequestCount(db, safeOwner, nowDate));
  if (!oddsDb) return { ok: false, status: "blocked", error: "ODDS_D1_BINDING_UNAVAILABLE" };

  const leaseAcquired = await acquireLease(db, safeOwner, nowDate);
  if (!leaseAcquired) {
    const current = await readState(db, safeOwner);
    return {
      ...publicState(current, true, await readDailyRequestCount(db, safeOwner, nowDate)),
      status: "deferred",
      error: "IMPORT_STEP_ALREADY_RUNNING",
    };
  }

  try {
    let state = await readState(db, safeOwner);
    if (!state) state = await initializeState(db, safeOwner, nowDate);
    const dailyRequestsUsedAtStart = await readDailyRequestCount(db, safeOwner, nowDate);
    const currentState = publicState(state, true, dailyRequestsUsedAtStart);
    if (state.complete) return currentState;

    const cooldownUntil = Date.parse(String(state.provider_cooldown_until ?? ""));
    if (Number.isFinite(cooldownUntil) && cooldownUntil > nowDate.getTime()) {
      await persistStep(db, state, "deferred", "PROVIDER_COOLDOWN_ACTIVE", nowDate);
      return {
        ...publicState(state, true, dailyRequestsUsedAtStart),
        status: "deferred",
        provider_cooldown_until: state.provider_cooldown_until,
      };
    }

    let requestsMade = 0;
    let quotesInsertedThisStep = 0;
    let targetsProcessedThisStep = 0;
    let fixturesDiscoveredThisStep = 0;
    let fixturesWithQuotesThisStep = 0;
    let noExactEventThisStep = 0;
    let noQuotesThisStep = 0;
    let lastFailure: string | null = null;
    const processed = new Set(state.processed_target_ids);
    const maxTargetsPerStep = Math.ceil(REQUEST_STEP_LIMIT / 2);

    while (requestsMade < REQUEST_STEP_LIMIT && targetsProcessedThisStep < maxTargetsPerStep) {
      const target = state.targets.find(item => !processed.has(item.id));
      if (!target) break;

      let providerEventId = state.discovered_event_ids[target.id];
      if (!providerEventId) {
        const teamQuery = target.home_team.trim();
        if (teamQuery.length < 3 || teamQuery.length > 50) {
          processed.add(target.id);
          state.processed_target_ids = [...processed];
          targetsProcessedThisStep++;
          noExactEventThisStep++;
          state.no_exact_event_total++;
          await saveState(db, state);
          continue;
        }
        if (!await reserveDailyRequest(db, safeOwner, new Date())) {
          lastFailure = "DAILY_REQUEST_BUDGET_EXHAUSTED";
          break;
        }
        const searchResult = await fetchProviderJson(buildEventSearchUrl(target, key), new Date());
        requestsMade++;
        state.requests_total++;
        if (!searchResult.ok) {
          const rate = await rateLimitedResult(state, searchResult, new Date());
          lastFailure = rate.reason;
          await persistStep(db, state, rate.status, rate.reason, new Date());
          return {
            ...publicState(state, true, await readDailyRequestCount(db, safeOwner, nowDate)),
            status: rate.status,
            error: rate.reason,
            requests_made: requestsMade,
          };
        }
        const matched = matchOddsApiIoGlobalHistoricalEvent(searchResult.payload, target);
        if (!matched.event) {
          processed.add(target.id);
          state.processed_target_ids = [...processed];
          targetsProcessedThisStep++;
          noExactEventThisStep++;
          state.no_exact_event_total++;
          await saveState(db, state);
          await new Promise<void>(resolve => setTimeout(resolve, REQUEST_DELAY_MS));
          continue;
        }
        providerEventId = String(matched.event.id);
        state.discovered_event_ids[target.id] = providerEventId;
        state.fixtures_discovered_total++;
        fixturesDiscoveredThisStep++;
        await saveState(db, state);
      }

      if (requestsMade >= REQUEST_STEP_LIMIT) break;
      if (!await reserveDailyRequest(db, safeOwner, new Date())) {
        lastFailure = "DAILY_REQUEST_BUDGET_EXHAUSTED";
        break;
      }
      const oddsResult = await fetchProviderJson(buildHistoricalOddsUrl(providerEventId, key), new Date());
      requestsMade++;
      state.requests_total++;
      if (!oddsResult.ok) {
        const rate = await rateLimitedResult(state, oddsResult, new Date());
        lastFailure = rate.reason;
        await persistStep(db, state, rate.status, rate.reason, new Date());
        return {
          ...publicState(state, true, await readDailyRequestCount(db, safeOwner, nowDate)),
          status: rate.status,
          error: rate.reason,
          requests_made: requestsMade,
        };
      }
      const parsed = parseOddsApiIoGlobalHistoricalOdds(
        oddsResult.payload,
        target,
        providerEventId,
        new Date().toISOString(),
      );
      if (!parsed.fixture_matched || !parsed.quotes.length) {
        processed.add(target.id);
        state.processed_target_ids = [...processed];
        targetsProcessedThisStep++;
        noQuotesThisStep++;
        state.no_quotes_total++;
        await saveState(db, state);
        await new Promise<void>(resolve => setTimeout(resolve, REQUEST_DELAY_MS));
        continue;
      }

      const saved = await writeHistoricalQuoteRows(
        oddsDb,
        target,
        object(oddsResult.payload) ?? {},
        parsed.quotes,
        new Date().toISOString(),
      );
      quotesInsertedThisStep += saved;
      state.quotes_saved_total += saved;
      state.fixtures_with_quotes_total++;
      fixturesWithQuotesThisStep++;
      processed.add(target.id);
      state.processed_target_ids = [...processed];
      targetsProcessedThisStep++;
      await saveState(db, state);
      await new Promise<void>(resolve => setTimeout(resolve, REQUEST_DELAY_MS));
    }

    state.processed_target_ids = [...processed];
    state.last_step_requests = requestsMade;
    state.last_step_quotes_saved = quotesInsertedThisStep;
    const remaining = state.targets.filter(target => !processed.has(target.id)).length;
    state.complete = remaining === 0;
    const status = state.complete ? "complete"
      : lastFailure ? "deferred"
      : requestsMade > 0 || targetsProcessedThisStep > 0 ? "progress"
      : "ready";
    await persistStep(db, state, status, lastFailure, new Date());
    const dailyUsed = await readDailyRequestCount(db, safeOwner, new Date());
    return {
      ...publicState(state, true, dailyUsed),
      status,
      requests_made: requestsMade,
      targets_processed_this_step: targetsProcessedThisStep,
      fixtures_discovered_this_step: fixturesDiscoveredThisStep,
      fixtures_with_quotes_this_step: fixturesWithQuotesThisStep,
      no_exact_events_this_step: noExactEventThisStep,
      no_quotes_this_step: noQuotesThisStep,
      quotes_inserted_this_step: quotesInsertedThisStep,
      daily_requests_used: dailyUsed,
      daily_requests_remaining: Math.max(0, DAILY_REQUEST_LIMIT - dailyUsed),
      remaining_targets: remaining,
      error: lastFailure,
    };
  } finally {
    await releaseLease(db, safeOwner).catch(() => undefined);
  }
}

export async function readOddsApiIoGlobalG3HistoryStatus(
  db: D1DatabaseBinding,
  ownerId: string,
  env: D1WorkerEnv,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  return {
    ...publicState(
      await readState(db, ownerId),
      Boolean(apiKey(env)),
      await readDailyRequestCount(db, ownerId, nowDate),
    ),
    retention_start_at: ODDS_API_IO_GLOBAL_HISTORY_START_AT,
    uses_paid_bulk_closing_lines: false,
    endpoint_event_search: "GET /v3/historical/events/search",
    endpoint_historical_odds: ODDS_API_IO_GLOBAL_HISTORY_ENDPOINT,
  };
}

/** Scheduled Worker entrypoint: exactly one active owner is permitted. */
export async function runD1ScheduledGlobalG3OddsApiIoHistoricalStep(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  if (!env.DB || !env.ODDS) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey(env)) return { status: "skipped", reason: "ODDS_API_IO_API_KEY_NOT_CONFIGURED" };
  const owners = await env.DB.prepare(
    "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
  ).all<{ id: string }>();
  const activeOwners = owners.results ?? [];
  if (activeOwners.length !== 1 || !activeOwners[0]?.id) {
    return {
      status: "skipped",
      reason: activeOwners.length === 0 ? "NO_ACTIVE_OWNER" : "SINGLE_OWNER_SAFETY_GUARD",
      active_owners_seen: activeOwners.length,
    };
  }
  return runOddsApiIoGlobalG3HistoryStep(
    env.DB,
    env.ODDS,
    activeOwners[0].id,
    env,
  );
}
