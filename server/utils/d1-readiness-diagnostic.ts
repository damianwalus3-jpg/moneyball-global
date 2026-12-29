export type ReadinessErrorNamespace =
  | "GLOBAL_G3_READINESS_STAGE"
  | "GLOBAL_GENERATOR_READINESS_STAGE";

const KNOWN_DIAGNOSTIC_MARKERS: Record<string, string> = {
  GLOBAL_G3_ODDS_ARCHIVE_MATCH_READ_FAILED: "ODDS_ARCHIVE_QUERY_FAILED",
  GLOBAL_G3_MARKET_QUOTE_BATCH_FAILED: "MARKET_QUOTE_QUERY_FAILED",
  GLOBAL_G3_OWNER_HISTORY_CURSOR_INVALID: "OWNER_HISTORY_CURSOR_INVALID",
  GLOBAL_G3_ODDS_MATCH_CANDIDATE_BATCH_FAILED: "ODDS_CANDIDATE_QUERY_FAILED",
};

export function classifyReadinessQueryFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error ?? "");
  const exact = KNOWN_DIAGNOSTIC_MARKERS[detail.trim()];
  if (exact) return exact;
  if (/D1_RESOURCE_LIMIT|RESOURCE_LIMIT|SQLITE_BUSY|SQLITE_LOCKED|too many sql variables|exceeded.*(?:resource|limit)|resource.*(?:limit|exhausted)/i.test(detail)) {
    return "D1_RESOURCE_LIMIT";
  }
  if (/UNAUTHENTICATED/i.test(detail)) return "UNAUTHENTICATED";
  if (/D1_SHARD_BINDING_UNAVAILABLE/i.test(detail)) return "D1_SHARD_BINDING_UNAVAILABLE";
  return "D1_QUERY_FAILED";
}

export function createReadinessStageError(
  namespace: ReadinessErrorNamespace,
  stage: string,
  error: unknown,
): Error {
  const detail = error instanceof Error ? error.message : String(error ?? "");
  if (detail.startsWith("GLOBAL_G3_READINESS_STAGE:") ||
      detail.startsWith("GLOBAL_GENERATOR_READINESS_STAGE:")) {
    return error instanceof Error ? error : new Error(detail);
  }
  const safeStage = stage.replace(/[^A-Z0-9_]/g, "_").slice(0, 64) || "UNKNOWN_STAGE";
  return new Error(namespace + ":" + safeStage + ":" + classifyReadinessQueryFailure(error));
}

export function getReadinessDiagnosticCode(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error ?? "");
  const match = detail.match(/^GLOBAL_(?:G3|GENERATOR)_READINESS_STAGE:([A-Z0-9_]+):([A-Z0-9_]+)$/);
  return match ? match[1] + "_" + match[2] : "READINESS_QUERY_FAILED";
}

export async function runReadinessQueryStage<T>(
  namespace: ReadinessErrorNamespace,
  stage: string,
  query: () => Promise<T>,
): Promise<T> {
  try {
    return await query();
  } catch (error) {
    throw createReadinessStageError(namespace, stage, error);
  }
}
