import { describe, expect, it } from "vitest";
import { buildPredictionQuotePresentation } from "./prediction-quote-presentation";

describe("prediction quote presentation", () => {
  it("shows a fresh exact-market quote and raw EV for GLOBAL while keeping the forecast research-only", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 70,
      odds: 1.75,
      verdict: "ODRZUCONY",
      dataCoverage: {
        decision_quote_status: "FRESH_CONFIRMED",
        decision_quote_market: "1X2",
        decision_quote_selection: "1",
        decision_quote_odds: 1.75,
        decision_quote_bookmaker: "Betano",
        decision_quote_source: "API-Football",
        decision_quote_captured_at: "2026-12-23T17:30:00.000Z",
      },
    });

    expect(view.freshConfirmed).toBe(true);
    expect(view.decisionOdds).toBe(1.75);
    expect(view.evPercent).toBeCloseTo(22.5, 8);
    expect(view.potentialReturn).toBe(8.75);
    expect(view.quoteLabel).toBe("Świeży kurs do analizy");
    expect(view.evLabel).toBe("EV orientacyjne · surowe P");
    expect(view.badgeLabel).toBe("ANALIZA · KURS POTWIERDZONY");
    expect(view.badgeVariant).toBe("outline");
    expect(view.quoteDetail).toContain("Betano");
    expect(view.researchNote).toContain("badawcza");
    expect(view.researchNote).toContain("G3, G4 i G6");
  });

  it("does not display historical odds or EV as current GLOBAL evidence when the exact quote is missing", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 80,
      odds: 2.2,
      dataCoverage: {
        decision_quote_status: "NO_FRESH_QUOTE",
        odds_status: "CONFIRMED",
        odds_bookmaker: "Bwin",
      },
    });

    expect(view.freshConfirmed).toBe(false);
    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.potentialReturn).toBeNull();
    expect(view.quoteLabel).toBe("Brak świeżego kursu");
    expect(view.badgeLabel).toBe("ANALIZA · BRAK KURSU");
    expect(view.warning).toContain("dokładnego rynku i selekcji");
  });

  it("does not treat a GLOBAL historical odds value as a fresh decision quote without explicit status", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: true,
      probability: 75,
      odds: 1.8,
      dataCoverage: { odds_status: "CONFIRMED", odds_bookmaker: "Bwin" },
    });

    expect(view.decisionOdds).toBeNull();
    expect(view.evPercent).toBeNull();
    expect(view.potentialReturn).toBeNull();
    expect(view.quoteLabel).toBe("Brak potwierdzenia świeżego kursu");
    expect(view.badgeLabel).toBe("ANALIZA · STATUS KURSU N/D");
  });

  it("keeps the existing European fresh-quote EV and payout display", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      odds: 1.5,
      verdict: "WYBRANY",
      dataCoverage: {
        decision_quote_status: "FRESH_CONFIRMED",
        decision_quote_odds: 1.5,
        decision_quote_bookmaker: "Bwin Belgium",
        decision_quote_source: "API-Football",
        decision_quote_captured_at: "2026-12-23T17:30:00.000Z",
      },
    });

    expect(view.decisionOdds).toBe(1.5);
    expect(view.evPercent).toBeCloseTo(20, 8);
    expect(view.potentialReturn).toBe(7.5);
    expect(view.quoteLabel).toBe("Świeży kurs do decyzji");
    expect(view.badgeLabel).toBe("ZATWIERDZONY");
    expect(view.badgeVariant).toBe("success");
  });

  it("retains historic-only metrics for legacy European predictions without a decision snapshot", () => {
    const view = buildPredictionQuotePresentation({
      globalAnalysis: false,
      probability: 80,
      odds: 1.5,
      verdict: "ODRZUCONY",
      dataCoverage: { odds_status: "CONFIRMED" },
    });

    expect(view.decisionOdds).toBe(1.5);
    expect(view.evPercent).toBeCloseTo(20, 8);
    expect(view.potentialReturn).toBe(7.5);
    expect(view.quoteLabel).toBe("Kurs zapisany (historyczny)");
    expect(view.evLabel).toBe("EV historyczne przy zapisanym kursie");
  });
});
