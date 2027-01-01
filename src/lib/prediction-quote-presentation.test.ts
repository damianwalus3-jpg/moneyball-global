import { describe, expect, it } from "vitest";
import { buildPredictionQuotePresentation } from "./prediction-quote-presentation";

const now = Date.parse("2026-12-23T17:40:00.000Z");

function freshCoverage(overrides: Record<string, unknown> = {}) {
  return {
    decision_quote_status: "FRESH_CONFIRMED",
    decision_quote_market: "1X2",
    decision_quote_selection: "1",
    decision_quote_odds: 1.75,
    decision_quote_id: "api-football|Betano|1X2|1|1.75|2026-12-23T17:30:00.000Z",
    decision_quote_bookmaker: "Betano",
    decision_quote_source: "API-Football",
    decision_quote_phase: "prematch",
    decision_quote_suspended: false,
    decision_quote_captured_at: "2026-12-23T17:30:00.000Z",
    decision_quote_provider_polled_at: "2026-12-23T17:30:00.000Z",
    decision_quote_price_timestamp: "2026-12-23T17:29:00.000Z",
    decision_quote_decided_at: "2026-12-23T17:30:01.000Z",
    ...overrides,
  };
}

describe("prediction quote presentation", () => {
  it("shows a fresh exact-market quote and raw EV for GLOBAL while keeping the forecast research-only", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 70,
      odds: 1.75,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      dataCoverage: freshCoverage(),
    }, 5, now);

    expect(view.freshConfirmed).toBe(true);
    expect(view.decisionOdds).toBe(1.75);
    expect(view.evPercent).toBeCloseTo(22.5, 8);
    expect(view.potentialReturn).toBe(8.75);
    expect(view.quoteLabel).toBe("Zablokowany kurs ze skanu");
    expect(view.evLabel).toBe("EV orientacyjne · surowe P");
    expect(view.badgeLabel).toBe("ANALIZA · KURS ZAPISANY");
    expect(view.badgeVariant).toBe("outline");
    expect(view.quoteDetail).toContain("Betano");
    expect(view.researchNote).toContain("badawcza");
    expect(view.researchNote).toContain("G3, G4 i G6");
  });

  it("keeps a GLOBAL locked snapshot visible after six hours without calling it a live bookmaker offer", () => {
    const view=buildPredictionQuotePresentation({
      globalAnalysis:true,probability:70,odds:1.75,market:"1X2",selection:"1",
      dataCoverage:freshCoverage({
        decision_quote_captured_at:"2026-12-23T09:00:00.000Z",
        decision_quote_provider_polled_at:"2026-12-23T09:00:00.000Z",
        decision_quote_price_timestamp:"2026-12-23T08:59:00.000Z",
        decision_quote_decided_at:"2026-12-23T09:00:01.000Z",
      }),
    },5,now);
    expect(view.freshConfirmed).toBe(true);
    expect(view.decisionOdds).toBe(1.75);
    expect(view.quoteLabel).toBe("Zablokowany kurs ze skanu");
    expect(view.badgeLabel).toBe("ANALIZA · KURS ZAPISANY");
    expect(view.quoteDetail).toContain("snapshot bez odświeżania");
  });

  it("does not display historical odds or EV as current GLOBAL evidence when the exact quote is missing", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 80,
      odds: 2.2,
      market: "1X2",
      selection: "1",
      dataCoverage: {
        decision_quote_status: "NO_FRESH_QUOTE",
        odds_status: "CONFIRMED",
        odds_bookmaker: "Bwin",
      },
    }, 5, now);

    expect(view.freshConfirmed).toBe(false);
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.potentialReturn).toBeNull();
    expect(view.quoteLabel).toBe("Brak potwierdzonego kursu przedmeczowego");
    expect(view.badgeLabel).toBe("ANALIZA · BRAK KURSU");
    expect(view.warning).toContain("dokładnego rynku i selekcji");
  });

  it("does not treat a GLOBAL historical odds value as a fresh decision quote without explicit status", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 75,
      odds: 1.8,
      market: "1X2",
      selection: "1",
      dataCoverage: { odds_status: "CONFIRMED", odds_bookmaker: "Bwin" },
    }, 5, now);

    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.potentialReturn).toBeNull();
    expect(view.quoteLabel).toBe("Brak potwierdzenia świeżego kursu");
    expect(view.badgeLabel).toBe("ANALIZA · STATUS KURSU N/D");
  });

  it("rejects a fresh marker without an immutable decision quote ID", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 70,
      odds: 1.75,
      market: "1X2",
      selection: "1",
      dataCoverage: freshCoverage({ decision_quote_id: "" }),
    }, 5, now);

    expect(view.freshConfirmed).toBe(false);
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.badgeLabel).toBe("ANALIZA · BRAK KURSU");
  });

  it("rejects a fresh marker when the saved quote market or selection differs from the displayed prediction", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 70,
      odds: 1.75,
      market: "1X2",
      selection: "X",
      dataCoverage: freshCoverage(),
    }, 5, now);

    expect(view.freshConfirmed).toBe(false);
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.badgeLabel).toBe("ANALIZA · BRAK KURSU");
  });

  it("reuses an old GLOBAL snapshot as a locked coupon price without calling it fresh", () => {
    const stale = freshCoverage({
      decision_quote_captured_at: "2026-12-23T08:00:00.000Z",
      decision_quote_provider_polled_at: "2026-12-23T08:00:00.000Z",
      decision_quote_price_timestamp: "2026-12-23T08:00:00.000Z",
      decision_quote_decided_at: "2026-12-23T08:00:01.000Z",
    });
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 70,
      odds: 1.75,
      market: "1X2",
      selection: "1",
      dataCoverage: stale,
    }, 5, now);

    expect(view.freshConfirmed).toBe(true);
    expect(view.decisionOdds).toBe(1.75);
    expect(view.evPercent).toBeCloseTo(22.5,8);
    expect(view.quoteLabel).toBe("Zablokowany kurs ze skanu");
    expect(view.quoteDetail).toContain("snapshot bez odświeżania");
  });

  it("keeps the existing European fresh-quote EV and payout display", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      odds: 1.5,
      market: "1X2",
      selection: "1",
      verdict: "WYBRANY",
      dataCoverage: freshCoverage({
        decision_quote_odds: 1.5,
        decision_quote_bookmaker: "Bwin Belgium",
      }),
    }, 5, now);

    expect(view.decisionOdds).toBe(1.5);
    expect(view.evPercent).toBeCloseTo(20, 8);
    expect(view.potentialReturn).toBe(7.5);
    expect(view.quoteLabel).toBe("Świeży kurs do decyzji");
    expect(view.badgeLabel).toBe("ZATWIERDZONY");
    expect(view.badgeVariant).toBe("success");
  });

  it("uses the last confirmed pre-match observation for EUROPA instead of waiting for a fresh poll", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      couponProbability: 75,
      odds: 1.75,
      market: "1X2",
      selection: "1",
      verdict: "WYBRANY",
      kickoffAt: "2026-12-24T12:00:00.000Z",
      dataCoverage: {
        decision_quote_status: "CONFIRMED_PREMATCH",
        decision_quote_record_kind: "LIVE_OBSERVATION",
        decision_quote_market: "1X2",
        decision_quote_selection: "1",
        decision_quote_id: "history-observation-1",
        decision_quote_source_quote_id: "provider-source-1",
        decision_quote_odds: 1.75,
        decision_quote_bookmaker: "Bwin Belgium",
        decision_quote_source: "API-Football",
        decision_quote_phase: "prematch",
        decision_quote_suspended: false,
        decision_quote_captured_at: "2026-12-23T09:00:00.000Z",
        decision_quote_provider_polled_at: "2026-12-23T08:58:00.000Z",
        decision_quote_price_timestamp: "2026-12-23T08:59:00.000Z",
        decision_quote_decided_at: "2026-12-23T09:01:00.000Z",
      },
    }, 5, now);

    expect(view.freshConfirmed).toBe(false);
    expect(view.historicalConfirmed).toBe(true);
    expect(view.waitingForOdds).toBe(false);
    expect(view.decisionQuoteStatus).toBe("CONFIRMED_PREMATCH");
    expect(view.decisionOdds).toBe(1.75);
    expect(view.evPercent).toBeCloseTo(40, 8);
    expect(view.potentialReturn).toBe(8.75);
    expect(view.quoteLabel).toBe("Ostatni potwierdzony kurs przedmeczowy");
    expect(view.badgeLabel).toBe("ZATWIERDZONY");
    expect(view.quoteDetail).toContain("ostatnia potwierdzona obserwacja przedmeczowa");
    expect(view.warning).toContain("bukmacher mógł ją później zmienić");
  });

  it("does not accept an invalid or post-kickoff historical observation as EUROPA evidence", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      couponProbability: 75,
      odds: 1.75,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      kickoffAt: "2026-12-23T12:00:00.000Z",
      dataCoverage: {
        decision_quote_status: "CONFIRMED_PREMATCH",
        decision_quote_record_kind: "LIVE_OBSERVATION",
        decision_quote_market: "1X2",
        decision_quote_selection: "1",
        decision_quote_id: "history-observation-1",
        decision_quote_odds: 1.75,
        decision_quote_bookmaker: "Bwin Belgium",
        decision_quote_source: "API-Football",
        decision_quote_phase: "prematch",
        decision_quote_suspended: false,
        decision_quote_captured_at: "2026-12-23T09:00:00.000Z",
        decision_quote_provider_polled_at: "2026-12-23T08:58:00.000Z",
        decision_quote_price_timestamp: "2026-12-23T08:59:00.000Z",
        decision_quote_decided_at: "2026-12-23T09:01:00.000Z",
      },
    }, 5, now);

    expect(view.historicalConfirmed).toBe(false);
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.waitingForOdds).toBe(false);
    expect(view.badgeLabel).toBe("ODRZUCONY");
  });

  it("keeps a qualified European candidate visible while waiting for an exact fresh quote", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 78,
      couponProbability: 70,
      odds: 1.85,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      dataCoverage: {
        decision_quote_status: "NO_FRESH_QUOTE",
        home_history_matches: 10,
        away_history_matches: 12,
        model_coverage: 75,
      },
    }, 5, now);

    expect(view.waitingForOdds).toBe(true);
    expect(view.badgeLabel).toBe("OCZEKUJE NA KURS");
    expect(view.badgeVariant).toBe("outline");
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.potentialReturn).toBeNull();
    expect(view.warning).toContain("Kandydat został zachowany");
    expect(view.warning).toContain("nie może wejść do kuponu");
  });

  it("does not label low-probability or history-blocked picks as waiting candidates", () => {
    const lowProbability = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 72,
      couponProbability: 64.9,
      odds: 1.85,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      dataCoverage: {
        decision_quote_status: "NO_FRESH_QUOTE",
        home_history_matches: 10,
        away_history_matches: 10,
        model_coverage: 75,
      },
    }, 5, now);
    const incompleteHistory = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 78,
      couponProbability: 70,
      odds: 1.85,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      dataCoverage: {
        decision_quote_status: "NO_FRESH_QUOTE",
        home_history_matches: 7,
        away_history_matches: 10,
        model_coverage: 75,
      },
    }, 5, now);

    expect(lowProbability.waitingForOdds).toBe(false);
    expect(lowProbability.badgeLabel).toBe("ODRZUCONY");
    expect(incompleteHistory.waitingForOdds).toBe(false);
    expect(incompleteHistory.badgeLabel).toBe("ODRZUCONY");
  });

  it("retains historic-only metrics for legacy European predictions without a decision snapshot", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      odds: 1.5,
      market: "1X2",
      selection: "1",
      verdict: "ODRZUCONY",
      dataCoverage: { odds_status: "CONFIRMED" },
    }, 5, now);

    expect(view.decisionOdds).toBe(1.5);
    expect(view.evPercent).toBeCloseTo(20, 8);
    expect(view.potentialReturn).toBe(7.5);
    expect(view.quoteLabel).toBe("Kurs zapisany (historyczny)");
    expect(view.evLabel).toBe("EV historyczne przy zapisanym kursie");
  });
});
