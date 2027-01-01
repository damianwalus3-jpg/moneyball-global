import { footyNomadSectionAt } from "../../supabase/functions/_shared/footynomad-section.ts";
import { evaluatePredictionDecision } from "../../supabase/functions/_shared/prediction-decision.ts";
import { describe, expect, it } from "vitest";
import {
  bankrollBalance,
  buildCouponBatch,
  buildSingleCouponBatch,
  buildSingleCouponBatchSeries,
  buildCouponBatchSeries,
  buildJackpotCoupon,
  buildJackpotCouponCandidatesForLiveQuotes,
  buildAutomaticCouponPackage,
  buildAutomaticCouponGenerationGroups,
  isCouponRejectionGroupSpecific,
  requiredUniqueMatchesForAutomaticCouponPackage,
  couponPayout,
  couponStatus,
  effectiveOdds,
  totalOdds,
  combinedProbability,
  hitRate,
  isValidPick,
  groupHitRates,
  isCouponCandidate,
  isActivePredictionVersion,
  isActiveCouponGenerationModelVersion,
  isCouponCandidateForFreshQuote,
  isGlobalCouponCandidateForFreshQuote,
  GLOBAL_COUPON_GENERATION_ENABLED,
  isEligibleCouponPrediction,
  isEligibleCouponPredictionForFreshQuote,
  hasFreshConfirmedOdds,
  hasMinimumCouponExpectedValue,
  hasMinimumMainSingleOdds,
  hasMinimumJackpotLegProbability,
  JACKPOT_MIN_EXPECTED_VALUE,
  dailyCouponRequestId,
  dailyCouponPackageRequestId,
  hasSufficientPredictionEvidence,
  isValidOddsSourceUrl,
  isFreshOddsTimestamp,
  canPromoteManualOdds,
  isMissingOddsRejectionReason,
  modelHitRate,
  probabilityQuality,
  multiclass1X2Quality,
  probabilityQualityBySelection,
  isKickoffToday,
  isEuropeanTopTwoLeague,
  isEuropeanDomesticLeague,
  isEligibleEuropeanMatch,
  dedupeEuropeanMatches,
  europeanFixtureKey,
  europeanFixtureMarketSelectionKey,
  couponCandidateMarketSelectionKey,
  isCouponCandidateAvailable,
  stakeBalances,
  settlePick,
  settleGoalsPick,
  outcomeFromScore,
  validateBatch,
  validateCoupon,
} from "./domain";
import type { BankrollTransaction, Match, Prediction } from "./types";

const prediction = (id: string, match_id: string, probability: number, extra: Partial<Prediction> = {}) =>
  ({
    id,
    owner_id: "owner",
    match_id,
    model_version: "MONEYBALL GLOBAL 3.8",
    market: "1X2",
    selection: "1",
    probability,
    confidence: "high",
    verdict: "WYBRANY",
    rationale: "Model oparty na zweryfikowanej historii obu drużyn.",
    data_source: "MONEYBALL_VERIFIED_HISTORY",
    data_coverage: { model_source_type: "VERIFIED_HISTORY", model_coverage: 75, home_history_matches: 10, away_history_matches: 10, baseline_only: false },
    created_at: "2026-11-10T10:00:00.000Z",
    group_name: "TEST",
    odds: 1.8,
    settlement_status: "pending",
    verified: false,
    note: null,
    ...extra,
  }) as Prediction;

const match = (id: string, kickoff_at = "2026-11-11T20:00:00.000Z") =>
  ({
    id,
    owner_id: "owner",
    scan_run_id: null,
    external_id: null,
    source: "test",
    competition: "Belgian Pro League",
    country: "Belgium",
    gender: "men",
    home_team: "Home",
    away_team: "Away",
    kickoff_at,
    status: "scheduled",
    created_at: "2026-11-10T10:00:00.000Z",
    updated_at: "2026-11-10T10:00:00.000Z",
  }) as Match;

describe("scope-specific active coupon model versions", () => {
  it("admits Global Beta forecasts only to GLOBAL coupon generation", () => {
    const globalVersion = "D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA";
    expect(isActivePredictionVersion(globalVersion)).toBe(false);
    expect(isActiveCouponGenerationModelVersion(globalVersion, "global")).toBe(true);
    expect(isActiveCouponGenerationModelVersion(globalVersion, "europe")).toBe(false);
  });

  it("keeps the existing EUROPA active/manual model policy unchanged", () => {
    expect(isActiveCouponGenerationModelVersion("MONEYBALL D1 POISSON 1.0", "europe")).toBe(true);
    expect(isActiveCouponGenerationModelVersion("MANUAL_IMPORT", "europe")).toBe(true);
    expect(isActiveCouponGenerationModelVersion("MONEYBALL D1 POISSON 1.0", "global")).toBe(false);
    expect(isActiveCouponGenerationModelVersion(null, "global")).toBe(false);
  });
});

describe("deterministic daily coupon request IDs", () => {
  it("creates stable, valid UUIDs per Brussels date and coupon type", () => {
    const main = dailyCouponRequestId("2026-12-17", "MAIN");
    const mega = dailyCouponRequestId("2026-12-17", "MEGA");
    const jackpot = dailyCouponRequestId("2026-12-17", "JACKPOT");
    expect(main).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(new Set([main, mega, jackpot]).size).toBe(3);
    expect(main).toBe(dailyCouponRequestId("2026-12-17", "MAIN"));
    expect(main).not.toBe(dailyCouponRequestId("2026-12-18", "MAIN"));
  });

  it("rejects malformed date keys", () => {
    expect(() => dailyCouponRequestId("not-a-date", "MAIN")).toThrow();
  });
});

describe("expanded automatic package request IDs", () => {
  it("uses a dedicated daily idempotency namespace for Kupony Tadzia", () => {
    const tadzia = dailyCouponPackageRequestId("2026-12-20", "TADZIA");
    expect(tadzia).toBe("00000000-0000-4000-8000-202612201004");
    expect(tadzia).not.toBe(dailyCouponPackageRequestId("2026-12-19", "TADZIA"));
    expect(tadzia).not.toBe(dailyCouponPackageRequestId("2026-12-20", "JACKPOT"));
  });

  it("uses a separate stable idempotency namespace per day and coupon type", () => {
    const ids = (["MAIN", "MEGA", "JACKPOT"] as const).map((type) =>
      dailyCouponPackageRequestId("2026-12-18", type)
    );
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))).toBe(true);
    expect(ids[0]).not.toBe(dailyCouponRequestId("2026-12-18", "MAIN"));
    expect(ids[0]).toBe(dailyCouponPackageRequestId("2026-12-18", "MAIN"));
    expect(ids[0]).not.toBe(dailyCouponPackageRequestId("2026-12-19", "MAIN"));
  });
  it("uses a separate idempotency key for each partial batch of the same coupon type", () => {
    const firstMain = dailyCouponPackageRequestId("2026-12-18", "MAIN", 0);
    const secondMain = dailyCouponPackageRequestId("2026-12-18", "MAIN", 1);
    const thirdMain = dailyCouponPackageRequestId("2026-12-18", "MAIN", 2);
    expect(firstMain).toBe("00000000-0000-4000-8000-202612181001");
    expect(secondMain).toBe("00000000-0000-4000-8000-202612181011");
    expect(thirdMain).toBe("00000000-0000-4000-8000-202612181021");
    expect(new Set([firstMain, secondMain, thirdMain]).size).toBe(3);
    expect(() => dailyCouponPackageRequestId("2026-12-18", "MAIN", -1)).toThrow();
    expect(() => dailyCouponPackageRequestId("2026-12-18", "MAIN", 99)).toThrow();
  });
});

describe("independent GLOBAL coupon namespace and evidence gate", () => {
  it("uses a separate GLOBAL idempotency namespace while preserving EUROPA defaults", () => {
    const europe = dailyCouponPackageRequestId("2026-12-23", "MAIN");
    const global = dailyCouponPackageRequestId("2026-12-23", "MAIN", 0, "global");
    expect(europe).not.toBe(global);
    expect(global).toBe(dailyCouponPackageRequestId("2026-12-23", "MAIN", 0, "global"));
    expect(GLOBAL_COUPON_GENERATION_ENABLED).toBe(false);
  });

  it("allows explicitly marked senior GLOBAL forecasts only for today's Brussels fixtures", () => {
    const now = Date.parse("2026-11-20T10:00:00.000Z");
    const globalMatch = {
      ...match("global-match", "2026-11-20T20:00:00.000Z"),
      country: "Brazil",
      competition: "Serie A",
      gender: "men" as const,
    };
    const globalPrediction = prediction("global-pick", globalMatch.id, 78, {
      model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA",
      verdict: "ODRZUCONY",
      decision_status: "ANALYSIS_ONLY",
      rejection_reason: null,
      data_source: "D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA",
      data_coverage: {
        global_analysis_only: true,
        fixture_scope: "global",
        model_source_type: "D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA",
        model_coverage: 75,
        home_history_matches: 6,
        away_history_matches: 5,
      },
    });
    expect(isGlobalCouponCandidateForFreshQuote(globalPrediction, globalMatch, now)).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote({
      ...globalPrediction,
      verdict: "WYBRANY",
    }, true)).toBe(true); // GLOBAL keeps its separate four-match policy, not EUROPA's ten.
    expect(isCouponCandidateForFreshQuote(globalPrediction, globalMatch, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote({
      ...globalPrediction,
      data_coverage: { ...globalPrediction.data_coverage!, home_history_matches: 3 },
    }, globalMatch, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote(globalPrediction, { ...globalMatch, gender: "women" }, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote(globalPrediction, { ...globalMatch, competition: "Brazil Serie C" }, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote(globalPrediction, { ...globalMatch, kickoff_at: "2026-11-21T20:00:00.000Z" }, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote(globalPrediction, { ...globalMatch, kickoff_at: "2026-11-27T20:00:00.000Z" }, now)).toBe(false);
    expect(isGlobalCouponCandidateForFreshQuote({
      ...globalPrediction,
      data_coverage: { ...globalPrediction.data_coverage!, fixture_scope: "europe" },
    }, globalMatch, now)).toBe(false);
  });
});

describe("coupon-type-specific rejection scope", () => {
  it("does not let MAIN's 1.40 floor discard picks for later MEGA groups", () => {
    expect(isCouponRejectionGroupSpecific("MAIN", "MAIN_ODDS_BELOW_MINIMUM")).toBe(true);
    expect(isCouponRejectionGroupSpecific("MEGA", "MAIN_ODDS_BELOW_MINIMUM")).toBe(false);
  });

  it("keeps JACKPOT and TADZIA threshold failures available to less restrictive groups", () => {
    expect(isCouponRejectionGroupSpecific("JACKPOT", "JACKPOT_PROBABILITY_TOO_LOW")).toBe(true);
    expect(isCouponRejectionGroupSpecific("JACKPOT", "EXPECTED_VALUE_TOO_LOW")).toBe(true);
    expect(isCouponRejectionGroupSpecific("TADZIA", "EXPECTED_VALUE_TOO_LOW")).toBe(true);
    expect(isCouponRejectionGroupSpecific("MEGA", "EXPECTED_VALUE_TOO_LOW")).toBe(false);
  });

  it("keeps global safety failures global across all coupon types", () => {
    for (const type of ["MAIN", "JACKPOT", "MEGA", "TADZIA"] as const) {
      expect(isCouponRejectionGroupSpecific(type, "ODDS_NOT_CURRENT")).toBe(false);
      expect(isCouponRejectionGroupSpecific(type, "CALIBRATION_ADJUSTED_PROBABILITY_TOO_LOW")).toBe(false);
      expect(isCouponRejectionGroupSpecific(type, "MATCH_NOT_ELIGIBLE")).toBe(false);
    }
  });
});

describe("automatic coupon allocation priority", () => {
  it("reserves the high-confidence JACKPOT opportunity after MAIN and before MEGA consumes remaining fixtures", () => {
    expect(buildAutomaticCouponGenerationGroups({
      main: 3,
      mega: 2,
      jackpot: 1,
      tadzia: 1,
    })).toEqual([
      { type: "MAIN", count: 3 },
      { type: "JACKPOT", count: 1 },
      { type: "MEGA", count: 2 },
      { type: "TADZIA", count: 1 },
    ]);
  });

  it("keeps partial groups ordered and removes missing or invalid counts", () => {
    expect(buildAutomaticCouponGenerationGroups({
      main: 0,
      mega: 1.8,
      jackpot: 0,
      tadzia: -2,
    })).toEqual([{ type: "MEGA", count: 1 }]);
  });
});

describe("automatic coupon retry candidate availability", () => {
  it("keeps alternate markets from the same match after one prediction is rejected", () => {
    const candidates = [
      { id: "prediction-1", match_id: "match-1" },
      { id: "prediction-2", match_id: "match-1" },
      { id: "prediction-3", match_id: "match-2" },
    ];
    const available = candidates.filter((candidate) => isCouponCandidateAvailable(
      candidate,
      new Set<string>(),
      new Set(["prediction-1"]),
      new Set<string>(),
    ));
    expect(available.map((candidate) => candidate.id)).toEqual(["prediction-2", "prediction-3"]);
  });

  it("excludes every market for a match rejected by the server or already used", () => {
    const candidates = [
      { id: "prediction-1", match_id: "match-1" },
      { id: "prediction-2", match_id: "match-1" },
      { id: "prediction-3", match_id: "match-2" },
    ];
    const available = candidates.filter((candidate) => isCouponCandidateAvailable(
      candidate,
      new Set(["match-2"]),
      new Set<string>(),
      new Set(["match-1"]),
    ));
    expect(available).toEqual([]);
  });
});

describe("cross-coupon market selection reuse", () => {
  const fixtureKey = "2026-12-21|teamhome|teamaway|men";

  it("allows another market on a used fixture but blocks the exact same market and selection", () => {
    const mainPick = {
      id: "main-1x2",
      match_id: "match-1",
      fixture_key: fixtureKey,
      market: "1X2",
      selection: "1",
    };
    const megaAlternative = {
      id: "mega-goals",
      match_id: "match-1",
      fixture_key: fixtureKey,
      market: "GOALS",
      selection: "OVER_2.5",
    };
    const exactDuplicate = {
      id: "duplicate-1x2",
      match_id: "match-1",
      fixture_key: fixtureKey,
      market: "1X2",
      selection: "1",
    };
    const used = new Set([couponCandidateMarketSelectionKey(mainPick)]);

    expect(isCouponCandidateAvailable(megaAlternative, used, new Set(), new Set())).toBe(true);
    expect(isCouponCandidateAvailable(exactDuplicate, used, new Set(), new Set())).toBe(false);
  });

  it("keeps a legacy untyped fixture reservation as a wildcard", () => {
    const alternative = {
      id: "alternative",
      match_id: "match-1",
      fixture_key: fixtureKey,
      market: "GOALS",
      selection: "OVER_2.5",
    };
    expect(isCouponCandidateAvailable(alternative, new Set([fixtureKey]), new Set(), new Set())).toBe(false);
  });

  it("uses the canonical fixture plus normalized market and selection identity", () => {
    expect(europeanFixtureMarketSelectionKey(fixtureKey, "goals", " over_2.5 "))
      .toBe(fixtureKey + "|GOALS|OVER_2.5");
    expect(europeanFixtureMarketSelectionKey(fixtureKey, null, null)).toBe(fixtureKey);
  });

  it("builds MAIN singles on distinct fixtures while keeping rejected-market alternatives available", () => {
    const candidates = [
      { id: "match-1-main", match_id: "match-1", fixture_key: fixtureKey, market: "1X2", selection: "1", probability: 88 },
      { id: "match-1-goals", match_id: "match-1", fixture_key: fixtureKey, market: "GOALS", selection: "OVER_2.5", probability: 82 },
      { id: "match-2-main", match_id: "match-2", fixture_key: "match-2", market: "1X2", selection: "1", probability: 78 },
    ];
    const result = buildSingleCouponBatchSeries(candidates, 2);
    expect(result).toHaveLength(2);
    expect(result.map((coupon) => coupon[0]?.id)).toEqual(["match-1-main", "match-2-main"]);
    // The alternate market remains available after the first market is rejected by the server.
    expect(isCouponCandidateAvailable(
      candidates[1]!,
      new Set<string>(),
      new Set(["match-1-main"]),
      new Set<string>(),
    )).toBe(true);
  });

  it("selects the highest conservative-EV market per fixture before building MAIN and MEGA coupons", () => {
    const candidates = [
      { id: "fixture-a-high-p", match_id: "fixture-a", fixture_key: "fixture-a", probability: 91, odds: 1.4, selection_score: 2 },
      { id: "fixture-a-best-ev", match_id: "fixture-a", fixture_key: "fixture-a", probability: 78, odds: 1.8, selection_score: 12 },
      { id: "fixture-b", match_id: "fixture-b", probability: 84, odds: 1.5, selection_score: 8 },
      { id: "fixture-c", match_id: "fixture-c", probability: 82, odds: 1.6, selection_score: 7 },
      { id: "fixture-d", match_id: "fixture-d", probability: 80, odds: 1.7, selection_score: 6 },
    ];

    expect(buildSingleCouponBatch(candidates, 1)[0]?.[0]?.id).toBe("fixture-a-best-ev");
    const mega = buildCouponBatch(candidates.filter(row => row.match_id !== "fixture-d"), 1);
    expect(mega[0]?.map(row => row.id)).toEqual(["fixture-a-best-ev", "fixture-b", "fixture-c"]);
  });

  it("builds MEGA coupons from disjoint fixtures and does not fabricate a second triple from alternate markets", () => {
    const candidates = [
      { id: "a-main", match_id: "a", fixture_key: "a", market: "1X2", selection: "1", probability: 90 },
      { id: "a-goals", match_id: "a", fixture_key: "a", market: "GOALS", selection: "OVER_2.5", probability: 84 },
      { id: "b-main", match_id: "b", fixture_key: "b", market: "1X2", selection: "1", probability: 89 },
      { id: "b-goals", match_id: "b", fixture_key: "b", market: "GOALS", selection: "OVER_2.5", probability: 83 },
      { id: "c-main", match_id: "c", fixture_key: "c", market: "1X2", selection: "1", probability: 88 },
      { id: "c-goals", match_id: "c", fixture_key: "c", market: "GOALS", selection: "OVER_2.5", probability: 82 },
      { id: "d-main", match_id: "d", fixture_key: "d", market: "1X2", selection: "1", probability: 81 },
      { id: "d-goals", match_id: "d", fixture_key: "d", market: "GOALS", selection: "OVER_2.5", probability: 77 },
      { id: "e-main", match_id: "e", fixture_key: "e", market: "1X2", selection: "1", probability: 80 },
      { id: "e-goals", match_id: "e", fixture_key: "e", market: "GOALS", selection: "OVER_2.5", probability: 76 },
      { id: "f-main", match_id: "f", fixture_key: "f", market: "1X2", selection: "1", probability: 79 },
      { id: "f-goals", match_id: "f", fixture_key: "f", market: "GOALS", selection: "OVER_2.5", probability: 75 },
    ];
    const result = buildCouponBatchSeries(candidates, 2);
    expect(result).toHaveLength(2);
    expect(result.every((coupon) => coupon.length === 3)).toBe(true);
    expect(result.every((coupon) => new Set(coupon.map((leg) => leg.match_id)).size === 3)).toBe(true);
    expect(new Set(result.flat().map((leg) => leg.match_id)).size).toBe(6);
    expect(result[0]?.map((leg) => leg.match_id)).toEqual(["a", "b", "c"]);
    expect(result[1]?.map((leg) => leg.match_id)).toEqual(["d", "e", "f"]);
    expect(result[1]?.some((leg) => leg.market === "GOALS" && ["a","b","c"].includes(leg.match_id))).toBe(false);
  });

  it("returns only one complete MEGA when exactly three unique fixtures exist", () => {
    const candidates = [
      { id: "a-main", match_id: "a", fixture_key: "a", market: "1X2", selection: "1", probability: 90 },
      { id: "a-goals", match_id: "a", fixture_key: "a", market: "GOALS", selection: "OVER_2.5", probability: 84 },
      { id: "b-main", match_id: "b", fixture_key: "b", market: "1X2", selection: "1", probability: 89 },
      { id: "b-goals", match_id: "b", fixture_key: "b", market: "GOALS", selection: "OVER_2.5", probability: 83 },
      { id: "c-main", match_id: "c", fixture_key: "c", market: "1X2", selection: "1", probability: 88 },
      { id: "c-goals", match_id: "c", fixture_key: "c", market: "GOALS", selection: "OVER_2.5", probability: 82 },
    ];
    const result = buildCouponBatchSeries(candidates, 2);
    expect(result).toHaveLength(1);
    expect(result[0]?.map((leg) => leg.match_id)).toEqual(["a","b","c"]);
  });
});

describe("canonical European fixture identity for coupon selection", () => {
  const fixture = (id: string, source: string, home: string, away: string) => ({
    id, owner_id: "owner", scan_run_id: null, external_id: id, source,
    competition: "League", country: "Spain", gender: "men" as const,
    home_team: home, away_team: away,
    kickoff_at: "2026-12-20T19:00:00.000Z", kickoff_date: "2026-12-20",
    status: "scheduled" as const, created_at: "2026-12-20T10:00:00.000Z",
    updated_at: "2026-12-20T10:00:00.000Z",
  });
  it("maps provider aliases and accent variants to the same Brussels fixture key", () => {
    const first = fixture("api-1", "API-Football", "Celta Vigo", "Atletico Madrid");
    const alias = fixture("fn-2", "FootyNomad", "Celta Vigo", "Atlético Madrid");
    expect(europeanFixtureKey(first)).toBe(europeanFixtureKey(alias));
    expect(dedupeEuropeanMatches([first, alias])).toHaveLength(1);
  });
  it("allows a different market on a fixture used by another coupon group", () => {
    const fixtureKey = "2026-12-20|celtavigo|atleticomadrid|men";
    const existingPick = { id: "prediction-1", match_id: "provider-match-1", fixture_key: fixtureKey, market: "1X2", selection: "1" };
    const differentMarket = { id: "prediction-2", match_id: "provider-match-2", fixture_key: fixtureKey, market: "GOALS", selection: "OVER_2.5" };
    const exactDuplicate = { id: "prediction-3", match_id: "provider-match-3", fixture_key: fixtureKey, market: "1X2", selection: "1" };
    const used = new Set([couponCandidateMarketSelectionKey(existingPick)]);
    expect(isCouponCandidateAvailable(differentMarket, used, new Set(), new Set())).toBe(true);
    expect(isCouponCandidateAvailable(exactDuplicate, used, new Set(), new Set())).toBe(false);
  });
  it("blocks every provider alias after a fixture-level rejection", () => {
    const rejectedFixtureKey = "2026-12-20|celtavigo|atleticomadrid|men";
    const alternateProviderPick = {
      id: "prediction-from-other-feed",
      match_id: "different-provider-match-id",
      fixture_key: rejectedFixtureKey,
    };
    expect(isCouponCandidateAvailable(
      alternateProviderPick,
      new Set(),
      new Set(),
      new Set([rejectedFixtureKey]),
    )).toBe(false);
  });
});

describe("automatic six-coupon package", () => {
  const packageCandidates = (): { id: string; match_id: string; probability: number; odds: number }[] => [
    ...Array.from({ length: 9 }, (_, index) => ({
      id: "pick-" + (index + 1),
      match_id: "match-" + (index + 1),
      probability: 90 - index,
      odds: 1.2,
    })),
    { id: "pick-10", match_id: "match-10", probability: 81, odds: 1.42 },
    { id: "pick-11", match_id: "match-11", probability: 80, odds: 1.42 },
    { id: "pick-12", match_id: "match-12", probability: 79, odds: 1.42 },
  ];

  it("builds 3 single MAIN, 2 three-leg MEGA and one three-leg 2.80–3.00 JACKPOT", () => {
    const result = buildAutomaticCouponPackage(packageCandidates());
    expect(result).not.toBeNull();
    expect(result?.main).toHaveLength(3);
    expect(result?.main.every((coupon) => coupon.length === 1)).toBe(true);
    expect(result?.mega).toHaveLength(2);
    expect(result?.mega.every((coupon) => coupon.length === 3)).toBe(true);
    expect(result?.jackpot).toHaveLength(3);
    const allLegs = [...(result?.main.flat() ?? []), ...(result?.mega.flat() ?? []), ...(result?.jackpot ?? [])];
    expect(new Set(allLegs.map((pick) => pick.match_id)).size).toBe(allLegs.length);
    const jackpotOdds = (result?.jackpot ?? []).reduce((total, pick) => total * Number(pick.odds), 1);
    expect(jackpotOdds).toBeGreaterThanOrEqual(2.8);
    expect(jackpotOdds).toBeLessThanOrEqual(3.0);
    expect(allLegs).toHaveLength(12);
  });


  it("maximizes combined hit probability before closeness to the 2.90 jackpot target", () => {
    const picks = [
      { match_id: "near-target-1", probability: 70, odds: 1.7 },
      { match_id: "near-target-2", probability: 70, odds: 1.7 },
      { match_id: "higher-hit-1", probability: 90, odds: 1.72 },
      { match_id: "higher-hit-2", probability: 90, odds: 1.72 },
    ];
    const jackpot = buildJackpotCoupon(picks);
    expect(new Set(jackpot.map((pick) => pick.match_id))).toEqual(
      new Set(["higher-hit-1", "higher-hit-2"]),
    );
    const combinedOdds = jackpot.reduce((total, pick) => total * pick.odds, 1);
    expect(combinedOdds).toBeGreaterThanOrEqual(2.8);
    expect(combinedOdds).toBeLessThanOrEqual(3.0);
    expect(jackpot.reduce((total, pick) => total * pick.probability / 100, 1)).toBeCloseTo(0.81, 8);
  });

  it("preserves an exact three-leg JACKPOT combo when a two-leg combo has the same total-price bucket", () => {
    const candidates = [
      { match_id: "short-1", probability: 99, odds: 1.7 },
      { match_id: "short-2", probability: 99, odds: 1.7 },
      { match_id: "three-1", probability: 95, odds: 1.7 },
      { match_id: "three-2", probability: 90, odds: 1.3 },
      { match_id: "three-3", probability: 89, odds: 2.89 / (1.7 * 1.3) },
    ];
    expect(buildJackpotCoupon(candidates)).toHaveLength(2);
    const exactThree = buildJackpotCoupon(candidates, 3);
    expect(exactThree).toHaveLength(3);
    const combinedOdds = exactThree.reduce((total, pick) => total * Number(pick.odds), 1);
    expect(combinedOdds).toBeCloseTo(2.89, 8);
  });

  it("uses probability-ranked JACKPOT candidates when immutable historical odds cannot form a combo", () => {
    const candidates = [
      { match_id: "j1", probability: 91, odds: null },
      { match_id: "j2", probability: 88, odds: null },
      { match_id: "j3", probability: 85, odds: null },
      { match_id: "j4", probability: 80, odds: null },
      { match_id: "j5", probability: 65, odds: null },
    ];
    const selected = buildJackpotCouponCandidatesForLiveQuotes(candidates);
    expect(selected.map((candidate) => candidate.match_id)).toEqual(["j1", "j2", "j3"]);
    expect(selected.every((candidate) => Number(candidate.probability) >= 80)).toBe(true);
    // Live-price validation may reject the coupon; it must never add a fourth leg.
  });

  it("does not pass a two-leg 2.80–3.00 combination to the automatic three-leg JACKPOT save", () => {
    const candidates = [
      { match_id: "old-1", probability: 90, odds: 1.7 },
      { match_id: "old-2", probability: 90, odds: 1.7 },
      { match_id: "fallback", probability: 85, odds: null },
    ];
    // The historical two-leg combination is 2.89, but the daily save boundary
    // uses targetLegs=3. Automatic fallback must therefore provide three fixtures.
    expect(buildJackpotCoupon(candidates)).toHaveLength(2);
    const selected = buildJackpotCouponCandidatesForLiveQuotes(candidates);
    expect(selected.map((candidate) => candidate.match_id)).toEqual(["old-1", "old-2", "fallback"]);
    expect(selected).toHaveLength(3);
  });

  it("builds only missing coupon groups without reusing fixtures already taken by earlier groups", () => {
    const result = buildAutomaticCouponPackage(packageCandidates(), { main: 2, mega: 1, jackpot: 0 });
    expect(result).not.toBeNull();
    expect(result?.main).toHaveLength(2);
    expect(result?.mega).toHaveLength(1);
    expect(result?.jackpot).toHaveLength(0);
    const allLegs = [...(result?.main.flat() ?? []), ...(result?.mega.flat() ?? [])];
    expect(new Set(allLegs.map((pick) => pick.match_id)).size).toBe(allLegs.length);
    expect(allLegs).toHaveLength(5);
  });

  it("refuses an incomplete package instead of filling it with weaker or duplicate fixtures", () => {
    expect(buildAutomaticCouponPackage(packageCandidates().slice(0, 9))).toBeNull();
  });

  it("rejects candidates with invalid prices or probabilities", () => {
    const candidates = packageCandidates().map((pick) => ({ ...pick }));
    const tenth = candidates[9];
    const eleventh = candidates[10];
    if (!tenth || !eleventh) throw new Error("Missing package test fixtures.");
    tenth.odds = 1;
    eleventh.probability = 65;
    expect(buildAutomaticCouponPackage(candidates)).toBeNull();
  });
});

describe("coupon validation threshold copy",()=>{it("reports the configured 65 percent minimum",()=>{expect(validateCoupon([{match_id:"threshold-copy",probability:65}])).toContain("Wszystkie zdarzenia muszą mieć prawdopodobieństwo powyżej 65%.");});});

describe("MAIN single minimum odds", () => {
  it("accepts only fresh MAIN prices at or above 1.40", () => {
    expect(hasMinimumMainSingleOdds(1.4)).toBe(true);
    expect(hasMinimumMainSingleOdds(1.4001)).toBe(true);
    expect(hasMinimumMainSingleOdds(1.39)).toBe(false);
    expect(hasMinimumMainSingleOdds(null)).toBe(false);
    expect(hasMinimumMainSingleOdds(Number.NaN)).toBe(false);
  });
});

describe("minimum expected value for coupon candidates", () => {
  it("accepts only quotes with at least +3% expected value", () => {
    expect(hasMinimumCouponExpectedValue({ probability: 70, odds: 1.5 })).toBe(true);
    expect(hasMinimumCouponExpectedValue({ probability: 68, odds: 1.5 })).toBe(false);
    expect(hasMinimumCouponExpectedValue({ probability: 70, odds: null })).toBe(false);
    expect(hasMinimumCouponExpectedValue({ probability: null, odds: 1.8 })).toBe(false);
  });

  it("rejects invalid probabilities and odds", () => {
    expect(hasMinimumCouponExpectedValue({ probability: 101, odds: 1.5 })).toBe(false);
    expect(hasMinimumCouponExpectedValue({ probability: 70, odds: 1 })).toBe(false);
  });
});

describe("European domestic league all-tier scope",()=>{it("admits expanded API-Football senior European fixtures without broadening other sources",()=>{expect(isEligibleEuropeanMatch({...match("api-cup"),source:"API-Football",competition:"FA Cup"})).toBe(true);expect(isEligibleEuropeanMatch({...match("api-uefa"),source:"API-Football",country:"World",competition:"UEFA Nations League"})).toBe(true);expect(isEligibleEuropeanMatch({...match("api-history-uefa"),source:"API-Football-History",country:"Lithuania",competition:"UEFA Europa Conference League"})).toBe(true);expect(isEligibleEuropeanMatch({...match("api-history-normalized"),source:"api_football_history",country:"World",competition:"UEFA Europa League"})).toBe(true);expect(isEligibleEuropeanMatch({...match("api-israel"),source:"API-Football",country:"Israel",competition:"Ligat Winner"})).toBe(false);expect(isEligibleEuropeanMatch({...match("other-cup"),source:"test",competition:"FA Cup"})).toBe(false);});it("requires the API-Football source metadata to retain UEFA competition eligibility",()=>{const fixture={...match("api-uefa-source"),source:"API-Football",country:"World",competition:"UEFA Nations League"};expect(isEligibleEuropeanMatch(fixture)).toBe(true);expect(isEligibleEuropeanMatch({...fixture,source:""})).toBe(false);});it("includes lower senior league tiers",()=>{for(const [country,competition] of [["France","National 2 - Group C"],["Czech Republic","3. liga - CFL B"],["England","National League - North"],["Scotland","Football League - Lowland League"],["Lithuania","TOPLYGA"],["San Marino","Campionato Sammarinese"],["Finland","Kakkonen"]])expect(isEuropeanDomesticLeague(country,competition)).toBe(true);});it("excludes cups, internationals, youth and non-European countries",()=>{for(const [country,competition] of [["England","EFL Trophy"],["Serbia","Kupa Srbije"],["Poland","Puchar Polski"],["Portugal","Taça de Portugal"],["World","UEFA Nations League"],["Portugal","Liga Revelacao U23"],["Israel","Premier League"]])expect(isEuropeanDomesticLeague(country,competition)).toBe(false);});});
describe("European domestic league scope", () => {
  it("keeps the OpenMatchday tier 1/2 aliases separate from all-tier app eligibility", () => {
    expect(isEuropeanTopTwoLeague("England", "Premier League")).toBe(true);
    expect(isEuropeanTopTwoLeague("ENG", "ENG_1_premier-league")).toBe(true);
    expect(isEuropeanTopTwoLeague("ENG", "ENG_2_championship")).toBe(true);
    expect(isEuropeanTopTwoLeague("ENG", "ENG_3_league-one")).toBe(false);
    expect(isEuropeanTopTwoLeague("ENG", "ENG_6_national-league-north")).toBe(false);
    expect(isEuropeanTopTwoLeague("ENG", "ENG_7_northern-premier-league")).toBe(false);
    expect(isEuropeanTopTwoLeague("Greece", "Super League 2")).toBe(true);
    expect(isEuropeanTopTwoLeague("Hungary", "NB I")).toBe(true);
    expect(isEuropeanTopTwoLeague("Hungary", "NB II")).toBe(true);
    expect(isEuropeanTopTwoLeague("Hungary", "NB III - Northeast")).toBe(false);
    expect(isEuropeanTopTwoLeague("Hungary", "NB IV")).toBe(false);
    expect(isEuropeanTopTwoLeague("Denmark", "2nd Division - Group 2")).toBe(false);
    expect(isEuropeanTopTwoLeague("Russia", "Second League A - Division A Gold")).toBe(false);
    expect(isEuropeanTopTwoLeague("Russia", "Second League - Group 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Spain", "Primera División RFEF - Group 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Spain", "Segunda División RFEF - Group 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Spain", "Tercera División RFEF - Group 13")).toBe(false);
    expect(isEuropeanTopTwoLeague("Switzerland", "1. Liga Promotion")).toBe(false);
    expect(isEuropeanTopTwoLeague("Switzerland", "1. Liga Classic - Group 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Russia", "First League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Spain", "Segunda División")).toBe(true);
    expect(isEuropeanTopTwoLeague("Switzerland", "Challenge League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Ukraine", "Persha Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("North Macedonia", "2 MFL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Slovakia", "2. liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("ESP", "ESP_2_segunda-division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Kosovo", "Liga E Pare")).toBe(true);
    // Geographic country gate: UN M49 Europe, not UEFA membership.
    expect(isEuropeanTopTwoLeague("Albania", "Abissnet Superiore")).toBe(true);
    expect(isEuropeanTopTwoLeague("ALB", "Abissnet Superiore")).toBe(true);
    expect(isEuropeanTopTwoLeague("Israel", "Ligat Winner")).toBe(false);
    expect(isEuropeanTopTwoLeague("ISR", "Ligat Winner")).toBe(false);
    expect(isEuropeanTopTwoLeague("Armenia", "Armenian Premier League")).toBe(false);
    expect(isEuropeanTopTwoLeague("ARM", "Armenian Premier League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Azerbaijan", "Premyer Liqa")).toBe(false);
    expect(isEuropeanTopTwoLeague("Cyprus", "Cyprus First Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("Georgia", "Erovnuli Liga")).toBe(false);
    expect(isEuropeanTopTwoLeague("Kazakhstan", "Premier League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Türkiye", "Süper Lig")).toBe(false);
    // Exact current FootyNomad competition labels from its country/league catalogue.
    expect(isEuropeanTopTwoLeague("Andorra", "1a Divisió")).toBe(true);
    expect(isEuropeanTopTwoLeague("Andorra", "2a Divisió")).toBe(true);
    expect(isEuropeanTopTwoLeague("Azerbaijan", "Birinci Dasta")).toBe(false);
    expect(isEuropeanTopTwoLeague("Belarus", "1. Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Belarus", "Second League - Group A")).toBe(false);
    // Country-specific third-tier labels must not pass broad generic aliases.
    expect(isEuropeanTopTwoLeague("Scotland", "Football League - Lowland League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Scotland", "Football League - Highland League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Turkey", "2. Lig")).toBe(false);
    expect(isEuropeanTopTwoLeague("Denmark", "2. Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("Norway", "2. Division - Group 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Sweden", "Division 1")).toBe(false);
    expect(isEuropeanTopTwoLeague("Sweden", "Division 2 - Norra Götaland")).toBe(false);
    expect(isEuropeanTopTwoLeague("Belarus", "2. Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("Albania", "2nd Division - Group A")).toBe(false);
    expect(isEuropeanTopTwoLeague("Croatia", "Second NL")).toBe(false);
    expect(isEuropeanTopTwoLeague("Estonia", "Esiliiga B")).toBe(false);
    expect(isEuropeanTopTwoLeague("Greece", "Football League")).toBe(false);
    expect(isEuropeanTopTwoLeague("SCO", "Football League - Lowland League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Türkiye", "2. Lig")).toBe(false);
    expect(isEuropeanTopTwoLeague("Türkiye", "1. Lig")).toBe(false);
    expect(isEuropeanTopTwoLeague("Bosnia", "Premijer Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Bosnia", "1st League - FBiH")).toBe(true);
    expect(isEuropeanTopTwoLeague("Bosnia", "1st League - RS")).toBe(true);
    expect(isEuropeanTopTwoLeague("Czechia", "Czech Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Czech Republic", "Czech Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Croatia", "HNL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Finland", "Ykkösliiga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Kosovo", "Liga e Parë")).toBe(true);
    expect(isEuropeanTopTwoLeague("Lithuania", "1 Lyga")).toBe(true);
    expect(isEuropeanTopTwoLeague("San Marino", "Campionato")).toBe(true);
    expect(isEuropeanTopTwoLeague("Slovenia", "1. SNL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Slovenia", "2. SNL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Croatia", "Second NL")).toBe(false);
    expect(isEuropeanTopTwoLeague("Finland", "Kakkonen")).toBe(false);
    expect(isEuropeanTopTwoLeague("Slovenia", "3. SNL East")).toBe(false);
    // Empty alternatives in an allowlist regex must never admit arbitrary provider labels.
    expect(isEuropeanTopTwoLeague("Belgium", "Provincial - Oost-Vlaanderen")).toBe(false);
    expect(isEuropeanTopTwoLeague("Belgium", "Unknown Regional Competition")).toBe(false);
    expect(isEuropeanTopTwoLeague("Macedonia", "First League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Macedonia", "Second League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Georgia", "Erovnuli Liga")).toBe(false);
    expect(isEuropeanTopTwoLeague("Georgia", "Erovnuli Liga 2")).toBe(false);
    // OpenMatchday's legacy tier helper stays tier 1/2; app eligibility below includes all senior tiers.
    expect(isEuropeanTopTwoLeague("World", "UEFA Nations League")).toBe(false);
    expect(isEuropeanTopTwoLeague("World", "UEFA Champions League")).toBe(false);
    expect(isEuropeanTopTwoLeague("France", "National 2 - Group C")).toBe(false);
    expect(isEuropeanTopTwoLeague("France", "National 3 - Group C")).toBe(false);
    expect(isEuropeanTopTwoLeague("France", "Ligue 2")).toBe(true);
    expect(isEuropeanTopTwoLeague("England", "Championship")).toBe(true);
    expect(isEuropeanTopTwoLeague("TUR", "2. Lig")).toBe(false);
    expect(isEuropeanTopTwoLeague("DNK", "2. Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("SWE", "Division 1")).toBe(false);
    // The actual tier-two names in those countries remain eligible.
    expect(isEuropeanTopTwoLeague("Scotland", "Championship")).toBe(true);
    expect(isEuropeanTopTwoLeague("Turkey", "1. Lig")).toBe(false);
    expect(isEuropeanTopTwoLeague("Denmark", "1. Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Norway", "1. Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Sweden", "Superettan")).toBe(true);
    expect(isEuropeanTopTwoLeague("Belarus", "1. Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Albania", "1st Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Croatia", "First NL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Estonia", "Esiliiga A")).toBe(true);
    expect(isEuropeanTopTwoLeague("Greece", "Super League 2")).toBe(true);
    expect(isEuropeanTopTwoLeague("Ukraine", "Druha Liga")).toBe(false);
    expect(isEuropeanTopTwoLeague("Italy", "Serie C - Girone B")).toBe(false);
    expect(isEuropeanTopTwoLeague("Italy", "Serie D - Championship Round")).toBe(false);
    expect(isEuropeanTopTwoLeague("Sweden", "Damallsvenskan")).toBe(false);
    expect(isEuropeanTopTwoLeague("England", "Premier League - Summer Series")).toBe(false);
    expect(isEuropeanTopTwoLeague("England", "Premier League Cup")).toBe(false);
    expect(isEuropeanTopTwoLeague("Germany", "Frauen Bundesliga")).toBe(false);
    expect(isEuropeanTopTwoLeague("Italy", "Serie A Femminile")).toBe(false);
    expect(isEuropeanTopTwoLeague("World", "UEFA Nations League")).toBe(false);
    expect(isEuropeanTopTwoLeague("World", "UEFA Nations League - League B")).toBe(false);
    expect(isEuropeanTopTwoLeague("World", "UEFA U21 Championship - Qualification")).toBe(false);
    const eligibleBase = { country: "Ukraine", competition: "Persha Liga", league: null, gender: "men" as const, home_team: "UCSA", away_team: "Polissya" };
    expect(isEligibleEuropeanMatch(eligibleBase)).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, gender: null })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Bosnia", competition: "1st League - RS" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Bulgaria", competition: "Third League - Northeast" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "France", competition: "National 2 - Group C", home_team: "Andrezieux", away_team: "Chateauroux" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Czech Republic", competition: "3. liga - CFL B", home_team: "Pardubice", away_team: "Horni Redice" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "National League - North", home_team: "Oxford City", away_team: "Macclesfield" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Scotland", competition: "Football League - Lowland League", home_team: "Brechin", away_team: "Stirling University" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "EFL Trophy" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "Premier League", gender: "women" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "Premier League", home_team: "Arsenal U21" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "Premier League", home_team: "Arsenal B" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "World", competition: "UEFA Nations League" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Czech Republic", competition: "3. liga - CFL B", home_team: "Pardubice II", away_team: "Horní Ředice" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Scotland", competition: "Football League - Lowland League", home_team: "Newton Stewart", away_team: "Celtic II" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Bulgaria", competition: "efbet League" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Lithuania", competition: "TOPLYGA" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Moldova", competition: "Liga 7777" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Israel", competition: "Ligat Winner" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Faroe Islands", competition: "Meistaradeildin menn" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Iceland", competition: "Lengjudeild karla" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Montenegro", competition: "Meridianbet 1. CFL" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "North Macedonia", competition: "Prva MFL" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Bosnia and Herzegovina", competition: "WWIN Liga Bosne i Hercegovine" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Albania", competition: "Abissnet Superiore" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Bosnia & Herzegovina", competition: "WWIN Liga Bosne i Hercegovine" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Luxembourg", competition: "BGL Ligue" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Malta", competition: "VBet Malta Premier League" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Kosovo", competition: "Albi Mall Superliga" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Andorra", competition: "Lliga Multisegur Assegurances" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Andorra", competition: "Lliga Grup Pirineu" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Georgia", competition: "Erovnuli Liga 2" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, away_team: "Polissya II" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, away_team: "Polissya B" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Poland", competition: "III Liga - Group 3", home_team: "Barycz Sułów", away_team: "Polonia Nysa" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Poland", competition: "III Liga - Group 3", home_team: "Barycz Sułów II", away_team: "Polonia Nysa" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Sweden", competition: "Division 1", home_team: "Häcken W", away_team: "Rosengård" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, home_team: "Real Madrid Castilla" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, home_team: "Celta Fortuna" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, home_team: "Valencia Mestalla" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, home_team: "Betis Deportivo" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, home_team: "Sevilla Atletico" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, gender: "women" })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Italy", competition: "Serie C" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Italy", competition: "Serie D - Championship Round" })).toBe(true);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "Sweden", competition: "Damallsvenskan", gender: null })).toBe(false);
    expect(isEligibleEuropeanMatch({ ...eligibleBase, country: "England", competition: "Premier League - Summer Series" })).toBe(false);
    // OpenMatchday's source folder is authoritative tier metadata; display names
    // are intentionally not required to match the app's legacy league alias list.
    const openMatchdayBase = {
      ...eligibleBase,
      source: "OpenMatchday",
      external_id: "om:BEL_1_pro-league:2026-11-17:club-a:club-b",
      competition: "Belgian Pro League",
      country: "Belgium",
    };
    expect(isEligibleEuropeanMatch(openMatchdayBase)).toBe(true);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      country: "Sweden",
      competition: "Damallsvenskan",
      external_id: "om:SWE_1_damallsvenskan:2026-11-17:club-a:club-b",
    })).toBe(false);
    // An explicit OpenMatchday tier folder must not override the geographic country boundary.
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      country: "ISR",
      competition: "Liga Leumit",
      external_id: "om:ISR_2_liga-leumit:2026-11-17:club-a:club-b",
    })).toBe(false);
    // FootyNomad's Northern Ireland Championship is a valid domestic second tier.
    expect(isEligibleEuropeanMatch({
      ...eligibleBase,
      country: "Northern Ireland",
      competition: "Championship",
      source: "FootyNomad",
      external_id: "fn:nifl-championship-2026-11-17",
    })).toBe(true);
    expect(isEligibleEuropeanMatch({
      ...eligibleBase,
      country: "England",
      competition: "National League - North",
      source: "FootyNomad",
      external_id: "fn:eng-national-league-north-2026-11-17",
    })).toBe(true);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:BEL_2_challenger-pro-league:2026-11-17:club-a:club-b",
      competition: "Belgian Challenger Pro League",
    })).toBe(true);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:ENG_2_2026-27:2026-11-17:club-a:club-b",
      competition: "Championship",
      country: "England",
    })).toBe(true);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:ENG_3_2026-27:2026-11-17:club-a:club-b",
      competition: "Premier League",
      country: "England",
    })).toBe(false);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:UEFA_1_champions-league:2026-11-17:club-a:club-b",
      competition: "UEFA Champions League",
      country: "UEFA",
    })).toBe(false);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:BEL_CUP_belgian-cup:2026-11-17:club-a:club-b",
      competition: "Belgian Cup",
    })).toBe(false);
    expect(isEligibleEuropeanMatch({
      ...openMatchdayBase,
      external_id: "om:BEL_2_womens-super-league:2026-11-17:club-a:club-b",
      competition: "Women's Super League",
    })).toBe(false);
    expect(isEuropeanTopTwoLeague("Austria", "Austrian 2. Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Netherlands", "Eerste Divisie")).toBe(true);
    expect(isEuropeanTopTwoLeague("Turkey", "TFF First League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Poland", "I Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Romania", "Liga II")).toBe(true);
    expect(isEuropeanTopTwoLeague("Switzerland", "Challenge League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Czechia", "FNL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Denmark", "1. Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Estonia", "Esiliiga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Finland", "Ykkosliiga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Portugal", "Liga Portugal 2")).toBe(true);
    expect(isEuropeanTopTwoLeague("Israel", "Liga Leumit")).toBe(false);
    expect(isEuropeanTopTwoLeague("Israel", "Winner League")).toBe(false);
    expect(isEuropeanTopTwoLeague("Faroe Islands", "Meistaradeildin menn")).toBe(true);
    expect(isEuropeanTopTwoLeague("Faroe Islands", "1. deild menn")).toBe(true);
    expect(isEuropeanTopTwoLeague("Iceland", "Lengjudeild karla")).toBe(true);
    expect(isEuropeanTopTwoLeague("Montenegro", "Meridianbet 1. CFL")).toBe(true);
    expect(isEuropeanTopTwoLeague("North Macedonia", "Prva MFL")).toBe(true);
    expect(isEuropeanTopTwoLeague("Bosnia and Herzegovina", "WWIN Liga Bosne i Hercegovine")).toBe(true);
    expect(isEuropeanTopTwoLeague("Albania", "Abissnet Superiore")).toBe(true);
    expect(isEuropeanTopTwoLeague("Luxembourg", "BGL Ligue")).toBe(true);
    expect(isEuropeanTopTwoLeague("Luxembourg", "Promotion d'Honneur")).toBe(true);
    expect(isEuropeanTopTwoLeague("Malta", "VBet Malta Premier League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Kosovo", "Albi Mall Superliga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Andorra", "Lliga Multisegur Assegurances")).toBe(true);
    expect(isEuropeanTopTwoLeague("Andorra", "Lliga Grup Pirineu")).toBe(true);
    expect(isEuropeanTopTwoLeague("Georgia", "Erovnuli Liga 2")).toBe(false);
    expect(isEuropeanTopTwoLeague("Azerbaijan", "Birinci Liqa")).toBe(false);
    expect(isEuropeanTopTwoLeague("Belarus", "Vysshaya Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Belarus", "Pervaya Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Israel", "Liga Leumit")).toBe(false);
    expect(isEuropeanTopTwoLeague("Kazakhstan", "First Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("Bosnia and Herzegovina", "Prva Liga Republike Srpske")).toBe(true);
    expect(isEuropeanTopTwoLeague("Bulgaria", "Second Professional Football League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Bulgaria", "efbet League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Lithuania", "TOPLYGA")).toBe(true);
    expect(isEuropeanTopTwoLeague("Cyprus", "Cyprus Second Division")).toBe(false);
    expect(isEuropeanTopTwoLeague("Ireland", "League of Ireland First Division")).toBe(true);
    expect(isEuropeanTopTwoLeague("Northern Ireland", "NIFL Championship")).toBe(true);
    expect(isEuropeanTopTwoLeague("Latvia", "1. Liga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Lithuania", "I Lyga")).toBe(true);
    expect(isEuropeanTopTwoLeague("Luxembourg", "Division of Honour")).toBe(true);
    expect(isEuropeanTopTwoLeague("Malta", "Challenge League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Moldova", "Liga 1")).toBe(true);
    expect(isEuropeanTopTwoLeague("Moldova", "Liga 7777")).toBe(true);
    expect(isEuropeanTopTwoLeague("Israel", "Ligat Winner")).toBe(false);
    expect(isEuropeanTopTwoLeague("Montenegro", "Second League")).toBe(true);
    expect(isEuropeanTopTwoLeague("Norway", "OBOS-ligaen")).toBe(true);
    expect(isEuropeanTopTwoLeague("Wales", "Cymru North")).toBe(true);
    expect(isEuropeanTopTwoLeague("Wales", "Cymru South")).toBe(true);
    expect(isEuropeanTopTwoLeague("Gibraltar", "Gibraltar Football League")).toBe(true);
    expect(isEuropeanTopTwoLeague("England", "Premier League 2")).toBe(false);
    expect(isEuropeanTopTwoLeague("Germany", "Regionalliga Bayern")).toBe(false);
    expect(isEuropeanTopTwoLeague("England", "League One")).toBe(false);
    expect(isEuropeanTopTwoLeague("England", "Premier League 2")).toBe(false);
    expect(isEuropeanTopTwoLeague("Germany", "3. Liga")).toBe(false);
    expect(isEuropeanTopTwoLeague("Spain", "Tercera División RFEF - Group 13")).toBe(false);
    expect(isEuropeanTopTwoLeague("Bulgaria", "Third League - Southwest")).toBe(false);
    expect(isEuropeanTopTwoLeague("England", "Non League Premier - Southern South")).toBe(false);
    expect(isEuropeanTopTwoLeague("Germany", "Oberliga - Rheinland-Pfalz / Saar")).toBe(false);
    expect(isEuropeanTopTwoLeague("Germany", "Regionalliga - Nord")).toBe(false);
    expect(isEuropeanTopTwoLeague("Poland", "III Liga - Group 3")).toBe(false);
    expect(isEuropeanTopTwoLeague("Italy", "Serie C")).toBe(false);
    expect(isEuropeanTopTwoLeague("Ukraine", "Druha Liga")).toBe(false);
  });
});

describe("pick validation", () => {
  it("safely rejects missing or unknown market values from legacy rows", () => {
    expect(isValidPick(undefined, "1")).toBe(false);
    expect(isValidPick(null, "1X")).toBe(false);
    expect(isValidPick("UNKNOWN" as never, "1")).toBe(false);
    expect(isValidPick("1X2", "1")).toBe(true);
  });
});

describe("probability quality", () => {
  it("calculates binary Brier score, log loss and calibration gap on verified settled events", () => {
    const rows = [
      { probability: 80, settlement_status: "won", verified: true },
      { probability: 60, settlement_status: "lost", verified: true },
      { probability: 99, settlement_status: "won", verified: false },
      { probability: 40, settlement_status: "void", verified: true },
    ] as const;
    const quality = probabilityQuality(rows as never);
    expect(quality.sample).toBe(2);
    expect(quality.brier).toBeCloseTo(0.2, 8);
    expect(quality.logLoss).toBeCloseTo((-Math.log(0.8) - Math.log(0.4)) / 2, 8);
    expect(quality.averageProbability).toBeCloseTo(0.7, 8);
    expect(quality.observedRate).toBeCloseTo(0.5, 8);
    expect(quality.calibrationGap).toBeCloseTo(0.2, 8);
  });

  it("returns null metrics when there are no verified settled forecasts", () => {
    expect(probabilityQuality([])).toEqual({
      sample: 0, brier: null, logLoss: null, averageProbability: null, observedRate: null, calibrationGap: null,
    });
  });

  it("rejects out-of-range probabilities", () => {
    const quality = probabilityQuality([
      { probability: 120, settlement_status: "won", verified: true },
    ] as never);
    expect(quality.sample).toBe(0);
  });
});

describe("multiclass 1X2 quality", () => {
  const rows = [
    { match_id: "m1", market: "1X2", selection: "1", probability: 60, settlement_status: "won", verified: true },
    { match_id: "m1", market: "1X2", selection: "X", probability: 25, settlement_status: "lost", verified: true },
    { match_id: "m1", market: "1X2", selection: "2", probability: 15, settlement_status: "lost", verified: true },
  ] as const;

  it("calculates the full three-class Brier and log loss from a complete verified match", () => {
    const quality = multiclass1X2Quality(rows as never);
    expect(quality.sample).toBe(1);
    expect(quality.brier).toBeCloseTo(0.245, 8);
    expect(quality.logLoss).toBeCloseTo(-Math.log(0.6), 8);
    expect(quality.averageProbability).toEqual({ "1": 0.6, X: 0.25, "2": 0.15 });
    expect(quality.observedRate).toEqual({ "1": 1, X: 0, "2": 0 });
  });

  it("excludes incomplete, unverified, contradictory and non-normalized matches", () => {
    const incomplete = rows.slice(0, 2);
    const unverified = rows.map((row, index) => index === 1 ? { ...row, verified: false } : row);
    const contradictory = rows.map((row, index) => index === 1 ? { ...row, settlement_status: "won" } : row);
    const notNormalized = rows.map((row, index) => index === 0 ? { ...row, probability: 70 } : row);
    for (const sample of [incomplete, unverified, contradictory, notNormalized]) {
      expect(multiclass1X2Quality(sample as never).sample).toBe(0);
      expect(multiclass1X2Quality(sample as never).brier).toBeNull();
    }
  });

  it("does not pool other markets into 1X2 scoring", () => {
    const dc = rows.map((row) => ({ ...row, market: "DOUBLE_CHANCE" }));
    expect(multiclass1X2Quality(dc as never).sample).toBe(0);
  });
});

describe("probability quality by selection", () => {
  it("keeps selections separate so different markets are not pooled into one misleading score", () => {
    const rows = [
      { selection: "1X", probability: 80, settlement_status: "won", verified: true },
      { selection: "1X", probability: 60, settlement_status: "lost", verified: true },
      { selection: "X2", probability: 70, settlement_status: "won", verified: true },
      { selection: "—", probability: 99, settlement_status: "won", verified: true },
    ] as const;
    const grouped = probabilityQualityBySelection(rows as never);
    expect(grouped).toHaveLength(2);
    expect(grouped.find((row) => row.selection === "1X")?.sample).toBe(2);
    expect(grouped.find((row) => row.selection === "X2")?.sample).toBe(1);
  });
});

describe("fresh bookmaker quote validation", () => {
  const now = Date.parse("2026-11-16T12:00:00.000Z");
  const fresh = {
    odds_source: "MoviOdds",
    odds_bookmaker: "Bwin Belgium",
    odds_captured_at: "2026-11-16T11:30:00.000Z",
    odds_provider_polled_at: "2026-11-16T11:30:00.000Z",
    odds_price_timestamp: "2026-11-16T11:15:00.000Z",
    odds_phase: "prematch",
    odds_suspended: false,
    odds_status: "CONFIRMED",
  };
  it("accepts a recent, sourced, unsuspended prematch quote", () => {
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: fresh }), now)).toBe(true);
  });
  it("accepts other named bookmakers when the quote is otherwise fresh", () => {
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 2.1, { data_coverage: { ...fresh, odds_bookmaker: "bet365" } }), now)).toBe(true);
  });
  it("rejects missing source/time, stale, suspended and in-play quotes", () => {
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: { ...fresh, odds_captured_at: "2026-11-16T05:00:00.000Z" } }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: { ...fresh, odds_status: "SUSPENDED", odds_suspended: true } }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: { ...fresh, odds_phase: "inplay" } }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: { ...fresh, odds_captured_at: "2026-11-16T12:05:00.000Z" } }), now)).toBe(false);
  });
  it("rejects provider prices with missing or future poll/price timestamps", () => {
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 2.1, {
      data_coverage: { ...fresh, odds_provider_polled_at: undefined },
    }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 2.1, {
      data_coverage: { ...fresh, odds_price_timestamp: undefined },
    }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 2.1, {
      data_coverage: { ...fresh, odds_price_timestamp: "2026-11-16T12:05:00.000Z" },
    }), now)).toBe(false);
  });
    it("allows a manual price only when its source timestamp is recent", () => {
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 2.1, { data_coverage: { ...fresh, odds_source: "manual", odds_source_url: "https://www.bwin.be/" } }), now)).toBe(true);
  });
  it("keeps an old locked quote as history but rejects it as a fresh decision price", () => {
    const locked = {
      ...fresh,
      odds_captured_at: "2026-11-15T08:00:00.000Z",
      odds_provider_polled_at: "2026-11-15T08:00:00.000Z",
      odds_price_timestamp: "2026-11-15T08:00:00.000Z",
      odds_locked: true,
      odds_lock_policy: "FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
      odds_locked_at: "2026-11-15T08:00:02.000Z",
    };
    const historicPrediction = prediction("p", "m1", 1.8, { data_coverage: locked });
    expect(historicPrediction.odds).toBe(1.8);
    expect(historicPrediction.data_coverage?.["odds_locked"]).toBe(true);
    expect(historicPrediction.data_coverage?.["odds_captured_at"]).toBe("2026-11-15T08:00:00.000Z");
    expect(hasFreshConfirmedOdds(historicPrediction, now)).toBe(false);
  });

  it("accepts a recently captured and polled OddsPapi offer with an older last-change timestamp", () => {
    const oddspapi = {
      ...fresh,
      odds_source: "OddsPapi",
      odds_captured_at: "2026-11-16T11:55:00.000Z",
      odds_provider_polled_at: "2026-11-16T11:55:00.000Z",
      odds_price_timestamp: "2026-11-14T11:55:00.000Z",
    };
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 1.9, { data_coverage: oddspapi }), now)).toBe(true);
  });
  it("does not allow stale prices to bypass freshness without a valid lock record", () => {
    const stale = { ...fresh, odds_captured_at: "2026-11-15T08:00:00.000Z" };
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, { data_coverage: stale }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, {
      data_coverage: { ...stale, odds_locked: true, odds_lock_policy: "OTHER", odds_locked_at: "2026-11-15T08:00:02.000Z" },
    }), now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p", "m1", 90, {
      data_coverage: { ...stale, odds_provider_polled_at:"2026-11-15T08:00:00.000Z", odds_price_timestamp:"2026-11-15T08:00:00.000Z", odds_locked: true, odds_lock_policy: "FIRST_CONFIRMED_PREMATCH_SNAPSHOT", odds_locked_at: "2026-11-16T13:00:00.000Z" },
    }), now)).toBe(false);
  });
});



describe("prediction evidence and payout quote gates", () => {
  it("requires provenance, coverage and ten prior matches per team for EUROPA coupon eligibility", () => {
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82))).toBe(true);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_coverage: { model_source_type:"BASELINE_ONLY", model_coverage:100, home_history_matches:10, away_history_matches:10 } }))).toBe(false);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_coverage: { model_source_type:"PARTIAL_VERIFIED_HISTORY", model_coverage:54, home_history_matches:10, away_history_matches:10 } }))).toBe(false);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_coverage: { model_source_type:"PARTIAL_VERIFIED_HISTORY", model_coverage:60, home_history_matches:2, away_history_matches:2 } }))).toBe(false);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_coverage: { model_source_type:"MARKET_ODDS_MODEL", model_coverage:60, market_odds:true, odds_status:"CONFIRMED", odds_phase:"prematch", odds_suspended:false, odds_bookmaker:"Bwin", odds_source:"Bwin" } }))).toBe(true);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_coverage: { model_source_type:"MARKET_ODDS_MODEL", model_coverage:60, market_odds:true, odds_status:"CONFIRMED", odds_phase:"prematch", odds_suspended:false, odds_bookmaker:"bet365", odds_source:"API-Football" } }))).toBe(true);
    const globalBetaOnly = prediction("global-p","global-m1",90,{
      data_coverage:{
        global_analysis_only:true,
        model_source_type:"D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA",
        model_coverage:90,
        home_history_matches:12,
        away_history_matches:12,
        market_odds:true,
        odds_status:"CONFIRMED",
        odds_phase:"prematch",
        odds_suspended:false,
        odds_bookmaker:"Bwin",
        odds_source:"Bwin",
      },
    });
    expect(hasSufficientPredictionEvidence(globalBetaOnly)).toBe(false);
    expect(isEligibleCouponPrediction(globalBetaOnly)).toBe(false);
    const marketConsensus = prediction("p","m1",95.4,{ data_source:"StrikerAPI_ODDS", confidence:"75.00", rationale:"Konsensus rynkowy z 7 znormalizowanych źródeł; oczekuje na kurs Bwin Belgium.", data_coverage:{books:7,normalised:true,competition:"Bundesliga"} });
    // Generic provenance may be sufficient for display, but market consensus
    // alone must not bypass the new EUROPA ten-match coupon history rule.
    expect(hasSufficientPredictionEvidence(marketConsensus)).toBe(true);
    expect(isEligibleCouponPrediction(marketConsensus)).toBe(false);
    const marketConsensusWithHistory = prediction("p","m1",95.4,{
      data_source:"StrikerAPI_ODDS",
      confidence:"75.00",
      rationale:"Konsensus rynkowy z 7 znormalizowanych źródeł; oczekuje na kurs Bwin Belgium.",
      data_coverage:{books:7,normalised:true,competition:"Bundesliga",fixture_scope:"europe",home_history_matches:10,away_history_matches:10},
    });
    expect(isEligibleCouponPrediction(marketConsensusWithHistory)).toBe(true);
    expect(hasFreshConfirmedOdds(marketConsensus,Date.parse("2026-11-19T12:00:00.000Z"))).toBe(false);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",95,{ data_source:"StrikerAPI_ODDS", confidence:"75.00", data_coverage:{books:2,normalised:true} }))).toBe(false);
    expect(hasSufficientPredictionEvidence(prediction("p","m1",82,{ data_source:"", rationale:"" }))).toBe(false);
  });

  it("validates manual source URLs and six-hour timestamps", () => {
    const now = Date.parse("2026-11-16T12:00:00.000Z");
    expect(isValidOddsSourceUrl("https://www.bwin.be/")).toBe(true);
    expect(isValidOddsSourceUrl("ftp://example.com/")).toBe(false);
    expect(isValidOddsSourceUrl("javascript:alert(1)")).toBe(false);
    expect(isFreshOddsTimestamp("2026-11-16T11:30:00.000Z",now)).toBe(true);
    expect(isFreshOddsTimestamp("2026-11-16T05:00:00.000Z",now)).toBe(false);
    expect(isFreshOddsTimestamp("2026-11-16T12:05:00.000Z",now)).toBe(false);
  });

  it("rejects manual payout quotes without bookmaker, valid URL, or confirmed status", () => {
    const now = Date.parse("2026-11-16T12:00:00.000Z");
    const manual = { odds_source:"manual",odds_bookmaker:"Bwin",odds_source_url:"https://www.bwin.be/",odds_captured_at:"2026-11-16T11:30:00.000Z",odds_phase:"prematch",odds_suspended:false,odds_status:"CONFIRMED" };
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:manual}),now)).toBe(true);
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:{...manual,odds_bookmaker:"bet365"}}),now)).toBe(true);
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:{...manual,odds_bookmaker:""}}),now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:{...manual,odds_source_url:""}}),now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:{...manual,odds_status:"MISSING"}}),now)).toBe(false);
    expect(hasFreshConfirmedOdds(prediction("p","m1",2.1,{data_coverage:{...manual,odds_source:"TIPSAUDIT_FAIR_MARKET"}}),now)).toBe(false);
  });
});

describe("manual odds promotion", () => {
  const now = Date.parse("2026-11-10T12:00:00.000Z");
  const manualQuote = {
    odds: 1.8,
    bookmaker: "Bwin Belgium",
    captured_at: "2026-11-10T11:30:00.000Z",
    source_url: "https://www.bwin.be/",
  };
  const eligible = prediction("p", "m1", 82, {
    verdict: "ODRZUCONY",
    rejection_reason: "Brak aktualnego, potwierdzonego kursu dla tego rynku i typu.",
    odds: null,
    data_source: "MONEYBALL_VERIFIED_HISTORY",
    rationale: "Model oparty na historii obu drużyn.",
    data_coverage: {
      model_coverage: 60,
      model_source_type: "PARTIAL_VERIFIED_HISTORY",
      home_history_matches: 10,
      away_history_matches: 10,
      market_odds: false,
    },
  });

  it("recognizes both current and legacy missing-odds reason text", () => {
    expect(isMissingOddsRejectionReason("Brak aktualnego, potwierdzonego kursu dla tego rynku i typu.")).toBe(true);
    expect(isMissingOddsRejectionReason("Brak potwierdzonego kursu.")).toBe(true);
    expect(isMissingOddsRejectionReason("Prawdopodobieństwo poniżej progu.")).toBe(false);
  });

  it("promotes only a qualified, upcoming model pick when the new manual quote is passed into the gate", () => {
    expect(canPromoteManualOdds(eligible, match("m1"), now, manualQuote)).toBe(true);
    expect(canPromoteManualOdds(eligible, match("m1"), now)).toBe(false);
  });

  it("does not use the uncalibrated confidence field as a gate", () => {
    expect(canPromoteManualOdds({ ...eligible, confidence: null }, match("m1"), now, manualQuote)).toBe(true);
  });

  it("does not allow confirmed market odds to replace the ten-match EUROPA history requirement", () => {
    const shortHistory = { ...eligible, data_coverage: { ...eligible.data_coverage, home_history_matches: 9, away_history_matches: 10 } };
    expect(canPromoteManualOdds(shortHistory, match("m1"), now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds(shortHistory, match("m1"), now)).toBe(false);
    expect(canPromoteManualOdds(eligible, match("m1"), now, manualQuote)).toBe(true);
  });

  it("rejects weak coverage, baseline-only, unapproved or stale quotes and other rejection reasons", () => {
    expect(canPromoteManualOdds({ ...eligible, data_coverage: { ...eligible.data_coverage, model_coverage: 45 } }, match("m1"), now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds({ ...eligible, data_coverage: { ...eligible.data_coverage, model_source_type: "BASELINE_ONLY" } }, match("m1"), now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds({ ...eligible, rejection_reason: "Prawdopodobieństwo poniżej progu." }, match("m1"), now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds(eligible, match("m1"), now, { ...manualQuote, bookmaker: "bet365" })).toBe(true);
    expect(canPromoteManualOdds(eligible, match("m1"), now, { ...manualQuote, captured_at: "2026-11-10T04:00:00.000Z" })).toBe(false);
    expect(canPromoteManualOdds(eligible, match("m1"), now, { ...manualQuote, source_url: "javascript:alert(1)" })).toBe(false);
  });

  it("rejects out-of-scope, live and already-started fixtures", () => {
    expect(canPromoteManualOdds(eligible, { ...match("m1"), competition: "UEFA Nations League", country: "World" }, now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds(eligible, { ...match("m1"), status: "live" }, now, manualQuote)).toBe(false);
    expect(canPromoteManualOdds(eligible, { ...match("m1"), kickoff_at: "2026-11-10T11:59:00.000Z" }, now, manualQuote)).toBe(false);
  });
});

describe("coupon candidates", () => {
  const now = Date.parse("2026-11-10T12:00:00Z");
  it("requires probability strictly above 65%", () => {
    expect(isCouponCandidate(prediction("p", "m1", 65), match("m1"), now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 65.1), match("m1"), now)).toBe(true);
  });
  it("rejects European coupon candidates with only nine verified matches for either team", () => {
    const nineHome = prediction("nine-home", "m1", 90, {
      data_coverage: { model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 75, home_history_matches: 9, away_history_matches: 10 },
    });
    const nineAway = prediction("nine-away", "m2", 90, {
      data_coverage: { model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 75, home_history_matches: 10, away_history_matches: 9 },
    });
    const tenEach = prediction("ten-each", "m3", 90, {
      data_coverage: { model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 75, home_history_matches: 10, away_history_matches: 10 },
    });
    expect(isCouponCandidate(nineHome, match("m1"), now)).toBe(false);
    expect(isCouponCandidateForFreshQuote(nineHome, match("m1"), now)).toBe(false);
    expect(isCouponCandidate(nineAway, match("m2"), now)).toBe(false);
    expect(isCouponCandidateForFreshQuote(nineAway, match("m2"), now)).toBe(false);
    expect(isCouponCandidate(tenEach, match("m3"), now)).toBe(true);
    expect(isCouponCandidateForFreshQuote(tenEach, match("m3"), now)).toBe(true);
  });
  it("rejects ODRZUCONY predictions", () => {
    expect(isCouponCandidate(prediction("p", "m1", 90, { verdict: "ODRZUCONY" }), match("m1"), now)).toBe(false);
  });
  it("allows only missing-odds and scan-time EV rejections to be retried with a fresh provider quote", () => {
    const noOdds = prediction("no-odds", "m1", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
    });
    const lowEv = prediction("low-ev", "m2", 78, {
      verdict: "ODRZUCONY",
      rejection_reason: "EV modelu jest niższe niż wymagane +3%.",
    });
    const verboseLowEv = prediction("verbose-low-ev", "m5", 78, {
      verdict: "ODRZUCONY",
      rejection_reason: "Świeży kurs istnieje, ale EV modelu jest niższe niż wymagane +3%.",
    });
    const lowProbability = prediction("low-p", "m3", 65, {
      verdict: "ODRZUCONY",
      rejection_reason: "Prawdopodobieństwo modelu nie przekracza 65%.",
    });
    const poorHistory = prediction("poor-history", "m4", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Za mało zweryfikowanej historii: wymagane minimum 10 meczów każdej drużyny.",
      data_coverage: { model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 30, home_history_matches: 2, away_history_matches: 3 },
    });
    expect(isCouponCandidateForFreshQuote(noOdds, match("m1"), now)).toBe(true);
    expect(isCouponCandidateForFreshQuote(lowEv, match("m2"), now)).toBe(true);
    expect(isCouponCandidateForFreshQuote(verboseLowEv, match("m5"), now)).toBe(true);
    expect(isCouponCandidateForFreshQuote(lowProbability, match("m3"), now)).toBe(false);
    expect(isCouponCandidateForFreshQuote(poorHistory, match("m4"), now)).toBe(false);
    expect(isCouponCandidate(noOdds, match("m1"), now)).toBe(false);
  });
  it("rejects women competitions and non-men fixtures", () => {
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), competition: "Frauen Bundesliga" }, now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), gender: "women" }, now)).toBe(false);
  });
  it("only accepts scheduled fixtures, never TBD, live, postponed or finished matches", () => {
    for (const status of ["time_to_be_defined", "live", "finished", "postponed", "cancelled", "unknown"] as const) {
      expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), status: status as Match["status"] }, now)).toBe(false);
    }
  });
  it("deduplicates provider ID variants for the same Brussels-day fixture", () => {
    const base = {
      owner_id: "owner", scan_run_id: null, source: "FootyNomad", competition: "Liga E Pare",
      country: "Kosovo", gender: "men" as const, home_team: "Trepça Mitrovicë", away_team: "2 Korriku",
      kickoff_at: "2026-11-16T12:00:00.000Z", kickoff_date: "2026-11-16", status: "finished" as const,
      created_at: "2026-11-15T01:00:00.000Z",
    };
    const oldRow = { ...base, id: "old", external_id: "1572681-trep-a-mitrovic-vs-2-korriku", updated_at: "2026-11-16T16:35:00.000Z" } as Match;
    const canonicalRow = { ...base, id: "canonical", external_id: "1572681", updated_at: "2026-11-16T22:25:00.000Z" } as Match;
    const other = { ...base, id: "other", home_team: "Prishtina", external_id: "other", kickoff_at: "2026-11-16T14:00:00.000Z" } as Match;
    const result = dedupeEuropeanMatches([oldRow, canonicalRow, other]);
    expect(result).toHaveLength(2);
    expect(result.map((match) => match.id)).toContain("canonical");
    expect(result.map((match) => match.id)).not.toContain("old");
  });

  it("rejects reserve and B teams even when the fixture feed labels them as men's", () => {
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), home_team: "UCSA", away_team: "Polissya II" }, now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), away_team: "Celta de Vigo II" }, now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), away_team: "Bayern Munich B" }, now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), away_team: "RC Celta Fortuna" }, now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), away_team: "Real Madrid Castilla" }, now)).toBe(false);
  });
  it("rejects started and cancelled matches", () => {
    expect(isCouponCandidate(prediction("p", "m1", 90), match("m1", "2026-11-10T11:00:00Z"), now)).toBe(false);
    expect(isCouponCandidate(prediction("p", "m1", 90), { ...match("m1"), status: "cancelled" }, now)).toBe(false);
  });
});

describe("coupon persistence eligibility", () => {
  it("accepts only pending WYBRANY predictions strictly above 65%", () => {
    expect(isEligibleCouponPrediction(prediction("a", "m1", 65.1))).toBe(true);
    expect(isEligibleCouponPrediction(prediction("b", "m2", 65))).toBe(false);
    expect(isEligibleCouponPrediction(prediction("c", "m3", 90, { verdict: "ODRZUCONY" }))).toBe(false);
    expect(isEligibleCouponPrediction(prediction("d", "m4", 90, { settlement_status: "won" }))).toBe(false);
    expect(isEligibleCouponPrediction(prediction("e", "m5", 90, { probability: null }))).toBe(false);
  });
  it("does not allow a fresh-price retry to bypass the ten-match EUROPA history gate", () => {
    const tooLittleHistory = prediction("nine-history", "m-nine", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
      data_coverage: { fixture_scope: "europe", model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 80, home_history_matches: 9, away_history_matches: 10 },
    });
    const enoughHistory = prediction("ten-history", "m-ten", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
      data_coverage: { fixture_scope: "europe", model_source_type: "D1_VERIFIED_HISTORY_POISSON", model_coverage: 80, home_history_matches: 10, away_history_matches: 10 },
    });
    expect(isEligibleCouponPredictionForFreshQuote(tooLittleHistory)).toBe(false);
    expect(isEligibleCouponPredictionForFreshQuote(enoughHistory)).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote(tooLittleHistory, true)).toBe(false);
  });
  it("rejects previously selected EUROPA predictions that predate the ten-match rule", () => {
    const oldSelected = prediction("old-europe-pick", "m-old", 88, {
      verdict: "WYBRANY",
      data_coverage: {
        fixture_scope: "europe",
        model_source_type: "D1_VERIFIED_HISTORY_POISSON",
        model_coverage: 90,
        home_history_matches: 9,
        away_history_matches: 10,
      },
    });
    expect(isEligibleCouponPrediction(oldSelected)).toBe(false);
    expect(isEligibleCouponPredictionForFreshQuote(oldSelected)).toBe(false);
  });
  it("allows only provisional odds/EV rejection at the server fresh-quote boundary", () => {
    expect(isEligibleCouponPredictionForFreshQuote(prediction("a", "m1", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
    }))).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote(prediction("a-market-specific", "m1", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
    }))).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote(prediction("b", "m2", 78, {
      verdict: "ODRZUCONY",
      rejection_reason: "EV modelu jest niższe niż wymagane +3%.",
    }))).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote(prediction("b-verbose", "m2", 78, {
      verdict: "ODRZUCONY",
      rejection_reason: "Świeży kurs istnieje, ale EV modelu jest niższe niż wymagane +3%.",
    }))).toBe(true);
    expect(isEligibleCouponPredictionForFreshQuote(prediction("c", "m3", 65, {
      verdict: "ODRZUCONY",
      rejection_reason: "Prawdopodobieństwo modelu nie przekracza 65%.",
    }))).toBe(false);
    expect(isEligibleCouponPredictionForFreshQuote(prediction("d", "m4", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Za mało zweryfikowanej historii.",
    }))).toBe(false);
  });
});

describe("EUROPA retryable prematch price rejection parity", () => {
  it("allows the exact historic-prematch missing-quote reason in the server writer", () => {
    const candidate = prediction("historic-prematch", "historic-match", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.",
      data_coverage: {
        fixture_scope: "europe",
        model_source_type: "D1_VERIFIED_HISTORY_POISSON",
        model_coverage: 80,
        home_history_matches: 10,
        away_history_matches: 10,
      },
    });
    expect(isEligibleCouponPredictionForFreshQuote(candidate)).toBe(true);
    expect(isEligibleCouponPrediction(candidate)).toBe(false);
  });

  it("uses the same reason on the browser candidate-selection path", () => {
    const now = Date.parse("2027-01-01T10:00:00.000Z");
    const candidate = prediction("historic-prematch-client", "historic-match-client", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.",
      data_coverage: {
        fixture_scope: "europe",
        model_source_type: "D1_VERIFIED_HISTORY_POISSON",
        model_coverage: 80,
        home_history_matches: 10,
        away_history_matches: 10,
      },
    });
    expect(isCouponCandidateForFreshQuote(
      candidate,
      match("historic-match-client", "2027-01-01T20:00:00.000Z"),
      now,
    )).toBe(true);
  });

  it("does not turn unrelated rejected predictions into coupon candidates", () => {
    const candidate = prediction("unrelated-rejection", "unrelated-match", 82, {
      verdict: "ODRZUCONY",
      rejection_reason: "Niewystarczająca historia drużyny.",
    });
    expect(isEligibleCouponPredictionForFreshQuote(candidate)).toBe(false);
    expect(isCouponCandidateForFreshQuote(
      candidate,
      match("unrelated-match", "2027-01-01T20:00:00.000Z"),
      Date.parse("2027-01-01T10:00:00.000Z"),
    )).toBe(false);
  });
});

describe("coupon builder", () => {
  it("builds exactly 3 distinct matches per coupon and never reuses a match in the batch", () => {
    const candidates = [
      prediction("a", "m1", 90),
      prediction("a2", "m1", 85, { market: "DOUBLE_CHANCE", selection: "1X" }),
      prediction("b", "m2", 88),
      prediction("c", "m3", 86),
      prediction("d", "m4", 84),
      prediction("e", "m5", 82),
      prediction("f", "m6", 80),
      prediction("g", "m7", 79),
      prediction("low", "m8", 65),
    ];
    const batch = buildCouponBatch(candidates, 5);
    expect(batch).toHaveLength(2);
    batch.forEach((coupon) => expect(new Set(coupon.map((leg) => leg.match_id)).size).toBe(3));
    const matchIds = batch.flat().map((leg) => leg.match_id);
    expect(new Set(matchIds).size).toBe(matchIds.length);
    expect(matchIds).not.toContain("m8");
    expect(validateBatch(batch)).toEqual([]);
    expect(validateBatch(batch, 3, true)).toEqual([]);
  });
  it("builds single-pick coupons without repeating a match and keeps the best pick", () => {
    const candidates = [
      prediction("a", "m1", 88),
      prediction("a2", "m1", 91, { market: "DOUBLE_CHANCE", selection: "1X" }),
      prediction("b", "m2", 86),
      prediction("c", "m3", 84),
      prediction("d", "m4", 80),
      prediction("low", "m5", 65),
    ];
    const batch = buildSingleCouponBatch(candidates, 3);
    expect(batch).toHaveLength(3);
    expect(batch.map((coupon) => coupon[0]?.id)).toEqual(["a2", "b", "c"]);
    expect(batch.every((coupon) => coupon.length === 1)).toBe(true);
    expect(validateBatch(batch, 1)).toEqual([]);
  });
  it("returns available complete singles and MEGA coupons when the full daily target cannot be filled", () => {
    const one = [prediction("single", "m1", 88)];
    const five = [
      prediction("a", "m1", 90),
      prediction("b", "m2", 88),
      prediction("c", "m3", 86),
      prediction("d", "m4", 84),
      prediction("e", "m5", 82),
    ];
    expect(buildSingleCouponBatch(one, 3)).toHaveLength(1);
    expect(buildCouponBatch(five, 2)).toHaveLength(1);
    expect(buildCouponBatch(five.slice(0, 2), 2)).toHaveLength(0);
  });
  it("rejects missing or invalid odds for non-test coupon batches", () => {
    const noOdds = [prediction("a", "m1", 90, { odds: null }), prediction("b", "m2", 90), prediction("c", "m3", 90)];
    expect(validateBatch([noOdds], 3, true)).toContain("Kupon 1: Kupon MAIN/MEGA/JACKPOT wymaga potwierdzonego kursu większego niż 1,00 dla każdego zdarzenia.");
    expect(validateBatch([noOdds], 3, false)).toEqual([]);
    expect(validateBatch([[prediction("a", "m1", 90, { odds: 1 }), prediction("b", "m2", 90), prediction("c", "m3", 90)]], 3, true).length).toBe(1);
  });
  it("allows a single-pick coupon only when explicitly requested and requires a real price", () => {
    const single = prediction("single", "m1", 90, { odds: 1.8 });
    expect(validateCoupon([single], new Set(), 1, true)).toEqual([]);
    expect(validateCoupon([single], new Set(), 3, true)).toContain("Kupon musi mieć dokładnie 3 zdarzenia.");
    expect(validateCoupon([prediction("no-odds", "m2", 90, { odds: null })], new Set(), 1, true))
      .toContain("Kupon MAIN/MEGA/JACKPOT wymaga potwierdzonego kursu większego niż 1,00 dla każdego zdarzenia.");
  });
  it("rejects incomplete coupons, duplicate matches, low probability and batch reuse", () => {
    expect(validateCoupon([prediction("a", "m1", 90), prediction("b", "m2", 90)])).toContain("Kupon musi mieć dokładnie 3 zdarzenia.");
    expect(validateCoupon([prediction("a", "m1", 90), prediction("b", "m1", 90), prediction("c", "m2", 90)])).toContain("Każde zdarzenie musi dotyczyć innego meczu.");
    expect(validateCoupon([prediction("a", "m1", 65), prediction("b", "m2", 90), prediction("c", "m3", 90)]).length).toBe(1);
    expect(validateBatch([
      [prediction("a", "m1", 90), prediction("b", "m2", 90), prediction("c", "m3", 90)],
      [prediction("d", "m1", 90), prediction("e", "m4", 90), prediction("f", "m5", 90)],
    ])).toHaveLength(1);
  });
});

describe("settlement", () => {
  it("settles 1X2 and Double Chance independently", () => {
    expect(outcomeFromScore(2, 1)).toBe("1");
    expect(outcomeFromScore(1, 1)).toBe("X");
    expect(settlePick("1X2", "1", "X")).toBe("lost");
    expect(settlePick("DOUBLE_CHANCE", "1X", "X")).toBe("won");
    expect(settlePick("DOUBLE_CHANCE", "12", "X")).toBe("lost");
    expect(settlePick("DOUBLE_CHANCE", "X2", "2")).toBe("won");
  });
  it("calculates coupon status for single and three-leg coupons", () => {
    expect(couponStatus(["won"])).toBe("won");
    expect(couponStatus(["pending"])).toBe("pending");
    expect(couponStatus(["void"])).toBe("void");
    expect(couponStatus(["won", "pending", "lost"])).toBe("lost");
    expect(couponStatus(["won", "pending", "won"])).toBe("pending");
    expect(couponStatus(["void", "void", "void"])).toBe("void");
    expect(couponStatus(["won", "void", "won"])).toBe("won");
    expect(couponStatus(["won", "won"])).toBe("pending");
  });
  it("calculates single-pick odds and payout", () => {
    expect(couponStatus(["won"])).toBe("won");
    expect(couponPayout(10, [{ odds: 1.8, status: "won" }])).toBe(18);
  });
  it("treats void legs as odds 1.00 for payout", () => {
    expect(couponPayout(10, [
      { odds: 2, status: "won" },
      { odds: 3, status: "void" },
      { odds: 1.5, status: "won" },
    ])).toBe(30);
  });
  it("calculates payout from exact leg odds and rounds only the cash return", () => {
    const legs = [
      { odds: 1.1, status: "won" as const },
      { odds: 1.182, status: "won" as const },
      { odds: 1.167, status: "won" as const },
    ];
    expect(totalOdds(legs.map((leg) => leg.odds))).toBe(1.517);
    expect(effectiveOdds(legs)).toBe(1.517);
    expect(couponPayout(4, legs)).toBe(6.07);
  });
});

describe("hit rates", () => {
  it("excludes void and pending from the rate", () => {
    expect(hitRate(["won", "won", "lost", "void", "pending"]).rate).toBe(66.7);
    expect(hitRate([]).rate).toBeNull();
  });
  it("groups by competition or market key", () => {
    const groups = groupHitRates(
      [{ key: "A", status: "won" as const }, { key: "A", status: "lost" as const }, { key: "B", status: "won" as const }],
      (item) => item.key,
      (item) => item.status,
    );
    expect(groups.find((group) => group.key === "A")?.rate).toBe(50);
    expect(groups.find((group) => group.key === "B")?.rate).toBe(100);
  });
});

describe("bankroll", () => {
  const tx = (transaction_type: BankrollTransaction["transaction_type"], amount: number, occurred_at: string, balance_after: number | null = null) =>
    ({ id: occurred_at, owner_id: "owner", transaction_type, amount, balance_after, coupon_id: null, occurred_at, note: null }) as BankrollTransaction;
  it("returns null when there are no transactions", () => {
    expect(bankrollBalance([])).toBeNull();
  });
  it("calculates the signed ledger from canonical transaction_type", () => {
    expect(bankrollBalance([
      tx("deposit", 100, "2026-01-01T10:00:00Z"),
      tx("stake", 10, "2026-01-02T10:00:00Z"),
      tx("return", 25, "2026-01-03T10:00:00Z"),
      tx("withdrawal", 15, "2026-01-04T10:00:00Z"),
      tx("adjustment", -5, "2026-01-05T10:00:00Z"),
    ])).toBe(95);
  });
  it("uses the latest recorded balance_after when available", () => {
    expect(bankrollBalance([
      tx("deposit", 100, "2026-01-01T10:00:00Z", 100),
      tx("stake", 10, "2026-01-02T10:00:00Z", 90),
    ])).toBe(90);
  });

  it("uses the highest ID as the latest ledger balance when transaction timestamps tie", () => {
    const timestamp = "2026-12-21T21:00:00.000Z";
    const deposit = { ...tx("deposit", 100, timestamp, 100), id: "000-deposit" };
    const stake = { ...tx("stake", 5, timestamp, 95), id: "100-stake" };
    const payout = { ...tx("return", 13.7, timestamp, 108.7), id: "200-return" };

    // The D1 endpoint returns DESC by timestamp and ID. The UI must still
    // select the final ascending-ledger row after sorting the input itself.
    expect(bankrollBalance([payout, stake, deposit])).toBe(108.7);
    expect(bankrollBalance([stake, deposit, payout])).toBe(108.7);
  });
});


describe("GOALS market settlement", () => {
  it("settles BTTS and over/under from the exact score", () => {
    expect(settleGoalsPick("BTTS_YES", 2, 1)).toBe("won");
    expect(settleGoalsPick("BTTS_YES", 2, 0)).toBe("lost");
    expect(settleGoalsPick("BTTS_NO", 0, 2)).toBe("won");
    expect(settleGoalsPick("OVER_1.5", 1, 1)).toBe("won");
    expect(settleGoalsPick("UNDER_1.5", 1, 0)).toBe("won");
    expect(settleGoalsPick("OVER_2.5", 2, 1)).toBe("won");
    expect(settleGoalsPick("UNDER_2.5", 1, 1)).toBe("won");
    expect(settleGoalsPick("OVER_3.5", 2, 2)).toBe("won");
    expect(settleGoalsPick("UNDER_3.5", 2, 1)).toBe("won");
  });
  it("rejects invalid score input", () => {
    expect(() => settleGoalsPick("OVER_2.5", -1, 2)).toThrow();
  });
  it("validates every supported goals selection", () => {
    for (const selection of ["BTTS_YES", "BTTS_NO", "OVER_1.5", "UNDER_1.5", "OVER_2.5", "UNDER_2.5", "OVER_3.5", "UNDER_3.5"])
      expect(isValidPick("GOALS", selection)).toBe(true);
  });
});

describe("overall model hit rate (Panel)", () => {
  const preds = [
    prediction("a", "m1", 60, { verdict: "ODRZUCONY", settlement_status: "won" }),
    prediction("b", "m2", 80, { verdict: "WYBRANY", settlement_status: "lost" }),
    prediction("c", "m3", 70, { verdict: "ODRZUCONY", settlement_status: "won" }),
    prediction("d", "m4", 70, { settlement_status: "pending" }),
    prediction("e", "m5", 70, { settlement_status: "void" }),
    prediction("f", "m6", 70, { selection: "1X", settlement_status: "won" }),
    prediction("g", "m7", 70, { market: "DOUBLE_CHANCE", selection: "X2", verdict: "ODRZUCONY", settlement_status: "won" }),
    prediction("h", "m8", 70, { market: "DOUBLE_CHANCE", selection: "1", settlement_status: "lost" }),
  ];
  it("counts ODRZUCONY picks too: 1X2 = 2 won / 3 settled", () => {
    const r = modelHitRate(preds, "1X2");
    expect([r.won, r.settled, r.rate]).toEqual([2, 3, 66.7]);
  });
  it("ignores pending, void and invalid picks; DC only 1X/X2/12", () => {
    const r = modelHitRate(preds, "DOUBLE_CHANCE");
    expect([r.won, r.settled, r.rate]).toEqual([1, 1, 100]);
  });
  it("does not relax coupon rules: ODRZUCONY is still not a candidate", () => {
    const now = Date.parse("2026-11-10T12:00:00Z");
    expect(isCouponCandidate(prediction("p", "m1", 90, { verdict: "ODRZUCONY" }), match("m1"), now)).toBe(false);
  });
});

describe("automatic coupon package supply", () => {
  it("counts JACKPOT as a three-leg coupon in the unique-fixture preflight", () => {
    expect(requiredUniqueMatchesForAutomaticCouponPackage({ main: 3, mega: 2, jackpot: 1 })).toBe(12);
    expect(requiredUniqueMatchesForAutomaticCouponPackage({ main: 0, mega: 0, jackpot: 1 })).toBe(3);
    expect(requiredUniqueMatchesForAutomaticCouponPackage({ main: 1, mega: 1, jackpot: 0 })).toBe(4);
    expect(requiredUniqueMatchesForAutomaticCouponPackage({ main: 0, mega: 0, jackpot: 0 })).toBe(0);
  });

  it("requires 12 distinct fixtures for a complete 3 MAIN, 2 MEGA and 1 JACKPOT package", () => {
    const candidates = Array.from({ length: 12 }, (_, index) => ({
      match_id: "match-" + index,
      probability: 90 - index,
      odds: 1.43,
    }));
    expect(buildAutomaticCouponPackage(candidates.slice(0, 11))).toBeNull();

    const packageResult = buildAutomaticCouponPackage(candidates);
    expect(packageResult).not.toBeNull();
    expect(packageResult?.main).toHaveLength(3);
    expect(packageResult?.mega).toHaveLength(2);
    expect(packageResult?.jackpot).toHaveLength(3);
    expect(new Set([
      ...packageResult?.main.flat().map((pick) => pick.match_id) ?? [],
      ...packageResult?.mega.flat().map((pick) => pick.match_id) ?? [],
      ...packageResult?.jackpot.map((pick) => pick.match_id) ?? [],
    ]).size).toBe(12);
  });
});

describe("coupon generator rules", () => {
  const now = Date.parse("2026-11-14T16:00:00Z"); // 17:00 in Brussels
  it("only accepts matches kicking off today in Brussels", () => {
    expect(isKickoffToday("2026-11-14T20:00:00Z", now)).toBe(true);
    expect(isKickoffToday("2026-11-14T23:30:00Z", now)).toBe(false); // 00:30 on 15 Nov in Brussels
    expect(isKickoffToday("2026-11-15T12:00:00Z", now)).toBe(false);
    expect(isKickoffToday(null, now)).toBe(false);
  });
  it("records a fixed 4 EUR stake per coupon and continues the existing balance", () => {
    const ledger = [
      { id: "t1", owner_id: "o", transaction_type: "deposit", amount: 100, balance_after: 100, coupon_id: null, occurred_at: "2026-11-01T10:00:00Z", note: null },
    ] as BankrollTransaction[];
    expect(stakeBalances(ledger, 4, 2)).toEqual([96, 92]);
    expect(stakeBalances([], 4, 1)).toEqual([-4]);
  });
  it("keeps live MEGA ranking on the existing contiguous 3+3 split until an alternative passes archive validation", () => {
    const probabilities = [90, 88, 86, 80, 78, 76, 74, 72];
    const candidates = probabilities.map((probability, index) =>
      prediction("baseline-" + index, "baseline-match-" + index, probability)
    );
    const batch = buildCouponBatch(candidates, 2);
    expect(batch).toHaveLength(2);
    expect(batch.map((coupon) => coupon.map((leg) => leg.match_id))).toEqual([
      ["baseline-match-0", "baseline-match-1", "baseline-match-2"],
      ["baseline-match-3", "baseline-match-4", "baseline-match-5"],
    ]);
    const ids = batch.flat().map((leg) => leg.match_id);
    expect(new Set(ids).size).toBe(6);
    expect(ids).not.toContain("baseline-match-6");
    expect(ids).not.toContain("baseline-match-7");
  });

  it("builds coupons of 3 distinct matches with no reuse across coupons", () => {
    const batch = buildCouponBatch(
      ["m1", "m2", "m3", "m4", "m5", "m6", "m1"].map((m, i) => prediction("p" + i, m, 90 - i)),
      5,
    );
    expect(batch.length).toBe(2);
    const ids = batch.flat().map((p) => p.match_id);
    expect(new Set(ids).size).toBe(6);
  });

  it("deduplicates MEGA candidates by canonical fixture key and keeps the strongest alias", () => {
    const candidates = [
      { id: "provider-a", match_id: "match-api", fixture_key: "2026-12-20|club-a|club-b|men", probability: 94 },
      { id: "provider-b", match_id: "match-feed", fixture_key: "2026-12-20|club-a|club-b|men", probability: 95 },
      { id: "pick-2", match_id: "match-2", fixture_key: "2026-12-20|club-c|club-d|men", probability: 90 },
      { id: "pick-3", match_id: "match-3", fixture_key: "2026-12-20|club-e|club-f|men", probability: 88 },
      { id: "pick-4", match_id: "match-4", fixture_key: "2026-12-20|club-g|club-h|men", probability: 86 },
      { id: "pick-5", match_id: "match-5", fixture_key: "2026-12-20|club-i|club-j|men", probability: 84 },
      { id: "pick-6", match_id: "match-6", fixture_key: "2026-12-20|club-k|club-l|men", probability: 82 },
      { id: "pick-7", match_id: "match-7", fixture_key: "2026-12-20|club-m|club-n|men", probability: 80 },
    ];

    const batch = buildCouponBatch(candidates, 2);
    expect(batch).toHaveLength(2);
    expect(batch.flat().map((pick) => pick.id)).toEqual([
      "provider-b", "pick-2", "pick-3", "pick-4", "pick-5", "pick-6",
    ]);
    expect(batch.flat().filter((pick) => pick.fixture_key === "2026-12-20|club-a|club-b|men")).toHaveLength(1);
    expect(new Set(batch.flat().map((pick) => pick.fixture_key)).size).toBe(6);
  });

  it("deduplicates MAIN and JACKPOT quote-discovery candidates by canonical fixture key", () => {
    const candidates = [
      { id: "provider-a", match_id: "match-api", fixture_key: "fixture-a", probability: 94, odds: null },
      { id: "provider-b", match_id: "match-feed", fixture_key: "fixture-a", probability: 95, odds: null },
      { id: "pick-2", match_id: "match-2", fixture_key: "fixture-b", probability: 90, odds: null },
      { id: "pick-3", match_id: "match-3", fixture_key: "fixture-c", probability: 88, odds: null },
    ];

    const main = buildSingleCouponBatch(candidates, 3);
    const jackpot = buildJackpotCouponCandidatesForLiveQuotes(candidates);
    expect(main.map((coupon) => coupon[0]?.id)).toEqual(["provider-b", "pick-2", "pick-3"]);
    expect(jackpot.map((pick) => pick.id)).toEqual(["provider-b", "pick-2", "pick-3"]);
    expect(new Set(jackpot.map((pick) => pick.fixture_key)).size).toBe(3);
  });

  it("rejects malformed probability values above 100 in MEGA candidate building", () => {
    const candidates = [
      { match_id: "bad", probability: 101 },
      { match_id: "valid-1", probability: 90 },
      { match_id: "valid-2", probability: 88 },
      { match_id: "valid-3", probability: 86 },
    ];
    const batch = buildCouponBatch(candidates, 1);
    expect(batch).toHaveLength(1);
    expect(batch[0]?.map((pick) => pick.match_id)).toEqual(["valid-1", "valid-2", "valid-3"]);
  });
});


describe("FootyNomad complete European tier 1/2 provider catalogue (2026-11-17)", () => {
  const accepted: Array<[string, string]> = [
  ["Albania", "Superliga"],
  ["Albania", "1st Division"],
  ["Andorra", "1a Divisió"],
  ["Andorra", "2a Divisió"],
  ["Austria", "Bundesliga"],
  ["Austria", "2. Liga"],
  ["Belarus", "Premier League"],
  ["Belarus", "1. Division"],
  ["Belgium", "Jupiler Pro League"],
  ["Belgium", "Challenger Pro League"],
  ["Bosnia", "Premijer Liga"],
  ["Bosnia", "1st League - FBiH"],
  ["Bosnia", "1st League - RS"],
  ["Bulgaria", "First League"],
  ["Bulgaria", "Second League"],
  ["Croatia", "HNL"],
  ["Croatia", "First NL"],
  ["Czech Republic", "Czech Liga"],
  ["Czech Republic", "FNL"],
  ["Denmark", "Superliga"],
  ["Denmark", "1. Division"],
  ["England", "Premier League"],
  ["England", "Championship"],
  ["Estonia", "Meistriliiga"],
  ["Estonia", "Esiliiga A"],
  ["Faroe Islands", "Meistaradeildin"],
  ["Faroe Islands", "1. Deild"],
  ["Finland", "Veikkausliiga"],
  ["Finland", "Ykkösliiga"],
  ["France", "Ligue 1"],
  ["France", "Ligue 2"],
  ["Germany", "Bundesliga"],
  ["Germany", "2. Bundesliga"],
  ["Gibraltar", "Premier Division"],
  ["Greece", "Super League 1"],
  ["Greece", "Super League 2"],
  ["Hungary", "NB I"],
  ["Hungary", "NB II"],
  ["Iceland", "Úrvalsdeild"],
  ["Iceland", "1. Deild"],
  ["Ireland", "Premier Division"],
  ["Ireland", "First Division"],
  ["Italy", "Serie A"],
  ["Italy", "Serie B"],
  ["Kosovo", "Superliga"],
  ["Kosovo", "Liga e Parë"],
  ["Latvia", "Virsliga"],
  ["Latvia", "1. Liga"],
  ["Lithuania", "A Lyga"],
  ["Lithuania", "1 Lyga"],
  ["Luxembourg", "National Division"],
  ["Malta", "Premier League"],
  ["Malta", "Challenge League"],
  ["Moldova", "Super Liga"],
  ["Moldova", "Liga 1"],
  ["Montenegro", "First League"],
  ["Montenegro", "Second League"],
  ["Netherlands", "Eredivisie"],
  ["Netherlands", "Eerste Divisie"],
  ["Macedonia", "First League"],
  ["Macedonia", "Second League"],
  ["Northern Ireland", "Premiership"],
  ["Northern Ireland", "Championship"],
  ["Norway", "Eliteserien"],
  ["Norway", "1. Division"],
  ["Poland", "Ekstraklasa"],
  ["Poland", "I Liga"],
  ["Portugal", "Primeira Liga"],
  ["Portugal", "Segunda Liga"],
  ["Romania", "Liga I"],
  ["Romania", "Liga II"],
  ["Russia", "Premier League"],
  ["Russia", "First League"],
  ["San Marino", "Campionato"],
  ["Scotland", "Premiership"],
  ["Scotland", "Championship"],
  ["Serbia", "Super Liga"],
  ["Serbia", "Prva Liga"],
  ["Slovakia", "Super Liga"],
  ["Slovakia", "2. Liga"],
  ["Slovenia", "1. SNL"],
  ["Slovenia", "2. SNL"],
  ["Spain", "La Liga"],
  ["Spain", "Segunda División"],
  ["Sweden", "Allsvenskan"],
  ["Sweden", "Superettan"],
  ["Switzerland", "Super League"],
  ["Switzerland", "Challenge League"],
  ["Ukraine", "Premier League"],
  ["Ukraine", "Persha Liga"],
  ["Wales", "Premier League"],
  ["Wales", "FAW Championship"],
  ["Bosnia", "Prva Liga Republike Srpske"]
  ];
  const rejected: Array<[string, string]> = [
  ["Croatia", "Second NL"],
  ["Finland", "Ykkönen"],
  ["Finland", "Kakkonen"],
  ["Slovenia", "3. SNL East"],
  ["Scotland", "Football League - Lowland League"],
  ["Scotland", "Football League - Highland League"],
  ["England", "League One"],
  ["England", "League Two"],
  ["Turkey", "2. Lig"],
  ["Norway", "2. Division"],
  ["Denmark", "2. Division"],
  ["Belarus", "2. Division"],
  ["Russia", "Second League A - Division A Gold"],
  ["Spain", "Primera División RFEF - Group 1"],
  ["Switzerland", "1. Liga Promotion"],
  ["Switzerland", "1. Liga Classic - Group 1"],
  ["Sweden", "Ettan - Norra"],
  ["Albania", "2nd Division - Group A"],
  ["Estonia", "Esiliiga B"],
  ["Greece", "Football League"],
  ["France", "Ligue 3"],
  ["Germany", "3. Liga"],
  ["Italy", "Serie C - Girone A"],
  ["Portugal", "Liga 3"],
  ["Netherlands", "Tweede Divisie"],
  ["Poland", "II Liga"],
  ["Poland", "II Liga East"],
  ["Poland", "II Liga West"],
  ["Poland", "2 Liga"],
  ["Poland", "2 Liga East"],
  ["Ukraine", "Druha Liga"],
  ["Austria", "Regionalliga - Ost"],
  ["Belgium", "First Amateur Division"],
  ["Bosnia", "Cup"],
  ["Macedonia", "Cup"],
  ["World", "UEFA Nations League"],
  ["England", "FA Cup"],
  ["England", "Premier League Cup"],
  ["England", "EFL Trophy"],
  ["England", "Championship Playoffs"],
  ["Spain", "Copa del Rey"],
  ["Belgium", "Reserve Pro League"],
  ["England", "Premier League 2 Division One"]
  ];

  it("accepts only provider labels from geographic Europe (UN M49), senior men's tiers 1 and 2", () => {
    for (const [country, competition] of accepted) {
      expect(isEuropeanTopTwoLeague(country, competition), `${country}: ${competition}`).toBe(true);
    }
  });

  it("rejects youth teams even when the competition label resembles a senior league", () => {
    expect(isEligibleEuropeanMatch({ country: "England", competition: "Premier League", gender: "men", home_team: "Swansea City U21", away_team: "Gillingham FC U21" })).toBe(false);
    expect(isEligibleEuropeanMatch({ country: "Germany", competition: "Bundesliga", gender: "men", home_team: "Bayern II", away_team: "Borussia Dortmund" })).toBe(false);
  });

  it("does not infer a competition from a country with no league heading", () => {
    expect(isEuropeanTopTwoLeague("Moldova", "")).toBe(false);
    expect(isEuropeanTopTwoLeague("Moldova", " ")).toBe(false);
  });

  it("rejects all 36 tier-3, cup, international, youth, women's and reserve labels", () => {
    for (const [country, competition] of rejected) {
      expect(isEuropeanTopTwoLeague(country, competition), `${country}: ${competition}`).toBe(false);
    }
  });
});


describe("FootyNomad country/competition section parser", () => {
  it("does not inherit the previous country's competition when the current country has no league group", () => {
    const html = [
      '<h2 class="section-title">Country A 2</h2>',
      '<details class="league-group"><summary><a href="/league/old">Old League</a></summary></details>',
      '<h2 class="section-title">Country B 1</h2>',
      '<a href="/fixture/123">Fixture</a>',
    ].join("");
    const section = footyNomadSectionAt(html, html.indexOf("/fixture/123"));
    expect(section.countryHtml).toContain("Country B");
    expect(section.summaryHtml).toBe("");
  });

  it("uses a league group only when it follows the current country heading", () => {
    const html = [
      '<h2 class="section-title">Country A 1</h2>',
      '<details class="league-group"><summary><a href="/league/a">League A</a></summary></details>',
      '<h2 class="section-title">Country B 1</h2>',
      '<details class="league-group"><summary><a href="/league/b">League B</a></summary></details>',
      '<a href="/fixture/456">Fixture</a>',
    ].join("");
    const section = footyNomadSectionAt(html, html.indexOf("/fixture/456"));
    expect(section.countryHtml).toContain("Country B");
    expect(section.summaryHtml).toContain("League B");
    expect(section.summaryHtml).not.toContain("League A");
  });
});


describe("separate model pick from bookmaker coupon readiness", () => {
  const base = {
    futureEligible: true,
    hasModel: true,
    evidenceCovered: true,
    baselineOnly: false,
    probability: 86.4,
    modelCoverage: 78,
  };

  it("keeps a strong, evidence-backed prediction selected when the bookmaker quote is missing", () => {
    expect(evaluatePredictionDecision({ ...base, oddsReady: false })).toEqual({
      verdict: "WYBRANY",
      decisionStatus: "CONDITIONAL",
      couponEligibility: "WAITING_FOR_ODDS",
    });
  });

  it("marks the same prediction final when a fresh approved quote is available", () => {
    expect(evaluatePredictionDecision({ ...base, oddsReady: true })).toEqual({
      verdict: "WYBRANY",
      decisionStatus: "FINAL",
      couponEligibility: "READY",
    });
  });

  it("does not bypass weak probability, missing evidence, baseline-only models, or low coverage", () => {
    expect(evaluatePredictionDecision({ ...base, probability: 75, oddsReady: true }).verdict).toBe("ODRZUCONY");
    expect(evaluatePredictionDecision({ ...base, evidenceCovered: false, oddsReady: true }).verdict).toBe("ODRZUCONY");
    expect(evaluatePredictionDecision({ ...base, baselineOnly: true, oddsReady: true }).verdict).toBe("ODRZUCONY");
    expect(evaluatePredictionDecision({ ...base, modelCoverage: 54.9, oddsReady: true }).verdict).toBe("ODRZUCONY");
  });
});


describe("JACKPOT PRIME high-confidence leg gate", () => {
  it("accepts only calibrated probabilities from 80% to 100%", () => {
    expect(hasMinimumJackpotLegProbability(80)).toBe(true);
    expect(hasMinimumJackpotLegProbability(91)).toBe(true);
    expect(hasMinimumJackpotLegProbability(79.99)).toBe(false);
    expect(hasMinimumJackpotLegProbability(101)).toBe(false);
    expect(hasMinimumJackpotLegProbability(null)).toBe(false);
    expect(hasMinimumCouponExpectedValue({ probability: 80, odds: 1.32 }, JACKPOT_MIN_EXPECTED_VALUE)).toBe(true);
    expect(hasMinimumCouponExpectedValue({ probability: 80, odds: 1.31 }, JACKPOT_MIN_EXPECTED_VALUE)).toBe(false);
  });

  it("selects exactly three distinct fixtures at or above 80%", () => {
    const selected = buildJackpotCouponCandidatesForLiveQuotes([
      { match_id: "prime-1", probability: 92, odds: 1.42 },
      { match_id: "prime-2", probability: 88, odds: 1.42 },
      { match_id: "weak-3", probability: 79.9, odds: 1.42 },
      { match_id: "prime-4", probability: 84, odds: 1.42 },
      { match_id: "prime-5", probability: 82, odds: 1.42 },
    ]);
    expect(selected.map((pick) => pick.match_id)).toEqual(["prime-1", "prime-2", "prime-4"]);
    expect(selected).toHaveLength(3);
    expect(selected.every((pick) => Number(pick.probability) >= 80)).toBe(true);
  });

  it("rejects attempts to request a four-leg JACKPOT PRIME candidate", () => {
    const candidates = [
      { match_id: "one", probability: 91, odds: 1.3 },
      { match_id: "two", probability: 89, odds: 1.3 },
      { match_id: "three", probability: 87, odds: 1.3 },
      { match_id: "four", probability: 86, odds: 1.3 },
    ];
    expect(buildJackpotCouponCandidatesForLiveQuotes(candidates, 4)).toEqual([]);
  });

  it("does not expand beyond three legs when only four lower-confidence fixtures could reach AKO", () => {
    const selected = buildJackpotCouponCandidatesForLiveQuotes([
      { match_id: "a", probability: 91, odds: 1.30 },
      { match_id: "b", probability: 89, odds: 1.30 },
      { match_id: "c", probability: 87, odds: 1.30 },
      { match_id: "d", probability: 79, odds: 1.30 },
    ]);
    expect(selected).toHaveLength(3);
    expect(selected.map((pick) => pick.match_id)).toEqual(["a", "b", "c"]);
  });
});

describe("variable-leg JACKPOT settlement helpers", () => {
  it("calculates AKO, combined probability, payout and settlement for four JACKPOT legs", () => {
    expect(totalOdds([1.3, 1.3, 1.3, 1.3])).toBeCloseTo(2.856, 3);
    expect(combinedProbability([90, 90, 90, 90])).toBeCloseTo(65.61, 2);
    expect(couponPayout(5, [1, 2, 3, 4].map(() => ({ odds: 1.3, status: "won" as const })), true)).toBeCloseTo(14.28, 2);
    expect(couponStatus(["won", "won", "won", "won"], true)).toBe("won");
    expect(couponStatus(["won", "pending", "won", "lost"], true)).toBe("lost");
  });
});

describe("JACKPOT coupon selection around AKO 3.00", () => {
  it("finds the closest confirmed-odds combination within 2.80–3.00 and maximizes probability on a tie", () => {
    const candidates = [
      prediction("p1", "m1", 82, { odds: 1.45 }),
      prediction("p2", "m2", 80, { odds: 2 }),
      prediction("p3", "m3", 78, { odds: 1.4 }),
      prediction("p4", "m4", 70, { odds: 2.15 }),
      prediction("p5", "m5", 90, { odds: null }),
    ];
    const jackpot = buildJackpotCoupon(candidates);
    expect(jackpot.map((item) => item.id)).toEqual(["p1", "p2"]);
    expect(jackpot.reduce((total, item) => total * Number(item.odds), 1)).toBe(2.9);
  });

  it("uses at most one selection per match and accepts any leg count needed for the target", () => {
    const candidates = [
      prediction("same-best", "same-match", 88, { odds: 1.5 }),
      prediction("same-worse", "same-match", 75, { odds: 1.4 }),
      prediction("other", "other-match", 80, { odds: 2 }),
    ];
    expect(buildJackpotCoupon(candidates).map((item) => item.id)).toEqual(["same-best", "other"]);
  });

  it("returns no coupon when no valid fresh-odds combination is within 2.80–3.00", () => {
    expect(buildJackpotCoupon([
      prediction("p1", "m1", 90, { odds: 1.2 }),
      prediction("p2", "m2", 85, { odds: 1.3 }),
    ])).toEqual([]);
  });
});
