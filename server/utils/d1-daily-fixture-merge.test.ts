import { describe, expect, it } from "vitest";
import { mapPersistedDailyEuropeanFixture, mapPersistedDailyGlobalFixture, mergeSupplementalDailyFixtures, type DailyEuropeanFixture } from "./d1-daily-fixture-merge";

function fixture(
  external_id: string,
  source: string,
  overrides: Partial<DailyEuropeanFixture> = {},
): DailyEuropeanFixture {
  return {
    external_id,
    source,
    competition: "Premier League",
    country: "England",
    gender: "men",
    home_team: "Arsenal",
    away_team: "Chelsea",
    kickoff_at: "2026-12-22T19:00:00.000Z",
    kickoff_date: "2026-12-22",
    status: "scheduled",
    ...overrides,
  };
}

describe("persisted app-discovered daily European fixtures", () => {
  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: "stored-row-1",
    external_id: "source-101",
    source: "FootyNomad",
    competition: "Premier League",
    country: "England",
    gender: "men",
    home_team: "Arsenal",
    away_team: "Chelsea",
    kickoff_at: "2026-12-22T19:00:00.000Z",
    kickoff_date: "2026-12-22",
    status: "scheduled",
    ...overrides,
  });

  it("maps a previously found same-day senior men's European fixture", () => {
    expect(mapPersistedDailyEuropeanFixture(stored(), "2026-12-22")).toMatchObject({
      external_id: "source-101",
      source: "FootyNomad",
      competition: "Premier League",
      country: "England",
      gender: "men",
      home_team: "Arsenal",
      away_team: "Chelsea",
      kickoff_date: "2026-12-22",
      status: "scheduled",
    });
  });

  it("normalizes provider status codes before deciding pre-match eligibility", () => {
    expect(mapPersistedDailyEuropeanFixture(stored({ status: "NS" }), "2026-12-22")?.status).toBe("scheduled");
    expect(mapPersistedDailyEuropeanFixture(stored({ status: "TBD" }), "2026-12-22")?.status).toBe("time_to_be_defined");
    expect(mapPersistedDailyEuropeanFixture(stored({ status: "FT" }), "2026-12-22")?.status).toBe("finished");
    expect(mapPersistedDailyEuropeanFixture(stored({ status: "1H" }), "2026-12-22")?.status).toBe("live");
  });

  it("uses the legacy league label when competition is empty", () => {
    expect(mapPersistedDailyEuropeanFixture(stored({
      competition: null,
      league: "Premier League",
    }), "2026-12-22")).toMatchObject({
      competition: "Premier League",
      country: "England",
    });
  });

  it("rejects other days, non-European domestic fixtures, unknown gender, women and youth", () => {
    expect(mapPersistedDailyEuropeanFixture(stored({ kickoff_at: "2026-12-23T00:00:00.000Z" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({ country: "Brazil" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({ gender: "" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({ gender: "women" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({ competition: "Premier League U21" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({ source: "API-Football-History" }), "2026-12-22")).toBeNull();
  });

  it("allows explicit UEFA club competitions under the existing UEFA exception", () => {
    expect(mapPersistedDailyEuropeanFixture(stored({
      country: "World",
      competition: "UEFA Champions League",
    }), "2026-12-22")).toMatchObject({
      competition: "UEFA Champions League",
      country: "World",
    });
    expect(mapPersistedDailyEuropeanFixture(stored({
      country: "Israel",
      competition: "Ligat ha'Al",
    }), "2026-12-22")).toBeNull();
  });

  it("adds a stored fixture missing from current providers and counts it", () => {
    const primary = [{
      external_id: "api-1",
      source: "API-Football",
      competition: "Premier League",
      country: "England",
      gender: "men",
      home_team: "Arsenal FC",
      away_team: "Chelsea FC",
      kickoff_at: "2026-12-22T17:00:00.000Z",
      kickoff_date: "2026-12-22",
      status: "scheduled",
    }];
    const candidate = mapPersistedDailyEuropeanFixture(stored({
      external_id: "other-source-202",
      home_team: "Liverpool",
      away_team: "Everton",
    }), "2026-12-22")!;
    const merged = mergeSupplementalDailyFixtures(primary, [candidate]);
    expect(merged.fixtures).toHaveLength(2);
    expect(merged.supplemental_added).toBe(1);
    expect(merged.supplemental_duplicates).toBe(0);
  });

  it("does not add the stored duplicate of an API-Football fixture", () => {
    const primary = [{
      external_id: "api-1",
      source: "API-Football",
      competition: "Premier League",
      country: "England",
      gender: "men",
      home_team: "Arsenal FC",
      away_team: "Chelsea FC",
      kickoff_at: "2026-12-22T19:02:00.000Z",
      kickoff_date: "2026-12-22",
      status: "scheduled",
    }];
    const candidate = mapPersistedDailyEuropeanFixture(stored(), "2026-12-22")!;
    const merged = mergeSupplementalDailyFixtures(primary, [candidate]);
    expect(merged.fixtures).toEqual(primary);
    expect(merged.supplemental_added).toBe(0);
    expect(merged.supplemental_duplicates).toBe(1);
  });
});

describe("Global Beta persisted fixture mapping", () => {
  const stored = (overrides: Record<string, unknown> = {}) => ({
    external_id: "global-101",
    source: "API-Football",
    competition: "Major League Soccer",
    country: "United States",
    gender: "men",
    home_team: "Inter Miami",
    away_team: "LA Galaxy",
    kickoff_at: "2026-12-22T19:00:00.000Z",
    status: "NS",
    ...overrides,
  });

  it("allows seven days of persisted GLOBAL fixtures but keeps EUROPA same-day only", () => {
    const future = stored({
      country: "United States",
      competition: "Major League Soccer",
      kickoff_at: "2026-12-29T19:00:00.000Z",
      kickoff_date: "2026-12-29",
      home_team: "Inter Miami",
      away_team: "LA Galaxy",
    });
    expect(mapPersistedDailyGlobalFixture(future, "2026-12-23", 7)?.kickoff_date).toBe("2026-12-29");
    expect(mapPersistedDailyGlobalFixture(future, "2026-12-23", 6)).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(future, "2026-12-23")).toBeNull();
  });

  it("accepts same-day senior domestic fixtures from any named country", () => {
    expect(mapPersistedDailyGlobalFixture(stored(), "2026-12-22")).toMatchObject({
      external_id: "global-101",
      country: "United States",
      competition: "Major League Soccer",
      gender: "men",
      status: "scheduled",
    });
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "Japan",
      competition: "J1 League",
      home_team: "Kawasaki Frontale",
      away_team: "Yokohama F. Marinos",
    }), "2026-12-22")).not.toBeNull();
  });

  it("classifies and admits named approved domestic cups in GLOBAL persisted feeds", () => {
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "Brazil",
      competition: "Copa do Brasil",
      home_team: "Flamengo",
      away_team: "Palmeiras",
    }), "2026-12-22")).not.toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "Japan",
      competition: "Emperor's Cup",
      home_team: "Kashima Antlers",
      away_team: "Urawa Reds",
    }), "2026-12-22")).not.toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "Japan",
      competition: "Emperor's Cup",
      home_team: "Kashima Antlers",
      away_team: "Urawa Reds",
    }), "2026-12-22")).not.toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "Brazil",
      competition: "Cup",
    }), "2026-12-22")).toBeNull();
  });

  it("maps approved continental club competitions from the independent fallback feed", () => {
    for (const competition of [
      "AFC Champions League Elite",
      "CAF Champions League",
      "OFC Champions League",
      "Copa Libertadores",
      "Copa Sudamericana",
    ]) {
      expect(mapPersistedDailyGlobalFixture(stored({
        country: "World",
        competition,
        home_team: "Al Hilal",
        away_team: "Al Ain",
      }), "2026-12-22")).not.toBeNull();
    }
  });

  it("keeps explicit continental club competitions but rejects unknown world events and national friendlies", () => {
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "World",
      competition: "Copa Libertadores",
    }), "2026-12-22")).not.toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "World",
      competition: "FIFA World Cup",
    }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({
      country: "World",
      competition: "International Friendly",
    }), "2026-12-22")).toBeNull();
  });

  it("rejects unknown gender, youth, women's fixtures, wrong dates and history-only rows", () => {
    expect(mapPersistedDailyGlobalFixture(stored({ gender: "" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({ competition: "J League U21" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({ competition: "Women's Super League" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({ kickoff_at: "2026-12-23T00:00:00.000Z" }), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyGlobalFixture(stored({ source: "API-Football-History" }), "2026-12-22")).toBeNull();
  });

  it("does not widen the existing Europe mapper", () => {
    expect(mapPersistedDailyEuropeanFixture(stored(), "2026-12-22")).toBeNull();
    expect(mapPersistedDailyEuropeanFixture(stored({
      country: "Belgium",
      competition: "Jupiler Pro League",
    }), "2026-12-22")).not.toBeNull();
  });
});

describe("European daily fixture source union", () => {
  it("adds a FootyNomad fixture that is missing from the primary API-Football feed", () => {
    const primary = [fixture("api-1", "API-Football")];
    const supplemental = [
      fixture("footy-1", "FootyNomad", {
        competition: "Eredivisie",
        country: "Netherlands",
        home_team: "Ajax",
        away_team: "PSV",
        kickoff_at: "2026-12-22T20:00:00.000Z",
      }),
    ];

    const result = mergeSupplementalDailyFixtures(primary, supplemental);

    expect(result.fixtures.map(row => row.external_id)).toEqual(["api-1", "footy-1"]);
    expect(result).toMatchObject({
      supplemental_received: 1,
      supplemental_added: 1,
      supplemental_duplicates: 0,
    });
  });

  it("keeps the API-Football row when both sources report the same fixture", () => {
    const primary = [fixture("api-1", "API-Football")];
    const supplemental = [
      fixture("footy-1", "FootyNomad", {
        home_team: "Arsenal FC",
        away_team: "Chelsea FC",
        kickoff_at: "2026-12-22T21:15:00.000Z",
      }),
    ];

    const result = mergeSupplementalDailyFixtures(primary, supplemental);

    expect(result.fixtures).toEqual(primary);
    expect(result).toMatchObject({
      supplemental_received: 1,
      supplemental_added: 0,
      supplemental_duplicates: 1,
    });
  });

  it("does not merge same-team fixtures from different countries or competitions", () => {
    const primary = [fixture("api-1", "API-Football")];
    const supplemental = [
      fixture("footy-other-country", "FootyNomad", { country: "Spain" }),
      fixture("footy-other-cup", "FootyNomad", { competition: "FA Cup" }),
    ];

    const result = mergeSupplementalDailyFixtures(primary, supplemental);

    expect(result.fixtures.map(row => row.external_id)).toEqual([
      "api-1",
      "footy-other-country",
      "footy-other-cup",
    ]);
    expect(result.supplemental_added).toBe(2);
    expect(result.supplemental_duplicates).toBe(0);
  });

  it("does not merge reversed home/away order or a fixture outside the four-hour window", () => {
    const primary = [fixture("api-1", "API-Football")];
    const supplemental = [
      fixture("footy-reversed", "FootyNomad", {
        home_team: "Chelsea",
        away_team: "Arsenal",
      }),
      fixture("footy-late", "FootyNomad", {
        kickoff_at: "2026-12-23T00:00:00.000Z",
      }),
    ];

    const result = mergeSupplementalDailyFixtures(primary, supplemental);

    expect(result.fixtures.map(row => row.external_id)).toEqual([
      "api-1",
      "footy-reversed",
      "footy-late",
    ]);
    expect(result.supplemental_added).toBe(2);
  });

  it("deduplicates repeated supplemental provider IDs deterministically", () => {
    const primary = [fixture("api-1", "API-Football")];
    const repeated = fixture("footy-1", "FootyNomad", {
      competition: "Eredivisie",
      country: "Netherlands",
      home_team: "Ajax",
      away_team: "PSV",
    });
    const result = mergeSupplementalDailyFixtures(primary, [repeated, repeated]);

    expect(result.fixtures.map(row => row.external_id)).toEqual(["api-1", "footy-1"]);
    expect(result.supplemental_added).toBe(1);
    expect(result.supplemental_duplicates).toBe(1);
  });
});

describe("Global daily fixture source union", () => {
  it("supplements API-Football with eligible worldwide FootyNomad fixtures and deduplicates overlaps", () => {
    const primary = [
      fixture("api-mls-1", "API-Football", {
        competition: "Major League Soccer",
        country: "United States",
        home_team: "Inter Miami",
        away_team: "LA Galaxy",
      }),
    ];
    const supplemental = [
      fixture("footy-mls-duplicate", "FootyNomad", {
        competition: "Major League Soccer",
        country: "United States",
        home_team: "Inter Miami CF",
        away_team: "LA Galaxy",
        kickoff_at: "2026-12-22T20:00:00.000Z",
      }),
      fixture("footy-j1-1", "FootyNomad", {
        competition: "J1 League",
        country: "Japan",
        home_team: "Kawasaki Frontale",
        away_team: "Yokohama F. Marinos",
      }),
    ];

    const result = mergeSupplementalDailyFixtures(primary, supplemental);

    expect(result.fixtures.map(row => row.external_id)).toEqual([
      "api-mls-1",
      "footy-j1-1",
    ]);
    expect(result).toMatchObject({
      supplemental_received: 2,
      supplemental_added: 1,
      supplemental_duplicates: 1,
    });
  });

  it("uses eligible worldwide supplemental fixtures when the primary result is empty", () => {
    const supplemental = [
      fixture("footy-j1-1", "FootyNomad", {
        competition: "J1 League",
        country: "Japan",
        home_team: "Kawasaki Frontale",
        away_team: "Yokohama F. Marinos",
      }),
    ];

    const result = mergeSupplementalDailyFixtures([], supplemental);

    expect(result.fixtures).toEqual(supplemental);
    expect(result).toMatchObject({
      supplemental_received: 1,
      supplemental_added: 1,
      supplemental_duplicates: 0,
    });
  });
});
