import { describe, expect, it } from "vitest";
import {
  asFrozenPredictionQuote,
  buildDecisionQuoteSnapshotCoverage,
  findFrozenPredictionQuote,
  findReusableUnpricedPrediction,
  isPendingRejectedPrediction,
  isFrozenPredictionQuoteFresh,
  shouldDeferUnpricedPredictionUntilOddsComplete,
  type ExistingPredictionQuote,
} from "./d1-odds-lock";

const make = (overrides: Partial<ExistingPredictionQuote> = {}): ExistingPredictionQuote => ({
  id: "p1",
  match_id: "m1",
  model_version: "MONEYBALL D1 POISSON 1.0",
  market: "1X2",
  selection: "1",
  odds: 1.85,
  created_at: "2026-12-16T08:00:00.000Z",
  verdict: "WYBRANY",
  data_coverage: {
    odds_source: "API-Football",
    odds_bookmaker: "Bwin",
    odds_status: "CONFIRMED",
    odds_phase: "prematch",
    odds_suspended: false,
    odds_captured_at: "2026-12-16T08:00:00.000Z",
    odds_provider_polled_at: "2026-12-16T08:00:00.000Z",
    odds_price_timestamp: "2026-12-16T07:55:00.000Z",
    odds_locked: true,
    odds_locked_at: "2026-12-16T08:00:01.000Z",
  },
  ...overrides,
});

describe("current decision quote snapshots", () => {
  const quote = {
    id: "quote-current",
    odds: 1.72,
    provider: "API-Football",
    bookmaker: "Unibet Belgium",
    phase: "prematch",
    suspended: false,
    mapped_market: "1X2",
    mapped_selection: "1",
    captured_at: "2026-12-22T08:59:00.000Z",
    provider_polled_at: "2026-12-22T08:59:00.000Z",
    price_timestamp: "2026-12-22T08:58:00.000Z",
  };

  it("stores the current scan quote separately from the immutable first-price lock", () => {
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      quote,
      [quote],
      "2026-12-22T09:00:00.000Z",
      "1X2",
      "1",
    );
    expect(snapshot).toMatchObject({
      decision_quote_status: "FRESH_CONFIRMED",
      decision_quote_id: "quote-current",
      decision_quote_odds: 1.72,
      decision_quote_bookmaker: "Unibet Belgium",
      decision_quote_market: "1X2",
      decision_quote_selection: "1",
      decision_quote_decided_at: "2026-12-22T09:00:00.000Z",
      decision_quote_options_complete: true,
    });
  });

  it("clears stale decision quote data when the current scan has no matching quote", () => {
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      null,
      [],
      "2026-12-22T09:00:00.000Z",
      "1X2",
      "1",
    );
    expect(snapshot).toMatchObject({
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_id: null,
      decision_quote_odds: null,
      decision_quote_options: [],
    });
  });

  it("marks quote alternatives incomplete when more than thirty were captured", () => {
    const options = Array.from({ length: 31 }, (_, index) => ({
      ...quote,
      id: "quote-" + index,
      odds: 1.5 + index / 100,
    }));
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      quote,
      options,
      "2026-12-22T09:00:00.000Z",
      "1X2",
      "1",
    );
    expect(snapshot["decision_quote_options_complete"]).toBe(false);
    expect((snapshot["decision_quote_options"] as unknown[]).length).toBe(30);
  });
});

describe("current decision quote snapshots", () => {
  const quote = {
    id: "quote-current",
    odds: 1.72,
    provider: "API-Football",
    bookmaker: "Unibet Belgium",
    phase: "prematch",
    suspended: false,
    mapped_market: "1X2",
    mapped_selection: "1",
    captured_at: "2026-12-22T08:59:00.000Z",
    provider_polled_at: "2026-12-22T08:59:00.000Z",
    price_timestamp: "2026-12-22T08:58:00.000Z",
  };

  it("stores a new same-scan quote separately from the immutable first-price lock", () => {
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      quote, [quote], "2026-12-22T09:00:00.000Z", "1X2", "1",
    );
    expect(snapshot).toMatchObject({
      decision_quote_status: "FRESH_CONFIRMED",
      decision_quote_id: "quote-current",
      decision_quote_odds: 1.72,
      decision_quote_bookmaker: "Unibet Belgium",
      decision_quote_market: "1X2",
      decision_quote_selection: "1",
      decision_quote_decided_at: "2026-12-22T09:00:00.000Z",
      decision_quote_options_complete: true,
    });
  });

  it("clears an older decision snapshot when the current scan has no matching quote", () => {
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      null, [], "2026-12-22T09:00:00.000Z", "1X2", "1",
    );
    expect(snapshot).toMatchObject({
      decision_quote_status: "NO_FRESH_QUOTE",
      decision_quote_id: null,
      decision_quote_odds: null,
      decision_quote_options: [],
    });
  });

  it("marks the alternatives incomplete when more than thirty were captured", () => {
    const options = Array.from({ length: 31 }, (_, index) => ({
      ...quote,
      id: "quote-" + index,
      odds: 1.5 + index / 100,
    }));
    const snapshot = buildDecisionQuoteSnapshotCoverage(
      quote, options, "2026-12-22T09:00:00.000Z", "1X2", "1",
    );
    expect(snapshot["decision_quote_options_complete"]).toBe(false);
    expect((snapshot["decision_quote_options"] as unknown[]).length).toBe(30);
  });
});

describe("D1 first-confirmed-price locking", () => {
  it("recognizes an already locked pre-match quote from any bookmaker", () => {
    expect(asFrozenPredictionQuote(make())?.odds).toBe(1.85);
  });

  it("rejects fair odds, missing bookmaker identity, suspended and in-play prices", () => {
    expect(asFrozenPredictionQuote(make({ data_coverage: { ...make().data_coverage as object, odds_source: "TipsAudit" } }))).toBeNull();
    expect(asFrozenPredictionQuote(make({ data_coverage: { ...make().data_coverage as object, odds_bookmaker: "Pinnacle" } }))?.odds).toBe(1.85);
    expect(asFrozenPredictionQuote(make({ data_coverage: { ...make().data_coverage as object, odds_bookmaker: "" } }))).toBeNull();
    expect(asFrozenPredictionQuote(make({ data_coverage: { ...make().data_coverage as object, odds_suspended: true } }))).toBeNull();
    expect(asFrozenPredictionQuote(make({ data_coverage: { ...make().data_coverage as object, odds_phase: "live" } }))).toBeNull();
  });

  it("freezes the earliest confirmed quote, even when later scans contain a different price", () => {
    const first = make({ id: "first", odds: 1.85, created_at: "2026-12-16T08:00:00.000Z" });
    const later = make({
      id: "later",
      odds: 2.05,
      created_at: "2026-12-16T12:00:00.000Z",
      data_coverage: {
        ...make().data_coverage as object,
        odds_captured_at: "2026-12-16T12:00:00.000Z",
        odds_locked_at: "2026-12-16T12:00:01.000Z",
      },
    });
    expect(findFrozenPredictionQuote([later, first], "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0")?.id).toBe("first");
    expect(findFrozenPredictionQuote([later, first], "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0")?.odds).toBe(1.85);
  });

  it("rejects locked provider snapshots missing original provider timestamps", () => {
    const coverage = make().data_coverage as Record<string, unknown>;
    expect(asFrozenPredictionQuote(make({
      data_coverage: { ...coverage, odds_price_timestamp: undefined },
    }))).toBeNull();
    expect(asFrozenPredictionQuote(make({
      data_coverage: { ...coverage, odds_provider_polled_at: "2026-12-17T09:00:00.000Z" },
    }), Date.parse("2026-12-16T08:00:01.000Z"))).toBeNull();
  });

  it("keeps a frozen quote for audit but rejects it for a live decision after six hours", () => {
    const now = Date.parse("2026-12-16T08:05:00.000Z");
    const fresh = make();
    expect(isFrozenPredictionQuoteFresh(fresh, now)).toBe(true);

    const coverage = make().data_coverage as Record<string, unknown>;
    const stale = make({
      data_coverage: {
        ...coverage,
        odds_captured_at: "2026-12-16T00:00:00.000Z",
        odds_provider_polled_at: "2026-12-16T00:00:00.000Z",
        odds_price_timestamp: "2026-12-16T00:00:00.000Z",
        odds_locked_at: "2026-12-16T00:00:01.000Z",
      },
    });
    expect(asFrozenPredictionQuote(stale, now)?.odds).toBe(1.85);
    expect(isFrozenPredictionQuoteFresh(stale, now)).toBe(false);
  });

  it("allows a freshly polled OddsPapi price even when its last-change timestamp is old", () => {
    const now = Date.parse("2026-12-16T08:05:00.000Z");
    const coverage = make().data_coverage as Record<string, unknown>;
    const quote = make({
      data_coverage: {
        ...coverage,
        odds_source: "OddsPapi",
        odds_captured_at: "2026-12-16T08:00:00.000Z",
        odds_provider_polled_at: "2026-12-16T08:00:00.000Z",
        odds_price_timestamp: "2026-12-15T08:00:00.000Z",
        odds_locked_at: "2026-12-16T08:00:01.000Z",
      },
    });
    expect(isFrozenPredictionQuoteFresh(quote, now)).toBe(true);
  });

  it("checks manual frozen prices using the source URL and capture-time policy", () => {
    const now = Date.parse("2026-12-16T08:05:00.000Z");
    const manual = make({
      data_coverage: {
        odds_source: "manual",
        odds_bookmaker: "Bwin",
        odds_status: "CONFIRMED",
        odds_phase: "prematch",
        odds_suspended: false,
        odds_source_url: "https://sports.example/markets",
        odds_captured_at: "2026-12-16T08:00:00.000Z",
        odds_locked: true,
        odds_locked_at: "2026-12-16T08:00:01.000Z",
      },
    });
    expect(isFrozenPredictionQuoteFresh(manual, now)).toBe(true);
    const staleManual = {
      ...manual,
      data_coverage: {
        ...(manual.data_coverage as Record<string, unknown>),
        odds_captured_at: "2026-12-16T00:00:00.000Z",
        odds_locked_at: "2026-12-16T00:00:01.000Z",
      },
    };
    expect(isFrozenPredictionQuoteFresh(staleManual, now)).toBe(false);
  });

  it("does not confuse other selections or matches with the frozen price", () => {
    expect(findFrozenPredictionQuote([make()], "m2", "1X2", "1", "MONEYBALL D1 POISSON 1.0")).toBeNull();
    expect(findFrozenPredictionQuote([make()], "m1", "1X2", "X", "MONEYBALL D1 POISSON 1.0")).toBeNull();
  });

  it("never lets a different model version freeze the current model's odds", () => {
    const oldVersion = make({ model_version: "MONEYBALL D1 POISSON 0.9" });
    expect(findFrozenPredictionQuote(
      [oldVersion],
      "m1",
      "1X2",
      "1",
      "MONEYBALL D1 POISSON 1.0",
    )).toBeNull();
  });

  it("re-evaluates pending rejected rows but keeps approved, verified and settled rows immutable", () => {
    const rejected = make({
      verdict: "ODRZUCONY",
      settlement_status: "pending",
      verified: false,
    });
    expect(isPendingRejectedPrediction(rejected)).toBe(true);
    expect(isPendingRejectedPrediction({ ...rejected, verdict: null })).toBe(true);
    expect(isPendingRejectedPrediction({ ...rejected, verdict: "" })).toBe(true);
    expect(isPendingRejectedPrediction({ ...rejected, verdict: "   " })).toBe(true);
    expect(isPendingRejectedPrediction({ ...rejected, verdict: "WYBRANY" })).toBe(false);
    expect(isPendingRejectedPrediction({ ...rejected, verified: true })).toBe(false);
    expect(isPendingRejectedPrediction({ ...rejected, settlement_status: "won" })).toBe(false);
  });

  it("reuses a frozen price only for the same model version", () => {
    const currentVersion = make({ model_version: "MONEYBALL D1 POISSON 1.0" });
    const oldVersion = make({ id: "old", model_version: "MONEYBALL D1 POISSON 0.9", odds: 1.7 });
    expect(findFrozenPredictionQuote(
      [oldVersion, currentVersion],
      "m1",
      "1X2",
      "1",
      "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("p1");
  });

  it("reuses pending rejected forecasts without a frozen quote, regardless of the previous rejection gate", () => {
    const missingQuote = make({
      odds: null,
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
      settlement_status: "pending",
      verified: 0,
    });
    const insufficientHistory = make({
      id: "history-reject",
      odds: null,
      verdict: "ODRZUCONY",
      rejection_reason: "Za mało zweryfikowanej historii.",
      settlement_status: "pending",
      verified: 0,
      data_coverage: { model_method: "POISSON", odds_status: "MISSING" },
    });
    const lowProbability = make({
      id: "probability-reject",
      odds: null,
      verdict: "ODRZUCONY",
      rejection_reason: "Prawdopodobieństwo modelu nie przekracza 65%.",
      settlement_status: "pending",
      verified: 0,
      data_coverage: { model_method: "POISSON", odds_status: "MISSING" },
    });
    const legacyNullVerdict = make({
      id: "legacy-null-verdict",
      odds: null,
      verdict: null,
      rejection_reason: "Starszy rekord bez kompletnego verdict.",
      settlement_status: "pending",
      verified: 0,
      data_coverage: { model_method: "POISSON", odds_status: "MISSING" },
    });
    const legacyBlankVerdict = make({
      id: "legacy-blank-verdict",
      odds: null,
      verdict: "   ",
      rejection_reason: "Starszy rekord z pustym verdict.",
      settlement_status: "pending",
      verified: 0,
      data_coverage: { model_method: "POISSON", odds_status: "MISSING" },
    });
    expect(findReusableUnpricedPrediction(
      [missingQuote],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("p1");
    expect(findReusableUnpricedPrediction(
      [insufficientHistory],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("history-reject");
    expect(findReusableUnpricedPrediction(
      [lowProbability],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("probability-reject");
    expect(findReusableUnpricedPrediction(
      [legacyNullVerdict],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("legacy-null-verdict");
    expect(findReusableUnpricedPrediction(
      [legacyBlankVerdict],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("legacy-blank-verdict");
    expect(findReusableUnpricedPrediction(
      [{ ...missingQuote, verified: 1 }],
      "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )).toBeNull();
  });

  it("reuses a pending no-quote rejection when a later scan finds a valid price", () => {
    const row = make({
      odds: null,
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
      settlement_status: "pending",
      verified: false,
      data_coverage: { odds_status: "MISSING" },
    });
    expect(findReusableUnpricedPrediction(
      [row], "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("p1");
  });

  it("reuses a rejected row whose saved price evidence is invalid, but not a confirmed snapshot", () => {
    const invalidQuote = make({
      odds: 1.9,
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
      settlement_status: "pending",
      verified: false,
      data_coverage: { odds_source: "API-Football", odds_bookmaker: "", odds_status: "MISSING" },
    });
    expect(findReusableUnpricedPrediction(
      [invalidQuote], "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )?.id).toBe("p1");
  });

  it("does not reuse priced, settled, verified, differently rejected or other-version forecasts", () => {
    const base = {
      odds: null,
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
      settlement_status: "pending",
      verified: false,
    };
    const candidates = [
      make({ ...base, id: "priced", odds: 1.8 }),
      make({ ...base, id: "settled", settlement_status: "won" }),
      make({ ...base, id: "verified", verified: true }),
      make({ ...base, id: "accepted", verdict: "WYBRANY" }),
      make({ ...base, id: "other-version", model_version: "MONEYBALL D1 POISSON 0.9" }),
    ];
    expect(findReusableUnpricedPrediction(
      candidates, "m1", "1X2", "1", "MONEYBALL D1 POISSON 1.0",
    )).toBeNull();
  });
});


describe("partial odds scan prediction deferral", () => {
  it("does not persist a missing-quote rejection before all odds pages are fetched", () => {
    expect(shouldDeferUnpricedPredictionUntilOddsComplete(false, false)).toBe(true);
    expect(shouldDeferUnpricedPredictionUntilOddsComplete(false, true)).toBe(false);
    expect(shouldDeferUnpricedPredictionUntilOddsComplete(true, false)).toBe(false);
    expect(shouldDeferUnpricedPredictionUntilOddsComplete(true, true)).toBe(false);
  });
});
