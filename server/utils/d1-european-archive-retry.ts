/** Returns whether an archive catalog job must remain untouched for this start request. */
export function shouldSkipArchiveRetry(
  status: string | null | undefined,
  nextAttemptAt: string | null | undefined,
  now: Date,
  retryFailed: boolean,
): boolean {
  if (status === "queued" || status === "running") return true;
  if (status !== "error" || retryFailed || !nextAttemptAt) return false;
  const retryAt = Date.parse(nextAttemptAt);
  return Number.isFinite(retryAt) && retryAt > now.getTime();
}
