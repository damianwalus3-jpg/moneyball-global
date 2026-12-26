import { describe, expect, it } from "vitest";
import {
  getGlobalPropLineSchedulerStateDataset,
  getGlobalPropLineOddsWindow,
  GLOBAL_PROP_LINE_LOOKAHEAD_DAYS,
  isGlobalPropLineCronSlot,
  isGlobalPropLineTargetMatch,
  selectGlobalPropLineScheduledScopes,
  runD1ScheduledGlobalPropLineOddsStep,
  type GlobalPropLineScheduledMatch,
} from "./d1-global-propline-scheduler";

const base: GlobalPropLineScheduledMatch = {
  id: "global-brazil-1",
  owner_id: "owner-1",
  external_id: "provider-1",
  source: "FootyNomad",
  country: "Brazil",
  competition: "Serie A",
  gender: "men",
  home_team: "Flamengo",
  away_team: "Palmeiras",
  kickoff_at: "2026-12-26T20:00:00.000Z",
  status: "scheduled",
};

describe("scheduled GLOBAL PropLine odds refresh", () => {
  it.each([
    ["2026-12-26T12:00:00.000Z", true],
    ["2026-12-26T12:30:00.000Z", true],
    ["2026-12-26T12:15:00.000Z", false],
    ["2026-12-26T12:45:00.000Z", false],
  ] as const)("uses only half-hour UTC slots: %s", (timestamp, expected) => {
    expect(isGlobalPropLineCronSlot(Date.parse(timestamp))).toBe(expected);
  });

  it("uses a seven-day Brussels calendar window and converts local midnight across DST", () => {
    expect(GLOBAL_PROP_LINE_LOOKAHEAD_DAYS).toBe(7);

    const winter = getGlobalPropLineOddsWindow(Date.parse("2026-12-26T23:30:00.000Z"));
    expect(winter).toEqual({
      day_start: "2026-12-27",
      day_end_exclusive: "2027-01-03",
      start_at: "2026-12-26T23:00:00.000Z",
      end_at: "2027-01-02T23:00:00.000Z",
    });

    // This seven-calendar-day window crosses the Brussels spring DST change.
    const spring = getGlobalPropLineOddsWindow(Date.parse("2027-03-25T12:00:00.000Z"));
    expect(spring).toEqual({
      day_start: "2027-03-25",
      day_end_exclusive: "2027-04-01",
      start_at: "2027-03-24T23:00:00.000Z",
      end_at: "2027-03-31T22:00:00.000Z",
    });
    expect(getGlobalPropLineOddsWindow(0)).toBeNull();
    expect(getGlobalPropLineOddsWindow(Number.NaN)).toBeNull();
  });

  it("uses a private owner-scoped scheduler state key", () => {
    expect(getGlobalPropLineSchedulerStateDataset("owner-1"))
      .toBe("propline_global_odds_scheduler_v1:owner-1");
    expect(getGlobalPropLineSchedulerStateDataset("owner-2"))
      .not.toBe(getGlobalPropLineSchedulerStateDataset("owner-1"));
  });

  it("accepts only upcoming senior men's fixtures in approved non-European GLOBAL leagues", () => {
    const now = Date.parse("2026-12-26T17:00:00.000Z");
    expect(isGlobalPropLineTargetMatch(base, now)).toBe(true);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "europe",
      country: "England",
      competition: "Premier League",
    }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "egypt",
      country: "Egypt",
      competition: "Premier League",
    }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "women",
      home_team: "Flamengo Women",
    }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "youth",
      home_team: "Flamengo U21",
    }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "finished",
      status: "finished",
    }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({
      ...base,
      id: "past",
      kickoff_at: "2026-12-26T16:00:00.000Z",
    }, now)).toBe(false);
  });

  it("rotates supported competitions in bounded batches without losing scopes", () => {
    const matches: GlobalPropLineScheduledMatch[] = [
      { ...base, id: "brazil-a" },
      { ...base, id: "brazil-a-second", home_team: "Santos", away_team: "Gremio" },
      { ...base, id: "brazil-b", competition: "Serie B" },
      { ...base, id: "japan-j1", country: "Japan", competition: "J1 League" },
      { ...base, id: "mexico", country: "Mexico", competition: "Liga MX" },
      { ...base, id: "saudi", country: "Saudi Arabia", competition: "Saudi Pro League" },
      { ...base, id: "unsupported", country: "Mauritania", competition: "Premier League" },
      { ...base, id: "egypt", country: "Egypt", competition: "Premier League" },
    ];
    const first = selectGlobalPropLineScheduledScopes(matches, 0, 2);
    expect(first.total_scopes).toBe(5);
    expect(first.scopes.map(scope => scope.key)).toEqual([
      "brazil|Serie A".toLowerCase(),
      "brazil|Serie B".toLowerCase(),
    ]);
    expect(first.scopes[0]?.matches).toHaveLength(2);
    expect(first.next_cursor).toBe(2);

    const second = selectGlobalPropLineScheduledScopes(matches, first.next_cursor, 2);
    expect(second.scopes.map(scope => scope.key)).toEqual([
      "japan|j1 league",
      "mexico|liga mx",
    ]);
    expect(second.next_cursor).toBe(4);

    const third = selectGlobalPropLineScheduledScopes(matches, second.next_cursor, 2);
    expect(third.scopes.map(scope => scope.key)).toEqual([
      "saudi arabia|saudi pro league",
      "brazil|serie a",
    ]);
    expect(third.next_cursor).toBe(1);
  });

  it("fails closed when the provider key is missing or the slot is not scheduled", async () => {
    const noKey = await runD1ScheduledGlobalPropLineOddsStep({
      DB: {} as never,
      ODDS: {} as never,
    }, Date.parse("2026-12-26T12:00:00.000Z"));
    expect(noKey).toMatchObject({ status: "skipped", reason: "PROPLINE_API_KEY_NOT_CONFIGURED" });

    const wrongSlot = await runD1ScheduledGlobalPropLineOddsStep({
      DB: {} as never,
      ODDS: {} as never,
      PROPLINE_API_KEY: "test-key-not-used",
    }, Date.parse("2026-12-26T12:15:00.000Z"));
    expect(wrongSlot).toMatchObject({ status: "skipped", reason: "NOT_A_30_MINUTE_SLOT" });
  });

  it("fails closed rather than sharing a scheduled GLOBAL odds poll across multiple owners", async () => {
    const db = {
      prepare() {
        return {
          async all() {
            return { results: [{ id: "owner-1" }, { id: "owner-2" }] };
          },
          bind() {
            return {
              async all() {
                return { results: [{ id: "owner-1" }, { id: "owner-2" }] };
              },
            };
          },
        };
      },
    };
    const result = await runD1ScheduledGlobalPropLineOddsStep({
      DB: db as never,
      ODDS: {} as never,
      PROPLINE_API_KEY: "test-key-not-used",
    }, Date.parse("2026-12-26T12:30:00.000Z"));
    expect(result).toMatchObject({
      status: "skipped",
      reason: "SINGLE_OWNER_SAFETY_GUARD",
      active_owners_seen: 2,
    });
  });

  it("hard-caps each scheduled refresh to twelve competitions", () => {
    const matches: GlobalPropLineScheduledMatch[] = [
      { ...base, id: "usa", country: "United States", competition: "MLS" },
      { ...base, id: "brazil-a" },
      { ...base, id: "brazil-b", competition: "Serie B" },
      { ...base, id: "argentina", country: "Argentina", competition: "Liga Profesional" },
      { ...base, id: "saudi", country: "Saudi Arabia", competition: "Saudi Pro League" },
      { ...base, id: "japan-j1", country: "Japan", competition: "J1 League" },
      { ...base, id: "japan-j2", country: "Japan", competition: "J2 League" },
      { ...base, id: "mexico", country: "Mexico", competition: "Liga MX" },
      { ...base, id: "australia", country: "Australia", competition: "A-League" },
      { ...base, id: "libya", country: "Libya", competition: "Premier League" },
      { ...base, id: "jamaica", country: "Jamaica", competition: "Premier League" },
      { ...base, id: "morocco", country: "Morocco", competition: "Botola Pro" },
      { ...base, id: "bahrain", country: "Bahrain", competition: "Premier League" },
      { ...base, id: "south-africa", country: "South Africa", competition: "Premier Soccer League" },
      { ...base, id: "nigeria", country: "Nigeria", competition: "Premier League" },
      { ...base, id: "iran", country: "Iran", competition: "Persian Gulf Pro League" },
      { ...base, id: "iraq", country: "Iraq", competition: "Stars League" },
      { ...base, id: "qatar", country: "Qatar", competition: "Stars League" },
      { ...base, id: "uae", country: "United Arab Emirates", competition: "Pro League" },
      { ...base, id: "china", country: "China", competition: "Super League" },
      { ...base, id: "south-korea", country: "South Korea", competition: "K League 1" },
    ];
    const selected = selectGlobalPropLineScheduledScopes(matches, 0, 99);
    expect(selected.total_scopes).toBe(21);
    expect(selected.scopes).toHaveLength(12);
    expect(selected.next_cursor).toBe(12);
  });
});
