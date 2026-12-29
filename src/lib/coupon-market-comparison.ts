import {
  isFreshConfirmedProviderQuote,
  type ProviderOddsQuote,
} from "../../supabase/functions/_shared/provider-odds-validation";
import { isFreshCouponQuoteForKickoff } from "../../supabase/functions/_shared/coupon-quote-freshness";

export interface CouponMarketComparisonPrediction {
  id?: string;
  match_id: string;
  market: string;
  selection: string;
  kickoff_at?: string | null;
  /** Optional chronological cutoff; excludes quotes captured after the forecast decision. */
  as_of?: string | null;
  data_coverage?: Record<string, unknown> | string | null;
}

export interface NoVigMarketBenchmark {
  match_id: string;
  market: string;
  selection: string;
  fair_probability_percent: number;
  bookmaker_snapshots: number;
  bookmaker_names: string[];
  snapshot_time_spread_ms?: number;
  de_margin_method: "SHIN" | "PROPORTIONAL";
}

interface QuoteOption extends ProviderOddsQuote {
  id: string;
}

interface OutcomeMarket {
  family: string;
  expected: string[];
  market: string;
  selection: string;
}

function readCoverage(value: CouponMarketComparisonPrediction["data_coverage"]): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function marketOutcome(marketValue: unknown, selectionValue: unknown): OutcomeMarket | null {
  const market = String(marketValue ?? "").trim().toUpperCase();
  const selection = String(selectionValue ?? "").trim().toUpperCase();
  if (market === "1X2" && ["1", "X", "2"].includes(selection)) {
    return { family: "1X2", expected: ["1", "X", "2"], market, selection };
  }
  if (market === "GOALS" && ["BTTS_YES", "BTTS_NO"].includes(selection)) {
    return { family: "BTTS", expected: ["BTTS_YES", "BTTS_NO"], market, selection };
  }
  if (market === "GOALS") {
    const over = /^OVER_(\d+(?:\.\d+)?)$/.exec(selection);
    const under = /^UNDER_(\d+(?:\.\d+)?)$/.exec(selection);
    const line = over?.[1] ?? under?.[1];
    if (!line) return null;
    return {
      family: "TOTAL_" + line,
      expected: ["OVER_" + line, "UNDER_" + line],
      market,
      selection,
    };
  }
  // Double chance selections are overlapping events and cannot be de-margined
  // as a mutually exclusive outcome set.
  return null;
}

function quoteOptionsForPrediction(
  prediction: CouponMarketComparisonPrediction,
  nowMs: number,
): QuoteOption[] {
  const coverage = readCoverage(prediction.data_coverage);
  if (!coverage) return [];
  const market = String(prediction.market ?? "").trim().toUpperCase();
  const selection = String(prediction.selection ?? "").trim().toUpperCase();
  if (!market || !selection) return [];

  const options: unknown[] = Array.isArray(coverage["decision_quote_options"])
    ? [...coverage["decision_quote_options"] as unknown[]]
    : [];
  const primaryId = String(coverage["decision_quote_id"] ?? "").trim();
  if (primaryId) {
    options.push({
      id: primaryId,
      odds: coverage["decision_quote_odds"],
      provider: coverage["decision_quote_source"],
      bookmaker: coverage["decision_quote_bookmaker"],
      phase: coverage["decision_quote_phase"],
      suspended: coverage["decision_quote_suspended"],
      mapped_market: coverage["decision_quote_market"],
      mapped_selection: coverage["decision_quote_selection"],
      captured_at: coverage["decision_quote_captured_at"],
      provider_polled_at: coverage["decision_quote_provider_polled_at"],
      price_timestamp: coverage["decision_quote_price_timestamp"],
    });
  }

  return options.flatMap(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const row = value as Record<string, unknown>;
    const mappedMarket = String(row["mapped_market"] ?? "").trim().toUpperCase();
    const mappedSelection = String(row["mapped_selection"] ?? "").trim().toUpperCase();
    if (mappedMarket !== market || mappedSelection !== selection) return [];
    const quote: QuoteOption = {
      id: String(row["id"] ?? ""),
      odds: row["odds"],
      provider: row["provider"],
      bookmaker: row["bookmaker"],
      phase: row["phase"],
      suspended: row["suspended"] === true || Number(row["suspended"]) === 1,
      mapped_market: mappedMarket,
      mapped_selection: mappedSelection,
      captured_at: row["captured_at"],
      provider_polled_at: row["provider_polled_at"],
      price_timestamp: row["price_timestamp"],
    };
    const captureTime = Date.parse(String(quote.captured_at ?? ""));
    const kickoffAt = String(prediction.kickoff_at ?? "").trim();
    const cutoff = prediction.as_of ? Date.parse(prediction.as_of) : NaN;
    const polledAt = Date.parse(String(quote.provider_polled_at ?? ""));
    const priceAt = Date.parse(String(quote.price_timestamp ?? ""));
    if (Number.isFinite(cutoff) && (
      !Number.isFinite(captureTime) || !Number.isFinite(polledAt) ||
      captureTime > cutoff || polledAt > cutoff ||
      (String(quote.provider ?? "").trim().toLowerCase() !== "oddspapi" &&
        Number.isFinite(priceAt) && priceAt > cutoff)
    )) return [];
    const isFresh = kickoffAt && Number.isFinite(captureTime)
      ? isFreshCouponQuoteForKickoff(quote, kickoffAt, captureTime)
      : isFreshConfirmedProviderQuote(quote, Number.isFinite(cutoff) ? cutoff : nowMs);
    return quote.id && isFresh ? [quote] : [];
  });
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] ?? null : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function deMarginMarketProbabilities(odds: readonly number[]): {
  probabilities: number[];
  method: "SHIN" | "PROPORTIONAL";
} | null {
  if (odds.length < 2 || odds.some(value => !Number.isFinite(value) || value <= 1)) return null;
  const implied = odds.map(value => 1 / value);
  const overround = implied.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(overround) || overround <= 0) return null;

  // Shin's insider-trading correction is used for mutually exclusive 1X2
  // outcomes. Binary markets use proportional normalization, which is stable
  // for two-outcome BTTS and Asian/European total lines.
  if (odds.length === 3 && overround > 1) {
    const totalAt = (z: number) => implied.reduce((sum, probability) => {
      const term = Math.sqrt(z * z + 4 * (1 - z) * probability * probability / overround);
      return sum + (term - z) / (2 * (1 - z));
    }, 0);
    let low = 0;
    let high = 1 - 1e-10;
    const lowTotal = totalAt(low);
    const highTotal = totalAt(high);
    if (Number.isFinite(lowTotal) && Number.isFinite(highTotal) && lowTotal >= 1 && highTotal <= 1) {
      for (let iteration = 0; iteration < 80; iteration += 1) {
        const mid = (low + high) / 2;
        if (totalAt(mid) > 1) low = mid;
        else high = mid;
      }
      const z = (low + high) / 2;
      const raw = implied.map(probability => {
        const term = Math.sqrt(z * z + 4 * (1 - z) * probability * probability / overround);
        return (term - z) / (2 * (1 - z));
      });
      const sum = raw.reduce((total, value) => total + value, 0);
      if (raw.every(Number.isFinite) && sum > 0) {
        return { probabilities: raw.map(value => value / sum), method: "SHIN" };
      }
    }
  }

  return {
    probabilities: implied.map(value => value / overround),
    method: "PROPORTIONAL",
  };
}

export function couponMarketBenchmarkKey(matchId: string, market: string, selection: string): string {
  return [matchId, market.trim().toUpperCase(), selection.trim().toUpperCase()].join("|");
}

/**
 * Builds no-vig probabilities only from complete, mutually exclusive outcomes
 * captured by the same bookmaker/provider within five minutes. Fair probabilities
 * are aggregated using the median across independent bookmaker snapshots.
 */
export function buildNoVigCouponMarketBenchmarks(
  predictions: readonly CouponMarketComparisonPrediction[],
  nowMs = Date.now(),
): Map<string, NoVigMarketBenchmark> {
  const groups = new Map<string, {
    match_id: string;
    market: string;
    family: string;
    expected: string[];
    provider: string;
    bookmaker: string;
    outcomes: Map<string, QuoteOption>;
  }>();

  for (const prediction of predictions) {
    const info = marketOutcome(prediction.market, prediction.selection);
    if (!info) continue;
    for (const quote of quoteOptionsForPrediction(prediction, nowMs)) {
      const groupKey = [
        prediction.match_id,
        info.family,
        String(quote.provider).trim().toUpperCase(),
        String(quote.bookmaker).trim().toUpperCase(),
      ].join("|");
      const group = groups.get(groupKey) ?? {
        match_id: prediction.match_id,
        market: info.market,
        family: info.family,
        expected: info.expected,
        provider: String(quote.provider),
        bookmaker: String(quote.bookmaker),
        outcomes: new Map<string, QuoteOption>(),
      };
      const previous = group.outcomes.get(info.selection);
      const currentTime = Date.parse(String(quote.provider_polled_at ?? quote.captured_at ?? ""));
      const previousTime = previous
        ? Date.parse(String(previous.provider_polled_at ?? previous.captured_at ?? ""))
        : NaN;
      if (!previous || (Number.isFinite(currentTime) && (!Number.isFinite(previousTime) || currentTime > previousTime))) {
        group.outcomes.set(info.selection, quote);
      }
      groups.set(groupKey, group);
    }
  }

  const fairByOutcome = new Map<string, { fair: number[]; books: Set<string>; snapshot_times: number[]; methods: Set<"SHIN" | "PROPORTIONAL"> }>();
  for (const group of groups.values()) {
    if (!group.expected.every(outcome => group.outcomes.has(outcome))) continue;
    const quotes = group.expected.map(outcome => group.outcomes.get(outcome)!);
    const pollTimes = quotes.map(quote => Date.parse(String(quote.provider_polled_at ?? "")));
    if (pollTimes.some(value => !Number.isFinite(value)) ||
        Math.max(...pollTimes) - Math.min(...pollTimes) > 5 * 60_000) continue;
    const snapshotTime = median(pollTimes);
    if (snapshotTime == null) continue;
    const deMargined = deMarginMarketProbabilities(quotes.map(quote => Number(quote.odds)));
    if (!deMargined) continue;
    for (let index = 0; index < group.expected.length; index += 1) {
      const selection = group.expected[index]!;
      const fairProbability = deMargined.probabilities[index];
      if (!Number.isFinite(fairProbability)) continue;
      const key = couponMarketBenchmarkKey(group.match_id, group.market, selection);
      const current = fairByOutcome.get(key) ?? {
        fair: [],
        books: new Set<string>(),
        snapshot_times: [],
        methods: new Set<"SHIN" | "PROPORTIONAL">(),
      };
      current.fair.push(fairProbability * 100);
      current.books.add(group.bookmaker);
      current.snapshot_times.push(snapshotTime);
      current.methods.add(deMargined.method);
      fairByOutcome.set(key, current);
    }
  }

  const result = new Map<string, NoVigMarketBenchmark>();
  for (const [key, values] of fairByOutcome) {
    const fairProbability = median(values.fair);
    if (fairProbability == null || values.books.size < 1) continue;
    const spread = Math.max(...values.snapshot_times) - Math.min(...values.snapshot_times);
    // Compare bookmakers only when their complete market snapshots are truly
    // contemporaneous; stale cross-book comparisons are not a usable benchmark.
    if (spread > 5 * 60_000) continue;
    const [match_id = "", market = "", selection = ""] = key.split("|");
    result.set(key, {
      match_id,
      market,
      selection,
      fair_probability_percent: fairProbability,
      bookmaker_snapshots: values.books.size,
      bookmaker_names: [...values.books].sort(),
      snapshot_time_spread_ms: spread,
      de_margin_method: values.methods.has("SHIN") ? "SHIN" : "PROPORTIONAL",
    });
  }
  return result;
}
