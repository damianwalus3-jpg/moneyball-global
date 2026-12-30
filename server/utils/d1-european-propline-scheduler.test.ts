import { describe, expect, it } from "vitest";
import {
  getEuropeanPropLineOddsWindow,
  isEuropeanPropLineCronSlot,
  isEuropeanPropLineTargetMatch,
  selectEuropeanPropLineScheduledScopes,
} from "./d1-european-propline-scheduler";
import type { EuropeanPropLineScheduledMatch } from "./d1-european-propline-scheduler";

const baseMatch = (id: string, country: string, competition: string): EuropeanPropLineScheduledMatch => ({
  id,
  owner_id: "owner",
  external_id: id,
  source: "api-football",
  country,
  competition,
  gender: "men",
  home_team: "Home FC",
  away_team: "Away FC",
  kickoff_at: "2026-12-31T19:00:00.000Z",
  status: "scheduled",
});

describe("EUROPA PropLine Free scheduler", () => {
  it("uses only the 00/30 UTC slots shared by the existing GLOBAL odds scheduler", () => {
    expect(isEuropeanPropLineCronSlot(Date.parse("2026-12-30T12:00:00.000Z"))).toBe(true);
    expect(isEuropeanPropLineCronSlot(Date.parse("2026-12-30T12:30:00.000Z"))).toBe(true);
    expect(isEuropeanPropLineCronSlot(Date.parse("2026-12-30T12:15:00.000Z"))).toBe(false);
  });

  it("builds a two-day Brussels-local polling window for today and tomorrow", () => {
    const window = getEuropeanPropLineOddsWindow(Date.parse("2026-12-30T12:00:00.000Z"));
    expect(window).toMatchObject({
      day_start: "2026-12-30",
      day_end_exclusive: "2027-01-01",
    });
    expect(Date.parse(window!.end_at) - Date.parse(window!.start_at)).toBe(2 * 24 * 60 * 60 * 1000);
  });

  it("allows only senior-men fixtures that pass the existing EUROPA fixture boundary and upcoming filter", () => {
    expect(isEuropeanPropLineTargetMatch(baseMatch("bel", "Belgium", "Jupiler Pro League"), Date.parse("2026-12-30T12:00:00Z"))).toBe(true);
    expect(isEuropeanPropLineTargetMatch({
      ...baseMatch("turkey", "Turkey", "Super Lig"),
      source: "manual-import",
    }, Date.parse("2026-12-30T12:00:00Z"))).toBe(false);
    expect(isEuropeanPropLineTargetMatch({
      ...baseMatch("women", "Belgium", "Jupiler Pro League"),
      gender: "women",
    }, Date.parse("2026-12-30T12:00:00Z"))).toBe(false);
    expect(isEuropeanPropLineTargetMatch({
      ...baseMatch("done", "Belgium", "Jupiler Pro League"),
      kickoff_at: "2026-12-29T12:00:00.000Z",
      status: "finished",
    }, Date.parse("2026-12-30T12:00:00Z"))).toBe(false);
  });

  it("selects exact allow-listed EUROPA/UEFA competitions and excludes GLOBAL or unsupported countries", () => {
    const selected = selectEuropeanPropLineScheduledScopes([
      baseMatch("bel", "Belgium", "Jupiler Pro League"),
      baseMatch("eng", "England", "Premier League"),
      baseMatch("esp", "Spain", "La Liga"),
      baseMatch("tur", "Turkey", "Super Lig"),
      baseMatch("usa", "United States", "MLS"),
      baseMatch("unknown", "Belgium", "Unknown Regional Cup"),
    ], 0);
    expect(selected.total_scopes).toBe(4);
    expect(selected.scopes.map(scope => scope.key)).toEqual([
      "belgium|jupiler pro league",
      "england|premier league",
      "spain|la liga",
      "turkey|super lig",
    ]);
  });

  it("rotates the allow-listed league queue and clamps each slot to six competitions", () => {
    const matches = [
      baseMatch("1", "Belgium", "Jupiler Pro League"),
      baseMatch("2", "England", "Premier League"),
      baseMatch("3", "Spain", "La Liga"),
      baseMatch("4", "Italy", "Serie A"),
      baseMatch("5", "Germany", "Bundesliga"),
      baseMatch("6", "France", "Ligue 1"),
      baseMatch("7", "Netherlands", "Eredivisie"),
      baseMatch("8", "Portugal", "Primeira Liga"),
    ];
    const first = selectEuropeanPropLineScheduledScopes(matches, 0, 6);
    const second = selectEuropeanPropLineScheduledScopes(matches, first.next_cursor, 6);
    expect(first.scopes).toHaveLength(6);
    // Each half-hour slot polls up to six scopes. The cursor moves by six,
    // so the two not seen in slot one appear at the start of slot two while
    // the other four keep receiving a fresh price poll.
    expect(second.scopes).toHaveLength(6);
    const allVisited = new Set([...first.scopes, ...second.scopes].map(scope => scope.key));
    expect(allVisited.size).toBe(8);
    expect(second.scopes.some(scope => !first.scopes.some(previous => previous.key === scope.key))).toBe(true);
  });
});
