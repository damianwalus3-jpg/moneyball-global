export interface PartialOddsResumeState {
  browserMode: boolean;
  currentOddsComplete: boolean | undefined;
  currentPagesFetched: number;
  currentPagesTotal: number;
  latestStatus: string | null;
  latestNotes: string | null;
  nowMs: number;
  lastStartedAt: string | null;
  cooldownMs?: number;
}

export function canResumePartialOddsScan(state: PartialOddsResumeState): boolean {
  if (!state.browserMode || state.currentOddsComplete !== false) return false;
  if (!Number.isInteger(state.currentPagesFetched) || state.currentPagesFetched < 1) return false;
  if (!Number.isInteger(state.currentPagesTotal) || state.currentPagesTotal <= state.currentPagesFetched) return false;
  if (state.latestStatus !== "completed" || !String(state.latestNotes ?? "").includes("API-Football: checked_partial")) return false;
  const startedAt = Date.parse(String(state.lastStartedAt ?? ""));
  if (!Number.isFinite(startedAt)) return false;
  const elapsed = state.nowMs - startedAt;
  // This is a continuation of an already accepted partial scan, not a new scan.
  // API-Football's /status response still gates every resumed odds-page request
  // against the account's live daily and per-minute quota.
  return elapsed >= 0 && elapsed < (state.cooldownMs ?? 10 * 60 * 1000);
}
