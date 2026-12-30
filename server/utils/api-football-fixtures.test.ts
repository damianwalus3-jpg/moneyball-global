import { describe, expect, it } from "vitest";
import { mapApiFootballFixtures } from "./api-football-fixtures";

function makeFixture(
  id: number,
  country: string,
  competition: string,
  options: {
    type?: string;
    status?: string;
    home?: string;
    away?: string;
    date?: string;
  } = {},
): Record<string, unknown> {
  return {
    fixture: {
      id,
      date: options.date ?? "2026-12-16T20:00:00+01:00",
      status: { short: options.status ?? "NS" },
    },
    league: { name: competition, country, type: options.type ?? "League" },
    teams: {
      home: { name: options.home ?? "Home FC" },
      away: { name: options.away ?? "Away FC" },
    },
  };
}

describe("API-Football daily European fixture mapping", () => {
  it("keeps the existing Europe default and admits worldwide domestic leagues only in explicit Global Beta", () => {
    const rows = [
      makeFixture(101, "United States", "Major League Soccer"),
      makeFixture(102, "Brazil", "Serie A"),
      makeFixture(103, "Japan", "J1 League"),
      makeFixture(104, "World", "FIFA World Cup"),
      makeFixture(105, "United States", "Women's Super League"),
      makeFixture(106, "Egypt", "Premier League"),
    ];
    expect(mapApiFootballFixtures(rows, "2026-12-16").map(row => row.external_id)).toEqual([]);
    expect(mapApiFootballFixtures(rows, "2026-12-16", "global").map(row => row.external_id)).toEqual(["101","102","103"]);
  });

  it("includes first, second and lower domestic senior men's tiers", () => {
    const rows = mapApiFootballFixtures([
      makeFixture(1, "England", "Premier League"),
      makeFixture(2, "France", "National 2 - Group C"),
      makeFixture(3, "Poland", "III Liga - Group 1"),
      makeFixture(4, "Spain", "Tercera Federación - Group 1"),
      makeFixture(5, "Poland", "Senior Football Competition"),
    ], "2026-12-16");
    expect(rows.map(row => row.external_id)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("includes senior cups and UEFA fixtures while excluding women, youth and non-European leagues", () => {
    const rows = mapApiFootballFixtures([
      makeFixture(1, "England", "FA Cup", { type: "Cup" }),
      makeFixture(2, "World", "UEFA Nations League"),
      makeFixture(3, "Sweden", "Damallsvenskan"),
      makeFixture(4, "Spain", "Primera División", { home: "Real Madrid Castilla" }),
      makeFixture(5, "USA", "Major League Soccer"),
      makeFixture(6, "Israel", "Ligat Winner"),
      makeFixture(7, "England", "National Cup", { type: "League" }),
      makeFixture(8, "England", "Unlisted Competition", { type: "Regional" }),
    ], "2026-12-16");
    expect(rows.map(row => row.external_id)).toEqual(["1", "2", "7"]);
  });

  it("keeps all geographic Europe and UEFA out of GLOBAL while admitting worldwide leagues", () => {
    const rows = mapApiFootballFixtures([
      makeFixture(201, "England", "Premier League", { type: "League" }),
      makeFixture(202, "Scotland", "Premiership", { type: "League" }),
      makeFixture(203, "Belgium", "Jupiler Pro League", { type: "League" }),
      makeFixture(204, "World", "UEFA Champions League", { type: "Cup" }),
      makeFixture(205, "Brazil", "Serie A", { type: "League" }),
      makeFixture(206, "Japan", "J1 League", { type: "League" }),
      makeFixture(207, "Egypt", "Premier League", { type: "League" }),
      makeFixture(208, "Egypt", "Egypt Cup", { type: "Cup" }),
    ], "2026-12-16", "global", 7);
    expect(rows.map(row => row.external_id)).toEqual(["205", "206"]);
  });

  it("preserves stable API-Football home and away team IDs for history lookup", () => {
    const raw = makeFixture(901, "Belgium", "Challenger Pro League", {
      home: "Lommel SK",
      away: "Club Brugge",
    });
    const teams = raw["teams"] as Record<string, Record<string, unknown>>;
    teams["home"] = { id: 12345, name: "Lommel SK" };
    teams["away"] = { id: 98765, name: "Club Brugge" };
    const [mapped] = mapApiFootballFixtures([raw], "2026-12-16");
    expect(mapped).toMatchObject({
      external_id: "901",
      home_team_provider_id: 12345,
      away_team_provider_id: 98765,
    });
  });

  it("preserves stable API-Football home and away team IDs for history lookup", () => {
    const raw = makeFixture(901, "Belgium", "Challenger Pro League", {
      home: "Lommel SK",
      away: "Club Brugge",
    });
    const teams = raw["teams"] as Record<string, Record<string, unknown>>;
    teams["home"] = { id: 12345, name: "Lommel SK" };
    teams["away"] = { id: 98765, name: "Club Brugge" };
    const [mapped] = mapApiFootballFixtures([raw], "2026-12-16");
    expect(mapped).toMatchObject({
      external_id: "901",
      home_team_provider_id: 12345,
      away_team_provider_id: 98765,
    });
  });

  it("maps provider status and keeps the stable API fixture ID", () => {
    const rows = mapApiFootballFixtures([
      makeFixture(11, "Belgium", "Jupiler Pro League", { status: "NS" }),
      makeFixture(12, "Belgium", "Jupiler Pro League", { status: "1H" }),
      makeFixture(13, "Belgium", "Jupiler Pro League", { status: "FT" }),
      makeFixture(14, "Belgium", "Jupiler Pro League", { status: "PST" }),
    ], "2026-12-16");
    expect(rows.map(row => [row.external_id, row.status])).toEqual([
      ["11", "scheduled"], ["12", "live"], ["13", "finished"], ["14", "postponed"],
    ]);
    expect(rows.every(row => row.source === "API-Football")).toBe(true);
  });

  it("allows exactly seven Brussels calendar days for GLOBAL while Europe stays on the scan day", () => {
    const rows = [
      makeFixture(51, "United States", "Major League Soccer", { date: "2026-12-16T19:00:00.000Z" }),
      makeFixture(52, "United States", "Major League Soccer", { date: "2026-12-21T19:00:00.000Z" }),
      makeFixture(53, "United States", "Major League Soccer", { date: "2026-12-22T19:00:00.000Z" }),
      makeFixture(54, "United States", "Major League Soccer", { date: "2026-12-23T00:00:00.000Z" }),
      makeFixture(55, "England", "Premier League", { type: "League", date: "2026-12-16T19:00:00.000Z" }),
    ];
    expect(mapApiFootballFixtures(rows, "2026-12-16", "global", 7).map(row => row.external_id)).toEqual(["51", "52", "53"]);
    expect(mapApiFootballFixtures(rows, "2026-12-16", "global", 6).map(row => row.external_id)).toEqual(["51", "52"]);
    expect(mapApiFootballFixtures(rows, "2026-12-16", "europe", 7).map(row => row.external_id)).toEqual(["55"]);
  });

  it("uses the Brussels calendar day and removes duplicate fixture IDs", () => {
    const rows = mapApiFootballFixtures([
      makeFixture(1, "Belgium", "Jupiler Pro League", { date: "2026-12-16T23:30:00Z" }),
      makeFixture(1, "Belgium", "Jupiler Pro League", { date: "2026-12-16T23:30:00Z", home: "Duplicate" }),
      makeFixture(2, "Belgium", "Jupiler Pro League", { date: "2026-12-17T00:30:00Z" }),
    ], "2026-12-17");
    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.external_id)).toEqual(["1", "2"]);
    expect(rows[0]?.kickoff_date).toBe("2026-12-17");
  });
});
