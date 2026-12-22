import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";

export interface D1BatchOptions {
  batchSize?: number;
  pauseMs?: number;
}

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function d1ErrorDetail(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 250);
  const cause = (error as Error & { cause?: unknown }).cause;
  const causeMessage = cause instanceof Error
    ? cause.message
    : cause && typeof cause === "object" && "message" in cause
      ? String((cause as { message?: unknown }).message ?? "")
      : "";
  return [
    error.message,
    causeMessage && causeMessage !== error.message ? "cause=" + causeMessage : "",
  ].filter(Boolean).join(" | ").slice(0, 250);
}

/**
 * Persist idempotent scan writes in bounded batches.
 *
 * The scanner can import thousands of provider quotes in one run. Sending a
 * single D1 request per four-row insert needlessly hammers the same database.
 * Batching reduces round trips, while a short pause between batches spreads
 * CPU/memory consumption across D1's rolling resource window.
 */
export async function runD1StatementBatches(
  db: D1DatabaseBinding,
  statements: D1Statement[],
  options: D1BatchOptions = {},
): Promise<void> {
  const batchSize = Number.isSafeInteger(options.batchSize)
    ? Math.max(1, Math.min(100, Number(options.batchSize)))
    : 40;
  const pauseMs = Number.isFinite(options.pauseMs)
    ? Math.max(0, Math.min(2_000, Number(options.pauseMs)))
    : 100;

  for (let offset = 0; offset < statements.length; offset += batchSize) {
    const chunk = statements.slice(offset, offset + batchSize);
    let results: D1Result[];
    try {
      results = await db.batch(chunk);
    } catch (error) {
      // D1 batch() throws for transaction-level failures (including FK errors)
      // and rolls the entire transaction back. Preserve the chunk location and
      // native cause instead of leaking only the generic outer scan stage.
      throw new Error(
        "D1_BATCH_THROWN: batch_offset=" + offset +
        "; batch_size=" + chunk.length +
        "; error=" + d1ErrorDetail(error),
      );
    }
    if (results.length !== chunk.length) {
      throw new Error(
        "D1_BATCH_FAILED: batch_offset=" + offset +
        "; expected_results=" + chunk.length +
        "; actual_results=" + results.length,
      );
    }
    const failedIndex = results.findIndex((result) => result.success !== true);
    if (failedIndex >= 0) {
      const providerError = String(results[failedIndex]?.error ?? "D1 statement failed without an error message.");
      throw new Error(
        "D1_BATCH_FAILED: batch_offset=" + offset +
        "; statement_index=" + failedIndex +
        "; statement_offset=" + (offset + failedIndex) +
        "; error=" + providerError.slice(0, 250),
      );
    }
    if (offset + chunk.length < statements.length && pauseMs > 0) {
      await pause(pauseMs);
    }
  }
}
