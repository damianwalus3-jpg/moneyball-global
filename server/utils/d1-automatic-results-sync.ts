import {
  calculateD1PredictionSettlement,
  classifyApiFootballFixtureStatus,
  getRotatingBatchOffset,
  getVerifiedApiFootballScore,
  isExactApiFootballMatch,
  shouldFetchPublicResultFallback,
  normalizeResultTeam,
  type ApiFootballResultFixture,
} from "./d1-results-settlement";
import { calculateD1CouponFinance } from "./d1-coupon-finance";
import { fetchApiFootball } from "./api-football";
import { rotateEspnLeagues, selectEspnLeagues } from "../../supabase/functions/moneyball-results-sync/espn-leagues";
import { confirmPublicResult, parseEspnResults, parseFootyNomadResultsForMatches } from "./d1-results-public-feeds";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";

interface DueMatch {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  status: string;
  country?: string;
  competition?: string;
}

interface ApiFixturePayload {
  fixture?: {
    id?: number | string;
    date?: string;
    status?: { short?: string };
  };
  teams?: {
    home?: { name?: string };
    away?: { name?: string };
  };
  goals?: { home?: number | null; away?: number | null };
}

interface PendingPrediction {
  id: string;
  owner_id: string;
  match_id: string;
  market: string;
  selection: string;
  odds: number | null;
  stake: number | null;
}

interface CouponRow {
  id: string;
  owner_id: string;
  name: string | null;
  coupon_type: string;
  target_legs: number;
  status: string;
  stake: number | null;
  source_class: string | null;
}

interface CouponLegRow {
  id: string;
  status: string;
  odds: number | null;
}

const PREDICTION_STORES = ["DB", "PREDICTIONS_A", "PREDICTIONS_B"] as const;
const MAX_DUE_MATCHES = 400;
const MAX_DATE_REQUESTS_PER_RUN = 4;
const MAX_ESPN_LEAGUES_PER_DATE = 8;
const MAX_MATCH_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function brusselsDay(value: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function rotateWindow<T>(items: T[], rotationSlot: number, limit: number): T[] {
  if (items.length === 0 || limit < 1) return [];
  const count = Math.min(items.length, Math.trunc(limit));
  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  const start = (slot * count) % items.length;
  return Array.from({ length: count }, (_, index) => items[(start + index) % items.length]!);
}

async function fetchApiFootballDay(
  env: D1WorkerEnv,
  date: string,
): Promise<ApiFootballResultFixture[]> {
  const query = new URLSearchParams({ date, timezone: "Europe/Brussels" }).toString();
  const response = await fetchApiFootball({
    apiKey: env.API_FOOTBALL_KEY ?? "",
    proxyUrl: env.API_FOOTBALL_PROXY_URL,
    proxyToken: env.API_FOOTBALL_PROXY_TOKEN,
  }, "/fixtures?" + query, 15_000);
  if (!response.ok) {
    throw new Error("API-Football fixtures date " + date + " HTTP " + response.status);
  }
  const payload = await response.json() as {
    errors?: unknown;
    response?: ApiFixturePayload[];
  };
  if (payload.errors && (Array.isArray(payload.errors) ? payload.errors.length : Object.keys(payload.errors as object).length)) {
    throw new Error("API-Football returned provider errors for " + date);
  }
  return (payload.response ?? []).flatMap((row) => {
    const fixture = row.fixture;
    const home = row.teams?.home?.name;
    const away = row.teams?.away?.name;
    if (fixture?.id == null || !home || !away) return [];
    return [{
      fixture_id: String(fixture.id),
      status_short: String(fixture.status?.short ?? ""),
      kickoff_at: fixture.date ?? null,
      home_team: home,
      away_team: away,
      home_score: row.goals?.home ?? null,
      away_score: row.goals?.away ?? null,
    }];
  });
}

async function fetchPublicFeedsForDate(date: string, matches: DueMatch[], rotationSlot: number) {
  const errors: string[] = [];
  let footyNomad: ApiFootballResultFixture[] = [];
  try {
    const response = await fetch("https://footynomad.com/fixtures/" + date, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MoneyballGlobal/2.0)", "Accept": "text/html" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("FootyNomad HTTP " + response.status);
    footyNomad = parseFootyNomadResultsForMatches(await response.text(), date, matches);
  } catch (error) {
    errors.push("FootyNomad " + date + ": " + (error instanceof Error ? error.message : "request_failed"));
  }
  const leagues = rotateEspnLeagues(selectEspnLeagues(matches.map((match) => ({
    country: (match as DueMatch & { country?: string }).country,
    league: (match as DueMatch & { competition?: string }).competition,
    gender: "men",
  }))), rotationSlot, MAX_ESPN_LEAGUES_PER_DATE);
  const espn: ApiFootballResultFixture[] = [];
  const requests = await Promise.allSettled(leagues.map(async (league) => {
    const url = "https://site.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard?dates=" + date.replace(/-/g, "");
    const response = await fetch(url, {
      headers: { "User-Agent": "MoneyballGlobal/2.0", "Accept": "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("ESPN " + league + " HTTP " + response.status);
    return parseEspnResults(await response.json(), league);
  }));
  for (let index = 0; index < requests.length; index += 1) {
    const result = requests[index];
    if (!result) continue;
    if (result.status === "fulfilled") espn.push(...result.value);
    else errors.push("ESPN " + leagues[index] + ": " + (result.reason instanceof Error ? result.reason.message : "request_failed"));
  }
  return { footyNomad, espn, errors };
}
function getStores(env: D1WorkerEnv): Array<{ name: string; db: D1DatabaseBinding }> {
  return PREDICTION_STORES.flatMap((name) => {
    const db = env[name];
    return db ? [{ name, db }] : [];
  });
}

async function updatePredictionsForMatch(
  stores: Array<{ name: string; db: D1DatabaseBinding }>,
  match: DueMatch,
  result: { home: number; away: number } | null,
  voidReason: string | null,
  now: string,
): Promise<Map<string, "won" | "lost" | "void">> {
  const outcomes = new Map<string, "won" | "lost" | "void">();
  for (const store of stores) {
    const rows = await store.db.prepare(
      "SELECT id, owner_id, match_id, market, selection, odds, stake FROM predictions " +
      "WHERE owner_id = ? AND match_id = ? AND settlement_status = 'pending'",
    ).bind(match.owner_id, match.id).all<PendingPrediction>();
    const statements = [];
    for (const prediction of rows.results ?? []) {
      const status = voidReason
        ? "void"
        : result
          ? calculateD1PredictionSettlement(prediction.market, prediction.selection, result.home, result.away)
          : null;
      if (!status) continue;
      outcomes.set(prediction.id, status);
      const stake = Number(prediction.stake ?? 5);
      const odds = prediction.odds == null ? null : Number(prediction.odds);
      const profitLoss = status === "won" && odds != null && Number.isFinite(odds)
        ? roundMoney(stake * (odds - 1))
        : status === "lost" ? -roundMoney(stake) : 0;
      statements.push(store.db.prepare(
        "UPDATE predictions SET settlement_status = ?, result_status = ?, verified = 1, " +
        "settled_at = ?, profit_loss = ?, note = CASE WHEN ? = 'void' THEN ? ELSE note END " +
        "WHERE id = ? AND owner_id = ? AND settlement_status = 'pending'",
      ).bind(
        status,
        status,
        now,
        profitLoss,
        status,
        voidReason,
        prediction.id,
        match.owner_id,
      ));
    }
    for (let offset = 0; offset < statements.length; offset += 40) {
      await store.db.batch(statements.slice(offset, offset + 40));
    }
  }
  return outcomes;
}

async function reconcileD1Coupon(
  db: D1DatabaseBinding,
  ownerId: string,
  couponId: string,
  now: string,
): Promise<"pending" | "won" | "lost" | "void" | "skipped"> {
  const coupon = await db.prepare(
    "SELECT id, owner_id, name, coupon_type, target_legs, status, stake, source_class " +
    "FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
  ).bind(couponId, ownerId).first<CouponRow>();
  if (!coupon || coupon.status !== "pending") return "skipped";

  const legRows = await db.prepare(
    "SELECT id, status, odds FROM coupon_legs WHERE owner_id = ? AND coupon_id = ? ORDER BY leg_number, id",
  ).bind(ownerId, couponId).all<CouponLegRow>();
  const finance = calculateD1CouponFinance({
    stake: coupon.stake,
    target_legs: coupon.target_legs,
    coupon_type: coupon.coupon_type,
    legs: legRows.results ?? [],
  });
  if (finance.status === "pending") return "pending";

  const official = (coupon.source_class ?? "UNCLASSIFIED") !== "PAPER";
  const statements = [
    db.prepare(
      "UPDATE coupons SET status = ?, combined_odds = COALESCE(?, combined_odds), " +
      "total_odds = COALESCE(?, total_odds), potential_return = COALESCE(?, potential_return), " +
      "settled_at = ? WHERE id = ? AND owner_id = ? AND status = 'pending'",
    ).bind(
      finance.status,
      finance.odds,
      finance.odds,
      finance.potential_return,
      now,
      couponId,
      ownerId,
    ),
  ];

  if (official && finance.payout != null && Number(coupon.stake ?? 0) > 0) {
    statements.push(db.prepare(
      "INSERT INTO bankroll_transactions " +
      "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
      "SELECT ?, c.owner_id, 'return', ?, NULL, c.id, ?, ?, 'payout' FROM coupons c " +
      "WHERE c.id = ? AND c.owner_id = ? AND c.status = ? " +
      "ON CONFLICT(coupon_id) WHERE coupon_id IS NOT NULL AND transaction_type = 'return' " +
      "DO UPDATE SET amount = excluded.amount, occurred_at = excluded.occurred_at, note = excluded.note",
    ).bind(
      crypto.randomUUID(),
      finance.payout,
      now,
      "Automatyczne rozliczenie MONEYBALL: " + (coupon.name ?? "kupon"),
      couponId,
      ownerId,
      finance.status,
    ));
  }

  if (official) {
    statements.push(db.prepare(
      "WITH ledger AS (" +
      " SELECT id, ROUND(SUM(CASE " +
      " WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
      " WHEN transaction_type = 'adjustment' THEN amount ELSE -ABS(amount) END) " +
      " OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
      " FROM bankroll_transactions WHERE owner_id = ?" +
      ") UPDATE bankroll_transactions SET balance_after = " +
      "(SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) " +
      "WHERE owner_id = ? AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? " +
      "AND c.owner_id = ? AND c.status = ?)",
    ).bind(ownerId, ownerId, couponId, ownerId, finance.status));
  }

  const result = await db.batch(statements);
  if (result.some((entry) => !entry.success)) {
    throw new Error("D1 coupon finance batch failed for " + couponId);
  }
  return finance.status;
}

async function processMatchResult(
  db: D1DatabaseBinding,
  stores: Array<{ name: string; db: D1DatabaseBinding }>,
  match: DueMatch,
  fixture: ApiFootballResultFixture,
  now: string,
  resultSource = "API-Football",
): Promise<{ predictions: number; coupons: number; status: string }> {
  const state = classifyApiFootballFixtureStatus(fixture.status_short);
  const score = getVerifiedApiFootballScore(fixture);
  const isVoid = state === "void";
  if (state !== "finished" && !isVoid) return { predictions: 0, coupons: 0, status: state };
  if (state === "finished" && !score) return { predictions: 0, coupons: 0, status: "finished_without_verified_score" };

  if (score) {
    const resultId = crypto.randomUUID();
    const finishedAt = now;
    const outcome = score.home > score.away ? "1" : score.home < score.away ? "2" : "X";
    const results = await db.batch([
      db.prepare(
        "INSERT INTO match_results (id, owner_id, match_id, home_score, away_score, outcome_1x2, verified, source, finished_at, verified_at, created_at, home_goals, away_goals, settled_at, notes) " +
        "VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(owner_id, match_id) DO UPDATE SET home_score = excluded.home_score, " +
        "away_score = excluded.away_score, outcome_1x2 = excluded.outcome_1x2, verified = 1, " +
        "source = excluded.source, finished_at = excluded.finished_at, verified_at = excluded.verified_at, " +
        "home_goals = excluded.home_goals, away_goals = excluded.away_goals, settled_at = excluded.settled_at, notes = excluded.notes",
      ).bind(
        resultId,
        match.owner_id,
        match.id,
        score.home,
        score.away,
        outcome,
        resultSource,
        finishedAt,
        now,
        now,
        score.home,
        score.away,
        now,
        "Potwierdzony wynik " + resultSource + " fixture " + fixture.fixture_id,
      ),
      db.prepare(
        "UPDATE matches SET status = 'finished', updated_at = ? WHERE id = ? AND owner_id = ? AND status NOT IN ('postponed','cancelled')",
      ).bind(now, match.id, match.owner_id),
    ]);
    if (results.some((entry) => !entry.success)) throw new Error("D1 verified result write failed for " + match.id);
  } else {
    const matchStatus = fixture.status_short.toUpperCase() === "PST" ? "postponed" : "cancelled";
    const results = await db.batch([
      db.prepare("UPDATE matches SET status = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
        .bind(matchStatus, now, match.id, match.owner_id),
    ]);
    if (results.some((entry) => !entry.success)) throw new Error("D1 void fixture write failed for " + match.id);
  }

  const outcomes = await updatePredictionsForMatch(
    stores,
    match,
    score,
    isVoid ? "API-Football status " + fixture.status_short : null,
    now,
  );

  const legRows = await db.prepare(
    "SELECT id, coupon_id, prediction_id FROM coupon_legs WHERE owner_id = ? AND match_id = ? AND status = 'pending'",
  ).bind(match.owner_id, match.id).all<{ id: string; coupon_id: string; prediction_id: string }>();
  const affectedCoupons = new Set<string>();
  const legStatements = [];
  for (const leg of legRows.results ?? []) {
    const status = isVoid ? "void" : outcomes.get(leg.prediction_id);
    if (!status) continue;
    affectedCoupons.add(leg.coupon_id);
    legStatements.push(db.prepare(
      "UPDATE coupon_legs SET status = ?, result_status = ? WHERE id = ? AND owner_id = ? AND status = 'pending'",
    ).bind(status, status, leg.id, match.owner_id));
  }
  for (let offset = 0; offset < legStatements.length; offset += 40) {
    await db.batch(legStatements.slice(offset, offset + 40));
  }

  let settledCoupons = 0;
  for (const couponId of affectedCoupons) {
    const status = await reconcileD1Coupon(db, match.owner_id, couponId, now);
    if (status !== "pending" && status !== "skipped") settledCoupons += 1;
  }
  return {
    predictions: outcomes.size,
    coupons: settledCoupons,
    status: isVoid ? "void" : "finished",
  };
}

export interface D1ResultSyncSummary {
  ok: boolean;
  reason?: string;
  due_matches?: number;
  provider_dates_requested?: number;
  public_feed_dates_requested?: number;
  dual_source_confirmations?: number;
  verified_results_saved?: number;
  void_fixtures?: number;
  predictions_settled?: number;
  coupons_settled?: number;
  provider_errors?: string[];
}

export async function runD1AutomaticResultSync(
  env: D1WorkerEnv,
  now = new Date(),
): Promise<D1ResultSyncSummary> {
  const db = env.DB;
  if (!db) return { ok: false, reason: "D1_BINDING_UNAVAILABLE" };
  const hasProxy = Boolean(env.API_FOOTBALL_PROXY_URL?.trim() && env.API_FOOTBALL_PROXY_TOKEN?.trim());

  const nowIso = now.toISOString();
  // Cron runs every 30 minutes; this stable slot rotates both date and league batches.
  const rotationSlot = Math.floor(now.getTime() / (30 * 60 * 1000));
  const fromIso = new Date(now.getTime() - MAX_MATCH_AGE_MS).toISOString();
  const dueCountResult = await db.prepare(
    "SELECT COUNT(*) AS count FROM matches WHERE source = 'API-Football' AND external_id GLOB '[0-9]*' " +
    "AND kickoff_at <= ? AND kickoff_at >= ? " +
    "AND lower(status) NOT IN ('finished','postponed','cancelled')",
  ).bind(nowIso, fromIso).first<{ count: number }>();
  const totalDueMatches = Number(dueCountResult?.count ?? 0);
  if (totalDueMatches <= 0) {
    return { ok: true, reason: "NO_DUE_API_FOOTBALL_MATCHES", due_matches: 0 };
  }
  const dueOffset = getRotatingBatchOffset(totalDueMatches, rotationSlot, MAX_DUE_MATCHES);
  const dueResult = await db.prepare(
    "SELECT id, owner_id, external_id, source, home_team, away_team, kickoff_at, status, country, competition " +
    "FROM matches WHERE source = 'API-Football' AND external_id GLOB '[0-9]*' " +
    "AND kickoff_at <= ? AND kickoff_at >= ? " +
    "AND lower(status) NOT IN ('finished','postponed','cancelled') " +
    "ORDER BY kickoff_at ASC, id ASC LIMIT ? OFFSET ?",
  ).bind(nowIso, fromIso, MAX_DUE_MATCHES, dueOffset).all<DueMatch>();
  const due = dueResult.results ?? [];
  if (!due.length) return { ok: true, reason: "NO_DUE_API_FOOTBALL_MATCHES_IN_ROTATED_BATCH", due_matches: 0 };

  const byDate = new Map<string, DueMatch[]>();
  for (const match of due) {
    const date = brusselsDay(match.kickoff_at);
    const list = byDate.get(date) ?? [];
    list.push(match);
    byDate.set(date, list);
  }
  const dates = rotateWindow(
    [...byDate.keys()].sort().reverse(),
    rotationSlot,
    MAX_DATE_REQUESTS_PER_RUN,
  );
  const stores = getStores(env);
  const summary: D1ResultSyncSummary = {
    ok: true,
    due_matches: due.length,
    provider_dates_requested: 0,
    public_feed_dates_requested: 0,
    dual_source_confirmations: 0,
    verified_results_saved: 0,
    void_fixtures: 0,
    predictions_settled: 0,
    coupons_settled: 0,
    provider_errors: [],
  };

  for (const date of dates) {
    const matches = byDate.get(date) ?? [];
    let fixtures: ApiFootballResultFixture[] = [];
    let apiFootballAvailable = false;
    if (hasProxy) {
      try {
        fixtures = await fetchApiFootballDay(env, date);
        apiFootballAvailable = true;
        summary.provider_dates_requested = Number(summary.provider_dates_requested) + 1;
      } catch (error) {
        summary.provider_errors!.push("API-Football " + date + ": " + (error instanceof Error ? error.message : "provider_error"));
      }
    }
    const needsPublicFallback = !apiFootballAvailable || matches.some((match) => {
      const fixture = fixtures.find((item) => item.fixture_id === String(match.external_id));
      return shouldFetchPublicResultFallback(match, fixture);
    });
    let publicFeeds: Awaited<ReturnType<typeof fetchPublicFeedsForDate>> | null = null;
    if (needsPublicFallback) {
      publicFeeds = await fetchPublicFeedsForDate(date, matches, rotationSlot);
      summary.public_feed_dates_requested = Number(summary.public_feed_dates_requested) + 1;
      summary.provider_errors!.push(...publicFeeds.errors);
    }
    for (const match of matches) {
      const fixture = fixtures.find((item) => item.fixture_id === String(match.external_id));
      if (fixture && isExactApiFootballMatch(match, fixture)) {
        const state = classifyApiFootballFixtureStatus(fixture.status_short);
        if (state === "void") {
          const processed = await processMatchResult(db, stores, match, fixture, nowIso, "API-Football");
          summary.void_fixtures = Number(summary.void_fixtures) + (processed.status === "void" ? 1 : 0);
          summary.predictions_settled = Number(summary.predictions_settled) + processed.predictions;
          summary.coupons_settled = Number(summary.coupons_settled) + processed.coupons;
          continue;
        }
        if (state === "finished" && getVerifiedApiFootballScore(fixture)) {
          const processed = await processMatchResult(db, stores, match, fixture, nowIso, "API-Football");
          summary.verified_results_saved = Number(summary.verified_results_saved) + (processed.status === "finished" ? 1 : 0);
          summary.predictions_settled = Number(summary.predictions_settled) + processed.predictions;
          summary.coupons_settled = Number(summary.coupons_settled) + processed.coupons;
          continue;
        }
      }
      // A stale NS/LIVE (or FT without score) from API-Football must not block
      // confirmation from the independent FootyNomad + ESPN feeds.
      if (!publicFeeds) continue;
      const normalizedHome = normalizeResultTeam(match.home_team);
      const normalizedAway = normalizeResultTeam(match.away_team);
      const matchKickoff = Date.parse(match.kickoff_at);
      const duplicateD1Matches = matches.filter((candidate) =>
        normalizeResultTeam(candidate.home_team) === normalizedHome &&
        normalizeResultTeam(candidate.away_team) === normalizedAway &&
        Number.isFinite(matchKickoff) &&
        Math.abs(Date.parse(candidate.kickoff_at) - matchKickoff) <= 6 * 60 * 60 * 1000,
      );
      if (duplicateD1Matches.length !== 1) continue;
      const confirmed = confirmPublicResult(match, publicFeeds.footyNomad as never, publicFeeds.espn as never);
      if (!confirmed) continue;
      summary.dual_source_confirmations = Number(summary.dual_source_confirmations) + 1;
      const synthetic: ApiFootballResultFixture = {
        fixture_id: String(match.external_id),
        status_short: confirmed.status === "void" ? "PST" : "FT",
        kickoff_at: match.kickoff_at,
        home_team: match.home_team,
        away_team: match.away_team,
        home_score: confirmed.status === "finished" ? confirmed.home : null,
        away_score: confirmed.status === "finished" ? confirmed.away : null,
      };
      const processed = await processMatchResult(db, stores, match, synthetic, nowIso, "FootyNomad+ESPN");
      if (processed.status === "finished") summary.verified_results_saved = Number(summary.verified_results_saved) + 1;
      if (processed.status === "void") summary.void_fixtures = Number(summary.void_fixtures) + 1;
      summary.predictions_settled = Number(summary.predictions_settled) + processed.predictions;
      summary.coupons_settled = Number(summary.coupons_settled) + processed.coupons;
    }
  }
  console.log("[moneyball-d1-results-sync]", JSON.stringify(summary));
  return summary;
}
