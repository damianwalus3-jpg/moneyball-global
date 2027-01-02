import { describe, expect, it } from "vitest";
import { buildCouponLegOddsSnapshot, parseMoneyballCouponCreateRequest } from "./d1-coupons";

const request = (
  couponType: "MAIN" | "MEGA" | "JACKPOT" | "TADZIA",
  targetLegs: 1 | 3,
  notes: string | null,
  coupons: string[][] = [["00000000-0000-4000-8000-000000000001"]],
) => ({
  request_id: "00000000-0000-4000-8000-202612220001",
  coupons,
  options: {
    namePrefix: "MONEYBALL AUTO " + couponType,
    nameStartNumber: 1,
    couponType,
    scanRunId: null,
    stake: 5,
    notes,
    targetLegs,
    scanScope: "europe" as string,
    targetDate: undefined as string | undefined,
    bootstrapG6: false,
    outcomeOnly: undefined as boolean | undefined,
  },
});

describe("immutable coupon-leg bookmaker price snapshot", () => {
  const quote = {
    odds: 2.15,
    provider: "API-Football",
    bookmaker: "Bwin",
    quoteId: "provider-quote-123",
    capturedAt: "2026-12-24T08:30:00.000Z",
    providerPolledAt: "2026-12-24T08:30:00.000Z",
    priceTimestamp: "2026-12-24T08:29:00.000Z",
    kickoffAt: "2026-12-24T12:00:00.000Z",
    phase: "prematch",
    suspended: false,
  };

  it("persists the exact GLOBAL price and its provider evidence as an immutable snapshot", () => {
    expect(buildCouponLegOddsSnapshot({ ...quote, scanScope: "global", nowMs: Date.parse("2026-12-24T09:00:00.000Z") })).toEqual({
      odds: 2.15,
      odds_source: "API-Football",
      odds_bookmaker: "Bwin",
      odds_quote_id: "provider-quote-123",
      odds_observation_id: null,
      odds_record_kind: null,
      odds_captured_at: "2026-12-24T08:30:00.000Z",
      odds_provider_polled_at: "2026-12-24T08:30:00.000Z",
      odds_price_timestamp: "2026-12-24T08:29:00.000Z",
      odds_source_url: null,
      odds_snapshot_policy: "GLOBAL_FIRST_CONFIRMED_IMMUTABLE",
    });
  });

  it("keeps the EUROPA same-scan policy separately labelled", () => {
    expect(buildCouponLegOddsSnapshot({ ...quote, scanScope: "europe", nowMs: Date.parse("2026-12-24T09:00:00.000Z") }).odds_snapshot_policy)
      .toBe("SAME_SCAN_DECISION_SNAPSHOT");
  });

  it("persists an old but confirmed pre-match observation as an immutable historical quote snapshot", () => {
    const snapshot = buildCouponLegOddsSnapshot({
      odds: 1.88,
      provider: "API-Football",
      bookmaker: "Bwin Belgium",
      quoteId: "provider-quote-original-id",
      observationId: "history-observation-id",
      recordKind: "LIVE_OBSERVATION",
      capturedAt: "2026-12-24T00:30:00.000Z",
      providerPolledAt: "2026-12-24T00:29:00.000Z",
      priceTimestamp: "2026-12-24T00:20:00.000Z",
      kickoffAt: "2026-12-24T12:00:00.000Z",
      phase: "prematch",
      suspended: false,
      scanScope: "europe",
      nowMs: Date.parse("2026-12-24T10:00:00.000Z"),
    });
    expect(snapshot).toMatchObject({
      odds_quote_id: "provider-quote-original-id",
      odds_observation_id: "history-observation-id",
      odds_record_kind: "LIVE_OBSERVATION",
      odds_snapshot_policy: "LATEST_CONFIRMED_PREMATCH_IMMUTABLE",
      odds: 1.88,
      odds_captured_at: "2026-12-24T00:30:00.000Z",
    });
  });

  it("freezes the selected latest bookmaker price independently of later quote changes", () => {
    const frozen = buildCouponLegOddsSnapshot({
      odds: 1.62,
      provider: "API-Football",
      bookmaker: "Unibet Belgium",
      quoteId: "source-quote-latest",
      observationId: "immutable-observation-latest",
      recordKind: "LIVE_OBSERVATION",
      capturedAt: "2026-12-24T08:30:00.000Z",
      providerPolledAt: "2026-12-24T08:29:00.000Z",
      priceTimestamp: "2026-12-24T08:28:00.000Z",
      kickoffAt: "2026-12-24T12:00:00.000Z",
      phase: "prematch",
      suspended: false,
      scanScope: "europe",
      nowMs: Date.parse("2026-12-24T09:00:00.000Z"),
    });
    const laterProviderQuote = { odds: 1.91, bookmaker: "Bwin Belgium" };

    expect(frozen).toMatchObject({
      odds: 1.62,
      odds_bookmaker: "Unibet Belgium",
      odds_quote_id: "source-quote-latest",
      odds_observation_id: "immutable-observation-latest",
      odds_snapshot_policy: "LATEST_CONFIRMED_PREMATCH_IMMUTABLE",
    });
    expect(laterProviderQuote.odds).toBe(1.91);
    expect(frozen.odds).toBe(1.62);
    expect(frozen.odds_bookmaker).toBe("Unibet Belgium");
  });

  it("allows a manual source only with a real capture time, named bookmaker and valid prematch price", () => {
    const snapshot = buildCouponLegOddsSnapshot({
      odds: 1.91,
      provider: "manual",
      bookmaker: "Bwin",
      quoteId: "manual:prediction-1",
      capturedAt: "2026-12-24T08:30:00.000Z",
      sourceUrl: "https://bookmaker.example/markets/123",
      kickoffAt: "2026-12-24T12:00:00.000Z",
      phase: "prematch",
      suspended: false,
      scanScope: "global",
      nowMs: Date.parse("2026-12-24T09:00:00.000Z"),
    });
    expect(snapshot.odds_provider_polled_at).toBeNull();
    expect(snapshot.odds_price_timestamp).toBeNull();
    expect(snapshot.odds_source_url).toBe("https://bookmaker.example/markets/123");
    expect(snapshot.odds_snapshot_policy).toBe("GLOBAL_FIRST_CONFIRMED_IMMUTABLE");
  });

  it("rejects quote observations captured or polled at/after kickoff", () => {
    const kickoff = "2026-12-24T12:00:00.000Z";
    expect(() => buildCouponLegOddsSnapshot({
      ...quote,
      kickoffAt: kickoff,
      capturedAt: "2026-12-24T12:00:00.000Z",
      nowMs: Date.parse("2026-12-24T13:00:00.000Z"),
      scanScope: "global",
    })).toThrow("Nie można zamrozić niepotwierdzonego");
    expect(() => buildCouponLegOddsSnapshot({
      ...quote,
      kickoffAt: kickoff,
      providerPolledAt: "2026-12-24T12:01:00.000Z",
      nowMs: Date.parse("2026-12-24T13:00:00.000Z"),
      scanScope: "global",
    })).toThrow("Kurs dostawcy nie ma kompletnych");
    expect(() => buildCouponLegOddsSnapshot({
      ...quote,
      kickoffAt: kickoff,
      priceTimestamp: "2026-12-24T12:01:00.000Z",
      nowMs: Date.parse("2026-12-24T13:00:00.000Z"),
      scanScope: "global",
    })).toThrow("Kurs dostawcy nie ma kompletnych");
  });

  it("rejects suspended, live, unnamed or incomplete provider prices", () => {
    expect(() => buildCouponLegOddsSnapshot({ ...quote, suspended: true, scanScope: "global", nowMs: Date.parse("2026-12-24T09:00:00.000Z") }))
      .toThrow("Nie można zamrozić niepotwierdzonego");
    expect(() => buildCouponLegOddsSnapshot({ ...quote, phase: "live", scanScope: "global", nowMs: Date.parse("2026-12-24T09:00:00.000Z") }))
      .toThrow("Nie można zamrozić niepotwierdzonego");
    expect(() => buildCouponLegOddsSnapshot({ ...quote, bookmaker: "", scanScope: "global", nowMs: Date.parse("2026-12-24T09:00:00.000Z") }))
      .toThrow("Nie można zamrozić niepotwierdzonego");
    expect(() => buildCouponLegOddsSnapshot({
      ...quote,
      providerPolledAt: null,
      scanScope: "global",
      nowMs: Date.parse("2026-12-24T09:00:00.000Z"),
    })).toThrow("Kurs dostawcy nie ma kompletnych");
  });
});

describe("D1 coupon scope parser", () => {
  it("defaults legacy requests to EUROPA and accepts an explicit GLOBAL namespace", () => {
    const europe = parseMoneyballCouponCreateRequest(request("MAIN", 1, "main"));
    const globalRequest = request("MAIN", 1, "global");
    globalRequest.options["scanScope"] = "global";
    const global = parseMoneyballCouponCreateRequest(globalRequest);
    expect(europe.options.scanScope).toBe("europe");
    expect(global.options.scanScope).toBe("global");
  });

  it("rejects unknown coupon scopes", () => {
    const invalid = request("MAIN", 1, "invalid");
    invalid.options["scanScope"] = "world";
    expect(() => parseMoneyballCouponCreateRequest(invalid)).toThrow("Nieprawidłowy zakres kuponu.");
  });

  it("accepts a strict ISO target day and rejects malformed target dates", () => {
    const future = request("MAIN", 1, "tomorrow");
    future.options["targetDate"] = "2026-12-29";
    expect(parseMoneyballCouponCreateRequest(future).options.targetDate).toBe("2026-12-29");

    const invalid = request("MAIN", 1, "bad-date");
    invalid.options["targetDate"] = "2026-02-31";
    expect(() => parseMoneyballCouponCreateRequest(invalid)).toThrow("Nieprawidłowa data docelowa kuponu.");
  });
});

describe("EUROPA outcome-only statistical coupon request guards", () => {
  it("accepts a zero-stake statistical coupon only in EUROPA", () => {
    const input = request("MAIN", 1, "EUROPA_OUTCOME_ONLY_V1");
    input.options["stake"] = 0;
    input.options["outcomeOnly"] = true;
    const parsed = parseMoneyballCouponCreateRequest(input);
    expect(parsed.options).toMatchObject({
      scanScope: "europe",
      outcomeOnly: true,
      stake: 0,
      couponType: "MAIN",
      targetLegs: 1,
    });
  });

  it("rejects statistical coupons outside EUROPA and rejects a financial stake", () => {
    const global = request("MAIN", 1, "EUROPA_OUTCOME_ONLY_V1");
    global.options["scanScope"] = "global";
    global.options["stake"] = 0;
    global.options["outcomeOnly"] = true;
    expect(() => parseMoneyballCouponCreateRequest(global)).toThrow(
      "Kupony statystyczne są dostępne wyłącznie w module EUROPA.",
    );

    const withStake = request("MAIN", 1, "EUROPA_OUTCOME_ONLY_V1");
    withStake.options["stake"] = 5;
    withStake.options["outcomeOnly"] = true;
    expect(() => parseMoneyballCouponCreateRequest(withStake)).toThrow(
      "Kupon statystyczny nie może mieć stawki ani wpisu portfela.",
    );
  });

  it("accepts no-price records for the existing MEGA, JACKPOT and TADZIA coupon types", () => {
    const legs = [[
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ]];
    for (const couponType of ["MEGA", "JACKPOT", "TADZIA"] as const) {
      const input = request(couponType, 3, "EUROPA_NATIVE_TYPE_NO_PRICE_V1", legs);
      input.options["stake"] = 0;
      input.options["outcomeOnly"] = true;
      const parsed = parseMoneyballCouponCreateRequest(input);
      expect(parsed.options).toMatchObject({
        couponType,
        targetLegs: 3,
        outcomeOnly: true,
        stake: 0,
        scanScope: "europe",
      });
      expect(parsed.coupons[0]).toHaveLength(3);
    }
  });

  it("rejects malformed outcome-only flags", () => {
    const invalid = request("MAIN", 1, "EUROPA_OUTCOME_ONLY_V1");
    invalid.options["outcomeOnly"] = "true" as unknown as boolean;
    expect(() => parseMoneyballCouponCreateRequest(invalid)).toThrow(
      "Nieprawidłowy tryb kuponu statystycznego.",
    );
  });
});

describe("GLOBAL G6 bootstrap request guards", () => {
  it("accepts only one one-leg MAIN coupon explicitly scoped to GLOBAL", () => {
    const input = request("MAIN", 1, "GLOBAL_G6_BOOTSTRAP_V1");
    input.options["scanScope"] = "global";
    input.options["bootstrapG6"] = true;
    const parsed = parseMoneyballCouponCreateRequest(input);
    expect(parsed.options).toMatchObject({
      scanScope: "global",
      couponType: "MAIN",
      targetLegs: 1,
      bootstrapG6: true,
    });
    expect(parsed.coupons).toHaveLength(1);
    expect(parsed.coupons[0]).toHaveLength(1);
  });

  it("rejects G6 bootstrap outside GLOBAL or for any non-MAIN coupon", () => {
    const europe = request("MAIN", 1, "GLOBAL_G6_BOOTSTRAP_V1");
    europe.options["bootstrapG6"] = true;
    expect(() => parseMoneyballCouponCreateRequest(europe)).toThrow(
      "Kupon kontrolny G6 musi być pojedynczym kuponem MAIN w zakresie GLOBAL.",
    );

    const mega = request("MEGA", 3, "GLOBAL_G6_BOOTSTRAP_V1", [[
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ]]);
    mega.options["scanScope"] = "global";
    mega.options["bootstrapG6"] = true;
    expect(() => parseMoneyballCouponCreateRequest(mega)).toThrow(
      "Kupon kontrolny G6 musi być pojedynczym kuponem MAIN w zakresie GLOBAL.",
    );
  });

  it("rejects multiple bootstrap coupons even when each one has a single leg", () => {
    const input = request("MAIN", 1, "GLOBAL_G6_BOOTSTRAP_V1", [
      ["00000000-0000-4000-8000-000000000001"],
      ["00000000-0000-4000-8000-000000000002"],
    ]);
    input.options["scanScope"] = "global";
    input.options["bootstrapG6"] = true;
    expect(() => parseMoneyballCouponCreateRequest(input)).toThrow(
      "Kupon kontrolny G6 może zapisać tylko jeden kupon.",
    );
  });
});

describe("D1 coupon structure guards", () => {
  it("allows an explicitly marked one-leg MEGA fallback using the existing D1 single-leg schema", () => {
    const parsed = parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "MEGA_PARTIAL_SINGLE_V1 · P>65%, EV>=+3%, fresh quote",
    ));
    expect(parsed.options.couponType).toBe("MEGA");
    expect(parsed.options.targetLegs).toBe(1);
    expect(parsed.coupons).toHaveLength(1);
    expect(parsed.coupons[0]).toHaveLength(1);
  });

  it("rejects a one-leg MEGA request without the explicit partial-fallback marker", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "ordinary MEGA notes",
    ))).toThrow("Kupon MEGA z jednym zdarzeniem wymaga jawnego znacznika częściowego.");
  });

  it("preserves MAIN as the normal one-leg coupon type", () => {
    const parsed = parseMoneyballCouponCreateRequest(request("MAIN", 1, "MAIN_SINGLE_1_40_V1"));
    expect(parsed.options.couponType).toBe("MAIN");
    expect(parsed.options.targetLegs).toBe(1);
  });

  it("preserves the full three-leg MEGA contract", () => {
    const parsed = parseMoneyballCouponCreateRequest(request("MEGA", 3, "full MEGA", [[
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ]]));
    expect(parsed.coupons[0]).toHaveLength(3);
    expect(parsed.options.targetLegs).toBe(3);
  });

  it("does not allow a one-leg JACKPOT or TADZIA fallback", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "JACKPOT",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
    ))).toThrow("Typ kuponu nie pasuje do liczby zdarzeń.");
    expect(() => parseMoneyballCouponCreateRequest(request(
      "TADZIA",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
    ))).toThrow("Typ kuponu nie pasuje do liczby zdarzeń.");
  });

  it("rejects repeated prediction IDs across separate partial tickets", () => {
    expect(() => parseMoneyballCouponCreateRequest(request(
      "MEGA",
      1,
      "MEGA_PARTIAL_SINGLE_V1",
      [
        ["00000000-0000-4000-8000-000000000001"],
        ["00000000-0000-4000-8000-000000000001"],
      ],
    ))).toThrow("Ten sam mecz nie może wystąpić więcej niż raz w zapisywanym zestawie kuponów.");
  });
});
