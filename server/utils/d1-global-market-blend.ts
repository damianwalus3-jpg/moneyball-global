import type { ModelMarketPick } from "./d1-prediction-engine";
import type { MarketConsensusSnapshot } from "./provider-market-consensus";

export const GLOBAL_G3_PRODUCTION_MARKET_WEIGHT = 0.8;
const MARKET_QUOTE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const MAX_1X2_SNAPSHOT_SPREAD_MS = 15 * 60 * 1000;

export interface GlobalG3MarketBlendEvidence {
  status: "APPLIED" | "NOT_APPLIED";
  fixture_id: string;
  reason: string | null;
  weight: number;
  bookmaker_count: number;
  bookmaker_keys: string[];
  captured_at: string | null;
  baseline_probabilities: { "1": number; X: number; "2": number } | null;
  market_probabilities: { "1": number; X: number; "2": number } | null;
  blended_probabilities: { "1": number; X: number; "2": number } | null;
}

export interface GlobalG3MarketBlendResult {
  picks: ModelMarketPick[];
  evidence: GlobalG3MarketBlendEvidence;
}

function validProbability(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number : null;
}

function normalized(values: number[]): number[] | null {
  if (!values.length || values.some(value => !Number.isFinite(value) || value < 0)) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  return values.map(value => value / total);
}

/**
 * Apply the development-selected GLOBAL 1X2 blend only when the exact fixture
 * has a synchronized, fresh, complete no-vig consensus from the same named
 * bookmaker set for all three mutually-exclusive outcomes. Never synthesize
 * market probabilities from a single book, stale snapshot, partial page or
 * post-kickoff quote. Goals remain Poisson-only; Double Chance is derived from
 * the blended 1X2 vector so its probabilities stay internally consistent.
 */
export function applyGlobalG3MarketBlend(
  picks: ModelMarketPick[],
  snapshots: readonly MarketConsensusSnapshot[],
  fixtureId: string,
  kickoffAt: string,
  nowMs = Date.now(),
  weight = GLOBAL_G3_PRODUCTION_MARKET_WEIGHT,
): GlobalG3MarketBlendResult {
  const unchanged = [...picks];
  const baseEvidence: GlobalG3MarketBlendEvidence = {
    status: "NOT_APPLIED",
    fixture_id: fixtureId,
    reason: null,
    weight,
    bookmaker_count: 0,
    bookmaker_keys: [],
    captured_at: null,
    baseline_probabilities: null,
    market_probabilities: null,
    blended_probabilities: null,
  };
  const block = (reason: string): GlobalG3MarketBlendResult => ({
    picks: unchanged,
    evidence: { ...baseEvidence, reason },
  });

  if (!fixtureId.trim()) return block("INVALID_FIXTURE_ID");
  if (!Number.isFinite(weight) || weight < 0 || weight > 1) return block("INVALID_BLEND_WEIGHT");
  const kickoffMs = Date.parse(kickoffAt);
  if (!Number.isFinite(kickoffMs) || !Number.isFinite(nowMs) || nowMs >= kickoffMs) {
    return block("FIXTURE_NOT_PREMATCH");
  }

  const outcomes = ["1", "X", "2"] as const;
  const selected = outcomes.map(selection => {
    const matches = snapshots.filter(snapshot =>
      snapshot.market.toUpperCase() === "1X2" && snapshot.selection.toUpperCase() === selection
    );
    return matches.length === 1 ? matches[0] : null;
  });
  if (selected.some(snapshot => snapshot == null)) return block("INCOMPLETE_OR_DUPLICATE_1X2_SNAPSHOTS");

  const typed = selected as MarketConsensusSnapshot[];
  if (typed.some(snapshot =>
    snapshot.method !== "PROPORTIONAL_NO_VIG_MEDIAN" ||
    !Number.isSafeInteger(snapshot.bookmakers) || snapshot.bookmakers < 2 ||
    !Array.isArray(snapshot.bookmaker_keys) || snapshot.bookmaker_keys.length < 2
  )) return block("INSUFFICIENT_NAMED_BOOKMAKERS");

  const sortedBookSets = typed.map(snapshot => [...new Set(snapshot.bookmaker_keys)].sort());
  if (sortedBookSets.some(keys => keys.length < 2) ||
      sortedBookSets.some(keys => JSON.stringify(keys) !== JSON.stringify(sortedBookSets[0]))) {
    return block("BOOKMAKER_SET_MISMATCH");
  }

  const captureTimes = typed.map(snapshot => Date.parse(snapshot.captured_at));
  if (captureTimes.some(time => !Number.isFinite(time) || time > nowMs ||
      time >= kickoffMs || nowMs - time > MARKET_QUOTE_MAX_AGE_MS) ||
      Math.max(...captureTimes) - Math.min(...captureTimes) > MAX_1X2_SNAPSHOT_SPREAD_MS ||
      typed.some(snapshot => !Number.isFinite(snapshot.snapshot_spread_ms) ||
        snapshot.snapshot_spread_ms < 0 || snapshot.snapshot_spread_ms > MAX_1X2_SNAPSHOT_SPREAD_MS)) {
    return block("STALE_OR_UNSYNCHRONIZED_1X2_SNAPSHOTS");
  }

  const marketRaw = typed.map(snapshot => validProbability(snapshot.probability_percent));
  if (marketRaw.some(value => value == null)) return block("INVALID_MARKET_PROBABILITY");
  const marketPercentTotal = (marketRaw as number[]).reduce((sum, value) => sum + value, 0);
  if (marketPercentTotal < 85 || marketPercentTotal > 115) return block("INVALID_MARKET_PROBABILITY_SUM");

  const modelPicks = outcomes.map(selection =>
    picks.find(pick => pick.market === "1X2" && pick.selection.toUpperCase() === selection)
  );
  if (modelPicks.some(pick => !pick)) return block("INCOMPLETE_POISSON_1X2");
  const baselineRaw = modelPicks.map(pick => validProbability(pick?.probability));
  if (baselineRaw.some(value => value == null)) return block("INVALID_POISSON_1X2");
  const market = normalized((marketRaw as number[]).map(value => value / 100));
  const baseline = normalized(baselineRaw as number[]);
  if (!market || !baseline) return block("INVALID_1X2_DISTRIBUTION");
  const blended = normalized(baseline.map((probability, index) =>
    probability * (1 - weight) + market[index]! * weight
  ));
  if (!blended) return block("INVALID_BLENDED_1X2");

  const probabilityBySelection = {
    "1": blended[0]! * 100,
    X: blended[1]! * 100,
    "2": blended[2]! * 100,
  };
  const blendedPicks = picks.map(pick => {
    if (pick.market === "1X2" && pick.selection in probabilityBySelection) {
      return { ...pick, probability: probabilityBySelection[pick.selection as keyof typeof probabilityBySelection] };
    }
    if (pick.market === "DOUBLE_CHANCE") {
      const probabilities: Record<string, number> = {
        "1X": probabilityBySelection["1"] + probabilityBySelection.X,
        "X2": probabilityBySelection.X + probabilityBySelection["2"],
        "12": probabilityBySelection["1"] + probabilityBySelection["2"],
      };
      const probability = probabilities[pick.selection.toUpperCase()];
      return Number.isFinite(probability) ? { ...pick, probability } : pick;
    }
    return pick;
  });

  return {
    picks: blendedPicks,
    evidence: {
      status: "APPLIED",
      reason: null,
      weight,
      bookmaker_count: sortedBookSets[0]!.length,
      bookmaker_keys: sortedBookSets[0]!,
      captured_at: new Date(Math.max(...captureTimes)).toISOString(),
      baseline_probabilities: {
        "1": baseline[0]! * 100,
        X: baseline[1]! * 100,
        "2": baseline[2]! * 100,
      },
      market_probabilities: {
        "1": market[0]! * 100,
        X: market[1]! * 100,
        "2": market[2]! * 100,
      },
      blended_probabilities: probabilityBySelection,
    },
  };
}
