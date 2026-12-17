import type { CouponFinanceSummary, CouponPageData, DashboardSelectedPick, DashboardSummary } from "./db";
import type { BankrollTransaction, Coupon, CouponLeg, JackpotEntry, Match, MatchResult, Market, Prediction, ScanRun, TableName, TrackerCategory, TrackerCategorySummary, TransactionType } from "./types";
import { prepareBrowserApiFootballScanInput } from "./api-football-browser";

export type D1CouponType = "MAIN" | "MEGA" | "EXTRA" | "JACKPOT";

export interface D1CouponWriteOptions {
  requestId: string;
  namePrefix: string;
  couponType: D1CouponType;
  scanRunId?: string | null;
  stake: 5;
  notes?: string | null;
  targetLegs: 1 | 3;
}

export interface D1CouponWriteResult {
  couponIds: string[];
  created: number;
  idempotentReplay: boolean;
}

export interface D1CouponCancelResult {
  couponId: string;
  status: "cancelled";
  refund: number;
  balance: number | null;
  idempotentReplay: boolean;
}

export interface D1CouponReconcileResult {
  couponId: string;
  status: "pending" | "won" | "lost" | "void";
  legs: number;
  pendingLegs: number;
  odds: number | null;
  potentialReturn: number | null;
  payout: number | null;
  balance: number | null;
  officialFinance: boolean;
}

interface D1ApiEnvelope {
  ok?: boolean;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export interface D1BackupTablePage {
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

export type D1SchemaTableCheck =
  | { table: TableName; status: "ok"; count: number | null }
  | { table: TableName; status: "missing_table"; message: string }
  | { table: TableName; status: "missing_columns"; missing: string[]; count: number | null }
  | { table: TableName; status: "error"; message: string };

export interface D1SchemaDatabaseCheck {
  name: string;
  ready: boolean;
  migrations_applied: number;
  migrations_required: number;
  missing_tables: string[];
}

export interface D1SchemaReport {
  checkedAt: string;
  ownerColumn: "owner_id";
  tables: D1SchemaTableCheck[];
  databases?: D1SchemaDatabaseCheck[];
  warnings: string[];
  anonymousAccess: "blocked" | "no_rows" | "exposed" | "unknown";
  backend?: string;
}

export async function fetchD1BackupTable(
  table: TableName,
  cursor: string | null = null,
  limit = 200,
): Promise<D1BackupTablePage> {
  const params = new URLSearchParams({
    table,
    limit: String(Math.max(1, Math.min(200, Math.trunc(limit) || 200))),
  });
  if (cursor) params.set("after_id", cursor);
  const result = await d1Request<D1ApiEnvelope & D1BackupTablePage>(
    "/api/d1/backup/table?" + params.toString(),
  );
  return {
    rows: result.rows ?? [],
    has_more: result.has_more === true,
    next_cursor: typeof result.next_cursor === "string" ? result.next_cursor : null,
  };
}

export async function restoreD1BackupRows(
  table: TableName,
  rows: Record<string, unknown>[],
  referencedPredictionIds: string[] = [],
): Promise<{ inserted: number; skipped: number }> {
  if (!rows.length) return { inserted: 0, skipped: 0 };
  if (rows.length > 50) throw new Error("Import D1 przyjmuje maksymalnie 50 rekordów w jednej partii.");
  const result = await d1Request<D1ApiEnvelope & { inserted: number; skipped: number }>(
    "/api/d1/backup/restore",
    {
      method: "POST",
      body: JSON.stringify({
        table,
        rows,
        ...(referencedPredictionIds.length ? { referenced_prediction_ids: referencedPredictionIds } : {}),
      }),
    },
  );
  return {
    inserted: Number(result.inserted ?? 0),
    skipped: Number(result.skipped ?? rows.length),
  };
}

export async function fetchD1SchemaReport(): Promise<D1SchemaReport> {
  const result = await d1Request<D1ApiEnvelope & { report: D1SchemaReport }>("/api/d1/backup/schema");
  return result.report;
}

export interface D1PredictionsPageCursor {
  created_at: string;
  id: string;
}
export interface D1PredictionsPage {
  rows: Prediction[];
  matches: Match[];
  has_more: boolean;
  next_cursor: D1PredictionsPageCursor | null;
  total_count: number;
  pending_count: number;
  won: number;
  settled: number;
}
export interface D1PredictionPageArgs {
  market: Market;
  modelScope: "current" | "all";
  verdict: "all" | "WYBRANY" | "ODRZUCONY";
  search: string;
  cursor: D1PredictionsPageCursor | null;
}
export async function fetchD1PredictionsPage(args: D1PredictionPageArgs): Promise<D1PredictionsPage> {
  const params = new URLSearchParams({
    market: args.market,
    model_scope: args.modelScope,
    verdict: args.verdict,
    search: args.search,
    page_size: "50",
  });
  if (args.cursor) {
    params.set("before_created_at", args.cursor.created_at);
    params.set("before_id", args.cursor.id);
  }
  return await d1Request<D1ApiEnvelope & D1PredictionsPage>("/api/d1/predictions-page?" + params.toString());
}
export async function fetchD1PredictionMatches(): Promise<Match[]> {
  const result = await d1Request<D1ApiEnvelope & { matches: Match[] }>("/api/d1/predictions/matches");
  return result.matches ?? [];
}
export async function fetchD1PredictionCouponLegs(predictionIds: string[]): Promise<CouponLeg[]> {
  const ids = [...new Set(predictionIds.filter(Boolean))];
  if (!ids.length) return [];
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / 80) }, (_, index) => {
      const chunk = ids.slice(index * 80, (index + 1) * 80);
      return d1Request<D1ApiEnvelope & { legs: CouponLeg[] }>(
        "/api/d1/predictions/coupon-legs?ids=" + encodeURIComponent(chunk.join(",")),
      );
    }),
  );
  const unique = new Map<string, CouponLeg>();
  for (const page of pages) {
    for (const leg of page.legs ?? []) unique.set(leg.id, leg);
  }
  return [...unique.values()];
}
export async function saveD1Prediction(row: Record<string, unknown>, id?: string): Promise<{ id: string; created?: boolean; updated?: boolean }> {
  const result = await d1Request<D1ApiEnvelope & { id: string; created?: boolean; updated?: boolean }>(
    "/api/d1/predictions/save",
    { method: "POST", body: JSON.stringify({ ...(id ? { id } : {}), row }) },
  );
  return { id: result.id, ...(result.created === undefined ? {} : { created: result.created }), ...(result.updated === undefined ? {} : { updated: result.updated }) };
}
export async function updateD1Prediction(id: string, patch: Record<string, unknown>): Promise<void> {
  await saveD1Prediction(patch, id);
}
export async function deleteD1Prediction(id: string): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/predictions/delete", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
}

async function d1Request<T extends D1ApiEnvelope>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new Error("Nie udało się połączyć z serwerem MONEYBALL D1. Sprawdź internet i spróbuj ponownie.");
  }

  let payload: D1ApiEnvelope;
  try {
    payload = await response.json() as D1ApiEnvelope;
  } catch {
    throw new Error("Serwer MONEYBALL D1 zwrócił nieprawidłową odpowiedź.");
  }

  if (!response.ok || payload.ok !== true) {
    const error = String(payload.error ?? "");
    const message = typeof payload.message === "string" ? payload.message : "";
    const diagnosticStage = typeof payload["diagnostic_stage"] === "string" ? payload["diagnostic_stage"] : "";
    if (error === "COUPON_PAGE_QUERY_FAILED" && diagnosticStage) {
      throw new Error("Nie udało się odczytać danych zakładki Kupony. Etap diagnostyczny: " + diagnosticStage + ".");
    }
    if (response.status === 401 || error === "UNAUTHENTICATED") {
      throw new Error("Sesja D1 nie jest aktywna. Przywróć dostęp do prywatnego panelu.");
    }
    const known: Record<string, string> = {
      PREDICTION_NOT_FOUND_OR_NOT_OWNED: "Nie znaleziono jednej z prognoz na Twoim koncie.",
      MATCH_NOT_FOUND_OR_NOT_OWNED: "Nie znaleziono meczu powiązanego z prognozą.",
      PREDICTION_NOT_ELIGIBLE: "Jedna z prognoz nie spełnia aktualnych zasad zapisu kuponu.",
      EXPECTED_VALUE_TOO_LOW: "Prognoza nie osiąga minimalnej wartości oczekiwanej +3%.",
      MATCH_NOT_ELIGIBLE: "Kupon może zawierać tylko kwalifikujące się mecze dzisiejsze.",
      ODDS_NOT_FRESH_OR_NOT_CONFIRMED: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
      COUPON_STATE_CHANGED: "Status kuponu zmienił się w czasie operacji. Odśwież dane.",
      ONLY_PENDING_COUPONS_CAN_BE_CANCELLED: "Można anulować wyłącznie kupony pozostające w grze.",
      CANCELLED_COUPON_CANNOT_BE_RECONCILED: "Anulowanego kuponu nie można ponownie rozliczyć.",
    };
    const matchId = typeof payload["match_id"] === "string" ? payload["match_id"] : "";
    const predictionId = typeof payload["prediction_id"] === "string" ? payload["prediction_id"] : "";
    const matchReason = typeof payload["match_reason"] === "string" ? payload["match_reason"] : "";
    const diagnostic = [
      error,
      matchId ? "match_id=" + matchId : "",
      predictionId ? "prediction_id=" + predictionId : "",
      matchReason ? "match_reason=" + matchReason : "",
    ].filter(Boolean).join(" ");
    throw new Error((message || known[error] || "Operacja MONEYBALL D1 nie powiodła się (" + (error || response.status) + ").") + (diagnostic ? " [" + diagnostic + "]" : ""));
  }

  return payload as T;
}



export interface D1BankrollPage {
  transactions: BankrollTransaction[];
  coupons: Coupon[];
  balance: number | null;
  currency: string;
}
export interface D1BankrollTransactionInput {
  id?: string;
  transaction_type: TransactionType;
  amount: number;
  occurred_at: string;
  coupon_id: string | null;
  note: string | null;
}
export async function fetchD1Bankroll(): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>("/api/d1/bankroll");
  const { ok: _ok, transaction_id: _transactionId, ...page } = response;
  return page as D1BankrollPage;
}
export async function saveD1BankrollTransaction(
  transaction: D1BankrollTransactionInput,
): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>(
    "/api/d1/bankroll/transactions",
    { method: "POST", body: JSON.stringify({ action: "save", ...transaction }) },
  );
  const { ok: _ok, transaction_id: _transactionId, ...page } = response;
  return page as D1BankrollPage;
}
export async function deleteD1BankrollTransaction(id: string): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>(
    "/api/d1/bankroll/transactions",
    { method: "POST", body: JSON.stringify({ action: "delete", id }) },
  );
  const { ok: _ok, ...page } = response;
  return page as D1BankrollPage;
}

export interface D1ResultsPageCursor {
  kickoff_at: string;
  id: string;
}
export interface D1ResultsPageRow {
  match: Match;
  result: MatchResult | null;
  picks: Prediction[];
}
export interface D1ResultsPageResult {
  rows: D1ResultsPageRow[];
  has_more: boolean;
  next_cursor: D1ResultsPageCursor | null;
  matches_count: number;
  picks_count: number;
  selected_picks: number;
  verified: number;
  needs_result: number;
}
export interface D1ResultsSyncSummary {
  ok: boolean;
  reason?: string;
  due_matches?: number;
  dual_source_confirmations?: number;
  verified_results_saved?: number;
  predictions_settled?: number;
  coupons_settled?: number;
  provider_errors?: string[];
}
export async function fetchD1ResultsPage(args: {
  filter: "all" | "final" | "rejected" | "jackpot";
  search: string;
  cursor: D1ResultsPageCursor | null;
}): Promise<D1ResultsPageResult> {
  const params = new URLSearchParams({ filter: args.filter, search: args.search });
  if (args.cursor) {
    params.set("before_kickoff", args.cursor.kickoff_at);
    params.set("before_id", args.cursor.id);
  }
  const response = await d1Request<D1ApiEnvelope & D1ResultsPageResult>(
    "/api/d1/results-page?" + params.toString(),
  );
  const { ok: _ok, ...page } = response;
  return page as D1ResultsPageResult;
}
export async function runD1ResultsSync(): Promise<{
  run_id: string;
  status: "success" | "partial" | "blocked";
  summary: D1ResultsSyncSummary;
}> {
  const response = await d1Request<D1ApiEnvelope & {
    run_id: string;
    status: "success" | "partial" | "blocked";
    summary: D1ResultsSyncSummary;
  }>("/api/d1/results/sync", { method: "POST", body: JSON.stringify({}) });
  const { ok: _ok, ...result } = response;
  return result;
}

export async function fetchD1CouponPageData(): Promise<CouponPageData> {
  const result = await d1Request<D1ApiEnvelope & { data: CouponPageData }>(
    "/api/d1/coupon-page-data",
  );
  return result.data;
}

export async function fetchD1LatestScanRun(): Promise<ScanRun | null> {
  const result = await d1Request<D1ApiEnvelope & { scan: ScanRun | null }>(
    "/api/d1/scan/latest",
  );
  return result.scan;
}

export async function getD1Session(): Promise<{ id: string; email: string } | null> {
  try {
    const result = await d1Request<D1ApiEnvelope & { user: { id: string; email: string } }>(
      "/api/d1/auth/me",
    );
    return result.user;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Sesja D1 nie jest aktywna")) return null;
    throw error;
  }
}

export async function createD1CouponBatch(
  batches: Prediction[][],
  options: D1CouponWriteOptions,
): Promise<D1CouponWriteResult> {
  if (!batches.length) throw new Error("Brak kuponów do zapisania.");
  if (options.stake !== 5) throw new Error("Stała stawka MONEYBALL wynosi dokładnie 5,00 €.");
  if ((options.targetLegs === 1 && options.couponType !== "MAIN") ||
      (options.targetLegs === 3 && options.couponType !== "MEGA" && options.couponType !== "EXTRA" && options.couponType !== "JACKPOT")) {
    throw new Error("Typ kuponu nie pasuje do liczby zdarzeń.");
  }

  const result = await d1Request<D1ApiEnvelope & {
    coupon_ids: string[];
    created: number;
    idempotent_replay: boolean;
  }>("/api/d1/coupons", {
    method: "POST",
    body: JSON.stringify({
      request_id: options.requestId,
      coupons: batches.map((coupon) => coupon.map((prediction) => prediction.id)),
      options: {
        namePrefix: options.namePrefix,
        couponType: options.couponType,
        scanRunId: options.scanRunId ?? null,
        stake: 5,
        notes: options.notes ?? null,
        targetLegs: options.targetLegs,
      },
    }),
  });
  return {
    couponIds: result.coupon_ids,
    created: result.created,
    idempotentReplay: result.idempotent_replay,
  };
}

export async function cancelD1Coupon(couponId: string): Promise<D1CouponCancelResult> {
  const result = await d1Request<D1ApiEnvelope & {
    coupon_id: string;
    status: "cancelled";
    refund: number;
    balance: number | null;
    idempotent_replay: boolean;
  }>("/api/d1/coupons/cancel", {
    method: "POST",
    body: JSON.stringify({ coupon_id: couponId }),
  });
  return {
    couponId: result.coupon_id,
    status: result.status,
    refund: Number(result.refund ?? 0),
    balance: result.balance == null ? null : Number(result.balance),
    idempotentReplay: result.idempotent_replay === true,
  };
}

export async function reconcileD1Coupon(couponId: string): Promise<D1CouponReconcileResult> {
  const result = await d1Request<D1ApiEnvelope & {
    coupon_id: string;
    status: "pending" | "won" | "lost" | "void";
    legs: number;
    pending_legs: number;
    odds: number | null;
    potential_return: number | null;
    payout: number | null;
    balance: number | null;
    official_finance: boolean;
  }>("/api/d1/coupons/reconcile", {
    method: "POST",
    body: JSON.stringify({ coupon_id: couponId }),
  });
  return {
    couponId: result.coupon_id,
    status: result.status,
    legs: result.legs,
    pendingLegs: result.pending_legs,
    odds: result.odds == null ? null : Number(result.odds),
    potentialReturn: result.potential_return == null ? null : Number(result.potential_return),
    payout: result.payout == null ? null : Number(result.payout),
    balance: result.balance == null ? null : Number(result.balance),
    officialFinance: result.official_finance === true,
  };
}


export interface D1MatchPageMatch extends Record<string,unknown> {
 result_home_score?:number|null;
 result_away_score?:number|null;
 result_verified?:number|null;
 result_source?:string|null;
 result_finished_at?:string|null;
}
export interface D1MatchPage {
 date:string;
 matches:D1MatchPageMatch[];
 predictions:Array<Record<string,unknown>>;
 latest_scan:Record<string,unknown>|null;
 api_football_configured:boolean;
}
export interface D1ScanResult {
 scan_id:string;date:string;matches_found:number;predictions_created:number;approved:number;rejected:number;
 fresh_bookmaker_quotes?:number;fresh_belgian_quotes:number;api_football_odds_imported:number;api_football_status:string;
 odds_provider?:"OddsPapi";
 odds_provider_key_configured?:boolean;
 odds_provider_status?:"imported"|"no_quotes"|"no_key"|"provider_error"|"not_configured";
 odds_provider_quotes_imported?:number;
 odds_provider_diagnostic?:{code:string;message:string}|null;
 odds_provider_import_diagnostics?:{
  status:"imported"|"no_quotes"|"no_key"|"provider_error";requests:number;tournaments_checked:number;
  provider_fixtures:number;matched_fixtures:number;quotes_saved:number;stale_quotes:number;
  missing_timestamps:number;bookmaker:"bwin.be";error?:string;
 }|null;
 api_football_transport?:"browser"|"worker";
 api_football_fixture_source?:"API-Football"|"FootyNomad";
 api_football_fixtures_total?:number;
 api_football_fixtures_eligible?:number;
 api_football_filter_diagnostics?:{reasons:Record<string,number>;samples:Array<{country:string;competition:string;type:string;home:string;away:string;league_id:string;season:number|null;reason:string}>;catalog_seasons:number[];catalog_cache_hits:number;stale_catalog_seasons:number[]}|null;
 api_football_odds_pages_fetched?:number;
 api_football_odds_pages_total?:number;
 api_football_odds_complete?:boolean;
 locked_predictions_reused?:number;
 duplicate_unpriced_predictions_skipped?:number;
 model_markets_evaluated?:number;
 model_markets_with_quotes?:number;
 fixture_coverage?:{analyzed:number;with_model_picks:number;without_verified_history:number;with_fresh_quotes:number;without_fresh_quotes:number;without_history_samples?:Array<{home:string;away:string;home_history_matches:number;away_history_matches:number;coverage:number}>;without_quote_samples?:Array<{home:string;away:string;competition:string}>};
 api_football_diagnostic?:{code:string;message:string;http_status:number|null}|null;
 api_football_account?:{plan:string|null;subscription_active:boolean|null;requests_current:number|null;requests_limit_day:number|null;requests_remaining:number|null;requests_per_minute_remaining:number|null}|null;
 api_football_account_error?:{code:string;message:string;http_status:number|null}|null;
 api_football_bookmaker_queries?:Array<{
  id:number|null;name:string;status:"returned"|"empty"|"error"|"not_in_catalog"|"skipped_quota";
  fixtures:number;pages_fetched:number;pages_total:number;
  error?:{code:string;message:string;http_status:number|null};
 }>;
 api_football_odds_coverage?:{
  covered:number;not_covered:number;unknown:number;
  leagues:Array<{league_id:string;name:string;country:string;season:number|null;odds_available:boolean|null}>;
 };
 api_football_import_diagnostics?:{
  imported:number;provider_fixtures:number;matched_fixtures:number;matched_by_fixture_id:number;
  team_names_matched:number;started_or_finished_fixtures:number;time_mismatch_fixtures:number;
  unmatched_samples:string[];bookmakers_with_quotes:number;mapped_quotes:number;
  odds_rows_with_bookmakers:number;odds_rows_without_bookmakers:number;
  stale_odds_updates:number;missing_odds_updates:number;future_odds_updates:number;
  observed_bookmakers:string[];accepted_bookmakers:string[];
  available_bookmakers:Array<{id:number;name:string}>;
  bookmaker_catalog_names:string[];bookmaker_catalog_total:number;bookmaker_catalog_status:string;
  bookmaker_catalog_error:{code:string;message:string;http_status:number|null}|null;
 }|null;
 stake_per_coupon:number;
 history_sync?:{teams_total:number;teams_requested:number;teams_pending:number;fixtures_received:number;cached_teams:number;results_saved:number;complete:boolean;skipped_reason:string|null;error:{code:string;message:string}|null};
}
export interface D1HistoryCursor {
  created_at: string;
  id: string;
}
export interface D1HistoryResult {
  predictions: Array<Record<string, unknown>>;
  next_cursor: D1HistoryCursor | null;
}
export interface D1Statistics {
 predictions:{total:number;approved:number;rejected:number;pending:number;won:number;lost:number;win_rate:number|null};
 selection_groups:{selected:{total:number;approved:number;rejected:number;pending:number;won:number;lost:number;win_rate:number|null};approved_unselected:{total:number;won:number;lost:number;pending:number;win_rate:number|null};rejected_unselected:{total:number}};
 coupons:{total:number;pending:number;won:number;lost:number;void:number};
 finance:{total_staked:number;total_returned:number;net_profit:number;bankroll:number|null;currency:string};
 markets:Array<{market:string;total:number;approved:number;rejected:number}>;
 fresh_quotes:number;
}
export async function fetchD1MatchPage():Promise<D1MatchPage>{return await d1Request<D1ApiEnvelope&D1MatchPage>("/api/d1/matches");}
export async function runD1DailyScan():Promise<D1ScanResult>{
 const providerInput=await prepareBrowserApiFootballScanInput();
 return await d1Request<D1ApiEnvelope&D1ScanResult>("/api/d1/scan/run",{method:"POST",body:JSON.stringify(providerInput)});
}
export async function fetchD1History(limit = 100, cursor: D1HistoryCursor | null = null): Promise<D1HistoryResult> {
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, limit))) });
  if (cursor) {
    params.set("before_created_at", cursor.created_at);
    params.set("before_id", cursor.id);
  }
  return await d1Request<D1ApiEnvelope & D1HistoryResult>("/api/d1/history?" + params.toString());
}
export async function fetchD1Statistics():Promise<D1Statistics>{return await d1Request<D1ApiEnvelope&D1Statistics>("/api/d1/statistics");}


export interface D1TrackerUnclassifiedRecord {
  entity_type: "prediction" | "coupon";
  entity_id: string;
  label: string;
  detail: string;
  created_at: string;
}
export interface D1TrackerSourceAuditRow {
  id: string;
  entity_type: "prediction" | "coupon";
  entity_id: string;
  previous_source_class: string | null;
  new_source_class: "USER" | "MODEL" | "PAPER";
  note: string | null;
  changed_by: string;
  changed_at: string;
}
export async function fetchD1TrackerCategories(): Promise<TrackerCategory[]> {
  const result = await d1Request<D1ApiEnvelope & { categories: TrackerCategory[] }>("/api/d1/tracker/categories");
  return result.categories ?? [];
}
export async function fetchD1TrackerCategorySummary(): Promise<TrackerCategorySummary> {
  const result = await d1Request<D1ApiEnvelope & TrackerCategorySummary>("/api/d1/tracker/category-summary");
  return {
    categories: result.categories ?? [],
    decisions: result.decisions ?? [],
    prediction_sources: result.prediction_sources ?? [],
    coupon_sources: result.coupon_sources ?? [],
    prediction_settlements: result.prediction_settlements ?? [],
    coupon_settlements: result.coupon_settlements ?? [],
  };
}
export async function fetchD1JackpotEntries(): Promise<JackpotEntry[]> {
  const result = await d1Request<D1ApiEnvelope & { entries: JackpotEntry[] }>("/api/d1/tracker/jackpot");
  return result.entries ?? [];
}
export async function createD1JackpotEntry(args: { couponId: string; title: string }): Promise<{ id: string }> {
  const result = await d1Request<D1ApiEnvelope & { id: string }>("/api/d1/tracker/jackpot", {
    method: "POST",
    body: JSON.stringify({ coupon_id: args.couponId, title: args.title.trim() }),
  });
  return { id: result.id };
}
export async function createD1TrackerCategory(args: { name: string; key: string; group: "CORE" | "SPORT"; sortOrder: number }): Promise<{ id: string }> {
  const result = await d1Request<D1ApiEnvelope & { id: string }>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "create", category_key: args.key, display_name: args.name.trim(), category_group: args.group, sort_order: args.sortOrder }),
  });
  return { id: result.id };
}
export async function updateD1TrackerCategory(args: { id: string; name: string; description: string }): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "update", id: args.id, display_name: args.name.trim(), description: args.description.trim() || null }),
  });
}
export async function archiveD1TrackerCategory(args: { id: string; isActive: boolean }): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "archive", id: args.id, is_active: args.isActive }),
  });
}
export async function fetchD1TrackerUnclassifiedPage(entityType: "prediction" | "coupon", offset = 0, limit = 51): Promise<D1TrackerUnclassifiedRecord[]> {
  const params = new URLSearchParams({ entity_type: entityType, offset: String(Math.max(0, offset)), limit: String(Math.max(1, Math.min(100, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerUnclassifiedRecord[] }>("/api/d1/tracker/unclassified?" + params.toString());
  return result.rows ?? [];
}
export async function classifyD1TrackerSource(args: { entityType: "prediction" | "coupon"; ids: string[]; sourceClass: "USER" | "MODEL" | "PAPER"; note?: string }): Promise<number> {
  const result = await d1Request<D1ApiEnvelope & { changed: number; already_classified: number }>("/api/d1/tracker/classify", {
    method: "POST",
    body: JSON.stringify({ entity_type: args.entityType, entity_ids: args.ids, source_class: args.sourceClass, note: args.note?.trim() || null }),
  });
  return Number(result.changed ?? 0);
}
export async function fetchD1TrackerSourceAudit(limit = 25): Promise<D1TrackerSourceAuditRow[]> {
  const params = new URLSearchParams({ offset: "0", limit: String(Math.max(1, Math.min(500, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerSourceAuditRow[] }>("/api/d1/tracker/source-audit?" + params.toString());
  return result.rows ?? [];
}
export async function fetchD1TrackerSourceAuditPage(offset = 0, limit = 500): Promise<D1TrackerSourceAuditRow[]> {
  const params = new URLSearchParams({ offset: String(Math.max(0, offset)), limit: String(Math.max(1, Math.min(500, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerSourceAuditRow[] }>("/api/d1/tracker/source-audit?" + params.toString());
  return result.rows ?? [];
}
export async function restoreD1TrackerSourceAudit(rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0;
  let restored = 0;
  for (let offset = 0; offset < rows.length; offset += 500) {
    const chunk = rows.slice(offset, offset + 500);
    const result = await d1Request<D1ApiEnvelope & { restored: number }>("/api/d1/tracker/source-audit-restore", {
      method: "POST",
      body: JSON.stringify({ rows: chunk }),
    });
    restored += Number(result.restored ?? 0);
  }
  return restored;
}
export async function fetchD1Coupons(): Promise<Coupon[]> {
  const result = await d1Request<D1ApiEnvelope & { coupons: Coupon[] }>("/api/d1/coupons");
  return result.coupons ?? [];
}

export async function fetchD1CouponFinanceSummary(): Promise<CouponFinanceSummary> {
  const result = await d1Request<D1ApiEnvelope & { summary: CouponFinanceSummary }>("/api/d1/coupon-finance");
  return result.summary;
}

export async function fetchD1DashboardSummary(): Promise<DashboardSummary> {
  const result = await d1Request<D1ApiEnvelope & DashboardSummary>("/api/d1/dashboard-summary");
  return {
    matches_today: Number(result.matches_today ?? 0),
    bankroll: result.bankroll == null ? null : Number(result.bankroll),
    coupons_in_play: Number(result.coupons_in_play ?? 0),
    candidates: Number(result.candidates ?? 0),
    to_settle: Number(result.to_settle ?? 0),
    hit_rates: result.hit_rates ?? {},
  };
}
export async function fetchD1DashboardSelectedPicks(): Promise<DashboardSelectedPick[]> {
  const result = await d1Request<D1ApiEnvelope & { picks: DashboardSelectedPick[] }>("/api/d1/dashboard-selected-picks");
  return result.picks ?? [];
}
