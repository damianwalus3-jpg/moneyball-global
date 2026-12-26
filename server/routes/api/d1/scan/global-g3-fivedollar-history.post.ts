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
  analyzeFiveDollarG3TargetLinks,
  isFiveDollarEgyptPremierLeagueTarget,
  parseFiveDollarG3Fixtures,
  parseFiveDollarG3Odds1X2,
  normalizeFiveDollarApiKey,
  type FiveDollarG3Fixture,
  type FiveDollarG3Target,
} from "../../../../utils/d1-global-g3-fivedollar-history";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const ODDS_HISTORY_START_AT = "2026-01-01T00:00:00.000Z";
const HISTORY_DAYS = 364;
const PLAN_PREFIX = "fivedollar_community_g3_history_v1:";
const PROVIDER = "5DollarFootballAPI";
const PROVIDER_BASE = "https://api.5dollarfootballapi.com/v1";
const DISCOVERY_PAGES_PER_STEP = 3;
const FIXTURE_ODDS_PER_STEP = 9;
const PROVIDER_REQUEST_DELAY_MS = 3_200;

type PlanFixture = {
  target_id: string;
  fixture_id: string;
  kickoff_utc: string;
  home_team: string;
  away_team: string;
  status: string;
};

type ImportPlan = {
  version: 1;
  owner_id: string;
  phase: "discover" | "import" | "complete";
  created_at: string;
  updated_at: string;
  country_pack: "EG";
  league_id: string;
  league_name: string;
  targets: FiveDollarG3Target[];
  provider_fixtures: FiveDollarG3Fixture[];
  fixtures: PlanFixture[];
  page_cursor: number;
  pages_total: number;
  fixture_cursor: number;
  stats: {
    pages_queried: number;
    provider_requests_made: number;
    provider_fixtures_seen: number;
    matched_targets: number;
    ambiguous_targets: number;
    unmatched_targets: number;
    historical_fixtures_queried: number;
    fixtures_with_triplets: number;
    fixtures_without_triplets: number;
    quotes_saved: number;
    provider_errors: number;
  };
};

type ProviderObject = Record<string, unknown>;

function object(value: unknown): ProviderObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as ProviderObject
    : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function planDataset(ownerId: string): string {
  return PLAN_PREFIX + ownerId;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function buildTargets(rows: GlobalOwnerHistoryInput[], ownerId: string): FiveDollarG3Target[] {
  const canonical = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow))
    .sort((a, b) =>
      Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
      String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
  const developmentEnd = Math.floor(canonical.length * 0.6);
  return canonical.slice(developmentEnd)
    .filter(row => Date.parse(String(row.kickoff_at ?? "")) >= Date.parse(ODDS_HISTORY_START_AT))
    .map(row => ({
      id: String(row.id),
      owner_id: ownerId,
      country: String(row.country ?? ""),
      competition: String(row.competition ?? ""),
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
    }))
    .filter(isFiveDollarEgyptPremierLeagueTarget);
}

async function fetchProvider(path: string, apiKey: string): Promise<unknown> {
  const normalizedKey = normalizeFiveDollarApiKey(apiKey);
  if (!normalizedKey) throw new Error("FIVEDOLLAR_API_KEY_NOT_CONFIGURED");
  const response = await fetch(PROVIDER_BASE + path, {
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + normalizedKey,
    },
    signal: AbortSignal.timeout(5_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || payload == null) {
    // Never return the authorization header or request URL in a diagnostic.
    throw new Error("FIVEDOLLAR_HTTP_" + response.status);
  }
  const root = object(payload);
  if (root?.["success"] === 0 || root?.["success"] === false) {
    const error = object(root["error"]);
    const code = String(error?.["code"] ?? root["code"] ?? "PROVIDER_REJECTED_REQUEST");
    throw new Error("FIVEDOLLAR_" + code.replace(/[^A-Z0-9_]/gi, "_").slice(0, 80));
  }
  return payload;
}

function responseData(value: unknown): unknown[] {
  const root = object(value);
  return Array.isArray(root?.["data"]) ? root["data"] as unknown[] : [];
}

function publicProgress(
  plan: ImportPlan | null,
  status: string,
  keyConfigured: boolean,
  importedRows = 0,
) {
  return {
    key_configured: keyConfigured,
    status,
    phase: plan?.phase ?? "not_started",
    country_pack: "EG",
    targets: plan?.targets.length ?? 0,
    league_id: plan?.league_id ?? null,
    league_name: plan?.league_name ?? null,
    pages_queried: plan?.stats.pages_queried ?? 0,
    provider_requests_made: plan?.stats.provider_requests_made ?? 0,
    pages_total: plan?.pages_total ?? 0,
    provider_fixtures_seen: plan?.stats.provider_fixtures_seen ?? 0,
    matched_targets: plan?.stats.matched_targets ?? 0,
    ambiguous_targets: plan?.stats.ambiguous_targets ?? 0,
    unmatched_targets: plan?.stats.unmatched_targets ?? 0,
    historical_fixtures_total: plan?.fixtures.length ?? 0,
    historical_fixtures_queried: plan?.stats.historical_fixtures_queried ?? 0,
    fixtures_with_triplets: plan?.stats.fixtures_with_triplets ?? 0,
    fixtures_without_triplets: plan?.stats.fixtures_without_triplets ?? 0,
    quotes_saved: plan?.stats.quotes_saved ?? importedRows,
    provider_errors: plan?.stats.provider_errors ?? 0,
    updated_at: plan?.updated_at ?? null,
    note: !keyConfigured
      ? "Brak sekretu FIVEDOLLARFOOTBALL_API_KEY w Cloudflare Worker."
      : plan?.phase === "complete"
        ? "Import Egypt Division 1 zakończony. Odśwież raport G3 i sprawdź liczbę kompletnych tripletów."
        : plan?.phase === "discover"
          ? "Pobieranie zakończonych meczów Egypt Division 1 i dokładne dopasowanie do celów G3."
          : plan?.phase === "import"
            ? "Pobieranie oryginalnie oznaczonych czasem otwarcia Bet365 1/X/2."
            : "Import historyczny nie został jeszcze uruchomiony.",
  };
}

async function loadPlan(
  db: D1DatabaseBinding,
  dataset: string,
): Promise<{ plan: ImportPlan | null; status: string; importedRows: number }> {
  const row = await db.prepare(
    "SELECT last_id,status,imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset).first<{ last_id: string | null; status: string; imported_rows: number }>();
  if (!row?.last_id) {
    return { plan: null, status: row?.status ?? "not_started", importedRows: Number(row?.imported_rows ?? 0) };
  }
  try {
    const value = JSON.parse(row.last_id) as ImportPlan;
    if (value.version !== 1 || !Array.isArray(value.targets) ||
        !Array.isArray(value.provider_fixtures) || !Array.isArray(value.fixtures)) {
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
  plan: ImportPlan,
  status: "active" | "complete" | "failed",
): Promise<void> {
  plan.updated_at = new Date().toISOString();
  const saved = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status," +
      "updated_at=excluded.updated_at",
  ).bind(
    dataset,
    JSON.stringify(plan),
    plan.stats.quotes_saved,
    plan.targets.length,
    status,
    plan.updated_at,
  ).run();
  if (!saved.success) throw new Error("FIVEDOLLAR_G3_IMPORT_STATE_SAVE_FAILED");
}

async function mirrorHistoricalTarget(
  oddsDb: D1DatabaseBinding,
  target: FiveDollarG3Target,
  now: string,
): Promise<void> {
  await mirrorD1MatchesToOdds(oddsDb, [{
    id: target.id,
    owner_id: target.owner_id,
    external_id: target.id,
    source: "5DollarFootballAPI-Community-G3",
    competition: target.competition || null,
    country: target.country,
    gender: "men",
    home_team: target.home_team,
    away_team: target.away_team,
    kickoff_at: target.kickoff_at,
    kickoff_date: target.kickoff_at.slice(0, 10),
    status: "finished",
  }], now);
}

async function writeOpeningQuotes(
  oddsDb: D1DatabaseBinding,
  target: FiveDollarG3Target,
  fixture: PlanFixture,
  quotes: ReturnType<typeof parseFiveDollarG3Odds1X2>,
  capturedAt: string,
): Promise<number> {
  if (!quotes.length) return 0;
  await mirrorHistoricalTarget(oddsDb, target, capturedAt);
  const columns = [
    "id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport",
    "market_group_id","market_id","market_name","selection_id","selection_label",
    "selection_side","selection_line","selection_handicap","odds","suspended","phase",
    "price_timestamp","provider_polled_at","captured_at","raw_quote","mapped_market","mapped_selection",
  ];
  const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
  for (const quote of quotes) {
    const id = await stableOddsQuoteId({
      provider: PROVIDER,
      fixtureId: fixture.fixture_id,
      bookmaker: "Bet365",
      marketGroupId: "1x2",
      marketId: "1x2",
      mappedMarket: "1X2",
      mappedSelection: quote.selection,
    });
    const rowValues: Array<string | number | null> = [
      id, target.owner_id, target.id, PROVIDER, fixture.fixture_id, "Bet365",
      "soccer", "1x2", "1x2", "Match Winner",
      quote.selection, quote.selection, quote.selection, null, null,
      quote.odds, 0, "prematch", quote.priceTimestamp, capturedAt, capturedAt,
      JSON.stringify({
        source: PROVIDER,
        source_url: "https://5dollarfootballapi.com/docs/odds",
        source_endpoint: "GET /v1/fixtures/{id}/odds",
        source_country_pack: "EG",
        fixture_id: fixture.fixture_id,
        market: "1x2",
        bookmaker: "bet365",
        provider_fixture_status: fixture.status,
        odds_stage: quote.priceTimeKind === "closing_before_kickoff" ? "closing" : "opening",
        import_method: quote.priceTimeKind === "closing_before_kickoff"
          ? "community_api_closing"
          : "community_api_opening",
        price_time_kind: quote.priceTimeKind,
        closing_before_kickoff_verified: quote.priceTimeKind === "closing_before_kickoff",
        closing_batch_id: quote.priceTimeKind === "closing_before_kickoff"
          ? "fivedollar-community-eg-" + fixture.fixture_id + "-bet365-1x2"
          : null,
        raw: quote.raw,
        imported_at: capturedAt,
      }),
      "1X2", quote.selection,
    ];
    statements.push(oddsDb.prepare(
      "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES (" +
        columns.map(() => "?").join(",") + ") ON CONFLICT(id) DO NOTHING",
    ).bind(...rowValues));
  }
  const results = await oddsDb.batch(statements);
  if (results.length !== statements.length || results.some(result => result.success !== true)) {
    throw new Error("FIVEDOLLAR_G3_QUOTE_BATCH_FAILED");
  }
  return results.reduce((sum, result) =>
    sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
}

export async function runGlobalG3FiveDollarHistoryAction(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  action: "status" | "initialize" | "step",
): Promise<Response> {
  const keyConfigured = Boolean(normalizeFiveDollarApiKey(apiKey));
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
        error: "FIVEDOLLAR_API_KEY_NOT_CONFIGURED",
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
      const targets = buildTargets(sourceRows, ownerId);
      if (!targets.length) {
        return jsonResponse({ ok: false, error: "FIVEDOLLAR_G3_NO_EGYPT_PREMIER_LEAGUE_TARGETS" }, 409);
      }

      await delay(PROVIDER_REQUEST_DELAY_MS);
      const leaguesPayload = await fetchProvider("/leagues?country=EG&include=seasons&per_page=100&page=1", apiKey);
      const leagues = responseData(leaguesPayload).map(object).filter((row): row is ProviderObject => row !== null);
      const matching = leagues.filter(row => {
        const country = object(row["country"]);
        return String(country?.["code"] ?? "").toUpperCase() === "EG" &&
          String(country?.["name"] ?? "").trim().toLowerCase() === "egypt" &&
          String(row["name"] ?? "").trim().toLowerCase() === "egypt division 1";
      });
      if (matching.length !== 1) {
        return jsonResponse({
          ok: false,
          error: matching.length ? "FIVEDOLLAR_EGYPT_LEAGUE_AMBIGUOUS" : "FIVEDOLLAR_EGYPT_COUNTRY_PACK_NOT_AVAILABLE",
          ...publicProgress(null, "country_pack_unavailable", true),
          provider_leagues_returned: leagues.length,
        }, 409);
      }
      const league = matching[0]!;
      const leagueId = String(league["id"] ?? "").trim();
      if (!leagueId) throw new Error("FIVEDOLLAR_EGYPT_LEAGUE_ID_MISSING");

      plan = {
        version: 1,
        owner_id: ownerId,
        phase: "discover",
        created_at: now,
        updated_at: now,
        country_pack: "EG",
        league_id: leagueId,
        league_name: String(league["name"]),
        targets,
        provider_fixtures: [],
        fixtures: [],
        page_cursor: 1,
        pages_total: 1,
        fixture_cursor: 0,
        stats: {
          pages_queried: 0,
          provider_requests_made: 1,
          provider_fixtures_seen: 0,
          matched_targets: 0,
          ambiguous_targets: 0,
          unmatched_targets: 0,
          historical_fixtures_queried: 0,
          fixtures_with_triplets: 0,
          fixtures_without_triplets: 0,
          quotes_saved: 0,
          provider_errors: 0,
        },
      };
      await savePlan(db, dataset, plan, "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, "active", true) });
    }

    if (!plan || stored.status !== "active") {
      return jsonResponse({ ok: false, error: "FIVEDOLLAR_G3_IMPORT_NOT_INITIALIZED" }, 409);
    }

    if (plan.phase === "discover") {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const fromSeconds = nowSeconds - HISTORY_DAYS * 24 * 60 * 60;
      const startPage = plan.page_cursor;
      const pagesToRead = DISCOVERY_PAGES_PER_STEP;
      for (let offset = 0; offset < pagesToRead && plan.page_cursor <= plan.pages_total; offset++) {
        if (plan.stats.provider_requests_made > 0) await delay(PROVIDER_REQUEST_DELAY_MS);
        const path = "/leagues/" + encodeURIComponent(plan.league_id) +
          "/fixtures?start_time=" + fromSeconds +
          "&end_time=" + nowSeconds +
          "&status=finished&per_page=100&page=" + plan.page_cursor;
        const payload = await fetchProvider(path, apiKey);
        plan.stats.provider_requests_made++;
        const root = object(payload);
        const pageFixtures = parseFiveDollarG3Fixtures(payload, plan.league_id);
        plan.provider_fixtures.push(...pageFixtures);
        plan.stats.pages_queried++;
        plan.stats.provider_fixtures_seen += pageFixtures.length;
        const pagination = object(root?.["pagination"]);
        const pagesReported = Number(pagination?.["pages"] ?? 0);
        const hasMore = pagination?.["has_more"] === true;
        plan.pages_total = Number.isSafeInteger(pagesReported) && pagesReported > 0
          ? pagesReported
          : hasMore
            ? Math.max(plan.pages_total, plan.page_cursor + 1)
            : plan.page_cursor;
        plan.page_cursor++;
        await savePlan(db, dataset, plan, "active");
        if (!hasMore && !(Number.isSafeInteger(pagesReported) && pagesReported > 0 && plan.page_cursor <= pagesReported)) {
          break;
        }
      }
      if (plan.page_cursor > plan.pages_total) {
        const diagnostics = analyzeFiveDollarG3TargetLinks(plan.targets, plan.provider_fixtures);
        plan.fixtures = diagnostics.links.map(link => ({
          target_id: link.targetId,
          fixture_id: link.fixture.id,
          kickoff_utc: link.fixture.kickoff_utc,
          home_team: link.fixture.home_team,
          away_team: link.fixture.away_team,
          status: link.fixture.status,
        }));
        plan.stats.matched_targets = plan.fixtures.length;
        plan.stats.ambiguous_targets = diagnostics.ambiguousTargets;
        plan.stats.unmatched_targets = diagnostics.unmatchedTargets;
        plan.phase = plan.fixtures.length ? "import" : "complete";
      }
      await savePlan(db, dataset, plan, plan.phase === "complete" ? "complete" : "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, plan.phase === "complete" ? "complete" : "active", true) });
    }

    if (plan.phase === "import") {
      const batchStartCursor = plan.fixture_cursor;
      const batch = plan.fixtures.slice(batchStartCursor, batchStartCursor + FIXTURE_ODDS_PER_STEP);
      for (let index = 0; index < batch.length; index++) {
        const fixture = batch[index]!;
        const target = plan.targets.find(item => item.id === fixture.target_id);
        if (!target) throw new Error("FIVEDOLLAR_G3_TARGET_NOT_FOUND_IN_PLAN");
        if (plan.stats.provider_requests_made > 0) await delay(PROVIDER_REQUEST_DELAY_MS);
        const payload = await fetchProvider("/fixtures/" + encodeURIComponent(fixture.fixture_id) + "/odds?market=1x2", apiKey);
        plan.stats.provider_requests_made++;
        plan.stats.historical_fixtures_queried++;
        const quotes = parseFiveDollarG3Odds1X2(
          payload,
          fixture.fixture_id,
          target.kickoff_at,
          fixture.status,
        );
        if (!quotes.length) {
          plan.stats.fixtures_without_triplets++;
        } else {
          const capturedAt = new Date().toISOString();
          const saved = await writeOpeningQuotes(oddsDb, target, fixture, quotes, capturedAt);
          if (saved > 0) plan.stats.fixtures_with_triplets++;
          plan.stats.quotes_saved += saved;
        }
        plan.fixture_cursor = batchStartCursor + index + 1;
        await savePlan(db, dataset, plan, "active");
      }
      if (plan.fixture_cursor >= plan.fixtures.length) plan.phase = "complete";
      await savePlan(db, dataset, plan, plan.phase === "complete" ? "complete" : "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, plan.phase === "complete" ? "complete" : "active", true) });
    }

    await savePlan(db, dataset, plan, "complete");
    return jsonResponse({ ok: true, ...publicProgress(plan, "complete", true) });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "FIVEDOLLAR_G3_IMPORT_FAILED";
    const statusCode = detail === "FIVEDOLLAR_HTTP_403" ? "FIVEDOLLAR_COUNTRY_PACK_NOT_AVAILABLE"
      : detail === "FIVEDOLLAR_HTTP_401" ? "FIVEDOLLAR_API_KEY_INVALID"
      : detail.startsWith("FIVEDOLLAR_") ? detail.slice(0, 120)
      : "FIVEDOLLAR_G3_IMPORT_FAILED";
    console.error("[GLOBAL G3 FiveDollar import] failed", statusCode);
    return jsonResponse({ ok: false, error: statusCode, message: statusCode }, 503);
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
  return runGlobalG3FiveDollarHistoryAction(
    db,
    oddsDb,
    user.id,
    env.FIVEDOLLARFOOTBALL_API_KEY ?? "",
    action as "status" | "initialize" | "step",
  );
});
