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
 * Rejected model candidates are retained for audit, but they are not active
 * selections and must not enter the pending result-settlement queue.
 * Keep terminal rows eligible for replay before applying this predicate.
 */
export function isD1RejectedPredictionForSettlement(verdict: unknown, decisionStatus: unknown): boolean {
  const normalizedVerdict = String(verdict ?? "").trim().toUpperCase();
  const normalizedDecision = String(decisionStatus ?? "").trim().toUpperCase();
  return normalizedVerdict === "ODRZUCONY" || normalizedDecision === "REJECTED";
}

/**
 * A shared EUROPA/GLOBAL fixture is settled once, but rejection policy remains
 * namespace-specific: rejected EUROPA diagnostics stay non-settleable while
 * GLOBAL model observations continue through their own evaluation path.
 */
export function shouldIgnoreD1RejectedPredictionForSettlement(
  scope: "europe" | "global" | "both",
  globalAnalysisPrediction: boolean,
  isPending: boolean,
  verdict: unknown,
  decisionStatus: unknown,
): boolean {
  const applyEuropeanRejectionPolicy =
    scope === "europe" || (scope === "both" && !globalAnalysisPrediction);
  return isPending && applyEuropeanRejectionPolicy &&
    isD1RejectedPredictionForSettlement(verdict, decisionStatus);
}


/**
 * Global Beta predictions are for model comparison only. They must never be
 * resolved by the European automatic result-sync, even when the underlying
 * fixture is also a valid European fixture.
 */
export function isD1GlobalAnalysisOnlyPrediction(dataCoverage: unknown): boolean {
  let value = dataCoverage;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return false;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const marker = (value as Record<string, unknown>)["global_analysis_only"];
  return marker === true || marker === 1 ||
    (typeof marker === "string" && marker.trim().toLowerCase() === "true");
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
function normalizeD1SettlementMarket(value: unknown): "1X2" | "DOUBLE_CHANCE" | "GOALS" | null {
  const market = String(value ?? "").trim().toUpperCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["1X2", "MATCH_WINNER", "MATCH_RESULT", "FULL_TIME_RESULT"].includes(market)) return "1X2";
  if (["DC", "DOUBLE_CHANCE", "DOUBLECHANCE"].includes(market)) return "DOUBLE_CHANCE";
  if ([
    "GOALS", "BTTS", "BOTH_TEAMS_SCORE", "BOTH_TEAMS_TO_SCORE",
    "OVER_UNDER", "GOALS_OVER_UNDER", "TOTAL_GOALS",
  ].includes(market)) return "GOALS";
  return null;
}

function normalizeD1SettlementSelection(
  market: "1X2" | "DOUBLE_CHANCE" | "GOALS",
  value: unknown,
  originalMarket: unknown,
): string | null {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!raw || raw === "—" || raw === "-") return null;
  const token = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/,/g, ".")
    .replace(/&/g, " AND ")
    .replace(/[\s-]+/g, "_")
    .replace(/[^A-Z0-9._/]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");

  if (market === "1X2") {
    if (["1", "X", "2"].includes(token)) return token;
    if (["HOME", "HOME_WIN", "HOME_TEAM", "HOME_TEAM_WIN", "HOME_WINS", "1_HOME"].includes(token)) return "1";
    if (["DRAW", "TIE", "LEVEL", "X_DRAW"].includes(token)) return "X";
    if (["AWAY", "AWAY_WIN", "AWAY_TEAM", "AWAY_TEAM_WIN", "AWAY_WINS", "2_AWAY"].includes(token)) return "2";
    return null;
  }

  if (market === "DOUBLE_CHANCE") {
    if (["1X", "X2", "12"].includes(token)) return token;
    if (["1/X", "1_X", "HOME_DRAW", "DRAW_HOME", "HOME_OR_DRAW", "1_OR_X"].includes(token)) return "1X";
    if (["X/2", "X_2", "DRAW_AWAY", "AWAY_DRAW", "DRAW_OR_AWAY", "X_OR_2"].includes(token)) return "X2";
    if (["1/2", "1_2", "HOME_AWAY", "AWAY_HOME", "HOME_OR_AWAY", "1_OR_2"].includes(token)) return "12";
    return null;
  }

  if ([
    "BTTS_YES", "BOTH_TEAMS_TO_SCORE_YES", "BOTH_TEAMS_SCORE_YES",
    "BOTH_SCORE", "YES_BOTH_TEAMS",
  ].includes(token)) return "BTTS_YES";
  if ([
    "BTTS_NO", "BOTH_TEAMS_TO_SCORE_NO", "BOTH_TEAMS_SCORE_NO",
    "NOT_BOTH_SCORE", "NO_BOTH_TEAMS",
  ].includes(token)) return "BTTS_NO";

  const sourceMarket = String(originalMarket ?? "").trim().toUpperCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["BTTS", "BOTH_TEAMS_SCORE", "BOTH_TEAMS_TO_SCORE"].includes(sourceMarket)) {
    if (["YES", "Y", "TRUE"].includes(token)) return "BTTS_YES";
    if (["NO", "N", "FALSE"].includes(token)) return "BTTS_NO";
  }

  const goalLine = token.match(/^(OVER|UNDER)_?(1|2|3)[._]5(?:_GOALS?)?$/);
  if (goalLine) return goalLine[1] + "_" + goalLine[2] + ".5";
  return null;
}

/**
 * Resolve a prediction from canonical fields and legacy aliases.
 * Prediction type and pick are independent persisted fallbacks copied into
 * coupon legs; try them only when the primary market/selection pair is not
 * supported. Ambiguous selections remain pending rather than being guessed.
 */
export function resolveD1PredictionSettlementStatus(
  currentStatus: unknown,
  market: unknown,
  selection: unknown,
  result: { home: number; away: number } | null,
  voidReason: string | null,
  predictionType?: unknown,
  pick?: unknown,
): SettledD1PredictionStatus | null {
  const current = String(currentStatus ?? "").trim().toLowerCase();
  if (current === "won" || current === "lost" || current === "void") return current;
  if (!isD1PendingSettlementStatus(currentStatus)) return null;
  if (voidReason) return "void";
  if (!result) return null;

  const pairs: Array<[unknown, unknown]> = [
    [market, selection],
    [predictionType, pick],
    [market, pick],
    [predictionType, selection],
  ];
  for (const [marketValue, selectionValue] of pairs) {
    const normalizedMarket = normalizeD1SettlementMarket(marketValue);
    if (!normalizedMarket) continue;
    const normalizedSelection = normalizeD1SettlementSelection(
      normalizedMarket,
      selectionValue,
      marketValue,
    );
    if (!normalizedSelection) continue;
    const status = calculateD1PredictionSettlement(
      normalizedMarket,
      normalizedSelection,
      result.home,
      result.away,
    );
    if (status) return status;
  }
  return null;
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
