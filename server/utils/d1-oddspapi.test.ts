import { describe, expect, it } from "vitest";
import {
  isValidOddsPapiChangedAt,
  hasOddsPapiSoccerFixtureOdds,
  isOddsPapiKeyConfigured,
  isOddsPapiSoccerFixtureInAppScope,
  mapOddsPapiSelection,
  oddsPapiRequestUrl,
  oddsPapiFixtureMatchesApp,
  oddsPapiTeamKey,
  isOddsPapiStandardSoccerMarket,
  isOddsPapiStoredQuoteMappingValid,
  getOddsPapiAccountAccessFailure,
  resolveOddsPapiAccountAccess,
  rankGlobalG3HistoricalBookmakers,
  calculateOddsPapiMonthlyAppRequestLimit,
  redactOddsPapiSecret,
  oddsPapiErrorDetail,
  oddsPapiRateLimitRetryMs,
} from "./d1-oddspapi";

describe("OddsPapi provider error decoding", () => {
  it("extracts retryMs for transient RATE_LIMITED responses but not monthly quota exhaustion", () => {
    expect(oddsPapiRateLimitRetryMs({
      error: { code: "RATE_LIMITED", message: "Too many calls", retryMs: 3500 },
    })).toBe(3500);
    expect(oddsPapiRateLimitRetryMs({
      error: { code: "REQUEST_LIMIT_EXCEEDED", retryMs: 3500 },
    })).toBeNull();
    expect(oddsPapiRateLimitRetryMs({
      error: { code: "RATE_LIMITED", retryMs: 120_001 },
    })).toBeNull();
    expect(oddsPapiRateLimitRetryMs(null)).toBeNull();
  });
});

describe("OddsPapi fixture odds coverage", () => {
  it("accepts only explicit soccer fixtures with bookmaker odds", () => {
    expect(hasOddsPapiSoccerFixtureOdds({ sportId: 10, hasOdds: true })).toBe(true);
    expect(hasOddsPapiSoccerFixtureOdds({ sportId: 10, hasOdds: false })).toBe(false);
    expect(hasOddsPapiSoccerFixtureOdds({ sportId: 10 })).toBe(false);
    expect(hasOddsPapiSoccerFixtureOdds({ sportId: "10", hasOdds: true })).toBe(false);
    expect(hasOddsPapiSoccerFixtureOdds({ sportId: 11, hasOdds: true })).toBe(false);
  });
});

describe("OddsPapi EUROPA / GLOBAL fixture catalogue boundary", () => {
  const base = {
    sportId: 10,
    hasOdds: true,
    participant1Name: "Flamengo",
    participant2Name: "Palmeiras",
  };

  it("admits approved non-European top-tier football for GLOBAL and excludes it from EUROPA", () => {
    const brazil = {
      ...base,
      categoryName: "Brazil",
      tournamentName: "Brasileirão Serie A",
    };
    expect(isOddsPapiSoccerFixtureInAppScope(brazil, "global")).toBe(true);
    expect(isOddsPapiSoccerFixtureInAppScope(brazil, "europe")).toBe(false);
  });

  it("keeps European competitions in EUROPA and never leaks them into GLOBAL", () => {
    const england = {
      ...base,
      participant1Name: "Arsenal",
      participant2Name: "Chelsea",
      categoryName: "England",
      tournamentName: "Premier League",
    };
    expect(isOddsPapiSoccerFixtureInAppScope(england, "europe")).toBe(true);
    expect(isOddsPapiSoccerFixtureInAppScope(england, "global")).toBe(false);
  });

  it("admits only reviewed non-European international club competitions", () => {
    const asia = {
      ...base,
      categoryName: "Asia",
      tournamentName: "AFC Champions League Elite",
    };
    expect(isOddsPapiSoccerFixtureInAppScope(asia, "global")).toBe(true);
    expect(isOddsPapiSoccerFixtureInAppScope({
      ...asia,
      tournamentName: "International Friendly",
    }, "global")).toBe(false);
  });

  it("keeps Egypt, women, youth and unknown domestic competitions out of GLOBAL", () => {
    expect(isOddsPapiSoccerFixtureInAppScope({
      ...base,
      categoryName: "Egypt",
      tournamentName: "Egyptian Premier League",
    }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({
      ...base,
      categoryName: "Brazil",
      tournamentName: "Brasileirão Feminino",
    }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({
      ...base,
      participant1Name: "Flamengo U20",
      categoryName: "Brazil",
      tournamentName: "Brasileirão Serie A",
    }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({
      ...base,
      categoryName: "Brazil",
      tournamentName: "Regional Amateur Cup",
    }, "global")).toBe(false);
  });

  it("requires a real soccer fixture, prices, country, competition and participants", () => {
    expect(isOddsPapiSoccerFixtureInAppScope({ ...base, hasOdds: false, categoryName: "Brazil", tournamentName: "Brasileirão Serie A" }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({ ...base, sportId: 11, categoryName: "Brazil", tournamentName: "Brasileirão Serie A" }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({ ...base, categoryName: "", tournamentName: "Brasileirão Serie A" }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({ ...base, categoryName: "Brazil", tournamentName: "" }, "global")).toBe(false);
    expect(isOddsPapiSoccerFixtureInAppScope({ ...base, participant2Name: "" ,categoryName: "Brazil", tournamentName: "Brasileirão Serie A" }, "global")).toBe(false);
  });
});

describe("OddsPapi market catalogue scope", () => {
  it("allows only canonical full-time soccer result, double-chance, BTTS and match-goals markets", () => {
    for (const marketType of ["1x2", "doublechance", "bothteamsscore", "totals"]) {
      expect(isOddsPapiStandardSoccerMarket({
        sportId: 10, playerProp: false, period: "fulltime", marketType,
      })).toBe(true);
    }
    for (const marketType of [
      "totals-corners", "totals-bookings", "totals-shots",
      "teamtotals-team1", "teamtotals-team2", "1x2-corners",
      "spreads", "drawnobet", "players-goals",
    ]) {
      expect(isOddsPapiStandardSoccerMarket({
        sportId: 10, playerProp: false, period: "fulltime", marketType,
      })).toBe(false);
    }
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 10, playerProp: false, period: "fulltime",
    })).toBe(false);
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 10, playerProp: true, period: "fulltime", marketType: "totals",
    })).toBe(false);
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 11, playerProp: false, period: "fulltime", marketType: "totals",
    })).toBe(false);
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 10, playerProp: false, period: "1st_half", marketType: "totals",
    })).toBe(false);
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 10, playerProp: false, period: "fulltime", marketType: "1x2", handicap: 1.5,
    })).toBe(false);
    expect(isOddsPapiStandardSoccerMarket({
      sportId: 10, playerProp: false, period: "fulltime", marketType: "1x2", handicap: 0,
    })).toBe(true);
  });
});

describe("OddsPapi fixture matching integrity", () => {
  const now = Date.parse("2026-12-21T12:00:00.000Z");
  const match = {
    home_team: "Arsenal",
    away_team: "Chelsea",
    country: "England",
    competition: "Premier League",
    kickoff_at: "2026-12-21T18:00:00.000Z",
  };
  const fixture = {
    participant1Name: "Arsenal FC",
    participant2Name: "Chelsea FC",
    categoryName: "England",
    tournamentName: "Premier League",
    startTime: "2026-12-21T18:02:00.000Z",
    statusId: 0,
    statusName: "Pre-Game",
  };

  it("accepts the same ordered teams, country, competition and near-identical future kickoff", () => {
    expect(oddsPapiFixtureMatchesApp(fixture, match, now)).toBe(true);
  });

  it("rejects a different country, competition or reversed home/away order", () => {
    expect(oddsPapiFixtureMatchesApp({ ...fixture, categoryName: "Spain" }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({ ...fixture, tournamentName: "FA Cup" }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({
      ...fixture,
      participant1Name: "Chelsea FC",
      participant2Name: "Arsenal FC",
    }, match, now)).toBe(false);
  });

  it("fails closed when country or competition metadata is missing", () => {
    expect(oddsPapiFixtureMatchesApp({ ...fixture, categoryName: "" }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({ ...fixture, tournamentName: "" }, match, now)).toBe(false);
  });

  it("rejects kickoff differences over 30 minutes and invalid timestamps", () => {
    expect(oddsPapiFixtureMatchesApp({
      ...fixture, startTime: "2026-12-21T18:31:00.000Z",
    }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({ ...fixture, startTime: "not-a-date" }, match, now)).toBe(false);
  });

  it("accepts only a future pre-match fixture", () => {
    expect(oddsPapiFixtureMatchesApp({ ...fixture, statusId: 1 }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({
      ...fixture, statusId: undefined, statusName: "In-Play",
    }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({
      ...fixture, statusId: null, statusName: "Pre-Game",
    }, match, now)).toBe(false);
    expect(oddsPapiFixtureMatchesApp({
      ...fixture, startTime: "2026-12-21T11:59:00.000Z",
    }, match, now)).toBe(false);
  });
});

describe("OddsPapi credential redaction", () => {
  it("removes the raw secret, its URL-encoded form and query parameter values", () => {
    const secret = "sample-secret/with+symbols";
    expect(redactOddsPapiSecret(
      "ODDSPAPI_HTTP_401: invalid key " + secret,
      secret,
    )).toBe("ODDSPAPI_HTTP_401: invalid key [REDACTED]");
    expect(redactOddsPapiSecret(
      "fetch failed https://api.oddspapi.io/v4/odds?apiKey=" + encodeURIComponent(secret),
      secret,
    )).toBe("fetch failed https://api.oddspapi.io/v4/odds?apiKey=[REDACTED]");
    expect(redactOddsPapiSecret(
      "apiKey=other-secret&fixtureId=12",
      secret,
    )).toBe("apiKey=[REDACTED]&fixtureId=12");
  });

  it("does not redact ordinary diagnostics when no key is configured", () => {
    expect(redactOddsPapiSecret("ODDSPAPI_HTTP_429_RATE_LIMITED", ""))
      .toBe("ODDSPAPI_HTTP_429_RATE_LIMITED");
  });
});

describe("OddsPapi monthly request budget", () => {
  it("keeps a ten-percent reserve by default and subtracts calls made outside this app", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(500, 123, 50)).toBe(377);
    expect(calculateOddsPapiMonthlyAppRequestLimit(500, 123, 123)).toBe(450);
  });

  it("protects 80 monthly requests for GLOBAL historical fixture discovery from live scans", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 0, 0, 80)).toBe(170);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 170, 170, 80)).toBe(170);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 0, 0, 80)).toBe(20);
  });

  it("lets the G3 historical importer spend its specifically reserved request pool", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 170, 0, 0)).toBe(80);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 210, 40, 0)).toBe(80);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 250, 40, 0)).toBe(40);
  });

  it("keeps external API usage fixed while local reservations increase during one scan", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 30, 1, 80, 0)).toBe(140);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 30, 2, 80, 0)).toBe(140);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 30, 40, 80, 0)).toBe(140);
    expect(calculateOddsPapiMonthlyAppRequestLimit(250, 30, 2, 80, 3)).toBe(0);
  });

  it("returns zero when the remaining budget is only the protected reserve, even on first insert", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 90, 0)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 95, 0)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(10, 9, 0)).toBe(0);
  });

  it("fails closed on malformed provider or local counters", () => {
    expect(calculateOddsPapiMonthlyAppRequestLimit(undefined, 0, 0)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, "90", 0)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 10, -1)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 101, 0)).toBe(0);
    expect(calculateOddsPapiMonthlyAppRequestLimit(100, 10, 0, -1)).toBe(0);
  });
});

describe("OddsPapi safe account-access diagnostics", () => {
  const validAccount = {
    current_subscription_id: "sub-current",
    subscriptions: [{
      subscription_id: "sub-current",
      is_active: true,
      price: null,
      request_limit: 250,
      request_count: 10,
      bookmakers: { pinnacle: {} },
      sport_ids: [10],
    }],
  };

  it("accepts a documented free soccer subscription", () => {
    expect(getOddsPapiAccountAccessFailure(validAccount)).toBeNull();
  });

  it("distinguishes malformed account, missing active plan and inactive current plan", () => {
    expect(getOddsPapiAccountAccessFailure(null)).toBe("ODDSPAPI_ACCOUNT_RESPONSE_INVALID");
    expect(getOddsPapiAccountAccessFailure({})).toBe("ODDSPAPI_ACCOUNT_SUBSCRIPTIONS_MISSING");
    expect(getOddsPapiAccountAccessFailure({ subscriptions: [] })).toBe("ODDSPAPI_NO_ACTIVE_SUBSCRIPTION");
    expect(getOddsPapiAccountAccessFailure({
      current_subscription_id: "sub-missing",
      subscriptions: validAccount.subscriptions,
    })).toBe("ODDSPAPI_CURRENT_SUBSCRIPTION_NOT_ACTIVE");
  });

  it("distinguishes missing price from a valid paid plan without authorizing it for free use", () => {
    expect(getOddsPapiAccountAccessFailure({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...validAccount.subscriptions[0], price: undefined }],
    })).toBe("ODDSPAPI_SUBSCRIPTION_PRICE_UNVERIFIED");
    expect(getOddsPapiAccountAccessFailure({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...validAccount.subscriptions[0], price: 19.99 }],
    })).toBeNull();
  });

  it("reports the exact malformed OddsPapi request quota field without exposing its value", () => {
    const withSubscription = (patch: Record<string, unknown>) => ({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...validAccount.subscriptions[0], ...patch }],
    });
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_limit: undefined })))
      .toBe("ODDSPAPI_REQUEST_LIMIT_MISSING");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_limit: "500" })))
      .toBe("ODDSPAPI_REQUEST_LIMIT_NOT_NUMBER");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_limit: 0 })))
      .toBe("ODDSPAPI_REQUEST_LIMIT_INVALID");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_count: undefined })))
      .toBe("ODDSPAPI_REQUEST_COUNT_MISSING");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_count: "10" })))
      .toBe("ODDSPAPI_REQUEST_COUNT_NOT_NUMBER");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_count: -1 })))
      .toBe("ODDSPAPI_REQUEST_COUNT_INVALID");
    expect(getOddsPapiAccountAccessFailure(withSubscription({ request_count: 251, request_limit: 250 })))
      .toBe("ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT");
  });

  it("distinguishes absent bookmaker access from absent soccer scope", () => {
    expect(getOddsPapiAccountAccessFailure({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...validAccount.subscriptions[0], bookmakers: {} }],
    })).toBe("ODDSPAPI_BOOKMAKER_ACCESS_MISSING");
    expect(getOddsPapiAccountAccessFailure({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...validAccount.subscriptions[0], sport_ids: [11, 12] }],
    })).toBe("ODDSPAPI_SOCCER_ACCESS_NOT_INCLUDED");
  });
});

describe("OddsPapi GLOBAL historical bookmaker ordering", () => {
  it("uses only the three highest-priority worldwide books and keeps exact OddsPapi slugs", () => {
    expect(rankGlobalG3HistoricalBookmakers([
      "bwin.be",
      "unibet.be",
      "pinnacle+30",
      "bet365",
      "1xbet",
      "betfair",
      "marathonbet",
    ])).toEqual([
      "pinnacle+30",
      "bet365",
      "1xbet",
    ]);
  });

  it("removes duplicates or malformed slugs and caps the selected list at three", () => {
    expect(rankGlobalG3HistoricalBookmakers([
      "Pinnacle",
      "pinnacle",
      "bad bookmaker slug",
      "",
      "bet365",
      "unibet.be",
      "bwin.be",
    ])).toEqual(["pinnacle", "bet365", "bwin.be"]);
  });

  it("keeps the only available bookmakers as a fallback without inventing account access", () => {
    expect(rankGlobalG3HistoricalBookmakers(["unibet.be", "bwin.be"]))
      .toEqual(["bwin.be", "unibet.be"]);
  });
});

describe("OddsPapi active subscription and quota validation", () => {
  const account = {
    current_subscription_id: "sub-current",
    subscriptions: [
      {
        subscription_id: "sub-expired",
        is_active: false,
        request_limit: 500,
        request_count: 499,
        bookmakers: { "old-book": {} },
      },
      {
        subscription_id: "sub-current",
        is_active: true,
        price: null,
        request_limit: 500,
        request_count: 123,
        bookmakers: { "bwin.be": {}, "unibet.be": {} },
        sport_ids: [10, 11],
      },
    ],
  };

  it("uses the explicitly current active subscription and its exact quota", () => {
    expect(resolveOddsPapiAccountAccess(account)).toEqual({
      subscription_id: "sub-current",
      subscription_price: null,
      is_free_plan: true,
      request_limit: 500,
      request_count: 123,
      bookmaker_slugs: ["bwin.be", "unibet.be"],
      sport_ids: [10, 11],
    });
  });

  it("accepts an explicitly free active soccer plan without a payment price", () => {
    const current = account.subscriptions[1]!;
    const resolved = resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, price: null }],
    });
    expect(resolved?.is_free_plan).toBe(true);
    expect(resolved?.subscription_price).toBeNull();
  });

  it("identifies zero-price plans as free and positive-price plans as paid", () => {
    const current = account.subscriptions[1]!;
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, price: 0 }],
    })?.is_free_plan).toBe(true);
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, price: 19.99 }],
    })?.is_free_plan).toBe(false);
  });

  it("rejects a missing or malformed plan price instead of assuming free access", () => {
    const current = account.subscriptions[1]!;
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, price: undefined }],
    })).toBeNull();
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, price: "0" }],
    })).toBeNull();
  });

  it("fails closed when the current subscription is missing or inactive", () => {
    expect(resolveOddsPapiAccountAccess({
      ...account,
      current_subscription_id: "missing",
    })).toBeNull();
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...account.subscriptions[1], is_active: false }],
    })).toBeNull();
  });

  it("does not guess quota limits or request counts when fields are absent or malformed", () => {
    for (const patch of [
      { request_limit: undefined },
      { request_count: undefined },
      { request_limit: 0 },
      { request_limit: 500.5 },
      { request_count: -1 },
      { request_count: 501 },
      { request_count: "123" },
    ]) {
      const current = account.subscriptions[1]!;
      expect(resolveOddsPapiAccountAccess({
        current_subscription_id: "sub-current",
        subscriptions: [{ ...current, ...patch }],
      })).toBeNull();
    }
  });

  it("requires the active subscription to include soccer sportId 10", () => {
    const current = account.subscriptions[1]!;
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, sport_ids: [11, 12] }],
    })).toBeNull();
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, sport_ids: undefined }],
    })).toBeNull();
  });

  it("requires non-empty bookmaker access and rejects ambiguous active subscriptions", () => {
    const current = account.subscriptions[1]!;
    expect(resolveOddsPapiAccountAccess({
      current_subscription_id: "sub-current",
      subscriptions: [{ ...current, bookmakers: {} }],
    })).toBeNull();
    expect(resolveOddsPapiAccountAccess({
      subscriptions: [
        { ...current, subscription_id: "sub-a" },
        { ...current, subscription_id: "sub-b" },
      ],
    })).toBeNull();
  });

  it("requires a stable subscription identifier when current_subscription_id is absent", () => {
    const current = account.subscriptions[1]!;
    expect(resolveOddsPapiAccountAccess({
      subscriptions: [{ ...current, subscription_id: undefined }],
    })).toBeNull();
  });
});

describe("OddsPapi multi-bookmaker odds adapter", () => {
  it("reports key presence without exposing the key", () => {
    expect(isOddsPapiKeyConfigured("test-secret")).toBe(true);
    expect(isOddsPapiKeyConfigured("  test-secret  ")).toBe(true);
    expect(isOddsPapiKeyConfigured("")).toBe(false);
    expect(isOddsPapiKeyConfigured("   ")).toBe(false);
    expect(isOddsPapiKeyConfigured(undefined)).toBe(false);
  });

  it("requests one fixture without a bookmaker filter so every bookmaker in the plan is returned", () => {
    const url = new URL(oddsPapiRequestUrl(
      "/odds?fixtureId=id1000001761301153&language=en&verbosity=3",
      "test-key",
    ));
    expect(url.pathname).toBe("/v4/odds");
    expect(url.searchParams.get("fixtureId")).toBe("id1000001761301153");
    expect(url.searchParams.get("bookmakers")).toBeNull();
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.get("verbosity")).toBe("3");
    expect(url.searchParams.get("apiKey")).toBe("test-key");
  });

  it("rejects a missing key without sending a provider request", () => {
    expect(() => oddsPapiRequestUrl("/tournaments?sportId=10", " ")).toThrow("ODDSPAPI_API_KEY_NOT_CONFIGURED");
  });

  it("normalizes team names without losing stable matching aliases", () => {
    expect(oddsPapiTeamKey("Bayern München")).toBe("bayern munich");
    expect(oddsPapiTeamKey("FC Köln")).toBe("koln");
    expect(oddsPapiTeamKey("Le Havre AC")).toBe("le havre");
  });

  it("maps the official OddsPapi 1X2 market outcomes 1, X and 2", () => {
    const market = {
      marketType: "1x2",
      marketName: "Full Time Result",
      period: "fulltime",
    };
    expect(mapOddsPapiSelection(market, "1")).toEqual({ market: "1X2", selection: "1" });
    expect(mapOddsPapiSelection(market, "X")).toEqual({ market: "1X2", selection: "X" });
    expect(mapOddsPapiSelection(market, "2")).toEqual({ market: "1X2", selection: "2" });
  });

  it("maps official numeric Double Chance outcomes", () => {
    const market = { marketType: "doublechance", marketName: "Double Chance", period: "fulltime" };
    expect(mapOddsPapiSelection(market, "1X")).toEqual({ market: "DOUBLE_CHANCE", selection: "1X" });
    expect(mapOddsPapiSelection(market, "X2")).toEqual({ market: "DOUBLE_CHANCE", selection: "X2" });
    expect(mapOddsPapiSelection(market, "12")).toEqual({ market: "DOUBLE_CHANCE", selection: "12" });
  });

  it("maps supported full-time, double-chance, BTTS and goal-total outcomes", () => {
    expect(mapOddsPapiSelection({ marketType: "1X2", period: "fulltime" }, "Home")).toEqual({ market: "1X2", selection: "1" });
    expect(mapOddsPapiSelection({ marketName: "Full Time Result", period: "fulltime" }, "The Draw")).toEqual({ market: "1X2", selection: "X" });
    expect(mapOddsPapiSelection({ marketName: "Double Chance", period: "fulltime" }, "Home or Draw")).toEqual({ market: "DOUBLE_CHANCE", selection: "1X" });
    expect(mapOddsPapiSelection({ marketName: "Double Chance", period: "fulltime" }, "Home/Draw")).toEqual({ market: "DOUBLE_CHANCE", selection: "1X" });
    expect(mapOddsPapiSelection({ marketName: "Double Chance", period: "fulltime" }, "Draw/Away")).toEqual({ market: "DOUBLE_CHANCE", selection: "X2" });
    expect(mapOddsPapiSelection({ marketType: "bothteamsscore", marketName: "Both Teams to Score", period: "fulltime" }, "Yes")).toEqual({ market: "GOALS", selection: "BTTS_YES" });
    expect(mapOddsPapiSelection({ marketType: "Totals", period: "fulltime", handicap: 2.5 }, "Over 2.5")).toEqual({ market: "GOALS", selection: "OVER_2.5" });
  });

  it("reads a supported total-goal line from the outcome when market metadata omits the handicap", () => {
    expect(mapOddsPapiSelection({ marketType: "totals", period: "fulltime" }, "Under 3.5"))
      .toEqual({ market: "GOALS", selection: "UNDER_3.5" });
    expect(mapOddsPapiSelection({ marketName: "Total Goals", period: "fulltime" }, "Over 2.5"))
      .toEqual({ market: "GOALS", selection: "OVER_2.5" });
    expect(mapOddsPapiSelection({ marketType: "totalgoals", marketName: "Total Goals", period: "fulltime" }, "Over 2.5"))
      .toBeNull();
  });

  it("rejects unknown markets and unsupported goal lines", () => {
    expect(mapOddsPapiSelection({ marketName: "Correct Score", period: "fulltime" }, "1-0")).toBeNull();
    expect(mapOddsPapiSelection({ marketType: "Totals", period: "fulltime", handicap: "4.5" }, "Over 4.5")).toBeNull();
  });

  it("rejects markets from other periods and when the provider's total line disagrees with the outcome", () => {
    expect(mapOddsPapiSelection({
      marketType: "1x2", marketName: "Full Time Result", period: "1st_half",
    }, "Home")).toBeNull();
    expect(mapOddsPapiSelection({
      marketType: "totals", marketName: "Over Under Full Time", period: "fulltime", handicap: 3.5,
    }, "Over 2.5")).toBeNull();
    expect(mapOddsPapiSelection({
      marketType: "totals", period: "fulltime", handicap: "2.5/3",
    }, "Over")).toBeNull();
    expect(mapOddsPapiSelection({
      marketType: "totals", period: "fulltime", handicap: 2.5,
    }, "Over")).toEqual({ market: "GOALS", selection: "OVER_2.5" });
  });

  it("rejects corners, bookings, shots and team totals even when outcomes look like goal totals", () => {
    for (const marketType of [
      "totals-corners", "totals-bookings", "totals-shots",
      "teamtotals-team1", "teamtotals-team2", "teamtotals-corners-team1",
    ]) {
      expect(mapOddsPapiSelection({
        marketType, marketName: "Over Under", period: "fulltime", handicap: 1.5,
      }, "Over 1.5")).toBeNull();
      expect(isOddsPapiStandardSoccerMarket({
        sportId: 10, playerProp: false, marketType, period: "fulltime",
      })).toBe(false);
    }
  });

  it("revalidates stored OddsPapi rows against their original canonical market type", () => {
    const quote = (marketType: string) => JSON.stringify({
      market: { sportId: 10, playerProp: false, marketType, period: "fulltime", handicap: 1.5 },
      outcome: { outcomeName: "Over 1.5" },
    });
    expect(isOddsPapiStoredQuoteMappingValid(quote("totals"), "GOALS", "OVER_1.5")).toBe(true);
    for (const marketType of ["totals-corners", "totals-bookings", "teamtotals-team1"]) {
      expect(isOddsPapiStoredQuoteMappingValid(quote(marketType), "GOALS", "OVER_1.5")).toBe(false);
    }
    expect(isOddsPapiStoredQuoteMappingValid("{broken", "GOALS", "OVER_1.5")).toBe(false);
    expect(isOddsPapiStoredQuoteMappingValid(null, "GOALS", "OVER_1.5")).toBe(false);
    const noOutcome = (handicap: number) => JSON.stringify({
      market: { sportId: 10, playerProp: false, marketType: "totals", period: "fulltime", handicap },
    });
    expect(isOddsPapiStoredQuoteMappingValid(noOutcome(1.5), "GOALS", "OVER_1.5")).toBe(true);
    expect(isOddsPapiStoredQuoteMappingValid(noOutcome(2.5), "GOALS", "OVER_1.5")).toBe(false);
  });

  it("fails closed when the provider omits the match period", () => {
    expect(mapOddsPapiSelection({ marketType: "1x2" }, "Home")).toBeNull();
  });

  it("treats bookmakerChangedAt as a last-change time, not an age limit", () => {
    const now = Date.parse("2026-12-21T15:00:00.000Z");
    expect(isValidOddsPapiChangedAt("2026-12-18T10:00:00.000Z", now)).toBe(true);
    expect(isValidOddsPapiChangedAt("2026-12-21T15:01:00.000Z", now)).toBe(false);
    expect(isValidOddsPapiChangedAt("not-a-timestamp", now)).toBe(false);
  });

  it("rejects first-half markets rather than mapping them as full-match prices", () => {
    expect(mapOddsPapiSelection({ marketType: "1x2", period: "p1" }, "Home")).toBeNull();
    expect(mapOddsPapiSelection({ marketType: "totals", period: "firsthalf", handicap: 1.5 }, "Over"))
      .toBeNull();
  });
});
