export type ApiFootballFixtureStatus = "finished" | "void" | "live" | "pending";

export interface ApiFootballResultFixture {
  fixture_id: string;
  status_short: string;
  kickoff_at: string | null;
  home_team: string;
  away_team: string;
  home_score: number | null;
  away_score: number | null;
}

export interface D1ResultMatchIdentity {
  external_id: string;
  kickoff_at: string | null;
  home_team: string;
  away_team: string;
  /** Optional owner scope prevents another user's identical fixture being treated as a duplicate. */
  owner_id?: string;
}

/** Keep pending results eligible for the full current football season. */
export const D1_PENDING_RESULT_LOOKBACK_MS = 180 * 24 * 60 * 60 * 1000;

export function getD1PendingResultCutoffIso(now: Date): string {
  return new Date(now.getTime() - D1_PENDING_RESULT_LOOKBACK_MS).toISOString();
}

export function classifyApiFootballFixtureStatus(status: unknown): ApiFootballFixtureStatus {
  const value = String(status ?? "").trim().toUpperCase();
  if (["FT", "AET", "PEN", "AWD", "WO"].includes(value)) return "finished";
  if (["PST", "CANC", "ABD"].includes(value)) return "void";
  if (["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"].includes(value)) return "live";
  return "pending";
}

export function normalizeResultTeam(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(fc|cf|sc|afc|club|football|the)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isExactApiFootballMatch(
  match: D1ResultMatchIdentity,
  fixture: ApiFootballResultFixture,
): boolean {
  if (!/^\d+$/.test(String(match.external_id ?? ""))) return false;
  if (String(match.external_id) !== String(fixture.fixture_id)) return false;
  if (normalizeResultTeam(match.home_team) !== normalizeResultTeam(fixture.home_team)) return false;
  if (normalizeResultTeam(match.away_team) !== normalizeResultTeam(fixture.away_team)) return false;
  const matchTime = Date.parse(String(match.kickoff_at ?? ""));
  const fixtureTime = Date.parse(String(fixture.kickoff_at ?? ""));
  if (!Number.isFinite(matchTime) || !Number.isFinite(fixtureTime)) return false;
  return Math.abs(matchTime - fixtureTime) <= 6 * 60 * 60 * 1000;
}

export function getVerifiedApiFootballScore(fixture: ApiFootballResultFixture): {
  home: number;
  away: number;
} | null {
  if (classifyApiFootballFixtureStatus(fixture.status_short) !== "finished") return null;
  if (!Number.isInteger(fixture.home_score) || !Number.isInteger(fixture.away_score)) return null;
  if (Number(fixture.home_score) < 0 || Number(fixture.away_score) < 0) return null;
  return { home: Number(fixture.home_score), away: Number(fixture.away_score) };
}

/** Public feeds may confirm a final score while API-Football still reports NS/LIVE or omits a valid score. */ 
/** Rotate bounded D1 result-sync batches so a large backlog cannot starve later rows. */
export function getRotatingBatchOffset(totalRows: number, rotationSlot: number, batchSize: number): number {
  if (!Number.isFinite(totalRows) || totalRows <= 0 || !Number.isFinite(batchSize) || batchSize < 1) return 0;
  const total = Math.trunc(totalRows);
  const size = Math.trunc(batchSize);
  if (total <= size) return 0;
  const batchCount = Math.ceil(total / size);
  const slot = Number.isFinite(rotationSlot) ? Math.max(0, Math.trunc(rotationSlot)) : 0;
  return (slot % batchCount) * size;
}

export function shouldFetchPublicResultFallback(
  match: D1ResultMatchIdentity,
  fixture: ApiFootballResultFixture | null | undefined,
): boolean {
  if (!fixture || !isExactApiFootballMatch(match, fixture)) return true;
  const state = classifyApiFootballFixtureStatus(fixture.status_short);
  if (state === "void") return false;
  return state !== "finished" || getVerifiedApiFootballScore(fixture) === null;
}

export function calculateD1PredictionSettlement(
  market: unknown,
  selection: unknown,
  homeScore: number,
  awayScore: number,
): "won" | "lost" | null {
  if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore) || homeScore < 0 || awayScore < 0) return null;
  const pick = String(selection ?? "").trim().toUpperCase();
  const outcome = homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X";
  const marketName = String(market ?? "").trim().toUpperCase();
  if (marketName === "1X2") return ["1", "X", "2"].includes(pick) ? (pick === outcome ? "won" : "lost") : null;
  if (marketName === "DOUBLE_CHANCE" || marketName === "DC") {
    if (!["1X", "X2", "12"].includes(pick)) return null;
    return (pick === "1X" && outcome !== "2") ||
      (pick === "X2" && outcome !== "1") ||
      (pick === "12" && outcome !== "X") ? "won" : "lost";
  }
  if (marketName !== "GOALS") return null;
  const total = homeScore + awayScore;
  const checks: Record<string, boolean> = {
    BTTS_YES: homeScore > 0 && awayScore > 0,
    BTTS_NO: homeScore === 0 || awayScore === 0,
    "OVER_1.5": total >= 2,
    "UNDER_1.5": total <= 1,
    "OVER_2.5": total >= 3,
    "UNDER_2.5": total <= 2,
    "OVER_3.5": total >= 4,
    "UNDER_3.5": total <= 3,
  };
  return Object.prototype.hasOwnProperty.call(checks, pick) ? (checks[pick] ? "won" : "lost") : null;
}


/**
 * The panel historically labels these persisted states as "W grze".
 * Treat them as active/unsettled so retries can reconcile legacy D1 rows too.
 */
export function isD1PendingSettlementStatus(value: unknown): boolean {
  const status = String(value ?? "pending").trim().toLowerCase().replace(/[ -]+/g, "_");
  return status === "pending" || status === "open" || status === "in_play";
}

/**
 * Coupon legs can be imported from older stores with non-canonical active
 * labels. Only the three explicit financial outcomes are terminal; unknown
 * labels must remain pending until a verified match result resolves them.
 */
export function isD1PendingCouponLegStatus(value: unknown): boolean {
  const status = String(value ?? "pending").trim().toLowerCase().replace(/[ -]+/g, "_");
  return status !== "won" && status !== "lost" && status !== "void";
}

export type SettledD1PredictionStatus = "won" | "lost" | "void";

/**
 * Resolve a prediction outcome when replaying a partially completed settlement.
 * Existing terminal outcomes are preserved so retries can finish coupon legs
 * without recalculating or overwriting a previously settled prediction.
 */
export function resolveD1PredictionSettlementStatus(
  currentStatus: unknown,
  market: unknown,
  selection: unknown,
  result: { home: number; away: number } | null,
  voidReason: string | null,
): SettledD1PredictionStatus | null {
  const current = String(currentStatus ?? "").trim().toLowerCase();
  if (current === "won" || current === "lost" || current === "void") return current;
  if (!isD1PendingSettlementStatus(currentStatus)) return null;
  if (voidReason) return "void";
  if (!result) return null;
  return calculateD1PredictionSettlement(market, selection, result.home, result.away);
}

/** Preserve the distinct terminal state supplied by both public result feeds. */
export function getD1MatchTerminalStatus(
  fixtureStatus: unknown,
): "finished" | "postponed" | "cancelled" | "abandoned" {
  const value = String(fixtureStatus ?? "").trim().toUpperCase();
  if (value === "PST" || value === "POSTPONED") return "postponed";
  if (value === "ABD" || value === "ABANDONED") return "abandoned";
  if (["CANC", "CANCELLED", "CANCELED"].includes(value)) return "cancelled";
  return "finished";
}


/**
 * Do not allow a match to become terminal when any prediction/coupon-leg
 * update in its D1 batch returned an unsuccessful result.
 */
export function assertD1BatchSucceeded(
  results: ReadonlyArray<{ success: boolean }>,
  operation: string,
): void {
  const failedIndex = results.findIndex((result) => result.success !== true);
  if (failedIndex >= 0) {
    throw new Error(operation + ": D1 batch statement failed at index " + failedIndex);
  }
}
