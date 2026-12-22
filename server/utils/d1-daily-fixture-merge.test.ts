import { describe, expect, it } from "vitest";
import { mapPersistedDailyEuropeanFixture, mergeSupplementalDailyFixtures, type DailyEuropeanFixture } from "./d1-daily-fixture-merge";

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
