import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "../../../../utils/d1-odds-match-mirror";
import { stableOddsQuoteId } from "../../../../utils/d1-odds-identity";
import {
  readGlobalOwnerHistoryRows,
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  type GlobalOwnerHistoryInput,
} from "../../../../utils/d1-global-owner-history-benchmark";
import {
  matchOddsApiIoPremierLeagueClosingRow,
  ODDSAPIIO_HF_DATASET_URL,
  ODDSAPIIO_HF_DATASET_VERSION,
  ODDSAPIIO_HF_FILTER_URL,
  ODDSAPIIO_HF_LICENSE,
  ODDSAPIIO_HF_LEAGUE,
  ODDSAPIIO_HF_MARKET,
  ODDSAPIIO_HF_PROVIDER,
  ODDSAPIIO_HF_SPORT,
  type OddsApiIoHistoricalClosingRow,
} from "../../../../utils/d1-global-oddsapiio-history";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const ODDS_HISTORY_START_AT = "2026-01-01T00:00:00.000Z";
const PLAN_VERSION = 1;
const PLAN_PREFIX = "global_g3_oddsapiio_hf_v1:";
const QUOTE_SOURCE_URL = ODDSAPIIO_HF_DATASET_URL;
const PAGE_SIZE = 100;
const DATASET_FILTER =
  '"sport"=\'Football\' AND "league"=\'England Premier League\' AND "market"=\'ML\'';

type G3Target = GlobalOwnerHistoryInput & {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
};

interface OddsApiIoHistoryPlan {
  version: 1;
  owner_id: string;
  phase: "import" | "complete";
  created_at: string;
  updated_at: string;
  targets: G3Target[];
  offset: number;
  total_rows: number | null;
  linked_target_ids: string[];
  processed_source_keys: string[];
  stats: {
    source_rows_seen: number;
    source_rows_matched: number;
    unique_matches_linked: number;
    unmatched_rows: number;
    ambiguous_rows: number;
    invalid_rows: number;
    quotes_inserted: number;
    rows_rejected_by_reason: Record<string, number>;
  };
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function planDataset(ownerId: string): string {
  return PLAN_PREFIX + ownerId;
}

async function loadPlan(
  db: D1DatabaseBinding,
  dataset: string,
): Promise<{ plan: OddsApiIoHistoryPlan | null; status: string }> {
  const row = await db.prepare(
    "SELECT last_id,status FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset).first<{ last_id: string | null; status: string }>();
  if (!row?.last_id) return { plan: null, status: row?.status ?? "not_started" };
  try {
    const value = JSON.parse(row.last_id) as OddsApiIoHistoryPlan;
    if (value.version !== PLAN_VERSION || !Array.isArray(value.targets) ||
        !Number.isSafeInteger(value.offset) || !value.stats) {
      return { plan: null, status: "invalid_state" };
    }
    return { plan: value, status: row.status };
  } catch {
    return { plan: null, status: "invalid_state" };
  }
}

async function savePlan(
  db: D1DatabaseBinding,
  dataset: string,
  plan: OddsApiIoHistoryPlan,
  status: "active" | "complete",
): Promise<void> {
  plan.updated_at = new Date().toISOString();
  const saved = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET " +
      "last_id=excluded.last_id,imported_rows=excluded.imported_rows," +
      "expected_rows=excluded.expected_rows,status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    dataset,
    JSON.stringify(plan),
    plan.stats.quotes_inserted,
    plan.total_rows ?? 0,
    status,
    plan.updated_at,
  ).run();
  if (!saved.success) throw new Error("ODDSAPIIO_G3_STATE_SAVE_FAILED");
}

function publicProgress(plan: OddsApiIoHistoryPlan | null, status: string) {
  return {
    key_configured: true,
    status,
    phase: plan?.phase ?? "not_started",
    targets: plan?.targets.length ?? 0,
    source_rows_total: plan?.total_rows ?? null,
    source_rows_processed: plan?.stats.source_rows_seen ?? 0,
    offset: plan?.offset ?? 0,
    source_rows_matched: plan?.stats.source_rows_matched ?? 0,
    unique_matches_linked: plan?.stats.unique_matches_linked ?? 0,
    unmatched_rows: plan?.stats.unmatched_rows ?? 0,
    ambiguous_rows: plan?.stats.ambiguous_rows ?? 0,
    invalid_rows: plan?.stats.invalid_rows ?? 0,
    quotes_inserted: plan?.stats.quotes_inserted ?? 0,
    rows_rejected_by_reason: plan?.stats.rows_rejected_by_reason ?? {},
    updated_at: plan?.updated_at ?? null,
    provider: ODDSAPIIO_HF_PROVIDER,
    dataset_version: ODDSAPIIO_HF_DATASET_VERSION,
    license: ODDSAPIIO_HF_LICENSE,
    note: !plan
      ? "Import archiwum Premier League nie został uruchomiony."
      : plan.phase === "complete"
        ? "Przeszukiwanie publicznego archiwum zakończone. Odśwież raport G3, aby sprawdzić próbę walidacyjną i untouched holdout."
        : "Import historycznych kursów zamknięcia Premier League. Kursy nie są używane jako świeże ceny do kuponów.",
  };
}

function buildG3Targets(rows: GlobalOwnerHistoryInput[], ownerId: string): G3Target[] {
  const canonical = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow))
    .sort((a, b) =>
      Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
      String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
  // Match the owner G3 audit's chronological 60/20/20 split. Market odds
  // are imported only for validation + untouched holdout, never development.
  return canonical.slice(Math.floor(canonical.length * 0.6))
    .filter(row => Date.parse(String(row.kickoff_at ?? "")) >= Date.parse(ODDS_HISTORY_START_AT))
    .map(row => ({
      ...row,
      id: String(row.id),
      owner_id: ownerId,
      external_id: String(row.external_id ?? ""),
      source: String(row.source ?? ""),
      country: String(row.country ?? ""),
      competition: String(row.competition ?? ""),
      gender: String(row.gender ?? "men"),
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
    }));
}

async function fetchFilteredPage(offset: number): Promise<{
  rows: OddsApiIoHistoricalClosingRow[];
  totalRows: number;
}> {
  const url = new URL(ODDSAPIIO_HF_FILTER_URL);
  url.searchParams.set("dataset", "odds-api-io/historical-closing-odds-sample");
  url.searchParams.set("config", "closing_odds");
  url.searchParams.set("split", "train");
  url.searchParams.set("where", DATASET_FILTER);
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("length", String(PAGE_SIZE));
  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  const root = asObject(payload);
  if (!response.ok || !root) {
    throw new Error("ODDSAPIIO_DATASET_HTTP_" + response.status);
  }
  if (root["partial"] === true) throw new Error("ODDSAPIIO_DATASET_FILTER_PARTIAL");
  const rows = Array.isArray(root["rows"]) ? root["rows"] : [];
  const totalRows = Number(root["num_rows_total"]);
  if (!Number.isSafeInteger(totalRows) || totalRows < 0 ||
      rows.some(item => !asObject(item) || !asObject(asObject(item)?.["row"]))) {
    throw new Error("ODDSAPIIO_DATASET_INVALID_RESPONSE");
  }
  return {
    rows: rows.map(item => asObject(asObject(item)?.["row"]) as unknown as OddsApiIoHistoricalClosingRow),
    totalRows,
  };
}

async function writeClosingQuotes(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  acceptedRows: Array<{ target: G3Target; row: OddsApiIoHistoricalClosingRow }>,
): Promise<number> {
  if (!acceptedRows.length) return 0;
  const importedAt = new Date().toISOString();
  const columns = [
    "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker", "sport",
    "market_group_id", "market_id", "market_name", "selection_id", "selection_label",
    "selection_side", "selection_line", "selection_handicap", "odds", "suspended", "phase",
    "price_timestamp", "provider_polled_at", "captured_at", "raw_quote", "mapped_market", "mapped_selection",
  ];
  const values: Array<Array<string | number | null>> = [];
  for (const accepted of acceptedRows) {
    const { target, row } = accepted;
    const provider = ODDSAPIIO_HF_PROVIDER;
    const bookmaker = String(row.bookmaker).trim();
    const eventId = String(row.event_id);
    const day = new Date(String(row.kickoff_utc)).toISOString().slice(0, 10);
    const marketGroupId = "closing_before_kickoff:" + QUOTE_SOURCE_URL;
    const marketId = "full-time-1x2";
    const closingBatchId = await stableOddsQuoteId({
      provider,
      fixtureId: target.id + ":" + day,
      bookmaker,
      marketGroupId: "public-csv-closing-batch",
      marketId: QUOTE_SOURCE_URL,
      mappedMarket: "1X2",
      mappedSelection: "BUNDLE",
    });
    const selections = [
      { selection: "1", odds: Number(row.price_home) },
      { selection: "X", odds: Number(row.price_draw) },
      { selection: "2", odds: Number(row.price_away) },
    ] as const;
    for (const selection of selections) {
      const id = await stableOddsQuoteId({
        provider,
        fixtureId: target.id + ":closing",
        bookmaker,
        marketGroupId,
        marketId,
        mappedMarket: "1X2",
        mappedSelection: selection.selection,
      });
      values.push([
        id, ownerId, target.id, provider, eventId, bookmaker, "soccer",
        marketGroupId, marketId, "1X2 · public closing archive",
        selection.selection, selection.selection, selection.selection, null, null,
        selection.odds, 0, "prematch", null, null, null,
        JSON.stringify({
          import_method: "public_dataset_viewer",
          provider,
          bookmaker,
          source_url: QUOTE_SOURCE_URL,
          source_file_name: "closing_odds.csv (filtered public dataset viewer)",
          source_match_id: eventId,
          source_match_date: row.kickoff_utc,
          source_country: "England",
          source_competition: ODDSAPIIO_HF_LEAGUE,
          source_home_team: row.home_team,
          source_away_team: row.away_team,
          price_time_kind: "closing_before_kickoff",
          closing_before_kickoff_verified: true,
          closing_batch_id: closingBatchId,
          price_timestamp: null,
          imported_at: importedAt,
          source_license: ODDSAPIIO_HF_LICENSE,
          source_dataset_version: ODDSAPIIO_HF_DATASET_VERSION,
          source_event_id: eventId,
          source_market: ODDSAPIIO_HF_MARKET,
          source_season: String(row.season ?? ""),
          source_scores: [Number(row.home_score), Number(row.away_score)],
          odds_selection: selection.selection,
        }),
        "1X2", selection.selection,
      ]);
    }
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
  let inserted = 0;
  for (let offset = 0; offset < statements.length; offset += 20) {
    const batch = statements.slice(offset, offset + 20);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("ODDSAPIIO_G3_QUOTE_INSERT_FAILED");
    }
    inserted += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return inserted;
}

export async function runGlobalG3OddsApiIoHistoryAction(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  action: "status" | "initialize" | "step",
): Promise<Response> {
  const dataset = planDataset(ownerId);
  try {
    const stored = await loadPlan(db, dataset);
    if (action === "status") {
      return jsonResponse({
        ok: true,
        source_scope_compatible_with_global: false,
        source_scope_reason: "ENGLAND_PREMIER_LEAGUE_IS_GEOGRAPHIC_EUROPE",
        ...publicProgress(stored.plan, stored.status),
      });
    }
    // This published sample contains only England Premier League matches.
    // GLOBAL excludes geographic Europe; scanning all 2,220 ML rows cannot
    // produce a single eligible GLOBAL target and only burns D1/provider work.
    return jsonResponse({
      ok: false,
      error: "ODDSAPIIO_G3_SOURCE_OUTSIDE_GLOBAL_SCOPE",
      source_country: "England",
      source_competition: "Premier League",
      global_scope_excludes_europe: true,
      no_rows_processed: true,
    }, 409);

    /* unreachable legacy import implementation retained for audit history
    let plan = stored.plan;
    if (action === "initialize") {
      if (plan && stored.status === "active") {
        return jsonResponse({ ok: true, resumed: true, ...publicProgress(plan, stored.status) });
      }
      if (plan && stored.status === "complete") {
        return jsonResponse({ ok: true, already_complete: true, ...publicProgress(plan, stored.status) });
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
      plan = {
        version: PLAN_VERSION,
        owner_id: ownerId,
        phase: "import",
        created_at: now,
        updated_at: now,
        targets,
        offset: 0,
        total_rows: null,
        linked_target_ids: [],
        processed_source_keys: [],
        stats: {
          source_rows_seen: 0,
          source_rows_matched: 0,
          unique_matches_linked: 0,
          unmatched_rows: 0,
          ambiguous_rows: 0,
          invalid_rows: 0,
          quotes_inserted: 0,
          rows_rejected_by_reason: {},
        },
      };
      await savePlan(db, dataset, plan, "active");
      return jsonResponse({ ok: true, ...publicProgress(plan, "active") });
    }

    if (!plan || stored.status !== "active") {
      return jsonResponse({ ok: false, error: "ODDSAPIIO_G3_IMPORT_NOT_INITIALIZED" }, 409);
    }

    // One small step fetches at most two 100-row pages in parallel. The exact
    // filter, row shape and total are verified on every request.
    const offsets = [plan.offset, plan.offset + PAGE_SIZE]
      .filter(offset => plan!.total_rows == null || offset < plan!.total_rows);
    const pages = await Promise.all(offsets.map(fetchFilteredPage));
    const pageTotal = pages[0]?.totalRows ?? plan.total_rows ?? 0;
    if (pages.some(page => page.totalRows !== pageTotal)) {
      throw new Error("ODDSAPIIO_DATASET_TOTAL_CHANGED");
    }
    if (plan.total_rows != null && pageTotal !== plan.total_rows) {
      throw new Error("ODDSAPIIO_DATASET_TOTAL_CHANGED");
    }
    plan.total_rows = pageTotal;

    const acceptedRows: Array<{ target: G3Target; row: OddsApiIoHistoricalClosingRow }> = [];
    const linkedTargets = new Map<string, G3Target>();
    const processedKeys = new Set(plan.processed_source_keys);
    const linkedTargetIds = new Set(plan.linked_target_ids);
    for (const page of pages) {
      for (const row of page.rows) {
        const sourceKey = [String(row.event_id ?? ""), String(row.bookmaker ?? "").trim(), String(row.market ?? "")].join(":");
        if (processedKeys.has(sourceKey)) continue;
        processedKeys.add(sourceKey);
        plan.stats.source_rows_seen++;
        const match = matchOddsApiIoPremierLeagueClosingRow(row, plan.targets);
        if (!match.matched) {
          plan.stats.rows_rejected_by_reason[match.reason] =
            (plan.stats.rows_rejected_by_reason[match.reason] ?? 0) + 1;
          if (match.ambiguous) plan.stats.ambiguous_rows++;
          else if (match.reason === "INVALID_SOURCE_ROW") plan.stats.invalid_rows++;
          else plan.stats.unmatched_rows++;
          continue;
        }
        acceptedRows.push({ target: match.matched.target as G3Target, row });
        const targetId = String(match.matched.target.id);
        linkedTargets.set(targetId, match.matched.target as G3Target);
        linkedTargetIds.add(targetId);
      }
    }
    plan.processed_source_keys = [...processedKeys];
    plan.linked_target_ids = [...linkedTargetIds];

    if (acceptedRows.length) {
      const mirrors: D1OddsMirrorMatch[] = [...linkedTargets.values()].map(target => ({
        id: target.id,
        owner_id: ownerId,
        external_id: String(target.external_id ?? target.id),
        source: String(target.source ?? "API-Football-Global-History"),
        competition: target.competition || null,
        country: target.country,
        gender: target.gender || "men",
        home_team: target.home_team,
        away_team: target.away_team,
        kickoff_at: target.kickoff_at,
        kickoff_date: target.kickoff_at.slice(0, 10),
        status: "finished",
      }));
      await mirrorD1MatchesToOdds(oddsDb, mirrors, new Date().toISOString());
      const inserted = await writeClosingQuotes(oddsDb, ownerId, acceptedRows);
      plan.stats.source_rows_matched += acceptedRows.length;
      plan.stats.unique_matches_linked = plan.linked_target_ids.length;
      plan.stats.quotes_inserted += inserted;
    }

    plan.offset += pages.reduce((sum, page) => sum + page.rows.length, 0);
    if (plan.offset >= plan.total_rows) plan.phase = "complete";
    await savePlan(db, dataset, plan, plan.phase === "complete" ? "complete" : "active");
    return jsonResponse({ ok: true, ...publicProgress(plan, plan.phase === "complete" ? "complete" : "active") });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const safe = detail.replace(/https?:\/\/[^\s]+/g, "[upstream]").slice(0, 220);
    return jsonResponse({ ok: false, error: "ODDSAPIIO_G3_IMPORT_FAILED", message: safe }, 503);
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const environment = getD1Environment(request);
  const db = environment?.DB;
  const oddsDb = environment?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const input = await parseJson<{ action?: string }>(request);
  const action = String(input?.action ?? "status");
  if (!["status", "initialize", "step"].includes(action)) {
    return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
  }
  return runGlobalG3OddsApiIoHistoryAction(
    db,
    oddsDb,
    user.id,
    action as "status" | "initialize" | "step",
  );
});
