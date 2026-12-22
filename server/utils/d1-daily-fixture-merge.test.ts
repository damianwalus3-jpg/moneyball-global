import { describe, expect, it } from "vitest";
import { mergeSupplementalDailyFixtures, type DailyEuropeanFixture } from "./d1-daily-fixture-merge";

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
