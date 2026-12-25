import { describe, expect, it } from "vitest";
import {
  analyzeFiveDollarG3TargetLinks,
  isFiveDollarEgyptPremierLeagueTarget,
  linkFiveDollarG3Targets,
  parseFiveDollarG3Fixtures,
  parseFiveDollarOpening1X2,
  type FiveDollarG3Target,
} from "./d1-global-g3-fivedollar-history";

const target: FiveDollarG3Target = {
  id: "owner-egypt-1",
  owner_id: "owner-1",
  country: "Egypt",
  competition: "Premier League",
  home_team: "Al Ahly",
  away_team: "Zamalek",
  kickoff_at: "2026-10-25T18:00:00.000Z",
};
const fixture = {
  id: 7001,
  league: { id: 8001, name: "Egypt Division 1" },
  teams: { home: { name: "Al Ahly SC" }, away: { name: "Zamalek SC" } },
  kickoff_utc: "2026-10-25T18:00:00+00:00",
  status: "finished",
};

describe("5Dollar Community G3 country and fixture mapping", () => {
  it("only accepts the explicitly supported Egypt top-flight scope", () => {
    expect(isFiveDollarEgyptPremierLeagueTarget(target)).toBe(true);
    expect(isFiveDollarEgyptPremierLeagueTarget({ country: "Libya", competition: "Premier League" })).toBe(false);
    expect(isFiveDollarEgyptPremierLeagueTarget({ country: "Egypt", competition: "League Cup" })).toBe(false);
  });

  it("parses only fixtures belonging to the configured provider league", () => {
    expect(parseFiveDollarG3Fixtures({ success: 1, data: [fixture] }, "8001")).toEqual([{
      id: "7001",
      kickoff_utc: "2026-10-25T18:00:00+00:00",
      status: "finished",
      home_team: "Al Ahly SC",
      away_team: "Zamalek SC",
      league_id: "8001",
      league_name: "Egypt Division 1",
    }]);
    expect(parseFiveDollarG3Fixtures({ data: [fixture] }, "9999")).toEqual([]);
  });

  it("links ordered teams within the kickoff tolerance and rejects reversed or ambiguous fixtures", () => {
    const parsed = parseFiveDollarG3Fixtures({ data: [fixture] }, "8001");
    expect(linkFiveDollarG3Targets([target], parsed)).toHaveLength(1);
    expect(analyzeFiveDollarG3TargetLinks([target], parsed).ambiguousTargets).toBe(0);
    const reversed = {
      ...parsed[0]!,
      id: "7002",
      home_team: "Zamalek SC",
      away_team: "Al Ahly SC",
    };
    expect(linkFiveDollarG3Targets([target], [reversed])).toEqual([]);
    expect(linkFiveDollarG3Targets([target], [parsed[0]!, { ...parsed[0]!, id: "7003" }])).toEqual([]);
    expect(analyzeFiveDollarG3TargetLinks([target], [parsed[0]!, { ...parsed[0]!, id: "7003" }]).ambiguousTargets).toBe(1);
    expect(linkFiveDollarG3Targets([target, { ...target, id: "owner-egypt-2" }], parsed)).toEqual([]);
    expect(analyzeFiveDollarG3TargetLinks([target, { ...target, id: "owner-egypt-2" }], parsed).ambiguousTargets).toBe(2);
  });
});

describe("5DollarAPI timestamped Bet365 opening 1X2", () => {
  it("accepts a complete pre-kickoff opening triplet using opened_at as its real source timestamp", () => {
    const payload = {
      success: 1,
      data: {
        fixture_id: 7001,
        bookmakers: [{
          name: "Bet 365",
          slug: "bet365",
          odds: {
            "1x2": {
              opening: {
                home: 1.65,
                draw: 3.8,
                away: 5.2,
                opened_at: "2026-10-24T11:00:00+00:00",
              },
              closing: { home: 1.55, draw: 4.0, away: 5.5 },
            },
          },
        }],
      },
    };
    const quotes = parseFiveDollarOpening1X2(payload, "7001", target.kickoff_at);
    expect(quotes).toHaveLength(3);
    expect(quotes.map(row => row.selection)).toEqual(["1", "X", "2"]);
    expect(quotes.every(row => row.priceTimestamp === "2026-10-24T11:00:00.000Z")).toBe(true);
  });

  it("never invents a source timestamp from closing-only prices or missing opened_at", () => {
    const payload = {
      data: {
        fixture_id: 7001,
        bookmakers: [{
          slug: "bet365",
          odds: { "1x2": { opening: { home: 1.6, draw: 3.8, away: 5.1 }, closing: { home: 1.5, draw: 4.0, away: 5.5 } } },
        }],
      },
    };
    expect(parseFiveDollarOpening1X2(payload, "7001", target.kickoff_at)).toEqual([]);
  });

  it("accepts a genuine Bet365 opening recorded 57 days before kickoff", () => {
    const payload = {
      data: {
        fixture_id: 7001,
        bookmakers: [{
          slug: "bet365",
          odds: {
            "1x2": {
              opening: {
                home: 1.6,
                draw: 3.8,
                away: 5.1,
                opened_at: "2026-08-29T03:00:00Z",
              },
            },
          },
        }],
      },
    };
    const quotes = parseFiveDollarOpening1X2(payload, "7001", target.kickoff_at);
    expect(quotes).toHaveLength(3);
    expect(quotes.every(row => row.priceTimestamp === "2026-08-29T03:00:00.000Z")).toBe(true);
  });

  it("rejects mismatched fixture ids, post-kickoff timestamps and incomplete triplets", () => {
    const base = {
      data: {
        fixture_id: 7001,
        bookmakers: [{
          slug: "bet365",
          odds: {
            "1x2": {
              opening: {
                home: 1.6,
                draw: 3.8,
                away: 5.1,
                opened_at: "2026-10-01T10:00:00Z",
              },
            },
          },
        }],
      },
    };
    expect(parseFiveDollarOpening1X2(base, "7002", target.kickoff_at)).toEqual([]);
    expect(parseFiveDollarOpening1X2(base, "7001", target.kickoff_at)).toHaveLength(3);
    const future = JSON.parse(JSON.stringify(base));
    future.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-10-26T10:00:00Z";
    expect(parseFiveDollarOpening1X2(future, "7001", target.kickoff_at)).toEqual([]);
    const incomplete = JSON.parse(JSON.stringify(base));
    incomplete.data.bookmakers[0].odds["1x2"].opening.away = null;
    incomplete.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-10-24T11:00:00Z";
    expect(parseFiveDollarOpening1X2(incomplete, "7001", target.kickoff_at)).toEqual([]);
  });

  it("requires the actual Bet365 book and ignores other provider bookmakers", () => {
    const payload = {
      data: {
        fixture_id: 7001,
        bookmakers: [{
          slug: "pinnacle",
          odds: { "1x2": { opening: { home: 1.6, draw: 3.8, away: 5.1, opened_at: "2026-10-24T11:00:00Z" } } },
        }],
      },
    };
    expect(parseFiveDollarOpening1X2(payload, "7001", target.kickoff_at)).toEqual([]);
  });
});
