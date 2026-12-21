export type ApiFootballPaginationFailure =
  | "INVALID_REQUESTED_PAGE"
  | "MISSING_TOTAL"
  | "INVALID_TOTAL"
  | "PAGE_EXCEEDS_TOTAL"
  | "TOTAL_CHANGED";

export type ApiFootballPaginationValidation =
  | { ok: true; total: number }
  | { ok: false; reason: ApiFootballPaginationFailure };

/**
 * Validate the provider's page counter before treating an odds response as a
 * complete snapshot. A missing counter is never interpreted as a one-page feed.
 * The total must remain stable for the whole pagination run, including resumes.
 */
export function validateApiFootballPaginationPage(input: {
  requestedPage: unknown;
  reportedTotal: unknown;
  expectedTotal?: unknown;
}): ApiFootballPaginationValidation {
  const page = input.requestedPage;
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) {
    return { ok: false, reason: "INVALID_REQUESTED_PAGE" };
  }

  if (input.reportedTotal == null || input.reportedTotal === "") {
    return { ok: false, reason: "MISSING_TOTAL" };
  }
  const total = input.reportedTotal;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 1) {
    return { ok: false, reason: "INVALID_TOTAL" };
  }
  if (page > total) {
    return { ok: false, reason: "PAGE_EXCEEDS_TOTAL" };
  }

  if (input.expectedTotal !== undefined && input.expectedTotal !== null) {
    const expected = input.expectedTotal;
    if (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 1) {
      return { ok: false, reason: "INVALID_TOTAL" };
    }
    if (expected !== total) {
      return { ok: false, reason: "TOTAL_CHANGED" };
    }
  }

  return { ok: true, total };
}
