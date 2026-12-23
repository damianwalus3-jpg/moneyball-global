import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";

export interface D1BatchOptions {
  batchSize?: number;
  pauseMs?: number;
  /**
   * On a transaction-level FK failure, split only this idempotent write batch
   * into smaller transactions. Use for independently keyed history writes,
   * never for coupon/ledger operations.
   */
  isolateForeignKeyFailures?: boolean;
  /**
   * When enabled with FK isolation, retain successful statements and return
   * exact failed offsets instead of aborting the caller's whole operation.
   * This is intended only for independent archive/history rows.
   */
  continueOnIsolatedForeignKeyFailures?: boolean;
  operationName?: string;
}

export interface D1BatchFailure {
  statementOffset: number;
  error: string;
}

export interface D1BatchSummary {
  statementCount: number;
  persistedStatements: number;
  failedStatements: D1BatchFailure[];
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

function isForeignKeyFailure(error: unknown): boolean {
  return /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(d1ErrorDetail(error));
}

interface BatchExecutionError extends Error {
  kind: "thrown" | "statement_failed" | "result_mismatch";
  statementIndex?: number;
}

async function executeCheckedBatch(
  db: D1DatabaseBinding,
  statements: D1Statement[],
): Promise<void> {
  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    const wrapped = new Error(d1ErrorDetail(error)) as BatchExecutionError;
    wrapped.kind = "thrown";
    throw wrapped;
  }

  if (results.length !== statements.length) {
    const wrapped = new Error(
      "expected_results=" + statements.length + "; actual_results=" + results.length,
    ) as BatchExecutionError;
    wrapped.kind = "result_mismatch";
    throw wrapped;
  }
  const failedIndex = results.findIndex((result) => result.success !== true);
  if (failedIndex >= 0) {
    const providerError = String(results[failedIndex]?.error ?? "D1 statement failed without an error message.");
    const wrapped = new Error(providerError.slice(0, 250)) as BatchExecutionError;
    wrapped.kind = "statement_failed";
    wrapped.statementIndex = failedIndex;
    throw wrapped;
  }
}

interface IsolatedBatchResult {
  recoveredStatements: number;
  failures: D1BatchFailure[];
  fatalError: string | null;
  attempts: number;
}

/**
 * The caller only invokes this after the original transaction failed. Split
 * that failed chunk into smaller transactions. Successful sub-batches commit
 * once; a failing leaf is never retried.
 */
async function isolateForeignKeyBatch(
  db: D1DatabaseBinding,
  statements: D1Statement[],
  baseOffset: number,
  originalError: unknown,
): Promise<IsolatedBatchResult> {
  const output: IsolatedBatchResult = {
    recoveredStatements: 0,
    failures: [],
    fatalError: null,
    attempts: 0,
  };
  // Full binary isolation of a 100-statement batch needs at most 199 attempts.
  const maxAttempts = Math.min(256, Math.max(32, statements.length * 2));

  const visit = async (chunk: D1Statement[], offset: number): Promise<void> => {
    if (output.fatalError) return;
    if (output.attempts >= maxAttempts) {
      output.fatalError = "D1_BATCH_FK_ISOLATION_LIMIT: max_attempts=" + maxAttempts +
        "; unresolved_statement_range=" + offset + "-" + (offset + chunk.length - 1);
      return;
    }
    output.attempts += 1;
    try {
      await executeCheckedBatch(db, chunk);
      output.recoveredStatements += chunk.length;
      return;
    } catch (error) {
      if (!isForeignKeyFailure(error)) {
        output.fatalError = d1ErrorDetail(error);
        return;
      }
      if (chunk.length === 1) {
        output.failures.push({
          statementOffset: offset,
          error: d1ErrorDetail(error),
        });
        return;
      }
      const midpoint = Math.floor(chunk.length / 2);
      await visit(chunk.slice(0, midpoint), offset);
      await visit(chunk.slice(midpoint), offset + midpoint);
    }
  };

  if (statements.length === 1) {
    output.failures.push({
      statementOffset: baseOffset,
      error: d1ErrorDetail(originalError),
    });
    return output;
  }
  const midpoint = Math.floor(statements.length / 2);
  await visit(statements.slice(0, midpoint), baseOffset);
  await visit(statements.slice(midpoint), baseOffset + midpoint);
  return output;
}

/**
 * Persist writes in bounded batches. FK isolation is opt-in and limited to
 * idempotent history persistence; finance/coupon writes retain all-or-nothing
 * transaction semantics.
 */
export async function runD1StatementBatches(
  db: D1DatabaseBinding,
  statements: D1Statement[],
  options: D1BatchOptions = {},
): Promise<D1BatchSummary> {
  if (options.continueOnIsolatedForeignKeyFailures && !options.isolateForeignKeyFailures) {
    throw new Error("D1_BATCH_INVALID_OPTIONS: continuation requires FK isolation.");
  }
  const batchSize = Number.isSafeInteger(options.batchSize)
    ? Math.max(1, Math.min(100, Number(options.batchSize)))
    : 40;
  const pauseMs = Number.isFinite(options.pauseMs)
    ? Math.max(0, Math.min(2_000, Number(options.pauseMs)))
    : 100;
  const operationName = String(options.operationName ?? "d1_write")
    .replace(/[^a-z0-9_-]/gi, "_")
    .slice(0, 40);
  const summary: D1BatchSummary = {
    statementCount: statements.length,
    persistedStatements: 0,
    failedStatements: [],
  };

  for (let offset = 0; offset < statements.length; offset += batchSize) {
    const chunk = statements.slice(offset, offset + batchSize);
    try {
      await executeCheckedBatch(db, chunk);
      summary.persistedStatements += chunk.length;
    } catch (error) {
      const typedError = error as BatchExecutionError;
      if (options.isolateForeignKeyFailures && isForeignKeyFailure(error)) {
        const isolated = await isolateForeignKeyBatch(db, chunk, offset, error);
        if (isolated.fatalError) {
          throw new Error(
            "D1_BATCH_FK_ISOLATION_FAILED: operation=" + operationName +
            "; batch_offset=" + offset +
            "; batch_size=" + chunk.length +
            "; recovered_statements=" + isolated.recoveredStatements +
            "; attempts=" + isolated.attempts +
            "; error=" + isolated.fatalError.slice(0, 250),
          );
        }
        summary.persistedStatements += isolated.recoveredStatements;
        summary.failedStatements.push(...isolated.failures);
        if (isolated.failures.length > 0 && !options.continueOnIsolatedForeignKeyFailures) {
          const first = isolated.failures[0]!;
          throw new Error(
            "D1_BATCH_FK_ISOLATED: operation=" + operationName +
            "; batch_offset=" + offset +
            "; batch_size=" + chunk.length +
            "; statement_index=" + (first.statementOffset - offset) +
            "; statement_offset=" + first.statementOffset +
            "; failed_statements=" + isolated.failures.length +
            "; recovered_statements=" + isolated.recoveredStatements +
            "; attempts=" + isolated.attempts +
            "; error=" + first.error.slice(0, 250),
          );
        }
      } else if (typedError.kind === "thrown") {
        throw new Error(
          "D1_BATCH_THROWN: batch_offset=" + offset +
          "; batch_size=" + chunk.length +
          "; error=" + d1ErrorDetail(error),
        );
      } else if (typedError.kind === "statement_failed") {
        const statementIndex = Number(typedError.statementIndex ?? 0);
        throw new Error(
          "D1_BATCH_FAILED: batch_offset=" + offset +
          "; statement_index=" + statementIndex +
          "; statement_offset=" + (offset + statementIndex) +
          "; error=" + d1ErrorDetail(error),
        );
      } else {
        throw new Error(
          "D1_BATCH_FAILED: batch_offset=" + offset +
          "; expected_results_or_statement_failure; error=" + d1ErrorDetail(error),
        );
      }
    }
    if (offset + chunk.length < statements.length && pauseMs > 0) {
      await pause(pauseMs);
    }
  }

  return summary;
}
