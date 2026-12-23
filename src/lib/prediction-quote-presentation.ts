import { calculateQuoteMetrics } from "./quote-metrics";

type Coverage = Record<string, unknown>;

export interface PredictionQuotePresentationInput {
  globalAnalysis: boolean;
  probability: unknown;
  odds: unknown;
  dataCoverage: unknown;
  verdict?: unknown;
}

export interface PredictionQuotePresentation {
  decisionQuoteStatus: string;
  freshConfirmed: boolean;
  decisionOdds: number | null;
  evPercent: number | null;
  potentialReturn: number | null;
  quoteLabel: string;
  evLabel: string;
  returnLabel: string;
  badgeLabel: string;
  badgeVariant: "outline" | "success" | "destructive";
  quoteDetail: string | null;
  warning: string | null;
  researchNote: string | null;
}

function record(value: unknown): Coverage {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Coverage;
  }
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Coverage
      : {};
  } catch {
    return {};
  }
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Build a truthful quote/EV view for both scopes.
 *
 * GLOBAL forecasts are still research-only, but an attached exact fresh
 * market/selection quote must be visible. Its EV is explicitly raw-model EV,
 * not a calibrated coupon approval. A historical price must never be shown as
 * a current decision quote when GLOBAL has no fresh decision snapshot.
 */
export function buildPredictionQuotePresentation(
  input: PredictionQuotePresentationInput,
  stake = 5,
): PredictionQuotePresentation {
  const coverage = record(input.dataCoverage);
  const decisionQuoteStatus = String(coverage["decision_quote_status"] ?? "").trim().toUpperCase();
  const freshConfirmed = decisionQuoteStatus === "FRESH_CONFIRMED";
  const noFreshQuote = decisionQuoteStatus === "NO_FRESH_QUOTE";
  const globalAnalysis = input.globalAnalysis;

  const storedDecisionOdds = finiteNumber(coverage["decision_quote_odds"]);
  const historicalOdds = finiteNumber(input.odds);
  const decisionOdds = freshConfirmed
    ? storedDecisionOdds
    : decisionQuoteStatus
      ? null
      : globalAnalysis
        ? null
        : historicalOdds;

  const metrics = freshConfirmed || (!decisionQuoteStatus && !globalAnalysis)
    ? calculateQuoteMetrics(input.probability, decisionOdds, stake)
    : { ev_percent: null, potential_return: null };

  const quoteLabel = freshConfirmed
    ? globalAnalysis ? "Świeży kurs do analizy" : "Świeży kurs do decyzji"
    : noFreshQuote
      ? "Brak świeżego kursu"
      : globalAnalysis
        ? "Brak potwierdzenia świeżego kursu"
        : "Kurs zapisany (historyczny)";

  const evLabel = freshConfirmed
    ? globalAnalysis ? "EV orientacyjne · surowe P" : "EV przy świeżym kursie · surowe P"
    : noFreshQuote
      ? "EV — brak świeżego kursu"
      : globalAnalysis
        ? "EV — brak potwierdzenia kursu"
        : "EV historyczne przy zapisanym kursie";

  const returnLabel = freshConfirmed
    ? "Zwrot brutto z 5 €"
    : noFreshQuote
      ? "Zwrot — brak świeżego kursu"
      : globalAnalysis
        ? "Zwrot — brak potwierdzonego kursu"
        : "Zwrot brutto przy zapisanym kursie";

  const verdict = String(input.verdict ?? "").toUpperCase();
  const badgeLabel = globalAnalysis
    ? freshConfirmed
      ? "ANALIZA · KURS POTWIERDZONY"
      : noFreshQuote
        ? "ANALIZA · BRAK KURSU"
        : "ANALIZA · STATUS KURSU N/D"
    : verdict === "WYBRANY"
      ? "ZATWIERDZONY"
      : "ODRZUCONY";

  const bookmaker = String(coverage["decision_quote_bookmaker"] ?? "").trim();
  const provider = String(coverage["decision_quote_source"] ?? "").trim();
  const capturedAt = String(coverage["decision_quote_captured_at"] ?? "").trim();
  const quoteDetail = freshConfirmed
    ? [bookmaker, provider, capturedAt].filter(Boolean).join(" · ")
    : null;

  const warning = noFreshQuote
    ? "Brak aktualnego potwierdzonego kursu dla dokładnego rynku i selekcji. Zachowany pierwszy kurs jest wyłącznie dowodem historycznym i nie może zatwierdzić nowego typu."
    : null;

  const researchNote = globalAnalysis
    ? "Prognoza GLOBAL pozostaje badawcza. Pokazany kurs dotyczy dokładnego rynku i selekcji, a EV jest liczone z surowego P modelu — nie jest to zatwierdzony typ ani EV po kalibracji. Zapisy kuponów GLOBAL pozostają zablokowane do zaliczenia bramek G3, G4 i G6."
    : null;

  return {
    decisionQuoteStatus,
    freshConfirmed,
    decisionOdds,
    evPercent: metrics.ev_percent,
    potentialReturn: metrics.potential_return,
    quoteLabel,
    evLabel,
    returnLabel,
    badgeLabel,
    badgeVariant: globalAnalysis ? "outline" : verdict === "WYBRANY" ? "success" : "destructive",
    quoteDetail,
    warning,
    researchNote,
  };
}
