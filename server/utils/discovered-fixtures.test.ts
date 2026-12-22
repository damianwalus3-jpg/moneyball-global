import { describe, expect, it } from "vitest";
import {
  mapStoredDiscoveredFixture,
  mergeDiscoveredDayFixtures,
  type DiscoveredDayFixture,
} from "./discovered-fixtures";

const DAY = "2026-12-22";
const stored = (overrides: Record<string, unknown> = {}) => ({
  external_id: "fn-101",
  source: "FootyNomad",
  competition: "Premier League",
  country: "England",
  gender: "men",
  home_team: "Arsenal",
  away_team: "Chelsea",
  kickoff_at: DAY + "T19:00:00.000Z",
  kickoff_date: DAY,
  status: "scheduled",
  ...overrides,
});

const primary: DiscoveredDayFixture = {
  external_id: "api-1",
  source: "API-Football",
  competition: "Premier League",
  country: "England",
  gender: "men",
  home_team: "Arsenal FC",
  away_team: "Chelsea FC",
  kickoff_at: DAY + "T19:02:00.000Z",
  kickoff_date: DAY,
  status: "scheduled",
};

describe("app-discovered European fixture reconciliation", () => {
  it("keeps a valid same-day European senior fixture from another app source", () => {
    expect(mapStoredDiscoveredFixture(stored(), DAY)).toMatchObject({
      external_id: "fn-101",
      source: "FootyNomad",
      country: "England",
      competition: "Premier League",
      home_team: "Arsenal",
      away_team: "Chelsea",
      kickoff_date: DAY,
      gender: "men",
    });
  });

  it("falls back to the legacy league field when competition is empty", () => {
    expect(mapStoredDiscoveredFixture(stored({
      competition: null,
      league: "Premier League",
    }), DAY)).toMatchObject({
      competition: "Premier League",
      country: "England",
    });
  });

  it("rejects wrong-day, non-European, women's, youth and historical-source rows", () => {
    expect(mapStoredDiscoveredFixture(stored({ kickoff_at: "2026-12-23T00:00:00.000Z" }), DAY)).toBeNull();
    expect(mapStoredDiscoveredFixture(stored({ country: "Brazil" }), DAY)).toBeNull();
    expect(mapStoredDiscoveredFixture(stored({ gender: "women" }), DAY)).toBeNull();
    expect(mapStoredDiscoveredFixture(stored({ competition: "Premier League U21" }), DAY)).toBeNull();
    expect(mapStoredDiscoveredFixture(stored({ source: "API-Football-History" }), DAY)).toBeNull();
  });

  it("keeps explicitly named UEFA competitions even when the provider country is continental", () => {
    expect(mapStoredDiscoveredFixture(stored({
      external_id: "uefa-404",
      country: "World",
      competition: "UEFA Champions League",
    }), DAY)).toMatchObject({
      external_id: "uefa-404",
      competition: "UEFA Champions League",
      country: "World",
    });
    expect(mapStoredDiscoveredFixture(stored({
      country: "Israel",
      competition: "Ligat ha'Al",
    }), DAY)).toBeNull();
  });

  it("preserves the API-Football primary row and deduplicates the same event across sources", () => {
    const candidate = mapStoredDiscoveredFixture(stored(), DAY)!;
    const result = mergeDiscoveredDayFixtures([primary], [candidate, candidate]);
    expect(result.fixtures).toEqual([primary]);
    expect(result).toMatchObject({ considered: 2, added: 0, duplicates: 2 });
  });

  it("adds a different discovered fixture instead of losing it", () => {
    const candidate = mapStoredDiscoveredFixture(stored({
      external_id: "fn-202",
      home_team: "Liverpool",
      away_team: "Everton",
    }), DAY)!;
    const result = mergeDiscoveredDayFixtures([primary], [candidate]);
    expect(result.fixtures).toHaveLength(2);
    expect(result.fixtures[1]).toMatchObject({ external_id: "fn-202", source: "FootyNomad" });
    expect(result).toMatchObject({ considered: 1, added: 1, duplicates: 0 });
  });

  it("does not collapse same teams from a different competition into the primary event", () => {
    const candidate = mapStoredDiscoveredFixture(stored({
      external_id: "cup-303",
      competition: "FA Cup",
    }), DAY)!;
    const result = mergeDiscoveredDayFixtures([primary], [candidate]);
    expect(result.fixtures).toHaveLength(2);
    expect(result.added).toBe(1);
  });
});
