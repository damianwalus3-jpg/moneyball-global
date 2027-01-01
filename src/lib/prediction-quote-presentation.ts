import { calculateQuoteMetrics } from "./quote-metrics";
import { isFreshConfirmedProviderQuote } from "../../supabase/functions/_shared/provider-odds-validation";
import { isConfirmedPrematchProviderQuoteForKickoff } from "../../supabase/functions/_shared/coupon-quote-freshness";

type Coverage = Record<string, unknown>;

export interface PredictionQuotePresentationInput {
  globalAnalysis: boolean;
  probability: unknown;
  couponProbability?: unknown;
  odds: unknown;
  dataCoverage: unknown;
  market: unknown;
  selection: unknown;
  verdict?: unknown;
  kickoffAt?: unknown;
}

export interface PredictionQuotePresentation {
  decisionQuoteStatus: string;
  freshConfirmed: boolean;
  historicalConfirmed: boolean;
  decisionOdds: number | null;
  evPercent: number | null;
  potentialReturn: number | null;
  quoteLabel: string;
  evLabel: string;
  returnLabel: string;
  badgeLabel: string;
  badgeVariant: "outline" | "success" | "destructive";
  waitingForOdds: boolean;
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
  nowMs = Date.now(),
): PredictionQuotePresentation {
  const coverage = record(input.dataCoverage);
  const reportedQuoteStatus = String(coverage["decision_quote_status"] ?? "").trim().toUpperCase();
  const expectedMarket = String(input.market ?? "").trim().toUpperCase();
  const expectedSelection = String(input.selection ?? "").trim().toUpperCase();
  const quoteMarket = String(coverage["decision_quote_market"] ?? "").trim().toUpperCase();
  const quoteSelection = String(coverage["decision_quote_selection"] ?? "").trim().toUpperCase();
  const exactMarketSelection = Boolean(expectedMarket && expectedSelection &&
    expectedMarket === quoteMarket && expectedSelection === quoteSelection);
  const quoteForValidation = {
    odds: coverage["decision_quote_odds"],
    provider: coverage["decision_quote_source"],
    bookmaker: coverage["decision_quote_bookmaker"],
    phase: coverage["decision_quote_phase"],
    suspended: coverage["decision_quote_suspended"],
    mapped_market: quoteMarket,
    mapped_selection: quoteSelection,
    captured_at: coverage["decision_quote_captured_at"],
    provider_polled_at: coverage["decision_quote_provider_polled_at"],
    price_timestamp: coverage["decision_quote_price_timestamp"],
  };
  const hasDecisionQuoteId = String(coverage["decision_quote_id"] ?? "").trim().length > 0;
  const globalAnalysis = input.globalAnalysis;
  const lockedTimes=[coverage["decision_quote_captured_at"],coverage["decision_quote_provider_polled_at"],coverage["decision_quote_price_timestamp"]].map(value=>Date.parse(String(value??"")));
  const lockedGlobalSnapshot=globalAnalysis&&reportedQuoteStatus==="FRESH_CONFIRMED"&&hasDecisionQuoteId&&exactMarketSelection&&
    Number.isFinite(Number(coverage["decision_quote_odds"]))&&Number(coverage["decision_quote_odds"])>1&&
    String(coverage["decision_quote_bookmaker"]??"").trim().length>0&&
    String(coverage["decision_quote_source"]??"").trim().length>0&&
    !/(tipsaudit|fair.?market|strikerapi)/i.test(String(coverage["decision_quote_source"]??""))&&
    String(coverage["decision_quote_phase"]??"").toLowerCase()==="prematch"&&
    coverage["decision_quote_suspended"]===false&&
    lockedTimes.every(value=>Number.isFinite(value)&&value<=nowMs);
  const freshConfirmed = lockedGlobalSnapshot || (reportedQuoteStatus === "FRESH_CONFIRMED" &&
    hasDecisionQuoteId && exactMarketSelection && isFreshConfirmedProviderQuote(quoteForValidation, nowMs));
  const historicalRecordKind = coverage["decision_quote_record_kind"] === "BASELINE_CACHE" ||
    coverage["decision_quote_record_kind"] === "LIVE_OBSERVATION";
  const historicalConfirmed = !globalAnalysis && reportedQuoteStatus === "CONFIRMED_PREMATCH" &&
    historicalRecordKind && hasDecisionQuoteId && exactMarketSelection &&
    isConfirmedPrematchProviderQuoteForKickoff(
      quoteForValidation,
      String(input.kickoffAt ?? ""),
      nowMs,
    );
  const noFreshQuote = reportedQuoteStatus === "NO_FRESH_QUOTE" ||
    (reportedQuoteStatus === "FRESH_CONFIRMED" && !freshConfirmed) ||
    (reportedQuoteStatus === "CONFIRMED_PREMATCH" && !historicalConfirmed);
  const decisionQuoteStatus = freshConfirmed ? "FRESH_CONFIRMED"
    : historicalConfirmed ? "CONFIRMED_PREMATCH"
      : noFreshQuote ? "NO_FRESH_QUOTE" : reportedQuoteStatus;
  // Only a model candidate that already clears the calibrated probability
  // and verified-history gates waits for a price. Low-P or incomplete-history
  // rows remain rejected; a missing quote must not hide those other failures.
  const couponProbability = finiteNumber(input.couponProbability);
  const homeHistoryMatches = finiteNumber(coverage["home_history_matches"]) ?? 0;
  const awayHistoryMatches = finiteNumber(coverage["away_history_matches"]) ?? 0;
  const modelCoverage = finiteNumber(coverage["model_coverage"]) ?? 0;
  const waitingForOdds = !globalAnalysis && noFreshQuote &&
    couponProbability !== null && couponProbability > 65 && couponProbability <= 100 &&
    homeHistoryMatches >= 10 && awayHistoryMatches >= 10 && modelCoverage >= 55;
  const storedDecisionOdds = finiteNumber(coverage["decision_quote_odds"]);
  const historicalOdds = finiteNumber(input.odds);
  const decisionOdds = freshConfirmed || historicalConfirmed
    ? storedDecisionOdds
    : decisionQuoteStatus
      ? null
      : globalAnalysis
        ? null
        : historicalOdds;

  const metrics = freshConfirmed || historicalConfirmed || (!decisionQuoteStatus && !globalAnalysis)
    ? calculateQuoteMetrics(input.probability, decisionOdds, stake)
    : { ev_percent: null, potential_return: null };

  const quoteLabel = historicalConfirmed
    ? "Ostatni potwierdzony kurs przedmeczowy"
    : freshConfirmed
      ? globalAnalysis ? (lockedGlobalSnapshot ? "Zablokowany kurs ze skanu" : "Świeży kurs do analizy") : "Świeży kurs do decyzji"
      : noFreshQuote
        ? "Brak potwierdzonego kursu przedmeczowego"
        : globalAnalysis
          ? "Brak potwierdzenia świeżego kursu"
          : "Kurs zapisany (historyczny)";

  const evLabel = historicalConfirmed
    ? "EV przy ostatnim zapisanym kursie · surowe P"
    : freshConfirmed
      ? globalAnalysis ? "EV orientacyjne · surowe P" : "EV przy świeżym kursie · surowe P"
      : noFreshQuote
        ? "EV — brak potwierdzonego kursu"
        : globalAnalysis
          ? "EV — brak potwierdzenia kursu"
          : "EV historyczne przy zapisanym kursie";

  const returnLabel = historicalConfirmed
    ? "Zwrot brutto przy zapisanym kursie"
    : freshConfirmed
      ? "Zwrot brutto z 5 €"
      : noFreshQuote
        ? "Zwrot — brak potwierdzonego kursu"
        : globalAnalysis
          ? "Zwrot — brak potwierdzonego kursu"
          : "Zwrot brutto przy zapisanym kursie";

  const verdict = String(input.verdict ?? "").toUpperCase();
  const badgeLabel = globalAnalysis
    ? freshConfirmed
      ? (lockedGlobalSnapshot ? "ANALIZA · KURS ZAPISANY" : "ANALIZA · KURS POTWIERDZONY")
      : noFreshQuote
        ? "ANALIZA · BRAK KURSU"
        : "ANALIZA · STATUS KURSU N/D"
    : verdict === "WYBRANY"
      ? "ZATWIERDZONY"
      : waitingForOdds
        ? "OCZEKUJE NA KURS"
        : "ODRZUCONY";

  const bookmaker = String(coverage["decision_quote_bookmaker"] ?? "").trim();
  const provider = String(coverage["decision_quote_source"] ?? "").trim();
  const capturedAt = String(coverage["decision_quote_captured_at"] ?? "").trim();
  const quoteDetail = freshConfirmed || historicalConfirmed
    ? [
        bookmaker,
        provider,
        capturedAt,
        lockedGlobalSnapshot ? "snapshot bez odświeżania do rozpoczęcia meczu" : "",
        historicalConfirmed ? "ostatnia potwierdzona obserwacja przedmeczowa" : "",
      ].filter(Boolean).join(" · ")
    : null;

  const warning = historicalConfirmed
    ? "Do decyzji kuponowej używany jest ostatni potwierdzony kurs przedmeczowy zapisany dla dokładnego rynku i selekcji. To historyczna cena z podaną datą — bukmacher mógł ją później zmienić lub wycofać."
    : noFreshQuote
      ? waitingForOdds
        ? "Kandydat został zachowany. Brakuje potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji. Moneyball sprawdzi zapisane obserwacje kursów; nie będzie wymagał nowego odświeżenia, jeżeli istnieje wiarygodny kurs sprzed rozpoczęcia meczu. Jeśli takiej obserwacji nie ma, typ nie może wejść do kuponu."
        : "Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji. Nie zapisano wiarygodnej obserwacji, którą można wykorzystać do kuponu."
      : null;

  const researchNote = globalAnalysis
    ? "Prognoza GLOBAL pozostaje badawcza. Pokazany kurs dotyczy dokładnego rynku i selekcji, a EV jest liczone z surowego P modelu — nie jest to zatwierdzony typ ani EV po kalibracji. Zapisy kuponów GLOBAL pozostają zablokowane do zaliczenia bramek G3, G4 i G6."
    : null;

  return {
    decisionQuoteStatus,
    freshConfirmed,
    historicalConfirmed,
    decisionOdds,
    evPercent: metrics.ev_percent,
    potentialReturn: metrics.potential_return,
    quoteLabel,
    evLabel,
    returnLabel,
    badgeLabel,
    badgeVariant: globalAnalysis || waitingForOdds ? "outline" : verdict === "WYBRANY" ? "success" : "destructive",
    waitingForOdds,
    quoteDetail,
    warning,
    researchNote,
  };
}
