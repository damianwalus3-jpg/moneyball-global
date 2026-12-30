import { requireSupabase } from "./supabase";
import { COLUMNS, OWNER_COLUMN } from "./schema";
import type { TableName, TableRows, TrackerCategorySummary } from "./types";
import { brusselsDayKey, brusselsInputToISO } from "./time";
import { isEligibleEuropeanMatch } from "./domain";
import { isSupabaseEgressRestriction, SUPABASE_EGRESS_RESTRICTION_MESSAGE } from "./supabase-errors";

export interface DashboardMarketStats {
  won: number;
  settled: number;
  rate: number | null;
}
export interface DashboardSummary {
  matches_today: number;
  bankroll: number | null;
  coupons_in_play: number;
  candidates: number;
  to_settle: number;
  hit_rates: Partial<Record<"1X2" | "DOUBLE_CHANCE" | "GOALS", DashboardMarketStats>>;
}

function withRequestTimeout<T>(request: PromiseLike<T>, label: string, ms = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + ": brak odpowiedzi serwera po " + Math.round(ms / 1000) + " s. Sprawdź połączenie z bazą i spróbuj ponownie.")), ms);
    Promise.resolve(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}


/** Run independent PostgREST chunks in small parallel waves to avoid serial request waterfalls. */
async function fetchInChunks<T>(ids: string[], chunkSize: number, load: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize));
  const rows: T[] = [];
  for (let i = 0; i < chunks.length; i += 4) {
    const wave = await Promise.all(chunks.slice(i, i + 4).map(load));
    for (const result of wave) rows.push(...result);
  }
  return rows;
}

interface PgError {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
  status?: number;
  statusCode?: number;
}

export function humanizeError(e: PgError | null | undefined, table?: string): string {
  if (!e) return "Nieznany błąd.";
  if (isSupabaseEgressRestriction(e)) return SUPABASE_EGRESS_RESTRICTION_MESSAGE;
  const where = table ? ` (tabela ${table})` : "";
  switch (e.code) {
    case "42P01":
    case "PGRST205":
      return `Tabela nie istnieje lub nie jest dostępna przez API${where}.`;
    case "42703":
    case "PGRST204":
      return `Niezgodność schematu${where}: ${e.message}.`;
    case "42501":
      return `Brak uprawnień${where} (RLS/GRANT). ${e.message ?? ""}`;
    case "23505":
      return `Rekord już istnieje${where}.`;
    case "23503":
      return `Powiązany rekord nie istnieje lub jest używany${where}.`;
    case "23502":
      return `Brak wymaganej wartości${where}: ${e.message}`;
    case "22P02":
      return `Nieprawidłowy format danych${where}: ${e.message}`;
    default:
      return `${e.message ?? "Błąd bazy danych"}${where}`;
  }
}

export function ownerColumn() {
  return OWNER_COLUMN;
}

let cachedCurrentUserId: string | null = null;
let cachedCurrentUserExpiresAt = 0;
let currentUserIdRequest: Promise<string> | null = null;
let authListenerClient: ReturnType<typeof requireSupabase> | null = null;

export async function currentUserId(): Promise<string> {
  const sb = requireSupabase();
  // All table reads start together. Reuse one verified identity lookup instead
  // of sending a separate auth.getUser() request for every table.
  if (authListenerClient !== sb) {
    authListenerClient = sb;
    sb.auth.onAuthStateChange(() => {
      cachedCurrentUserId = null;
      cachedCurrentUserExpiresAt = 0;
      currentUserIdRequest = null;
      rawTableCache.clear();
    });
  }
  if (cachedCurrentUserId && cachedCurrentUserExpiresAt > Date.now()) {
    return cachedCurrentUserId;
  }
  if (currentUserIdRequest) return currentUserIdRequest;

  const request = withRequestTimeout(sb.auth.getUser(), "Weryfikacja sesji", 8_000)
    .then(({ data, error }) => {
      if (error || !data.user?.id) throw new Error("Sesja wygasła. Zaloguj się ponownie.");
      cachedCurrentUserId = data.user.id;
      // Short cache only: session changes are also handled by onAuthStateChange.
      cachedCurrentUserExpiresAt = Date.now() + 15_000;
      return data.user.id;
    })
    .finally(() => {
      if (currentUserIdRequest === request) currentUserIdRequest = null;
    });
  currentUserIdRequest = request;
  return request;
}

export async function fetchLatestScanRun(): Promise<TableRows["scan_runs"] | null> {
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase()
      .from("scan_runs")
      .select(READ_COLUMNS.scan_runs.join(","))
      .eq(OWNER_COLUMN, uid)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    "Pobieranie ostatniego skanu",
  );
  if (error) throw new Error(humanizeError(error, "scan_runs"));
  return (data ?? null) as TableRows["scan_runs"] | null;
}

/** Load the immutable system category registry together with this owner's custom categories. */
export async function fetchTrackerCategories(): Promise<TableRows["moneyball_tracker_categories"][]> {
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase()
      .from("moneyball_tracker_categories")
      .select(READ_COLUMNS.moneyball_tracker_categories.join(","))
      .or(`owner_id.is.null,owner_id.eq.${uid}`)
      .order("sort_order", { ascending: true }),
    "Pobieranie kategorii Trackera",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_categories"));
  return (data ?? []) as unknown as TableRows["moneyball_tracker_categories"][];
}

/** Jackpot entries are owner-scoped and ordered by their immutable sequence number. */
export async function fetchJackpotEntries(): Promise<TableRows["moneyball_jackpot_entries"][]> {
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase()
      .from("moneyball_jackpot_entries")
      .select(READ_COLUMNS.moneyball_jackpot_entries.join(","))
      .eq(OWNER_COLUMN, uid)
      .order("sequence_no", { ascending: true }),
    "Pobieranie rejestru Jackpot",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_jackpot_entries"));
  return (data ?? []) as unknown as TableRows["moneyball_jackpot_entries"][];
}

/** Aggregate category, decision, source and settlement counts inside Postgres. */
export async function fetchTrackerCategorySummary(): Promise<TrackerCategorySummary> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_tracker_category_summary"),
    "Pobieranie statystyk Trackera",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_category_summary"));
  return data as TrackerCategorySummary;
}


export interface CouponProposal {
  id: string;
  owner_id: string;
  scan_run_id: string | null;
  target_date: string;
  proposal_type: "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";
  status: "WAITING_FOR_ODDS" | "PROMOTED" | "EXPIRED" | "CANCELLED";
  tracking_mode: "WAITING_FOR_ODDS" | "MODEL_TRACKING";
  target_legs: 1 | 3;
  fingerprint: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export interface CouponProposalLeg {
  id: string;
  owner_id: string;
  proposal_id: string;
  leg_number: number;
  prediction_id: string;
  match_id: string;
  market: "1X2" | "DOUBLE_CHANCE" | "GOALS";
  selection: string;
  raw_probability: number;
  calibrated_probability: number;
  home_history_matches: number;
  away_history_matches: number;
  model_coverage_percent: number;
  model_version: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  competition: string;
  country: string;
  created_at: string;
}

export interface CouponPageData {
  matches: TableRows["matches"][];
  predictions: TableRows["predictions"][];
  coupons: TableRows["coupons"][];
  legs: TableRows["coupon_legs"][];
  results: TableRows["match_results"][];
  proposals?: CouponProposal[];
  proposal_legs?: CouponProposalLeg[];
}

/** Loads only today's candidate pool plus records referenced by saved coupons.
 * This replaces downloading the complete matches and predictions history just
 * to render the coupon screen. */
export async function fetchCouponPageData(): Promise<CouponPageData> {
  const uid = await currentUserId();
  const sb = requireSupabase();
  const day = brusselsDayKey(new Date());
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
  const from = brusselsInputToISO(day + "T00:00");
  const to = brusselsInputToISO(next + "T00:00");
  if (!from || !to) throw new Error("Nie udało się ustalić dzisiejszej daty Europe/Brussels.");

  const [todayTimed, todayUndated, couponsResult, legsResult] = await Promise.all([
    withRequestTimeout(sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).gte("kickoff_at", from).lt("kickoff_at", to), "Pobieranie dzisiejszych meczów"),
    withRequestTimeout(sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).is("kickoff_at", null).eq("kickoff_date", day), "Pobieranie meczów bez godziny"),
    withRequestTimeout(sb.from("coupons").select(READ_COLUMNS.coupons.join(",")).eq(OWNER_COLUMN, uid).order("created_at", { ascending: false }), "Pobieranie kuponów"),
    withRequestTimeout(sb.from("coupon_legs").select(READ_COLUMNS.coupon_legs.join(",")).eq(OWNER_COLUMN, uid), "Pobieranie nóg kuponów"),
  ]);
  for (const [result, table] of [[todayTimed,"matches"],[todayUndated,"matches"],[couponsResult,"coupons"],[legsResult,"coupon_legs"]] as const) {
    if (result.error) throw new Error(humanizeError(result.error, table));
  }
  const todayMatches = ([...(todayTimed.data ?? []), ...(todayUndated.data ?? [])] as unknown as TableRows["matches"][])
    .filter(isEligibleEuropeanMatch);
  const coupons = (couponsResult.data ?? []) as unknown as TableRows["coupons"][];
  const legs = (legsResult.data ?? []) as unknown as TableRows["coupon_legs"][];
  const predictions = await fetchPredictionsByIds([
    ...legs.map((leg) => leg.prediction_id),
    // Fetch all candidate predictions for today's fixtures in modest chunks.
    ...[],
  ]);
  const todayMatchIds = todayMatches.map((match) => match.id);
  const todayPredictions = await fetchInChunks<TableRows["predictions"]>(todayMatchIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(
      sb.from("predictions").select(READ_COLUMNS.predictions.join(",")).eq(OWNER_COLUMN, uid).in("match_id", chunk),
      "Pobieranie dzisiejszych prognoz",
    );
    if (error) throw new Error(humanizeError(error, "predictions"));
    return (data ?? []) as unknown as TableRows["predictions"][];
  });
  const predictionById = new Map([...predictions, ...todayPredictions].map((prediction) => [prediction.id, prediction]));
  const allPredictions = [...predictionById.values()];
  const allMatchIds = [...new Set([...todayMatchIds, ...allPredictions.map((prediction) => prediction.match_id)])];
  const historicalMatches = await fetchInChunks<TableRows["matches"]>(allMatchIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(
      sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).in("id", chunk),
      "Pobieranie meczów powiązanych z kuponami",
    );
    if (error) throw new Error(humanizeError(error, "matches"));
    return (data ?? []) as unknown as TableRows["matches"][];
  });
  const matchById = new Map(historicalMatches.map((match) => [match.id, match]));
  const matchIds = [...matchById.keys()];
  const results = await fetchInChunks<TableRows["match_results"]>(matchIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(
      sb.from("match_results").select(READ_COLUMNS.match_results.join(",")).eq(OWNER_COLUMN, uid).in("match_id", chunk),
      "Pobieranie wyników meczów kuponowych",
    );
    if (error) throw new Error(humanizeError(error, "match_results"));
    return (data ?? []) as unknown as TableRows["match_results"][];
  });
  const eligibleMatches = historicalMatches.filter(isEligibleEuropeanMatch);
  const eligibleMatchIds = new Set(eligibleMatches.map((match) => match.id));
  const eligiblePredictions = allPredictions.filter((prediction) => eligibleMatchIds.has(prediction.match_id));
  const eligiblePredictionIds = new Set(eligiblePredictions.map((prediction) => prediction.id));
  const couponLegsByCoupon = new Map<string, TableRows["coupon_legs"][]>();
  for (const leg of legs) {
    const current = couponLegsByCoupon.get(leg.coupon_id) ?? [];
    current.push(leg);
    couponLegsByCoupon.set(leg.coupon_id, current);
  }
  const eligibleCouponIds = new Set(coupons
    .filter((coupon) => {
      const couponLegs = couponLegsByCoupon.get(coupon.id) ?? [];
      return couponLegs.length > 0 && couponLegs.every((leg) => eligiblePredictionIds.has(leg.prediction_id));
    })
    .map((coupon) => coupon.id));
  return {
    matches: eligibleMatches,
    predictions: eligiblePredictions,
    coupons: coupons.filter((coupon) => eligibleCouponIds.has(coupon.id)),
    legs: legs.filter((leg) => eligibleCouponIds.has(leg.coupon_id)),
    results: results.filter((result) => eligibleMatchIds.has(result.match_id)),
  };
}


export interface MatchPageData {
  matches: TableRows["matches"][];
  scans: TableRows["scan_runs"][];
  predictions: TableRows["predictions"][];
  results: TableRows["match_results"][];
  odds: TableRows["odds_snapshots"][];
  couponLegs: TableRows["coupon_legs"][];
  coupons: TableRows["coupons"][];
}

/** The match screen displays today's European fixtures only. Fetch today's
 * rows and the related records required for details, coupon history and odds. */
export async function fetchMatchPageData(): Promise<MatchPageData> {
  const uid = await currentUserId();
  const sb = requireSupabase();
  const day = brusselsDayKey(new Date());
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
  const from = brusselsInputToISO(day + "T00:00");
  const to = brusselsInputToISO(next + "T00:00");
  if (!from || !to) throw new Error("Nie udało się ustalić dzisiejszej daty Europe/Brussels.");
  const [timed, undated, scansResult] = await Promise.all([
    withRequestTimeout(sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).gte("kickoff_at", from).lt("kickoff_at", to), "Pobieranie dzisiejszych meczów"),
    withRequestTimeout(sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).is("kickoff_at", null).eq("kickoff_date", day), "Pobieranie meczów bez godziny"),
    withRequestTimeout(sb.from("scan_runs").select(READ_COLUMNS.scan_runs.join(",")).eq(OWNER_COLUMN, uid).order("started_at", { ascending: false }).limit(100), "Pobieranie historii skanów"),
  ]);
  if (timed.error) throw new Error(humanizeError(timed.error, "matches"));
  if (undated.error) throw new Error(humanizeError(undated.error, "matches"));
  if (scansResult.error) throw new Error(humanizeError(scansResult.error, "scan_runs"));
  const matches = ([...(timed.data ?? []), ...(undated.data ?? [])] as unknown as TableRows["matches"][])
    .filter(isEligibleEuropeanMatch);
  const matchIds = matches.map((match) => match.id);
  const predictions = await fetchInChunks<TableRows["predictions"]>(matchIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(sb.from("predictions").select(READ_COLUMNS.predictions.join(",")).eq(OWNER_COLUMN, uid).in("match_id", chunk), "Pobieranie prognoz dzisiejszych meczów");
    if (error) throw new Error(humanizeError(error, "predictions"));
    return (data ?? []) as unknown as TableRows["predictions"][];
  });
  const predictionIds = predictions.map((prediction) => prediction.id);
  const results = await fetchInChunks<TableRows["match_results"]>(matchIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(sb.from("match_results").select(READ_COLUMNS.match_results.join(",")).eq(OWNER_COLUMN, uid).in("match_id", chunk), "Pobieranie wyników dzisiejszych meczów");
    if (error) throw new Error(humanizeError(error, "match_results"));
    return (data ?? []) as unknown as TableRows["match_results"][];
  });
  const odds: TableRows["odds_snapshots"][] = [];
  const couponLegs: TableRows["coupon_legs"][] = [];
  const relatedMarketRows = await fetchInChunks<{ odds: TableRows["odds_snapshots"][]; legs: TableRows["coupon_legs"][] }>(predictionIds, 100, async (chunk) => {
    const [oddsResult, legsResult] = await Promise.all([
      withRequestTimeout(sb.from("odds_snapshots").select(READ_COLUMNS.odds_snapshots.join(",")).eq(OWNER_COLUMN, uid).in("prediction_id", chunk), "Pobieranie kursów dzisiejszych meczów"),
      withRequestTimeout(sb.from("coupon_legs").select(READ_COLUMNS.coupon_legs.join(",")).eq(OWNER_COLUMN, uid).in("prediction_id", chunk), "Pobieranie nóg kuponów dzisiejszych meczów"),
    ]);
    if (oddsResult.error) throw new Error(humanizeError(oddsResult.error, "odds_snapshots"));
    if (legsResult.error) throw new Error(humanizeError(legsResult.error, "coupon_legs"));
    return [{ odds: (oddsResult.data ?? []) as unknown as TableRows["odds_snapshots"][], legs: (legsResult.data ?? []) as unknown as TableRows["coupon_legs"][] }];
  });
  for (const group of relatedMarketRows) { odds.push(...group.odds); couponLegs.push(...group.legs); }
  const couponIds = [...new Set(couponLegs.map((leg) => leg.coupon_id))];
  const coupons = await fetchInChunks<TableRows["coupons"]>(couponIds, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(sb.from("coupons").select(READ_COLUMNS.coupons.join(",")).eq(OWNER_COLUMN, uid).in("id", chunk), "Pobieranie kuponów powiązanych z dzisiejszymi meczami");
    if (error) throw new Error(humanizeError(error, "coupons"));
    return (data ?? []) as unknown as TableRows["coupons"][];
  });
  return { matches, scans: (scansResult.data ?? []) as unknown as TableRows["scan_runs"][], predictions, results, odds, couponLegs, coupons };
}

/** Return existing prediction identity keys only for the imported match IDs.
 * This keeps CSV deduplication exact without downloading the complete history. */
export async function fetchExistingPredictionKeysForMatches(matchIds: string[]): Promise<string[]> {
  const uniqueIds = [...new Set(matchIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const uid = await currentUserId();
  const sb = requireSupabase();
  return fetchInChunks<string>(uniqueIds, 100, async (chunk) => {
    const keys: string[] = [];
    let cursor: string | null = null;
    // PostgREST may cap a response at 1,000 rows. Keyset-page each match-ID
    // batch so importing a match with many historical model versions cannot
    // silently miss duplicate keys.
    while (true) {
      let query = sb.from("predictions")
        .select("id,match_id,model_version,market,selection")
        .eq(OWNER_COLUMN, uid)
        .in("match_id", chunk)
        .order("id", { ascending: true })
        .limit(1_000);
      if (cursor) query = query.gt("id", cursor);
      const { data, error } = await withRequestTimeout(
        query,
        "Sprawdzanie duplikatów prognoz importu",
      );
      if (error) throw new Error(humanizeError(error, "predictions"));
      const page = data ?? [];
      keys.push(...page.map((row) =>
        [row.match_id, row.model_version, row.market, row.selection].join("|"),
      ));
      if (page.length < 1_000) break;
      cursor = page[page.length - 1]?.id ?? null;
      if (!cursor) throw new Error("Nie udało się kontynuować stronicowania duplikatów prognoz.");
    }
    return keys;
  });
}

export interface PredictionPageCursor {
  created_at: string;
  id: string;
}

export interface PredictionPageResult {
  rows: TableRows["predictions"][];
  has_more: boolean;
  next_cursor: PredictionPageCursor | null;
  total_count: number;
  pending_count: number;
  won: number;
  settled: number;
}

/** Server-side, owner-scoped cursor page. Counts and hit-rate stats are
 * calculated over the complete selected scope, not only the loaded page. */
export async function fetchPredictionsPage(args: {
  market: TableRows["predictions"]["market"];
  modelScope: "current" | "all";
  verdict: "all" | "WYBRANY" | "ODRZUCONY";
  search: string;
  cursor: PredictionPageCursor | null;
}): Promise<PredictionPageResult> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_predictions_page", {
      p_market: args.market,
      p_model_scope: args.modelScope,
      p_verdict: args.verdict,
      p_search: args.search,
      p_before_created_at: args.cursor?.created_at ?? null,
      p_before_id: args.cursor?.id ?? null,
      p_page_size: 50,
    }),
    "Pobieranie strony prognoz",
  );
  if (error) throw new Error(humanizeError(error));
  return data as PredictionPageResult;
}

/** Fetch only coupon-leg references for the prediction rows currently displayed.
 * This keeps the edit/delete safety guard without downloading every historical leg. */
export async function fetchCouponLegsByPredictionIds(predictionIds: string[]): Promise<TableRows["coupon_legs"][]> {
  const ids = [...new Set(predictionIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const uid = await currentUserId();
  const sb = requireSupabase();
  return fetchInChunks<TableRows["coupon_legs"]>(ids, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(
      sb.from("coupon_legs").select(READ_COLUMNS.coupon_legs.join(",")).eq(OWNER_COLUMN, uid).in("prediction_id", chunk),
      "Sprawdzanie powiązań prognoz z kuponami",
    );
    if (error) throw new Error(humanizeError(error, "coupon_legs"));
    return (data ?? []) as unknown as TableRows["coupon_legs"][];
  });
}

/** Fetch only the match rows referenced by the currently visible prediction pages. */
export async function fetchMatchesByIds(matchIds: string[]): Promise<TableRows["matches"][]> {
  const ids = [...new Set(matchIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const uid = await currentUserId();
  const sb = requireSupabase();
  const rows = await fetchInChunks<TableRows["matches"]>(ids, 100, async (chunk) => {
    const { data, error } = await withRequestTimeout(
      sb.from("matches").select(READ_COLUMNS.matches.join(",")).eq(OWNER_COLUMN, uid).in("id", chunk),
      "Pobieranie meczów widocznych na stronie prognoz",
    );
    if (error) throw new Error(humanizeError(error, "matches"));
    return (data ?? []) as unknown as TableRows["matches"][];
  });
  return rows.map((match) => ({
    ...match,
    competition: match.competition ?? match.league ?? null,
    league: match.league ?? match.competition ?? null,
  }));
}

export interface ResultsPageCursor {
  kickoff_at: string;
  id: string;
}

export interface ResultsPageRow {
  match: TableRows["matches"];
  result: TableRows["match_results"] | null;
  picks: TableRows["predictions"][];
}

export interface ResultsPageResult {
  rows: ResultsPageRow[];
  has_more: boolean;
  next_cursor: ResultsPageCursor | null;
  matches_count: number;
  picks_count: number;
  selected_picks: number;
  verified: number;
  needs_result: number;
}

/** Paginated results view: server filters the rolling window and returns only
 * one page of matches with their active-model picks and aggregate counters. */
export async function fetchResultsPage(args: {
  filter: "all" | "final" | "rejected" | "jackpot";
  search: string;
  cursor: ResultsPageCursor | null;
}): Promise<ResultsPageResult> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_results_page", {
      p_filter: args.filter,
      p_search: args.search,
      p_before_kickoff: args.cursor?.kickoff_at ?? null,
      p_before_id: args.cursor?.id ?? null,
      p_page_size: 30,
    }),
    "Pobieranie strony wyników",
  );
  if (error) throw new Error(humanizeError(error));
  const page = data as ResultsPageResult;
  return { ...page, rows: page.rows.filter((row) => isEligibleEuropeanMatch(row.match)) };
}

export interface HistoryPageCursor {
  sort_at: string;
  id: string;
}

export interface HistoryPageRow {
  match: TableRows["matches"];
  result: TableRows["match_results"] | null;
  predictions: TableRows["predictions"][];
}

export interface HistoryPageResult {
  rows: HistoryPageRow[];
  has_more: boolean;
  next_cursor: HistoryPageCursor | null;
  todo_count: number;
  done_count: number;
  matches_count: number;
}

/** History/settlement queue is paginated on the server; each row carries only
 * that match's predictions, not the entire prediction history. */
export async function fetchHistoryPage(args: {
  tab: "todo" | "done";
  search: string;
  cursor: HistoryPageCursor | null;
}): Promise<HistoryPageResult> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_history_page", {
      p_tab: args.tab,
      p_search: args.search,
      p_before_sort_at: args.cursor?.sort_at ?? null,
      p_before_id: args.cursor?.id ?? null,
      p_page_size: 30,
    }),
    "Pobieranie historii i kolejki rozliczeń",
  );
  if (error) throw new Error(humanizeError(error));
  const page = data as HistoryPageResult;
  return { ...page, rows: page.rows.filter((row) => isEligibleEuropeanMatch(row.match)) };
}

/** Only predictions belonging to the match currently being settled. */
export async function fetchPredictionsForMatch(matchId: string): Promise<TableRows["predictions"][]> {
  if (!matchId) return [];
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase().from("predictions").select(READ_COLUMNS.predictions.join(","))
      .eq(OWNER_COLUMN, uid).eq("match_id", matchId).order("created_at", { ascending: true }),
    "Pobieranie prognoz wybranego meczu",
  );
  if (error) throw new Error(humanizeError(error, "predictions"));
  return (data ?? []) as unknown as TableRows["predictions"][];
}

export interface MatchSettlementContext {
  predictions: TableRows["predictions"][];
  legs: TableRows["coupon_legs"][];
  coupons: TableRows["coupons"][];
  existingResult: TableRows["match_results"] | undefined;
}

/** Load only records that can be affected by settling this one match. */
export async function fetchMatchSettlementContext(matchId: string): Promise<MatchSettlementContext> {
  const uid = await currentUserId();
  const sb = requireSupabase();
  const [predictionsResult, resultResult] = await Promise.all([
    withRequestTimeout(
      sb.from("predictions").select(READ_COLUMNS.predictions.join(","))
        .eq(OWNER_COLUMN, uid).eq("match_id", matchId).order("created_at", { ascending: true }),
      "Pobieranie prognoz wybranego meczu",
    ),
    withRequestTimeout(
      sb.from("match_results").select(READ_COLUMNS.match_results.join(","))
        .eq(OWNER_COLUMN, uid).eq("match_id", matchId).order("created_at", { ascending: false }).limit(1),
      "Pobieranie wyniku wybranego meczu",
    ),
  ]);
  if (predictionsResult.error) throw new Error(humanizeError(predictionsResult.error, "predictions"));
  if (resultResult.error) throw new Error(humanizeError(resultResult.error, "match_results"));
  const predictions = (predictionsResult.data ?? []) as unknown as TableRows["predictions"][];
  const predictionIds = predictions.map((row) => row.id);

  // Discover affected coupons from this match, then load every leg in each AKO.
  // Coupon status and combined odds must be calculated from the complete coupon.
  const matchLegs = predictionIds.length === 0 ? [] : await fetchInChunks<TableRows["coupon_legs"]>(
    predictionIds, 100, async (chunk) => {
      const { data, error } = await withRequestTimeout(
        sb.from("coupon_legs").select(READ_COLUMNS.coupon_legs.join(","))
          .eq(OWNER_COLUMN, uid).in("prediction_id", chunk),
        "Wyszukiwanie kuponów powiązanych z meczem",
      );
      if (error) throw new Error(humanizeError(error, "coupon_legs"));
      return (data ?? []) as unknown as TableRows["coupon_legs"][];
    },
  );
  const couponIds = [...new Set(matchLegs.map((leg) => leg.coupon_id))];
  const [legs, coupons] = couponIds.length === 0
    ? [[], []] as [TableRows["coupon_legs"][], TableRows["coupons"][]]
    : await Promise.all([
      fetchInChunks<TableRows["coupon_legs"]>(couponIds, 100, async (chunk) => {
        const { data, error } = await withRequestTimeout(
          sb.from("coupon_legs").select(READ_COLUMNS.coupon_legs.join(","))
            .eq(OWNER_COLUMN, uid).in("coupon_id", chunk),
          "Pobieranie wszystkich nóg powiązanych kuponów",
        );
        if (error) throw new Error(humanizeError(error, "coupon_legs"));
        return (data ?? []) as unknown as TableRows["coupon_legs"][];
      }),
      fetchInChunks<TableRows["coupons"]>(couponIds, 100, async (chunk) => {
        const { data, error } = await withRequestTimeout(
          sb.from("coupons").select(READ_COLUMNS.coupons.join(","))
            .eq(OWNER_COLUMN, uid).in("id", chunk),
          "Pobieranie kuponów powiązanych z meczem",
        );
        if (error) throw new Error(humanizeError(error, "coupons"));
        return (data ?? []) as unknown as TableRows["coupons"][];
      }),
    ]);
  return {
    predictions,
    legs,
    coupons,
    existingResult: ((resultResult.data ?? [])[0] ?? undefined) as unknown as TableRows["match_results"] | undefined,
  };
}

export type StatisticsMatch = Pick<
  TableRows["matches"],
  "id" | "competition" | "country" | "gender" | "home_team" | "away_team" | "kickoff_at" | "league" | "kickoff_date"
> & { home_score?: number | null; away_score?: number | null };

export type StatisticsPrediction = Pick<
  TableRows["predictions"],
  "id" | "match_id" | "model_version" | "market" | "selection" | "probability" | "verdict" | "rationale" |
  "odds" | "settlement_status" | "verified" | "stake" | "potential_return" | "profit_loss"
>;

export type StatisticsCoupon = Pick<TableRows["coupons"], "id" | "status" | "stake">;
export type StatisticsCouponLeg = Pick<TableRows["coupon_legs"], "id" | "coupon_id" | "match_id" | "odds" | "status">;

export interface StatisticsPageData {
  matches: StatisticsMatch[];
  predictions: StatisticsPrediction[];
  coupons: StatisticsCoupon[];
  legs: StatisticsCouponLeg[];
}

/** One owner-scoped RPC returns only eligible matches, active-model predictions,
 * scoped coupons/legs, verified scores and stored financial fields. */
export async function fetchStatisticsPageData(): Promise<StatisticsPageData> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_statistics_page_data"),
    "Pobieranie statystyk",
    30_000,
  );
  if (error) throw new Error(humanizeError(error));
  if (!data || typeof data !== "object") throw new Error("Brak danych statystycznych.");
  return data as StatisticsPageData;
}

export interface CouponFinanceReconciliation {
  ok: boolean;
  coupon_id?: string;
  status?: "pending" | "won" | "lost" | "void";
  legs?: number;
  pending_legs?: number;
  odds?: number | null;
  potential_return?: number | null;
  payout?: number | null;
  balance?: number | null;
}

export interface CancelCouponResult {
  ok: boolean;
  coupon_id: string;
  status: "cancelled";
  refund: number;
  balance: number | null;
}

/** Reconcile one coupon and its ledger atomically, scoped to the signed-in owner. */
export async function reconcileCouponFinanceForOwner(couponId: string): Promise<CouponFinanceReconciliation> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_reconcile_coupon_finance_for_owner", { p_coupon_id: couponId }),
    "Rozliczanie finansów kuponu",
    20_000,
  );
  if (error) throw new Error(humanizeError(error));
  if (!data || typeof data !== "object") throw new Error("Brak odpowiedzi rozliczenia kuponu.");
  const result = data as CouponFinanceReconciliation;
  if (result.ok !== true || !result.status) throw new Error("Nie udało się uzgodnić finansów kuponu.");
  return result;
}

/** Cancel a pending coupon, void its legs and refund its stake once in one database transaction. */
export async function cancelCouponForOwner(couponId: string): Promise<CancelCouponResult> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_cancel_coupon_for_owner", { p_coupon_id: couponId }),
    "Anulowanie kuponu",
    20_000,
  );
  if (error) throw new Error(humanizeError(error));
  if (!data || typeof data !== "object") throw new Error("Brak odpowiedzi anulowania kuponu.");
  const result = data as CancelCouponResult;
  if (result.ok !== true || result.status !== "cancelled") throw new Error("Nie udało się anulować kuponu.");
  return result;
}


export async function fetchDashboardSummary(): Promise<DashboardSummary> {
  const { data, error } = await withRequestTimeout(requireSupabase().rpc("moneyball_dashboard_summary"), "Pobieranie podsumowania panelu");
  if (error) throw new Error(humanizeError(error));
  return data as DashboardSummary;
}


export interface CouponFinanceRow {
  id: string;
  name: string;
  coupon_type: string;
  status: "won" | "lost" | "void";
  stake: number | null;
  odds: number | null;
  settled_at: string | null;
  payout: number | null;
  net: number | null;
}
export interface CouponFinancePeriod {
  count: number;
  stake: number | null;
  payout: number | null;
  net: number | null;
  incomplete: number;
}
export interface CouponFinanceTypePeriod extends CouponFinancePeriod {
  won: number;
  lost: number;
  void: number;
  cancelled?: number;
}
export interface CouponFinanceSummary {
  day: CouponFinancePeriod;
  week: CouponFinancePeriod;
  month: CouponFinancePeriod;
  all: CouponFinancePeriod;
  by_type: Record<string, CouponFinanceTypePeriod>;
  history: CouponFinanceRow[];
}
export async function fetchCouponFinanceSummary(): Promise<CouponFinanceSummary> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_coupon_finance_summary"),
    "Pobieranie historii finansowej kuponów",
  );
  if (error) throw new Error(humanizeError(error));
  return data as CouponFinanceSummary;
}

export interface DashboardSelectedPick {
  prediction_id: string;
  market: string;
  selection: string;
  probability: number | null;
  odds: number | null;
  settlement_status: string;
  match_id: string;
  home_team: string;
  away_team: string;
  competition: string | null;
  league: string | null;
  kickoff_at: string | null;
  kickoff_date: string | null;
  match_status: string;
  home_score: number | null;
  away_score: number | null;
  rationale: string | null;
  confidence: string | null;
  data_coverage: Record<string, unknown> | null;
}

/** Small, date-scoped dashboard read; never downloads the user's full prediction history. */
export async function fetchDashboardSelectedPicks(): Promise<DashboardSelectedPick[]> {
  const { data, error } = await withRequestTimeout(requireSupabase().rpc("moneyball_dashboard_selected_picks"), "Pobieranie wybranych typów");
  if (error) throw new Error(humanizeError(error));
  const picks = (data ?? []) as DashboardSelectedPick[];
  // The database RPC may retain legacy UEFA-based country scope. Re-check only
  // the small set of match IDs returned for this dashboard view using the
  // canonical geographic-Europe helper before rendering any selected pick.
  const matches = await fetchMatchesByIds(picks.map((pick) => pick.match_id));
  const eligibleMatchIds = new Set(matches
    .filter((match) => isEligibleEuropeanMatch(match))
    .map((match) => match.id));
  return picks.filter((pick) => eligibleMatchIds.has(pick.match_id));
}

function clean(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
}

/** Only canonical columns are ever sent to PostgREST. */
function whitelist(table: TableName, row: Record<string, unknown>, includeId = false) {
  const allowed = new Set(COLUMNS[table]);
  return Object.fromEntries(
    Object.entries(clean(row)).filter(([key]) =>
      allowed.has(key) && key !== OWNER_COLUMN && (includeId || key !== "id"),
    ),
  );
}

const READ_COLUMNS: Record<TableName, readonly string[]> = {
  ...COLUMNS,
  matches: [...COLUMNS.matches, "league", "kickoff_date"],
};

// Supabase's default PostgREST row cap is 1,000. Use keyset pagination
// (id > lastId) rather than OFFSET: deep offsets on the 18k-row predictions
// table were hitting PostgreSQL statement_timeout during navigation.
const PAGE = 250;
const RAW_CACHE_MS = 120_000;
const inFlightTableReads = new Map<string, Promise<unknown>>();
const rawTableCache = new Map<string, { expiresAt: number; rows: unknown[] }>();

async function fetchRawAllUncached<K extends TableName>(table: K, uid: string): Promise<TableRows[K][]> {
  const sb = requireSupabase();
  const columns = READ_COLUMNS[table].join(",");
  const rows: TableRows[K][] = [];
  // Large operational tables are split into four disjoint UUID ranges.
  // Each range uses keyset pagination, so requests can run concurrently without
  // expensive OFFSET scans or skipped/duplicated rows.
  const ranges: { lower: string; upper?: string }[] =
    table === "predictions" || table === "matches"
      ? [
          { lower: "00000000-0000-0000-0000-000000000000", upper: "40000000-0000-0000-0000-000000000000" },
          { lower: "40000000-0000-0000-0000-000000000000", upper: "80000000-0000-0000-0000-000000000000" },
          { lower: "80000000-0000-0000-0000-000000000000", upper: "c0000000-0000-0000-0000-000000000000" },
          { lower: "c0000000-0000-0000-0000-000000000000" },
        ]
      : [{ lower: "00000000-0000-0000-0000-000000000000" }];

  const readRange = async (range: { lower: string; upper?: string }) => {
    const rangeRows: TableRows[K][] = [];
    let lastId: string | null = null;
    for (;;) {
      // Start with a small indexed page. If Postgres still cancels a statement
      // under load, retry the exact same cursor with a smaller page; never skip
      // or duplicate rows and never restart the entire history download.
      let pageSize = PAGE;
      let pageRows: TableRows[K][] | null = null;
      for (;;) {
        let query = sb
          .from(table)
          .select(columns)
          .eq(OWNER_COLUMN, uid)
          .gte("id", range.lower)
          .order("id", { ascending: true })
          .limit(pageSize);
        if (range.upper) query = query.lt("id", range.upper);
        if (lastId) query = query.gt("id", lastId);
        const result = await query;
        if (!result.error) {
          pageRows = (result.data ?? []) as unknown as TableRows[K][];
          break;
        }
        const timedOut =
          result.error.code === "57014" ||
          /statement timeout|canceling statement/i.test(result.error.message ?? "");
        if (!timedOut || pageSize <= 50) {
          throw new Error(humanizeError(result.error, table));
        }
        pageSize = Math.max(50, Math.floor(pageSize / 2));
      }
      if (!pageRows) throw new Error("Pobieranie tabeli " + table + " nie zwróciło strony danych.");
      rangeRows.push(...pageRows);
      if (pageRows.length < pageSize) break;
      const nextId = (pageRows[pageRows.length - 1] as { id?: unknown })?.id;
      if (typeof nextId !== "string" || nextId === lastId) {
        throw new Error("Nie udało się bezpiecznie stronicować tabeli " + table + " po identyfikatorze.");
      }
      lastId = nextId;
    }
    return rangeRows;
  };
  // Keep database concurrency bounded. Four simultaneous large-table scans
  // previously competed for Postgres resources and caused statement timeouts.
  const partitions: TableRows[K][][] = [];
  for (let i = 0; i < ranges.length; i += 2) {
    partitions.push(...(await Promise.all(ranges.slice(i, i + 2).map(readRange))));
  }
  for (const partition of partitions) rows.push(...partition);
  rows.sort((a, b) => String((a as { id: string }).id).localeCompare(String((b as { id: string }).id)));
  return rows;
}

/** Fetch only predictions referenced by a set of rows; avoids downloading the full history for joins. */
async function fetchPredictionsByIds(ids: (string | null | undefined)[]): Promise<TableRows["predictions"][]> {
  const uniqueIds = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (uniqueIds.length === 0) return [];
  const uid = await currentUserId();
  const sb = requireSupabase();
  const rows: TableRows["predictions"][] = [];
  // Keep IN lists modest and owner-scoped; this is a lookup for referenced IDs, not a history scan.
  for (let index = 0; index < uniqueIds.length; index += 100) {
    const chunk = uniqueIds.slice(index, index + 100);
    const { data, error } = await withRequestTimeout(
      sb.from("predictions").select(READ_COLUMNS.predictions.join(",")).eq(OWNER_COLUMN, uid).in("id", chunk),
      "Pobieranie powiązanych prognoz",
    );
    if (error) throw new Error(humanizeError(error, "predictions"));
    rows.push(...((data ?? []) as unknown as TableRows["predictions"][]));
  }
  return rows;
}

async function fetchRawAll<K extends TableName>(table: K): Promise<TableRows[K][]> {
  const uid = await currentUserId();
  const key = `${uid}:${table}`;
  const cached = rawTableCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.rows as TableRows[K][];
  const existing = inFlightTableReads.get(key);
  if (existing) return existing as Promise<TableRows[K][]>;
  const request = fetchRawAllUncached(table, uid).then((rows) => {
    rawTableCache.set(key, { rows, expiresAt: Date.now() + RAW_CACHE_MS });
    return rows;
  });
  inFlightTableReads.set(key, request);
  try {
    return await request;
  } finally {
    if (inFlightTableReads.get(key) === request) inFlightTableReads.delete(key);
  }
}

function invalidateRawTableCache(table?: TableName) {
  if (!table) { rawTableCache.clear(); return; }
  for (const key of rawTableCache.keys()) if (key.endsWith(":" + table)) rawTableCache.delete(key);
}

/** Read adapter for screens still using the previous field names. All writes
 * remain strictly whitelisted to canonical Supabase columns. */
export async function fetchAll<K extends TableName>(table: K): Promise<TableRows[K][]> {
  const rows = await fetchRawAll(table);
  if (table === "scan_runs") {
    const scans = rows as TableRows["scan_runs"][];
    return scans.map((row) => ({ ...row, matches_count: row.matches_found })) as TableRows[K][];
  }
  if (table === "matches") {
    const matches = rows as TableRows["matches"][];
    return matches.map((row) => ({ ...row, competition: row.competition ?? row.league ?? null, league: row.league ?? row.competition ?? null })) as TableRows[K][];
  }
  if (table === "predictions") {
    const predictions = rows as TableRows["predictions"][];
    return predictions.map((row) => ({
      ...row,
      prediction_type: row.market === "DOUBLE_CHANCE" ? "DC" : row.market === "GOALS" ? "GOALS" : "1X2",
      pick: row.selection,
      selection_status: row.verdict,
      result_status: row.settlement_status,
      rejection_reason: row.rationale,
      notes: row.note,
      data_source: row.data_source,
      data_coverage: row.data_coverage ?? null,
      scan_run_id: row.scan_run_id ?? null,
      settled_at: null,
    })) as TableRows[K][];
  }
  if (table === "coupon_legs") {
    const legs = rows as TableRows["coupon_legs"][];
    const predictions = await fetchPredictionsByIds(legs.map((leg) => leg.prediction_id));
    const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]));
    return legs.map((leg) => {
      const prediction = byId.get(leg.prediction_id);
      return {
        ...leg,
        // Use the latest prediction price when the leg was saved before odds arrived.
        // This is a read-time fallback; it never fabricates or overwrites stored prices.
        odds: leg.odds ?? prediction?.odds ?? null,
        match_id: leg.match_id ?? prediction?.match_id ?? null,
        prediction_type: prediction?.market === "DOUBLE_CHANCE" ? "DC" : prediction?.market === "GOALS" ? "GOALS" : "1X2",
        pick: prediction?.selection ?? "—",
        probability: prediction?.probability ?? null,
        result_status: leg.status,
      };
    }) as TableRows[K][];
  }
  if (table === "coupons") {
    const coupons = rows as TableRows["coupons"][];
    const legs = await fetchRawAll("coupon_legs");
    const predictions = await fetchPredictionsByIds(legs.map((leg) => leg.prediction_id));
    const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]));
    // Group once instead of scanning every coupon leg for every coupon (O(n²)).
    const legsByCoupon = new Map<string, typeof legs>();
    for (const leg of legs) {
      const group = legsByCoupon.get(leg.coupon_id);
      if (group) group.push(leg);
      else legsByCoupon.set(leg.coupon_id, [leg]);
    }
    return coupons.map((coupon) => {
      const couponLegs = legsByCoupon.get(coupon.id) ?? [];
      const probabilities = couponLegs.map((leg) => byId.get(leg.prediction_id)?.probability ?? null);
      const prices = couponLegs.map((leg) => leg.odds ?? byId.get(leg.prediction_id)?.odds ?? null);
      const validProbability = probabilities.length === coupon.target_legs && probabilities.every((p) => p != null);
      const combinedProbability = validProbability
        ? Math.round(probabilities.reduce<number>((acc, p) => acc * (Number(p) / 100), 1) * 10000) / 100
        : null;
      const validOdds = prices.length === coupon.target_legs && prices.every((price) => price != null && Number(price) > 1);
      const combinedOdds = validOdds
        ? Math.round(prices.reduce<number>((acc, price) => acc * Number(price), 1) * 100) / 100
        : null;
      return {
        ...coupon,
        total_odds: combinedOdds ?? coupon.combined_odds,
        combined_odds: combinedOdds ?? coupon.combined_odds,
        combined_probability: combinedProbability,
      };
    }) as TableRows[K][];
  }
  if (table === "odds_snapshots") {
    const odds = rows as TableRows["odds_snapshots"][];
    const predictions = await fetchPredictionsByIds(odds.map((snapshot) => snapshot.prediction_id));
    const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]));
    const grouped = new Map<string, Record<string, unknown>>();
    for (const snapshot of odds) {
      const prediction = snapshot.prediction_id ? byId.get(snapshot.prediction_id) : undefined;
      const matchId = prediction?.match_id ?? null;
      const key = [matchId ?? "unknown", snapshot.bookmaker, snapshot.captured_at].join("|");
      const item = grouped.get(key) ?? { ...snapshot, match_id: matchId, odds_1: null, odds_x: null, odds_2: null };
      if (prediction?.market === "1X2") {
        if (prediction.selection === "1") item["odds_1"] = snapshot.odds;
        if (prediction.selection === "X") item["odds_x"] = snapshot.odds;
        if (prediction.selection === "2") item["odds_2"] = snapshot.odds;
      }
      grouped.set(key, item);
    }
    return [...grouped.values()] as unknown as TableRows[K][];
  }
  if (table === "match_results") {
    const results = rows as TableRows["match_results"][];
    return results.map((row) => ({
      ...row,
      home_goals: row.home_score,
      away_goals: row.away_score,
      settled_at: row.finished_at,
    })) as TableRows[K][];
  }
  if (table === "bankroll_transactions") {
    const transactions = rows as TableRows["bankroll_transactions"][];
    return transactions.map((row) => ({
      ...row,
      type: row.transaction_type === "return" ? "payout" : row.transaction_type,
    })) as TableRows[K][];
  }
  return rows;
}

export async function insertRows<K extends TableName>(
  table: K,
  rows: Record<string, unknown>[],
): Promise<TableRows[K][]> {
  if (rows.length === 0) return [];
  const uid = await currentUserId();
  invalidateRawTableCache(table);
  const payload = rows.map((row) => ({ ...whitelist(table, row), [OWNER_COLUMN]: uid }));
  const { data, error } = await requireSupabase()
    .from(table)
    .insert(payload)
    .select(COLUMNS[table].join(","));
  if (error) throw new Error(humanizeError(error, table));
  return (data ?? []) as unknown as TableRows[K][];
}

export async function insertRow<K extends TableName>(table: K, row: Record<string, unknown>) {
  const [inserted] = await insertRows(table, [row]);
  if (!inserted) throw new Error("Zapis nie zwrócił rekordu. Sprawdź uprawnienia (RLS).");
  return inserted;
}

export async function updateRow(table: TableName, id: string, patch: Record<string, unknown>) {
  const uid = await currentUserId();
  invalidateRawTableCache(table);
  const safePatch = whitelist(table, patch);
  const { error } = await requireSupabase()
    .from(table)
    .update(safePatch)
    .eq("id", id)
    .eq(OWNER_COLUMN, uid);
  if (error) throw new Error(humanizeError(error, table));
}

export async function deleteRow(table: TableName, id: string) {
  const uid = await currentUserId();
  // Match insert/update behavior so cached statistics and related views cannot
  // keep a deleted row after React Query invalidates and reloads the table.
  invalidateRawTableCache(table);
  const { error } = await requireSupabase()
    .from(table)
    .delete()
    .eq("id", id)
    .eq(OWNER_COLUMN, uid);
  if (error) throw new Error(humanizeError(error, table));
}

/** Restore by id only: existing rows are skipped, never overwritten. */
export async function upsertSkipExisting(table: TableName, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return 0;
  const uid = await currentUserId();
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    if (chunk.some((row) => typeof row["id"] !== "string" || !row["id"]))
      throw new Error(`Kopia tabeli ${table} zawiera rekord bez id — import przerwany, aby uniknąć duplikatów.`);
    const ids = chunk.map((row) => String(row["id"]));
    const { data: existing, error: lookupError } = await requireSupabase()
      .from(table)
      .select("id")
      .eq(OWNER_COLUMN, uid)
      .in("id", ids);
    if (lookupError) throw new Error(humanizeError(lookupError, table));
    const existingIds = new Set((existing ?? []).map((row: { id: string }) => row.id));
    const missing = chunk
      .filter((row) => !existingIds.has(String(row["id"])))
      .map((row) => ({ ...whitelist(table, row, true), [OWNER_COLUMN]: uid }));
    if (!missing.length) continue;
    const { error } = await requireSupabase().from(table).insert(missing);
    if (error) throw new Error(humanizeError(error, table));
    inserted += missing.length;
  }
  return inserted;
}


export interface TrackerUnclassifiedRecord {
  entity_type: "prediction" | "coupon";
  entity_id: string;
  label: string;
  detail: string;
  created_at: string;
}

export async function fetchTrackerUnclassifiedPage(entityType: "prediction" | "coupon", offset = 0, limit = 51): Promise<TrackerUnclassifiedRecord[]> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_tracker_unclassified_page", { p_entity_type: entityType, p_limit: limit, p_offset: offset }),
    "Pobieranie nieprzypisanych źródeł Trackera",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_unclassified_page"));
  return (data ?? []) as TrackerUnclassifiedRecord[];
}

export async function classifyTrackerSource(args: {
  entityType: "prediction" | "coupon";
  ids: string[];
  sourceClass: "USER" | "MODEL" | "PAPER";
  note?: string;
}): Promise<number> {
  const { data, error } = await withRequestTimeout(
    requireSupabase().rpc("moneyball_tracker_classify_source", {
      p_entity_type: args.entityType,
      p_entity_ids: args.ids,
      p_source_class: args.sourceClass,
      p_note: args.note?.trim() || null,
    }),
    "Zapisywanie klasyfikacji źródeł Trackera",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_classify_source"));
  return Number(data ?? 0);
}


export interface TrackerSourceAuditRow {
  id: string;
  entity_type: "prediction" | "coupon";
  entity_id: string;
  previous_source_class: string | null;
  new_source_class: "USER" | "MODEL" | "PAPER";
  note: string | null;
  changed_by: string;
  changed_at: string;
}

export async function fetchTrackerSourceAudit(): Promise<TrackerSourceAuditRow[]> {
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase().from("moneyball_tracker_source_audit")
      .select("id,entity_type,entity_id,previous_source_class,new_source_class,note,changed_by,changed_at")
      .eq(OWNER_COLUMN, uid)
      .order("changed_at", { ascending: false })
      .limit(25),
    "Pobieranie audytu klasyfikacji źródeł",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_source_audit"));
  return (data ?? []) as TrackerSourceAuditRow[];
}


export async function fetchTrackerSourceAuditPage(offset = 0, limit = 500): Promise<TrackerSourceAuditRow[]> {
  const uid = await currentUserId();
  const { data, error } = await withRequestTimeout(
    requireSupabase().from("moneyball_tracker_source_audit")
      .select("id,entity_type,entity_id,previous_source_class,new_source_class,note,changed_by,changed_at")
      .eq(OWNER_COLUMN, uid)
      .order("changed_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1),
    "Eksport audytu klasyfikacji źródeł",
  );
  if (error) throw new Error(humanizeError(error, "moneyball_tracker_source_audit"));
  return (data ?? []) as TrackerSourceAuditRow[];
}

export async function restoreTrackerSourceAudit(rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0;
  let restored = 0;
  for (let index = 0; index < rows.length; index += 500) {
    const chunk = rows.slice(index, index + 500);
    const { data, error } = await withRequestTimeout(
      requireSupabase().rpc("moneyball_tracker_restore_source_audit", { p_rows: chunk }),
      "Przywracanie audytu klasyfikacji źródeł",
    );
    if (error) throw new Error(humanizeError(error, "moneyball_tracker_restore_source_audit"));
    restored += Number(data ?? 0);
  }
  return restored;
}
