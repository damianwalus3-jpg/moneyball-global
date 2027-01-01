import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import {
  classifyApiFootballFailure,
  classifyApiFootballNetworkFailure,
  fetchApiFootball,
  readRateLimitRemaining,
  safeApiFootballErrorDetail,
} from "./api-football";
import {
  readGlobalOwnerHistoryRows,
  type GlobalOwnerHistoryInput,
} from "./d1-global-owner-history-benchmark";
import {
  buildApiFootballGlobalG3RecentTargets,
  parseApiFootballGlobalG3HistoricalOdds,
  type ApiFootballGlobalG3Target,
} from "./d1-global-apifootball-odds-history";
import { mirrorD1MatchesToOdds } from "./d1-odds-match-mirror";
import { stableOddsQuoteId } from "./d1-odds-identity";
import {
  getD1ApiFootballResultCooldownMs,
  readD1ApiFootballCircuitBreaker,
} from "./d1-api-football-circuit-breaker";

const STATE_PREFIX = "api_football_global_g3_recent_odds_v1:";
const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const TARGET_REFRESH_INTERVAL_MS = 15 * 60 * 1000;
const MAX_FIXTURE_REQUESTS_PER_STEP = 25;
const MIN_DAILY_REQUEST_RESERVE = 100;
const DAILY_REQUEST_RESERVE_RATIO = 0.1;
const API_REQUEST_DELAY_MS = 250;

interface ApiFootballAccountSnapshot {
  daily_remaining: number;
  daily_limit: number;
  daily_used: number;
  per_minute_remaining: number | null;
}

interface ApiFootballG3State {
  version: 1;
  owner_id: string;
  target_snapshot_at: string;
  targets: ApiFootballGlobalG3Target[];
  processed_target_ids: string[];
  last_step_at: string | null;
  last_step_status: string;
  last_step_reason: string | null;
  last_step_requests: number;
  last_step_quotes_saved: number;
  provider_cooldown_until: string | null;
  provider_cooldown_reason: string | null;
  fixtures_processed_total: number;
  fixtures_with_quotes_total: number;
  quotes_saved_total: number;
  complete: boolean;
}

function stateDataset(ownerId: string): string {
  return STATE_PREFIX + ownerId;
}

function safeParseState(value: unknown, ownerId: string): ApiFootballG3State | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const state = parsed as Record<string, unknown>;
    if (state["version"] !== 1 || state["owner_id"] !== ownerId ||
        !Array.isArray(state["targets"]) || !Array.isArray(state["processed_target_ids"])) return null;
    return {
      version: 1,
      owner_id: ownerId,
      target_snapshot_at: String(state["target_snapshot_at"] ?? ""),
      targets: state["targets"] as ApiFootballGlobalG3Target[],
      processed_target_ids: state["processed_target_ids"].map(String),
      last_step_at: state["last_step_at"] == null ? null : String(state["last_step_at"]),
      last_step_status: String(state["last_step_status"] ?? "not_started"),
      last_step_reason: state["last_step_reason"] == null ? null : String(state["last_step_reason"]),
      last_step_requests: Math.max(0, Number(state["last_step_requests"] ?? 0)),
      last_step_quotes_saved: Math.max(0, Number(state["last_step_quotes_saved"] ?? 0)),
      provider_cooldown_until: state["provider_cooldown_until"] == null ? null : String(state["provider_cooldown_until"]),
      provider_cooldown_reason: state["provider_cooldown_reason"] == null ? null : String(state["provider_cooldown_reason"]),
      fixtures_processed_total: Math.max(0, Number(state["fixtures_processed_total"] ?? 0)),
      fixtures_with_quotes_total: Math.max(0, Number(state["fixtures_with_quotes_total"] ?? 0)),
      quotes_saved_total: Math.max(0, Number(state["quotes_saved_total"] ?? 0)),
      complete: state["complete"] === true,
    };
  } catch {
    return null;
  }
}

function initialState(ownerId: string, now: string): ApiFootballG3State {
  return {
    version: 1,
    owner_id: ownerId,
    // Empty timestamp forces the first invocation to read owner targets immediately.
    // Otherwise an initial empty state would defer its first database read for 15 minutes.
    target_snapshot_at: "",
    targets: [],
    processed_target_ids: [],
    last_step_at: null,
    last_step_status: "not_started",
    last_step_reason: null,
    last_step_requests: 0,
    last_step_quotes_saved: 0,
    provider_cooldown_until: null,
    provider_cooldown_reason: null,
    fixtures_processed_total: 0,
    fixtures_with_quotes_total: 0,
    quotes_saved_total: 0,
    complete: false,
  };
}

async function readState(db: D1DatabaseBinding, ownerId: string): Promise<ApiFootballG3State | null> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(stateDataset(ownerId)).first<{ last_id: string | null }>();
  return safeParseState(row?.last_id, ownerId);
}

async function saveState(
  db: D1DatabaseBinding,
  state: ApiFootballG3State,
): Promise<void> {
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
  if (!result.success) throw new Error("API_FOOTBALL_GLOBAL_G3_STATE_SAVE_FAILED");
}

function publicState(state: ApiFootballG3State | null, keyConfigured: boolean): Record<string, unknown> {
  if (!state) {
    return {
      ok: true,
      source: "API-Football Pro",
      key_configured: keyConfigured,
      status: "not_started",
      phase: "recent_history",
      window_days: 7,
      targets_total: 0,
      targets_processed: 0,
      targets_pending: 0,
      fixtures_processed_total: 0,
      fixtures_with_quotes_total: 0,
      quotes_saved_total: 0,
      note: keyConfigured
        ? "Importer API-Football G3 jest gotowy. Odczyt ostatnich siedmiu dni rozpocznie się przy pierwszym kroku harmonogramu."
        : "Brak klucza API_FOOTBALL_KEY w produkcyjnym Workerze.",
    };
  }
  const processed = new Set(state.processed_target_ids);
  const processedCount = state.targets.filter(target => processed.has(target.id)).length;
  return {
    ok: true,
    source: "API-Football Pro",
    key_configured: keyConfigured,
    status: state.complete ? "complete" : state.last_step_status,
    phase: "recent_history",
    window_days: 7,
    targets_total: state.targets.length,
    targets_processed: processedCount,
    targets_pending: Math.max(0, state.targets.length - processedCount),
    fixtures_processed_total: state.fixtures_processed_total,
    fixtures_with_quotes_total: state.fixtures_with_quotes_total,
    quotes_saved_total: state.quotes_saved_total,
    last_step_requests: state.last_step_requests,
    last_step_quotes_saved: state.last_step_quotes_saved,
    last_step_at: state.last_step_at,
    last_step_reason: state.last_step_reason,
    provider_cooldown_until: state.provider_cooldown_until,
    provider_cooldown_reason: state.provider_cooldown_reason,
    target_snapshot_at: state.target_snapshot_at,
    complete: state.complete,
    note: state.complete
      ? "Ostatnie siedem dni zostało przeszukane. Zapisano wyłącznie kompletne triplet-y 1/X/2 z aktualizacją źródła przed kickoffem."
      : "Import historyczny działa w krokach automatycznych. Kursy pobrane po zakończeniu meczu są akceptowane tylko wtedy, gdy źródłowe pole update potwierdza czas przed kickoffem.",
  };
}

function apiFootballConfig(env: D1WorkerEnv) {
  return {
    apiKey: env.API_FOOTBALL_KEY ?? env.API_FOOTBALL_API_KEY ?? "",
    proxyUrl: env.API_FOOTBALL_PROXY_URL,
    proxyToken: env.API_FOOTBALL_PROXY_TOKEN,
  };
}

async function requestJson(
  env: D1WorkerEnv,
  path: string,
): Promise<{ payload: Record<string, unknown> | null; response: Response }> {
  let response: Response;
  try {
    response = await fetchApiFootball(apiFootballConfig(env), path, 25_000);
  } catch {
    throw new Error(classifyApiFootballNetworkFailure().code);
  }
  if (response.status === 204) return { payload: null, response };
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  const errors = payload?.["errors"];
  const hasErrors = errors != null && errors !== false && errors !== "" &&
    (Array.isArray(errors) ? errors.length > 0
      : typeof errors === "object" ? Object.keys(errors as Record<string, unknown>).length > 0
      : Boolean(String(errors).trim()));
  if (!response.ok || !payload || hasErrors) {
    const failure = classifyApiFootballFailure(response.status, errors);
    const safeDetail = safeApiFootballErrorDetail(errors, response.status);
    throw new Error(failure.code + (safeDetail ? ":" + safeDetail.slice(0, 160) : ""));
  }
  return { payload, response };
}

export function getApiFootballGlobalG3CooldownUntil(
  errorReason: string,
  env: D1WorkerEnv,
  now = new Date(),
): string | null {
  if (!/^RATE_LIMIT(?::|$)/.test(String(errorReason ?? ""))) return null;
  const dedicatedProxy = Boolean(
    env.API_FOOTBALL_PROXY_URL?.trim() &&
    env.API_FOOTBALL_PROXY_TOKEN?.trim(),
  );
  const cooldownMs = getD1ApiFootballResultCooldownMs(dedicatedProxy ? "dedicated_egress" : "direct");
  return new Date(now.getTime() + cooldownMs).toISOString();
}

function applyImporterRateLimitCooldown(
  state: ApiFootballG3State,
  errorReason: string,
  env: D1WorkerEnv,
  now = new Date(),
): void {
  const blockedUntil = getApiFootballGlobalG3CooldownUntil(errorReason, env, now);
  if (!blockedUntil) return;
  state.provider_cooldown_until = blockedUntil;
  state.provider_cooldown_reason = "RATE_LIMIT";
}

async function readAccountSnapshot(env: D1WorkerEnv): Promise<ApiFootballAccountSnapshot> {
  const { payload, response } = await requestJson(env, "/status");
  const account = objectValue(payload?.["response"]);
  const subscription = objectValue(account?.["subscription"]);
  const requests = objectValue(account?.["requests"]);
  if (!subscription || !requests) throw new Error("API_FOOTBALL_ACCOUNT_QUOTA_UNVERIFIED");
  if (subscription["active"] === false) throw new Error("API_FOOTBALL_SUBSCRIPTION_INACTIVE");
  const current = Number(requests["current"]);
  const limit = Number(requests["limit_day"]);
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(limit) ||
      current < 0 || limit <= 0 || current > limit) {
    throw new Error("API_FOOTBALL_DAILY_QUOTA_UNVERIFIED");
  }
  return {
    daily_remaining: Math.max(0, limit - current),
    daily_limit: limit,
    daily_used: current,
    per_minute_remaining: readRateLimitRemaining(response.headers),
  };
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

async function writeHistoricalQuoteRows(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  target: ApiFootballGlobalG3Target,
  quotes: ReturnType<typeof parseApiFootballGlobalG3HistoricalOdds>["quotes"],
  capturedAt: string,
): Promise<number> {
  if (!quotes.length) return 0;
  await mirrorD1MatchesToOdds(mainDb, oddsDb, [{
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
  const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
  for (const quote of quotes) {
    // The owner G3 reconciliation query links API-Football-Global-History
    // targets by exact owner + provider_fixture_id where provider='API-Football'.
    const provider = "API-Football";
    const marketGroupId = "match-winner";
    const marketId = quote.bet_id;
    const id = await stableOddsQuoteId({
      provider,
      fixtureId: target.owner_id + ":" + quote.provider_fixture_id,
      bookmaker: quote.bookmaker_id + ":" + quote.bookmaker,
      marketGroupId,
      marketId,
      mappedMarket: "1X2",
      mappedSelection: quote.selection,
    });
    const rawQuote = JSON.stringify({
      source: "API-Football Pro historical odds API",
      source_url: "https://www.api-football.com/documentation-v3",
      source_endpoint: "GET /odds?fixture=" + quote.provider_fixture_id,
      import_method: "api_football_global_g3_recent_history",
      source_history_window_days: 7,
      timestamp_field: "update",
      timestamp_semantics: "fixture-level API-Football odds update timestamp",
      price_timestamp: quote.price_timestamp,
      fixture_scope: "global",
      fixture_id: quote.provider_fixture_id,
      country: target.country,
      competition: target.competition,
      home_team: target.home_team,
      away_team: target.away_team,
      kickoff_at: target.kickoff_at,
      bookmaker_id: quote.bookmaker_id,
      bookmaker: quote.bookmaker,
      market_id: quote.bet_id,
      market_name: quote.market_name,
      selection_id: quote.selection_id,
      selection: quote.selection,
      odds: quote.odds,
      imported_at: capturedAt,
      source_event: quote.raw_event,
      source_bookmaker: quote.raw_bookmaker,
      source_bet: quote.raw_bet,
      source_value: quote.raw_value,
    });
    statements.push(oddsDb.prepare(
      "INSERT OR IGNORE INTO provider_odds (" + columns.join(",") + ") VALUES (" +
        columns.map(() => "?").join(",") + ")",
    ).bind(
      id,target.owner_id,target.id,provider,quote.provider_fixture_id,
      quote.bookmaker,"soccer",marketGroupId,marketId,quote.market_name,
      quote.selection_id,quote.selection_label,quote.selection_label,null,null,
      quote.odds,0,"prematch",quote.price_timestamp,capturedAt,capturedAt,
      rawQuote,"1X2",quote.selection,
    ));
  }
  let insertedRows = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const batch = statements.slice(offset, offset + 40);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("API_FOOTBALL_GLOBAL_G3_ODDS_INSERT_FAILED");
    }
    insertedRows += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return insertedRows;
}

async function persistState(
  db: D1DatabaseBinding,
  state: ApiFootballG3State,
  status: string,
  reason: string | null,
  now: string,
): Promise<void> {
  state.last_step_at = now;
  state.last_step_status = status;
  state.last_step_reason = reason;
  await saveState(db, state);
}

export async function readGlobalG3ApiFootballOddsHistoryStatus(
  db: D1DatabaseBinding,
  ownerId: string,
  keyConfigured: boolean,
): Promise<Record<string, unknown>> {
  return publicState(await readState(db, ownerId), keyConfigured);
}

/**
 * Return the next bounded owner-scoped target page for device-direct API calls.
 * Only opaque D1 match IDs and API-Football fixture IDs leave the Worker.
 */
export async function readGlobalG3ApiFootballOddsHistoryTargets(
  db: D1DatabaseBinding,
  ownerId: string,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner) return { ok: false, status: "blocked", error: "OWNER_ID_REQUIRED", targets: [] };
  const now = nowDate.toISOString();
  const nowMs = nowDate.getTime();
  let state = await readState(db, safeOwner) ?? initialState(safeOwner, now);
  const targetSnapshotAt = Date.parse(state.target_snapshot_at);
  if (!Number.isFinite(targetSnapshotAt) ||
      nowMs - targetSnapshotAt >= TARGET_REFRESH_INTERVAL_MS) {
    const page = await readGlobalOwnerHistoryRows(db, safeOwner, HISTORY_START_AT, now, 10_000);
    if (page.source_rows_truncated) {
      return { ok: false, status: "blocked", error: "GLOBAL_G3_OWNER_HISTORY_TRUNCATED", targets: [] };
    }
    const targets = buildApiFootballGlobalG3RecentTargets(page.rows, safeOwner, nowMs);
    const targetIds = new Set(targets.map(target => target.id));
    state = {
      ...state,
      owner_id: safeOwner,
      target_snapshot_at: now,
      targets,
      processed_target_ids: state.processed_target_ids.filter(id => targetIds.has(id)),
      complete: targets.every(target => state.processed_target_ids.includes(target.id)),
    };
    await saveState(db, state);
  }
  const processed = new Set(state.processed_target_ids);
  const pending = state.targets.filter(target => !processed.has(target.id));
  if (!pending.length && !state.complete) {
    state.complete = true;
    await persistState(db, state, "complete", null, now);
  }
  return {
    ok: true,
    status: state.complete ? "complete" : state.last_step_status,
    targets_total: state.targets.length,
    targets_pending: pending.length,
    targets: pending.slice(0, MAX_FIXTURE_REQUESTS_PER_STEP).map(target => ({
      id: target.id,
      external_id: target.external_id,
    })),
  };
}

/**
 * Persist payloads fetched by the signed-in device's own network. The browser
 * never sends its API key; every payload is rechecked against the owner's exact
 * fixture ID, country, competition, kickoff and provider update timestamp.
 */
export async function importGlobalG3ApiFootballOddsHistoryBrowserBatch(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  items: Array<{ target_id: string; payload: unknown }>,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  const targetsPage = await readGlobalG3ApiFootballOddsHistoryTargets(db, ownerId, nowDate);
  if (targetsPage["ok"] !== true) return targetsPage;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_FIXTURE_REQUESTS_PER_STEP) {
    return { ok: false, status: "blocked", error: "BROWSER_G3_BATCH_SIZE_INVALID" };
  }
  const state = await readState(db, ownerId);
  if (!state) return { ok: false, status: "blocked", error: "G3_TARGET_STATE_UNAVAILABLE" };
  const targetById = new Map(state.targets.map(target => [target.id, target]));
  const processedIds = new Set(state.processed_target_ids);
  const capturedAt = nowDate.toISOString();
  let requestsMade = 0;
  let quotesSaved = 0;
  let fixturesWithQuotes = 0;
  let fixturesWithoutQuotes = 0;
  for (const item of items) {
    const targetId = String(item?.target_id ?? "").trim();
    const target = targetById.get(targetId);
    if (!target || processedIds.has(targetId)) continue;
    requestsMade += 1;
    const parsed = parseApiFootballGlobalG3HistoricalOdds(item.payload, target, capturedAt);
    if (!parsed.fixture_matched || !parsed.source_timestamp_valid || !parsed.quotes.length) {
      fixturesWithoutQuotes += 1;
      processedIds.add(targetId);
      continue;
    }
    const saved = await writeHistoricalQuoteRows(db, oddsDb, target, parsed.quotes, capturedAt);
    quotesSaved += saved;
    fixturesWithQuotes += 1;
    processedIds.add(targetId);
  }
  if (requestsMade === 0) {
    return { ...publicState(state, true), browser_transport: "device_direct", status: state.complete ? "complete" : "progress", requests_made: 0, quotes_saved_this_step: 0, skipped: "NO_NEW_OWNER_TARGETS" };
  }
  state.processed_target_ids = [...processedIds];
  state.fixtures_processed_total += requestsMade;
  state.fixtures_with_quotes_total += fixturesWithQuotes;
  state.quotes_saved_total += quotesSaved;
  state.last_step_requests = requestsMade;
  state.last_step_quotes_saved = quotesSaved;
  const remaining = state.targets.filter(target => !processedIds.has(target.id)).length;
  state.complete = remaining === 0;
  await persistState(db, state, state.complete ? "complete" : "progress", "BROWSER_DIRECT_IMPORT", capturedAt);
  return {
    ...publicState(state, true),
    browser_transport: "device_direct",
    status: state.complete ? "complete" : "progress",
    requests_made: requestsMade,
    fixtures_with_quotes_this_step: fixturesWithQuotes,
    fixtures_without_quotes_this_step: fixturesWithoutQuotes,
    quotes_saved_this_step: quotesSaved,
    targets_pending: remaining,
  };
}

/**
 * One bounded backfill step. It uses the owner's existing verified GLOBAL
 * API-Football result fixtures and the provider's seven-day odds retention.
 * No OddsPapi quota is consumed and no synthetic timestamps are created.
 */
export async function runGlobalG3ApiFootballOddsHistoryStep(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  env: D1WorkerEnv,
  nowDate = new Date(),
): Promise<Record<string, unknown>> {
  const apiKeyConfigured = Boolean(
    (env.API_FOOTBALL_KEY ?? env.API_FOOTBALL_API_KEY ?? "").trim() ||
    (env.API_FOOTBALL_PROXY_URL ?? "").trim(),
  );
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner) return { ok: false, status: "blocked", error: "OWNER_ID_REQUIRED" };
  if (!apiKeyConfigured) return publicState(null, false);

  const now = nowDate.toISOString();
  const nowMs = nowDate.getTime();
  const prior = await readState(db, safeOwner);
  let state = prior ?? initialState(safeOwner, now);
  const targetSnapshotAt = Date.parse(state.target_snapshot_at);
  if (!Number.isFinite(targetSnapshotAt) ||
      nowMs - targetSnapshotAt >= TARGET_REFRESH_INTERVAL_MS) {
    const page = await readGlobalOwnerHistoryRows(db, safeOwner, HISTORY_START_AT, now, 10_000);
    if (page.source_rows_truncated) {
      return {
        ok: false,
        status: "blocked",
        error: "GLOBAL_G3_OWNER_HISTORY_TRUNCATED",
        source_rows: page.rows.length,
      };
    }
    const targets = buildApiFootballGlobalG3RecentTargets(page.rows, safeOwner, nowMs);
    const targetIds = new Set(targets.map(target => target.id));
    const processedIds = state.processed_target_ids.filter(id => targetIds.has(id));
    state = {
      ...state,
      owner_id: safeOwner,
      target_snapshot_at: now,
      targets,
      processed_target_ids: processedIds,
      complete: targets.every(target => processedIds.includes(target.id)),
    };
  }

  const targetIds = new Set(state.targets.map(target => target.id));
  state.processed_target_ids = state.processed_target_ids.filter(id => targetIds.has(id));
  const processed = new Set(state.processed_target_ids);
  const pending = state.targets.filter(target => !processed.has(target.id));
  if (!pending.length) {
    state.complete = true;
    await persistState(db, state, "complete", null, now);
    return publicState(state, true);
  }

  const localCooldownUntilMs = Date.parse(String(state.provider_cooldown_until ?? ""));
  if (Number.isFinite(localCooldownUntilMs) && localCooldownUntilMs > nowMs) {
    const reason = "API_FOOTBALL_G3_PROVIDER_COOLDOWN_ACTIVE";
    await persistState(db, state, "deferred", reason, now);
    return {
      ...publicState(state, true),
      status: "deferred",
      error: reason,
      provider_cooldown_until: state.provider_cooldown_until,
    };
  }

  // Every server-side API-Football consumer shares one durable circuit breaker.
  // This blocks manual and scheduled G3 imports while result sync or any archive
  // has an active rate-limit cooldown; a failed D1 read fails closed.
  const sharedCooldown = await readD1ApiFootballCircuitBreaker(db, nowDate);
  if (sharedCooldown.blocked) {
    const reason = "API_FOOTBALL_SHARED_COOLDOWN_ACTIVE:" + String(sharedCooldown.source ?? "unknown");
    await persistState(db, state, "deferred", reason, now);
    return {
      ...publicState(state, true),
      status: "deferred",
      error: reason,
      shared_cooldown_until: sharedCooldown.blocked_until,
      shared_cooldown_source: sharedCooldown.source,
      shared_cooldown_failure_code: sharedCooldown.failure_code,
    };
  }

  let account: ApiFootballAccountSnapshot;
  try {
    account = await readAccountSnapshot(env);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "API_FOOTBALL_ACCOUNT_STATUS_FAILED";
    applyImporterRateLimitCooldown(state, reason, env, nowDate);
    await persistState(db, state, "deferred", reason.slice(0, 160), now);
    return { ...publicState(state, true), status: "deferred", error: reason.slice(0, 160) };
  }

  const dailyReserve = Math.max(
    MIN_DAILY_REQUEST_RESERVE,
    Math.ceil(account.daily_limit * DAILY_REQUEST_RESERVE_RATIO),
  );
  const safeDailyRequests = Math.max(0, account.daily_remaining - dailyReserve);
  if (account.per_minute_remaining != null && account.per_minute_remaining <= 5) {
    await persistState(db, state, "deferred", "API_FOOTBALL_MINUTE_QUOTA_LOW", now);
    return { ...publicState(state, true), status: "deferred", daily_requests_remaining: account.daily_remaining };
  }
  const requestBudget = Math.min(MAX_FIXTURE_REQUESTS_PER_STEP, safeDailyRequests);
  if (requestBudget <= 0) {
    await persistState(db, state, "deferred", "API_FOOTBALL_DAILY_RESERVE_PROTECTED", now);
    return { ...publicState(state, true), status: "deferred", daily_requests_remaining: account.daily_remaining };
  }

  let requestsMade = 0;
  let quotesSaved = 0;
  let fixturesWithQuotes = 0;
  let fixturesWithoutQuotes = 0;
  let fixturesRejectedByTimestamp = 0;
  let apiError: string | null = null;
  const processedIds = new Set(state.processed_target_ids);

  for (const target of pending.slice(0, requestBudget)) {
    const fixtureId = String(target.external_id);
    let payload: Record<string, unknown> | null;
    let rateLimitRemaining: number | null = null;
    try {
      const result = await requestJson(
        env,
        "/odds?fixture=" + encodeURIComponent(fixtureId),
      );
      payload = result.payload;
      rateLimitRemaining = readRateLimitRemaining(result.response.headers);
      requestsMade++;
    } catch (error) {
      apiError = (error instanceof Error ? error.message : "API_FOOTBALL_ODDS_REQUEST_FAILED").slice(0, 180);
      applyImporterRateLimitCooldown(state, apiError, env, new Date());
      break;
    }
    const capturedAt = new Date().toISOString();
    const parsed = parseApiFootballGlobalG3HistoricalOdds(payload, target, capturedAt);
    if (!parsed.fixture_matched || !parsed.source_timestamp_valid) {
      if (parsed.reason === "SOURCE_UPDATE_NOT_PREKICKOFF_OR_OUTSIDE_14_DAYS") fixturesRejectedByTimestamp++;
      fixturesWithoutQuotes++;
      processedIds.add(target.id);
      if (rateLimitRemaining != null && rateLimitRemaining <= 5) break;
      await new Promise<void>(resolve => setTimeout(resolve, API_REQUEST_DELAY_MS));
      continue;
    }
    if (!parsed.quotes.length) {
      fixturesWithoutQuotes++;
      processedIds.add(target.id);
      if (rateLimitRemaining != null && rateLimitRemaining <= 5) break;
      await new Promise<void>(resolve => setTimeout(resolve, API_REQUEST_DELAY_MS));
      continue;
    }
    const saved = await writeHistoricalQuoteRows(db, oddsDb, target, parsed.quotes, capturedAt);
    quotesSaved += saved;
    fixturesWithQuotes++;
    processedIds.add(target.id);
    if (rateLimitRemaining != null && rateLimitRemaining <= 5) break;
    await new Promise<void>(resolve => setTimeout(resolve, API_REQUEST_DELAY_MS));
  }

  state.processed_target_ids = [...processedIds];
  state.fixtures_processed_total += processedIds.size - processed.size;
  state.fixtures_with_quotes_total += fixturesWithQuotes;
  state.quotes_saved_total += quotesSaved;
  state.last_step_requests = requestsMade;
  state.last_step_quotes_saved = quotesSaved;
  const remaining = state.targets.filter(target => !processedIds.has(target.id)).length;
  state.complete = remaining === 0;
  const status = apiError ? "deferred" : state.complete ? "complete" : "progress";
  await persistState(db, state, status, apiError, new Date().toISOString());
  return {
    ...publicState(state, true),
    status,
    requests_made: requestsMade,
    daily_requests_remaining: account.daily_remaining - requestsMade,
    fixtures_with_quotes_this_step: fixturesWithQuotes,
    fixtures_without_quotes_this_step: fixturesWithoutQuotes,
    fixtures_rejected_by_source_timestamp: fixturesRejectedByTimestamp,
    quotes_saved_this_step: quotesSaved,
    targets_pending: remaining,
    error: apiError,
  };
}

/** Cron entrypoint: exactly one enabled owner may be written automatically. */
export async function runD1ScheduledGlobalG3ApiFootballOddsHistoryStep(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  const apiKeyConfigured = Boolean(
    (env.API_FOOTBALL_KEY ?? env.API_FOOTBALL_API_KEY ?? "").trim() ||
    (env.API_FOOTBALL_PROXY_URL ?? "").trim(),
  );
  if (!apiKeyConfigured) return { status: "skipped", reason: "API_FOOTBALL_KEY_NOT_CONFIGURED" };

  const owners = await db.prepare(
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
  return runGlobalG3ApiFootballOddsHistoryStep(
    db,
    oddsDb,
    activeOwners[0].id,
    env,
  );
}
