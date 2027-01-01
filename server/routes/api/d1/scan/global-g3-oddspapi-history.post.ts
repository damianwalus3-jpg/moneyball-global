import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";
import { mirrorD1MatchesToOdds } from "../../../../utils/d1-odds-match-mirror";
import { stableOddsQuoteId } from "../../../../utils/d1-odds-identity";
import {
  readGlobalOwnerHistoryRows,
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  type GlobalOwnerHistoryInput,
} from "../../../../utils/d1-global-owner-history-benchmark";
import {
  calculateOddsPapiMonthlyAppRequestLimit,
  getOddsPapiAccountAccessFailure,
  isOddsPapiKeyConfigured,
  oddsPapiRequestUrl,
  oddsPapiErrorDetail,
  oddsPapiRateLimitRetryMs,
  redactOddsPapiSecret,
  resolveOddsPapiAccountAccess,
  rankGlobalG3HistoricalBookmakers,
  ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE,
} from "../../../../utils/d1-oddspapi";
import {
  selectOddsPapiFullTime1X2Market,
  parseOddsPapiHistoricalTriplets,
  isOddsPapiSettledSoccerFixture,
  type OddsPapiHistoricalFixture,
  type OddsPapiHistoricalMarketDefinition,
} from "../../../../utils/d1-oddspapi-historical";
import { sameFixtureCompetitionScope, teamNamesMatch } from "../../../../utils/api-football-team-matching";
import {
  GLOBAL_G3_DISCOVERY_DELAY_MS,
  selectGlobalG3HistoricalTargets,
  getGlobalG3HistoricalFixturesPerStep,
  getNextGlobalG3DiscoveryAt,
  isGlobalG3DiscoveryStepDue,
  canRunNextGlobalG3HistoricalBookmakerCall,
  GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST,
  GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS,
  GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP,
  sliceGlobalG3FixtureBatch,
  sliceGlobalG3HistoricalBookmakerBatches,
  sliceGlobalG3DiscoveryWindowBatch,
} from "../../../../utils/d1-global-g3-import-policy";
import {
  buildOddsPapiSettledFixtureDiscoveryWindows,
  buildOddsPapiSettledFixturesWindowPath,
  type OddsPapiSettledFixtureDiscoveryWindow,
} from "../../../../utils/d1-oddspapi-discovery-windows";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
// v4 expands the source plan to every 2026 chronological split (including development)
// and writes exact target/result identity fields required by the G3 SQL verifier.
const PLAN_VERSION = 4;
const PLAN_PREFIX = "oddspapi_g3_history_v3:";
const MONTHLY_QUOTA_PREFIX = "oddspapi_bwin_be_monthly_";
// Bounded step sizes are centralised in d1-global-g3-import-policy.ts.
const PROVIDER_DELAY_MS = GLOBAL_G3_DISCOVERY_DELAY_MS;

type G3Target = {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
  result_source: string;
  kickoff_at: string;
};

type PlanFixture = {
  target_id: string;
  fixtureId: string;
  startTime: string;
  participant1Name: string;
  participant2Name: string;
  categoryName: string;
  tournamentName: string;
};

type HistoricalImportPlan = {
  version: 4;
  owner_id: string;
  phase: "discover" | "import" | "complete";
  created_at: string;
  updated_at: string;
  targets: G3Target[];
  discovery_windows: OddsPapiSettledFixtureDiscoveryWindow[];
  discovery_window_cursor: number;
  candidates_by_target: Record<string, PlanFixture[]>;
  fixtures: PlanFixture[];
  fixture_cursor: number;
  bookmaker_batch_cursor: number;
  bookmaker_batch_has_triplets: boolean;
  bookmaker_slugs: string[];
  provider_plan?: "FREE";
  provider_subscription_price?: number | null;
  provider_request_limit?: number;
  provider_request_count_at_init?: number;
  market: OddsPapiHistoricalMarketDefinition;
  stats: {
    discovery_windows_queried: number;
    provider_fixtures_seen: number;
    target_fixtures_matched: number;
    ambiguous_targets: number;
    unmatched_targets: number;
    historical_fixtures_queried: number;
    historical_odds_requests: number;
    fixtures_with_triplets: number;
    quotes_saved: number;
    fixtures_without_triplets: number;
    provider_errors: number;
  };
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function providerList(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.map(asObject).filter(
    (item): item is Record<string, unknown> => item !== null,
  );
  const root = asObject(value);
  if (!root) return [];
  for (const key of ["data", "response", "results"]) {
    if (Array.isArray(root[key])) return (root[key] as unknown[]).map(asObject).filter(
      (item): item is Record<string, unknown> => item !== null,
    );
  }
  return [];
}

async function fetchOddsPapi(path: string, apiKey: string): Promise<unknown> {
  const response = await fetch(oddsPapiRequestUrl(path, apiKey), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || payload == null) {
    const detail = redactOddsPapiSecret(
      oddsPapiErrorDetail(payload),
      apiKey,
    );
    throw new Error("ODDSPAPI_HTTP_" + response.status + ": " + detail.slice(0, 180));
  }
  return payload;
}

async function fetchOddsPapiHistorical(
  fixtureId: string,
  bookmakerSlugs: string[],
  apiKey: string,
): Promise<unknown | null> {
  const path = "/historical-odds?fixtureId=" + encodeURIComponent(fixtureId) +
    "&bookmakers=" + encodeURIComponent(bookmakerSlugs.join(","));
  const response = await fetch(oddsPapiRequestUrl(path, apiKey), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404) return null;
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok && payload != null) return payload;

  // Do not retry inline: one cron step has a strict 18-call network budget.
  // Leave the bookmaker cursor unchanged; the next scheduled slot resumes it.
  const retryMs = response.status === 429 ? oddsPapiRateLimitRetryMs(payload) : null;
  const detail = redactOddsPapiSecret(
    oddsPapiErrorDetail(payload),
    apiKey,
  );
  if (retryMs !== null) {
    throw new Error("ODDSPAPI_HISTORICAL_RATE_LIMITED_RETRY_MS_" + retryMs);
  }
  throw new Error("ODDSPAPI_HISTORICAL_HTTP_" + response.status + ": " + detail.slice(0, 180));
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function planDataset(ownerId: string): string {
  return PLAN_PREFIX + ownerId;
}

async function reserveOddsPapiMonthlyRequest(
  db: D1DatabaseBinding,
  access: { request_limit: number; request_count: number },
  locallyTrackedAtProviderSnapshot?: number,
  quotaSnapshotAt = new Date(),
): Promise<void> {
  const now = quotaSnapshotAt;
  const dataset = MONTHLY_QUOTA_PREFIX + now.toISOString().slice(0, 7);
  const updatedAt = now.toISOString();
  const current = await db.prepare(
    "SELECT imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset).first<{ imported_rows: number }>();
  const locallyTracked = current == null ? 0 : Number(current.imported_rows);
  const maximumAppCalls = calculateOddsPapiMonthlyAppRequestLimit(
    access.request_limit,
    access.request_count,
    locallyTracked,
    0,
    locallyTrackedAtProviderSnapshot,
  );
  if (maximumAppCalls < 1) throw new Error("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED");
  const reservation = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,NULL,1,?,'active',?) " +
      "ON CONFLICT(dataset) DO UPDATE SET " +
      "imported_rows=moneyball_import_state.imported_rows+1," +
      "expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at " +
      "WHERE moneyball_import_state.imported_rows+1<=excluded.expected_rows " +
      "RETURNING imported_rows",
  ).bind(dataset, maximumAppCalls, updatedAt).first<{ imported_rows: number }>();
  if (!reservation) throw new Error("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED");
}

async function loadPlan(
  db: D1DatabaseBinding,
  dataset: string,
): Promise<{ plan: HistoricalImportPlan | null; status: string; importedRows: number }> {
  const row = await db.prepare(
    "SELECT last_id,status,imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset).first<{ last_id: string | null; status: string; imported_rows: number }>();
  if (!row?.last_id) return { plan: null, status: row?.status ?? "not_started", importedRows: Number(row?.imported_rows ?? 0) };
  try {
    const value = JSON.parse(row.last_id) as HistoricalImportPlan;
    if (value.version !== PLAN_VERSION || !Array.isArray(value.targets) ||
        !Array.isArray(value.discovery_windows) || !Number.isSafeInteger(value.discovery_window_cursor) ||
        !Array.isArray(value.fixtures)) {
      return { plan: null, status: "invalid_state", importedRows: Number(row.imported_rows ?? 0) };
    }
    return { plan: value, status: row.status, importedRows: Number(row.imported_rows ?? 0) };
  } catch {
    return { plan: null, status: "invalid_state", importedRows: Number(row.imported_rows ?? 0) };
  }
}

async function savePlan(
  db: D1DatabaseBinding,
  dataset: string,
  plan: HistoricalImportPlan,
  status: "active" | "complete" | "failed",
): Promise<void> {
  plan.updated_at = new Date().toISOString();
  const saved = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) " +
      "ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    dataset,
    JSON.stringify(plan),
    plan.stats.quotes_saved,
    plan.targets.length,
    status,
    plan.updated_at,
  ).run();
  if (!saved.success) throw new Error("ODDSPAPI_G3_IMPORT_STATE_SAVE_FAILED");
}

function publicProgress(
  plan: HistoricalImportPlan | null,
  status: string,
  keyConfigured: boolean,
  importedRows = 0,
) {
  return {
    key_configured: keyConfigured,
    status,
    phase: plan?.phase ?? "not_started",
    targets: plan?.targets.length ?? 0,
    discovery_windows_total: plan?.discovery_windows.length ?? 0,
    discovery_windows_queried: plan?.stats.discovery_windows_queried ?? 0,
    // Preserve the legacy progress fields for older app builds; values now count
    // date windows, not league-by-league requests.
    tournaments_total: plan?.discovery_windows.length ?? 0,
    tournaments_queried: plan?.stats.discovery_windows_queried ?? 0,
    provider_fixtures_seen: plan?.stats.provider_fixtures_seen ?? 0,
    target_fixtures_matched: plan?.stats.target_fixtures_matched ?? 0,
    ambiguous_targets: plan?.stats.ambiguous_targets ?? 0,
    unmatched_targets: plan?.stats.unmatched_targets ?? 0,
    historical_fixtures_total: plan?.fixtures.length ?? 0,
    historical_fixtures_queried: plan?.stats.historical_fixtures_queried ?? 0,
    historical_odds_requests: plan?.stats.historical_odds_requests ?? 0,
    historical_bookmakers_per_request: GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST,
    historical_bookmaker_batches_total: plan ? sliceGlobalG3HistoricalBookmakerBatches(plan.bookmaker_slugs).length : 0,
    historical_bookmaker_batch_cursor: plan?.bookmaker_batch_cursor ?? 0,
    historical_requests_per_step_limit: GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP,
    fixtures_with_triplets: plan?.stats.fixtures_with_triplets ?? 0,
    fixtures_without_triplets: plan?.stats.fixtures_without_triplets ?? 0,
    quotes_saved: plan?.stats.quotes_saved ?? importedRows,
    provider_errors: plan?.stats.provider_errors ?? 0,
    provider_plan: plan?.provider_plan ?? "not_checked",
    provider_subscription_price: plan?.provider_subscription_price ?? null,
    provider_request_limit: plan?.provider_request_limit ?? null,
    provider_request_count_at_init: plan?.provider_request_count_at_init ?? null,
    provider_bookmakers: plan?.bookmaker_slugs ?? [],
    updated_at: plan?.updated_at ?? null,
    note: !keyConfigured
      ? "Brak skonfigurowanego ODDSPAPI_API_KEY w sekretach Cloudflare Worker."
      : plan?.phase === "complete"
        ? "Import historyczny zakończony. Odśwież raport G3, aby sprawdzić próbę rynkową."
        : plan?.phase === "discover"
          ? "Wyszukiwanie zakończonych meczów piłkarskich w oknach dat UTC (do 10 dni każde)."
          : plan?.phase === "import"
            ? "Pobieranie historycznych zmian cen z rzeczywistymi timestampami UTC."
            : "Import historyczny nie został jeszcze uruchomiony.",
  };
}

function buildG3Targets(rows: GlobalOwnerHistoryInput[], ownerId: string): G3Target[] {
  const canonical = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow))
    .sort((a, b) =>
      Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
      String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
  // Include all chronological partitions for which the provider documents archive
  // coverage (January 2026 onward). Development quotes are training evidence only;
  // validation and untouched holdout remain evaluation-only in the benchmark.
  return selectGlobalG3HistoricalTargets(canonical)
    .map(row => ({
      id: String(row.id),
      owner_id: ownerId,
      external_id: String(row.external_id ?? ""),
      source: String(row.source ?? ""),
      country: String(row.country ?? ""),
      competition: String(row.competition ?? ""),
      gender: String(row.gender ?? "men"),
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      home_score: Number(row.home_score),
      away_score: Number(row.away_score),
      result_source: String(row.source ?? ""),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
    }));
}

function targetFixturesForDiscoveryWindow(
  fixtures: Array<Record<string, unknown>>,
  targets: G3Target[],
): Array<{ target_id: string; fixture: OddsPapiHistoricalFixture }> {
  const output: Array<{ target_id: string; fixture: OddsPapiHistoricalFixture }> = [];
  // Finished fixtures report hasOdds=false because that flag describes
  // the current/live board, not the retained historical price archive.
  const eligible = fixtures.filter(isOddsPapiSettledSoccerFixture);
  for (const target of targets) {
    for (const item of eligible) {
      const fixture: OddsPapiHistoricalFixture = {
        fixtureId: String(item["fixtureId"] ?? ""),
        startTime: String(item["startTime"] ?? ""),
        participant1Name: String(item["participant1Name"] ?? ""),
        participant2Name: String(item["participant2Name"] ?? ""),
        categoryName: String(item["categoryName"] ?? ""),
        tournamentName: String(item["tournamentName"] ?? ""),
        statusId: Number(item["statusId"]),
        hasOdds: item["hasOdds"] === true,
      };
      // The window response spans every country/league. Re-check the actual
      // fixture's exact scope before even considering team/time identity.
      if (!sameFixtureCompetitionScope(target, fixture.categoryName, fixture.tournamentName)) continue;
      const kickoff = Date.parse(target.kickoff_at);
      const providerKickoff = Date.parse(fixture.startTime);
      if (!fixture.fixtureId || !fixture.participant1Name || !fixture.participant2Name ||
          !Number.isFinite(providerKickoff) ||
          Math.abs(providerKickoff - kickoff) > 4 * 60 * 60 * 1000) continue;
      if (!teamNamesMatch(target.home_team, fixture.participant1Name) ||
          !teamNamesMatch(target.away_team, fixture.participant2Name)) continue;
      output.push({ target_id: target.id, fixture });
    }
  }
  return output;
}

async function mirrorHistoricalTarget(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  target: G3Target,
  now: string,
): Promise<void> {
  await mirrorD1MatchesToOdds(mainDb, oddsDb, [{
    id: target.id,
    owner_id: target.owner_id,
    external_id: target.external_id || target.id,
    source: target.source,
    competition: target.competition || null,
    country: target.country,
    gender: target.gender || "men",
    home_team: target.home_team,
    away_team: target.away_team,
    kickoff_at: target.kickoff_at,
    kickoff_date: target.kickoff_at.slice(0, 10),
    status: "finished",
  }], now);
}

async function writeHistoricalQuotes(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  target: G3Target,
  fixture: PlanFixture,
  quotes: ReturnType<typeof parseOddsPapiHistoricalTriplets>,
  capturedAt: string,
): Promise<number> {
  if (!quotes.length) return 0;
  await mirrorHistoricalTarget(mainDb, oddsDb, target, capturedAt);
  const columns = [
    "id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport",
    "market_group_id","market_id","market_name","selection_id","selection_label",
    "selection_side","selection_line","selection_handicap","odds","suspended","phase",
    "price_timestamp","provider_polled_at","captured_at","raw_quote","mapped_market","mapped_selection",
  ];
  const values: Array<Array<string | number | null>> = [];
  for (const quote of quotes) {
    // Use a new immutable ID namespace so previously imported rows without
    // the stricter target/result provenance are not silently retained by
    // ON CONFLICT DO NOTHING when the corrected plan replays existing fixtures.
    const id = await stableOddsQuoteId({
      provider: "OddsPapi-Historical-G3-v2",
      fixtureId: target.owner_id + ":" + fixture.fixtureId,
      bookmaker: quote.bookmakerSlug,
      marketGroupId: quote.marketId,
      marketId: quote.marketId,
      mappedMarket: "1X2",
      mappedSelection: quote.selection,
    });
    const closingBatchId = await stableOddsQuoteId({
      provider: "OddsPapi-Historical-Closing-G3-v2",
      fixtureId: target.owner_id + ":" + fixture.fixtureId,
      bookmaker: quote.bookmakerSlug,
      marketGroupId: quote.marketId,
      marketId: "full-time-1x2",
      mappedMarket: "1X2",
      mappedSelection: "CLOSE",
    });
    values.push([
      id, target.owner_id, target.id, "OddsPapi-Historical", fixture.fixtureId,
      quote.bookmaker, "soccer", quote.marketId, quote.marketId, quote.marketName,
      quote.outcomeId, quote.outcomeName, quote.outcomeName, null, null, quote.odds,
      0, "prematch", quote.priceTimestamp, capturedAt, capturedAt,
      JSON.stringify({
        fixtureId: fixture.fixtureId,
        target_match_id: target.id,
        target_kickoff_at: target.kickoff_at,
        provider_fixture_start_time: fixture.startTime,
        provider_fixture_status_id: 2,
        target_result_verified: target.result_source.trim().length > 0 &&
          Number.isInteger(target.home_score) && target.home_score >= 0 &&
          Number.isInteger(target.away_score) && target.away_score >= 0,
        target_home_score: target.home_score,
        target_away_score: target.away_score,
        target_result_source: target.result_source,
        source: "OddsPapi /v4/historical-odds",
        source_url: "https://oddspapi.io/en/docs/get-historical-odds",
        source_endpoint: "GET /v4/historical-odds",
        provider_fixture_status: "finished",
        import_method: "oddspapi_historical_api",
        price_time_kind: "closing_before_kickoff",
        closing_before_kickoff_verified: true,
        closing_batch_id: closingBatchId,
        odds_stage: "closing",
        source_cutoff: "scheduled_kickoff",
        marketId: quote.marketId,
        outcomeId: quote.outcomeId,
        price_timestamp: quote.priceTimestamp,
        bookmaker: quote.bookmakerSlug,
        price: quote.rawPrice,
        imported_at: capturedAt,
      }),
      "1X2", quote.selection,
    ]);
  }
  const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
  for (let offset = 0; offset < values.length; offset += 4) {
    const chunk = values.slice(offset, offset + 4);
    const placeholders = chunk.map(() => "(" + columns.map(() => "?").join(",") + ")").join(",");
    statements.push(oddsDb.prepare(
      "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES " + placeholders +
      " ON CONFLICT(id) DO NOTHING",
    ).bind(...chunk.flat()));
  }
  let insertedRows = 0;
  for (let offset = 0; offset < statements.length; offset += 20) {
    const batch = statements.slice(offset, offset + 20);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("ODDSPAPI_G3_QUOTE_BATCH_FAILED");
    }
    insertedRows += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return insertedRows;
}

/**
 * Shared authenticated/cron implementation. The scheduled caller derives the
 * sole active owner from D1 and invokes the same free-plan/quota guarded flow;
 * no public unauthenticated route is introduced.
 */
export async function runGlobalG3HistoryAction(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  action: "status" | "initialize" | "step",
): Promise<Response> {
  const keyConfigured = isOddsPapiKeyConfigured(apiKey);
  if (!["status", "initialize", "step"].includes(action)) {
    return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
  }
  const dataset = planDataset(ownerId);
  try {
    const stored = await loadPlan(db, dataset);
    if (action === "status") {
      return jsonResponse({ ok: true, ...publicProgress(stored.plan, stored.status, keyConfigured, stored.importedRows) });
    }
    if (!keyConfigured) {
      return jsonResponse({
        ok: false,
        error: "ODDSPAPI_API_KEY_NOT_CONFIGURED",
        ...publicProgress(stored.plan, "key_not_configured", false, stored.importedRows),
      }, 409);
    }

    let plan = stored.plan;
    if (action === "initialize") {
      if (plan && stored.status === "active") {
        return jsonResponse({ ok: true, resumed: true, ...publicProgress(plan, stored.status, true) });
      }
      if (plan && stored.status === "complete") {
        return jsonResponse({ ok: true, already_complete: true, ...publicProgress(plan, stored.status, true) });
      }

      const now = new Date().toISOString();
      const historyPage = await readGlobalOwnerHistoryRows(db, ownerId, HISTORY_START_AT, now);
      const sourceRows = historyPage.rows;
      if (historyPage.source_rows_truncated) {
        return jsonResponse({
          ok: false,
          error: "GLOBAL_G3_OWNER_HISTORY_TRUNCATED",
          source_rows: sourceRows.length,
          pages_fetched: historyPage.pages_fetched,
        }, 409);
      }
      const targets = buildG3Targets(sourceRows, ownerId);
      if (!targets.length) {
        return jsonResponse({ ok: false, error: "GLOBAL_G3_NO_2026_VALIDATION_HOLDOUT_TARGETS" }, 409);
      }

      const accountPayload = await fetchOddsPapi("/account", apiKey);
      const accountAccessFailure = getOddsPapiAccountAccessFailure(accountPayload);
      const account = resolveOddsPapiAccountAccess(accountPayload);
      if (!account) {
        throw new Error(accountAccessFailure ?? "ODDSPAPI_ACTIVE_SUBSCRIPTION_OR_SOCCER_ACCESS_UNVERIFIED");
      }
      if (!account.is_free_plan) {
        throw new Error("ODDSPAPI_PAID_PLAN_NOT_ALLOWED");
      }
      const bookmakerSlugs = rankGlobalG3HistoricalBookmakers(account.bookmaker_slugs);
      if (!bookmakerSlugs.length) throw new Error("ODDSPAPI_NO_BOOKMAKERS_AVAILABLE");

      // The free historical endpoint is unmetered; only /markets and each
      // <10-day /fixtures discovery window use monthly requests. Fail closed if
      // the target date span could not fit inside the 80-request protected pool.
      const discoveryWindows = buildOddsPapiSettledFixtureDiscoveryWindows(targets);
      if (!discoveryWindows.length) throw new Error("ODDSPAPI_NO_SETTLED_FIXTURE_DISCOVERY_WINDOWS");
      const requiredDiscoveryRequests = discoveryWindows.length + 1; // + one /markets lookup
      if (requiredDiscoveryRequests > ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE) {
        throw new Error("ODDSPAPI_G3_DISCOVERY_EXCEEDS_PROTECTED_MONTHLY_RESERVE");
      }

      // G3 is allowed to spend the monthly request pool deliberately reserved
      // from normal live scans. Historical odds requests after discovery are
      // free, and each one is rate-limited independently to a 3-second interval.
      await reserveOddsPapiMonthlyRequest(db, account);
      await delay(PROVIDER_DELAY_MS);
      const marketsPayload = await fetchOddsPapi("/markets?language=en", apiKey);
      const market = selectOddsPapiFullTime1X2Market(providerList(marketsPayload));
      if (!market) throw new Error("ODDSPAPI_FULL_TIME_1X2_MARKET_UNAVAILABLE");
      plan = {
        version: PLAN_VERSION,
        owner_id: ownerId,
        phase: "discover",
        created_at: now,
        updated_at: now,
        targets,
        discovery_windows: discoveryWindows,
        discovery_window_cursor: 0,
        candidates_by_target: {},
        fixtures: [],
        fixture_cursor: 0,
        bookmaker_batch_cursor: 0,
        bookmaker_batch_has_triplets: false,
        bookmaker_slugs: bookmakerSlugs,
        provider_plan: "FREE",
        provider_subscription_price: account.subscription_price,
        provider_request_limit: account.request_limit,
        provider_request_count_at_init: account.request_count,
        market,
        stats: {
          discovery_windows_queried: 0,
          provider_fixtures_seen: 0,
          target_fixtures_matched: 0,
          ambiguous_targets: 0,
          unmatched_targets: 0,
          historical_fixtures_queried: 0,
          historical_odds_requests: 0,
          fixtures_with_triplets: 0,
          quotes_saved: 0,
          fixtures_without_triplets: 0,
          provider_errors: 0,
        },
      };
      await savePlan(db, dataset, plan, "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, "active", true) });
    }

    if (!plan || stored.status !== "active") {
      return jsonResponse({ ok: false, error: "ODDSPAPI_G3_IMPORT_NOT_INITIALIZED" }, 409);
    }

    // The historical-odds endpoint is free; only discovery calls need quota access.
    let access: ReturnType<typeof resolveOddsPapiAccountAccess> = null;
    let locallyTrackedAtProviderSnapshot: number | undefined;
    let monthlyQuotaSnapshotAt = new Date();
    if (plan.phase === "discover") {
      // /fixtures consumes the 250/month free-plan request budget. Discover
      // a bounded batch of targeted under-ten-day windows per half-hour slot;
      // each request remains individually reserved against the 80-call G3 pool.
      // /historical-odds itself is unmetered and is imported in its own stage.
      const lastDiscoveryAt = plan.updated_at;
      if (
        plan.stats.discovery_windows_queried > 0 &&
        !isGlobalG3DiscoveryStepDue(lastDiscoveryAt, Date.now())
      ) {
        return jsonResponse({
          ok: true,
          ...publicProgress(plan, stored.status, true),
          next_discovery_at: getNextGlobalG3DiscoveryAt(lastDiscoveryAt),
          note: "Następna partia okien terminarza zostanie wyszukana w najbliższym bezpiecznym slocie co 30 minut.",
        });
      }
      const accountPayload = await fetchOddsPapi("/account", apiKey);
      access = resolveOddsPapiAccountAccess(accountPayload);
      if (!access) throw new Error("ODDSPAPI_ACTIVE_SUBSCRIPTION_OR_SOCCER_ACCESS_UNVERIFIED");
      const quotaSnapshotAt = new Date();
      const quotaDataset = MONTHLY_QUOTA_PREFIX + quotaSnapshotAt.toISOString().slice(0, 7);
      const quotaRow = await db.prepare(
        "SELECT imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
      ).bind(quotaDataset).first<{ imported_rows: number }>();
      locallyTrackedAtProviderSnapshot = quotaRow == null ? 0 : Number(quotaRow.imported_rows);
      if (!Number.isSafeInteger(locallyTrackedAtProviderSnapshot) ||
          locallyTrackedAtProviderSnapshot < 0 ||
          locallyTrackedAtProviderSnapshot > access.request_count) {
        throw new Error("ODDSPAPI_MONTHLY_LOCAL_QUOTA_COUNTER_UNVERIFIED");
      }
      monthlyQuotaSnapshotAt = quotaSnapshotAt;
    }

    if (plan.phase === "discover") {
      if (!access) throw new Error("ODDSPAPI_ACTIVE_SUBSCRIPTION_OR_SOCCER_ACCESS_UNVERIFIED");
      const batchStartCursor = plan.discovery_window_cursor;
      const batch = sliceGlobalG3DiscoveryWindowBatch(plan.discovery_windows, batchStartCursor);
      for (let index = 0; index < batch.length; index++) {
        const window = batch[index]!;
        await reserveOddsPapiMonthlyRequest(
          db, access, locallyTrackedAtProviderSnapshot, monthlyQuotaSnapshotAt,
        );
        await delay(PROVIDER_DELAY_MS);
        const fixturePayload = await fetchOddsPapi(
          buildOddsPapiSettledFixturesWindowPath(window),
          apiKey,
        );
        const fixtures = providerList(fixturePayload);
        plan.stats.discovery_windows_queried++;
        plan.stats.provider_fixtures_seen += fixtures.length;
        const windowTargets = plan.targets.filter(target => window.target_ids.includes(target.id));
        const candidates = targetFixturesForDiscoveryWindow(fixtures, windowTargets);
        for (const candidate of candidates) {
          const values = plan.candidates_by_target[candidate.target_id] ?? [];
          if (!values.some(item => item.fixtureId === candidate.fixture.fixtureId)) {
            values.push({
              target_id: candidate.target_id,
              fixtureId: candidate.fixture.fixtureId,
              startTime: candidate.fixture.startTime,
              participant1Name: candidate.fixture.participant1Name,
              participant2Name: candidate.fixture.participant2Name,
              categoryName: candidate.fixture.categoryName,
              tournamentName: candidate.fixture.tournamentName,
            });
            plan.candidates_by_target[candidate.target_id] = values;
          }
        }
        plan.discovery_window_cursor = batchStartCursor + index + 1;
        await savePlan(db, dataset, plan, "active");
      }
      if (plan.discovery_window_cursor >= plan.discovery_windows.length) {
        const fixtureOwner = new Map<string, string[]>();
        for (const target of plan.targets) {
          const candidates = plan.candidates_by_target[target.id] ?? [];
          if (candidates.length === 1) {
            const owners = fixtureOwner.get(candidates[0]!.fixtureId) ?? [];
            owners.push(target.id);
            fixtureOwner.set(candidates[0]!.fixtureId, owners);
          }
        }
        for (const target of plan.targets) {
          const candidates = plan.candidates_by_target[target.id] ?? [];
          if (candidates.length > 1 || (candidates.length === 1 &&
              (fixtureOwner.get(candidates[0]!.fixtureId)?.length ?? 0) > 1)) {
            plan.stats.ambiguous_targets++;
            continue;
          }
          if (candidates.length === 0) {
            plan.stats.unmatched_targets++;
            continue;
          }
          plan.fixtures.push(candidates[0]!);
        }
        plan.stats.target_fixtures_matched = plan.fixtures.length;
        plan.phase = plan.fixtures.length ? "import" : "complete";
      }
      await savePlan(db, dataset, plan, plan.phase === "complete" ? "complete" : "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, plan.phase === "complete" ? "complete" : "active", true) });
    }

    if (plan.phase === "import") {
      const bookmakerBatches = sliceGlobalG3HistoricalBookmakerBatches(plan.bookmaker_slugs);
      if (!bookmakerBatches.length) throw new Error("ODDSPAPI_NO_BOOKMAKERS_AVAILABLE");
      const batchStartCursor = plan.fixture_cursor;
      const fixturesPerStep = getGlobalG3HistoricalFixturesPerStep(plan.bookmaker_slugs.length);
      const batch = sliceGlobalG3FixtureBatch(plan.fixtures, batchStartCursor, fixturesPerStep);
      let historicalRequestsThisStep = 0;
      for (let index = 0; index < batch.length; index++) {
        if (!canRunNextGlobalG3HistoricalBookmakerCall(historicalRequestsThisStep)) break;
        const fixture = batch[index]!;
        const target = plan.targets.find(item => item.id === fixture.target_id);
        if (!target) throw new Error("ODDSPAPI_G3_TARGET_NOT_FOUND_IN_PLAN");
        let fixtureHasTriplets = index === 0 && plan.bookmaker_batch_cursor > 0
          ? plan.bookmaker_batch_has_triplets === true
          : false;
        const firstBookmakerBatch = index === 0 ? plan.bookmaker_batch_cursor : 0;

        // The free endpoint accepts at most three bookmakers per call. Query
        // every bookmaker enabled on the account in sequential groups, respecting
        // its per-key 3-second interval. Persist the bookmaker cursor after every
        // successful call, so Cloudflare retries resume at the next group.
        let fixtureBookmakerBatchesComplete = true;
        for (let bookmakerIndex = firstBookmakerBatch;
          bookmakerIndex < bookmakerBatches.length;
          bookmakerIndex++) {
          const bookmakerBatch = bookmakerBatches[bookmakerIndex]!;
          if (historicalRequestsThisStep > 0) {
            await delay(GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS);
          }
          const payload = await fetchOddsPapiHistorical(
            fixture.fixtureId,
            bookmakerBatch,
            apiKey,
          );
          historicalRequestsThisStep++;
          plan.stats.historical_odds_requests++;

          if (payload != null) {
            const quotes = parseOddsPapiHistoricalTriplets(
              payload,
              fixture.fixtureId,
              target.kickoff_at,
              plan.market,
              bookmakerBatch,
            );
            if (quotes.length) {
              fixtureHasTriplets = true;
              const capturedAt = new Date().toISOString();
              const saved = await writeHistoricalQuotes(db, oddsDb, target, fixture, quotes, capturedAt);
              plan.stats.quotes_saved += saved;
            }
          }
          plan.bookmaker_batch_cursor = bookmakerIndex + 1;
          plan.bookmaker_batch_has_triplets = fixtureHasTriplets;
          await savePlan(db, dataset, plan, "active");
          if (
            !canRunNextGlobalG3HistoricalBookmakerCall(historicalRequestsThisStep) &&
            bookmakerIndex + 1 < bookmakerBatches.length
          ) {
            // Resume this fixture at the next bookmaker group on the next Cron slot.
            fixtureBookmakerBatchesComplete = false;
            break;
          }
        }
        if (!fixtureBookmakerBatchesComplete) break;

        // Every bookmaker group for this fixture has completed. Advance the
        // fixture cursor and reset its child cursor as one persisted checkpoint.
        plan.stats.historical_fixtures_queried++;
        if (fixtureHasTriplets) plan.stats.fixtures_with_triplets++;
        else plan.stats.fixtures_without_triplets++;
        plan.fixture_cursor = batchStartCursor + index + 1;
        plan.bookmaker_batch_cursor = 0;
        plan.bookmaker_batch_has_triplets = false;
        await savePlan(db, dataset, plan, "active");
      }
      if (plan.fixture_cursor >= plan.fixtures.length) plan.phase = "complete";
      await savePlan(db, dataset, plan, plan.phase === "complete" ? "complete" : "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, plan.phase === "complete" ? "complete" : "active", true) });
    }

    await savePlan(db, dataset, plan, "complete");
    return jsonResponse({ ok: true, ...publicProgress(plan, "complete", true) });
  } catch (error) {
    const detail = redactOddsPapiSecret(
      error instanceof Error ? error.message : "ODDSPAPI_G3_IMPORT_FAILED",
      apiKey,
    );
    console.error("[GLOBAL G3 historical odds] failed", detail.slice(0, 220));
    return jsonResponse({
      ok: false,
      error: detail.includes("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED") ||
          detail.includes("REQUEST_LIMIT_EXCEEDED") ||
          detail.includes("ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT")
        ? "ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT"
        : detail.includes("ODDSPAPI_PAID_PLAN_NOT_ALLOWED")
          ? "ODDSPAPI_PAID_PLAN_NOT_ALLOWED"
          : "ODDSPAPI_G3_IMPORT_FAILED",
      message: detail.slice(0, 220),
    }, 503);
  }

}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const input = await parseJson<{ action?: string }>(request);
  const action = String(input?.action ?? "status");
  if (!["status", "initialize", "step"].includes(action)) {
    return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
  }
  return runGlobalG3HistoryAction(
    db,
    oddsDb,
    user.id,
    env.ODDSPAPI_API_KEY ?? "",
    action as "status" | "initialize" | "step",
  );
});
