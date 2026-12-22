import { describe, expect, it } from "vitest";
import {
  findMatchingTeamFixture,
  findMatchingTeamFixtureInScope,
  hasSameTeamsNearKickoff,
  isUpcomingPreMatchFixture,
  normalizeTeamName,
  sameFixtureCompetitionScope,
  teamNamesMatch,
} from "./api-football-team-matching";

const fixtures = [
  {
    id: "loznica-metalac",
    home_team: "Loznica",
    away_team: "Metalac GM",
    kickoff_at: "2026-12-16T16:00:00.000Z",
  },
];

describe("cross-provider API-Football team matching", () => {
  it("removes Serbian club prefixes and normalizes diacritics", () => {
    expect(normalizeTeamName("FK Loznica")).toBe("loznica");
    expect(normalizeTeamName("Železničar")).toBe("zeleznicar");
    expect(normalizeTeamName("Arsenal FC")).toBe("arsenal");
    expect(normalizeTeamName("ФК Лозница")).toBe("loznica");
  });

  it("matches an abbreviated city suffix to its full initials", () => {
    expect(teamNamesMatch("Metalac GM", "Metalac Gornji Milanovac")).toBe(true);
    expect(teamNamesMatch("FK Metalac Gornji Milanovac", "Metalac GM")).toBe(true);
  });

  it("does not match teams only because both include a generic word", () => {
    expect(teamNamesMatch("Manchester City", "Leicester City")).toBe(false);
    expect(teamNamesMatch("United", "Manchester United")).toBe(false);
    expect(teamNamesMatch("Loznica", "Metalac")).toBe(false);
    expect(teamNamesMatch("Real Madrid", "Real Madrid Castilla")).toBe(false);
    expect(teamNamesMatch("Arsenal", "Arsenal U21")).toBe(false);
  });

  it("requires the same exact country and competition for name/time fallback odds matching", () => {
    const match = { country: "England", competition: "Premier League" };
    expect(sameFixtureCompetitionScope(match, "England", "Premier League")).toBe(true);
    expect(sameFixtureCompetitionScope(match, " ENGLAND ", "Premier-League")).toBe(true);
    expect(sameFixtureCompetitionScope(match, "Spain", "Premier League")).toBe(false);
    expect(sameFixtureCompetitionScope(match, "England", "FA Cup")).toBe(false);
    expect(sameFixtureCompetitionScope(match, "", "Premier League")).toBe(false);
    expect(sameFixtureCompetitionScope({ country: "England" }, "England", "Premier League")).toBe(false);
  });

  it("reconciles cross-provider matches only inside the same country and competition", () => {
    const scoped = [
      {
        id: "wrong-country",
        home_team: "Arsenal",
        away_team: "Chelsea",
        country: "Spain",
        competition: "Premier League",
        kickoff_at: "2026-12-16T16:00:00.000Z",
      },
      {
        id: "wrong-competition",
        home_team: "Arsenal",
        away_team: "Chelsea",
        country: "England",
        competition: "FA Cup",
        kickoff_at: "2026-12-16T16:01:00.000Z",
      },
      {
        id: "correct-scope",
        home_team: "Arsenal FC",
        away_team: "Chelsea FC",
        country: "England",
        competition: "Premier-League",
        kickoff_at: "2026-12-16T16:03:00.000Z",
      },
    ];

    expect(findMatchingTeamFixtureInScope(
      "Arsenal",
      "Chelsea",
      Date.parse("2026-12-16T16:02:00.000Z"),
      "England",
      "Premier League",
      scoped,
    )?.id).toBe("correct-scope");
    expect(findMatchingTeamFixtureInScope(
      "Arsenal",
      "Chelsea",
      Date.parse("2026-12-16T16:02:00.000Z"),
      "",
      "Premier League",
      scoped,
    )).toBeNull();
  });

  it("matches provider fixtures using both ordered teams and kickoff", () => {
    expect(findMatchingTeamFixture(
      "FK Loznica",
      "FK Metalac Gornji Milanovac",
      Date.parse("2026-12-16T16:02:00.000Z"),
      fixtures,
    )?.id).toBe("loznica-metalac");
  });

  it("does not match reversed teams or distant kickoff times", () => {
    expect(findMatchingTeamFixture(
      "Metalac GM", "Loznica",
      Date.parse("2026-12-16T16:02:00.000Z"), fixtures,
    )).toBeNull();
    expect(findMatchingTeamFixture(
      "Loznica", "Metalac Gornji Milanovac",
      Date.parse("2026-12-17T16:02:00.000Z"), fixtures,
    )).toBeNull();
  });

  it("can identify matching teams when the pre-match kickoff has already passed", () => {
    expect(hasSameTeamsNearKickoff(
      "Loznica", "Metalac Gornji Milanovac",
      Date.parse("2026-12-16T16:02:00.000Z"), fixtures,
    )).toBe(true);
  });
  it("allows only future scheduled fixtures into the pre-match scan", () => {
    const now = Date.parse("2026-12-16T18:00:00.000Z");
    expect(isUpcomingPreMatchFixture("scheduled", "2026-12-16T20:00:00.000Z", now)).toBe(true);
    expect(isUpcomingPreMatchFixture("finished", "2026-12-16T17:00:00.000Z", now)).toBe(false);
    expect(isUpcomingPreMatchFixture("live", "2026-12-16T18:30:00.000Z", now)).toBe(false);
    expect(isUpcomingPreMatchFixture("scheduled", "not-a-date", now)).toBe(false);
    // TBD fixtures may use a midnight placeholder rather than a real kickoff.
    expect(isUpcomingPreMatchFixture("time_to_be_defined", "2026-12-16T00:00:00.000Z", now)).toBe(true);
    expect(isUpcomingPreMatchFixture("tbd", "2026-12-16T00:00:00.000Z", now)).toBe(true);
    expect(isUpcomingPreMatchFixture("time_to_be_defined", "2026-12-17T00:00:00.000Z", now)).toBe(true);
    expect(isUpcomingPreMatchFixture("time_to_be_defined", "2026-12-15T22:00:00.000Z", now)).toBe(false);
  });

});
