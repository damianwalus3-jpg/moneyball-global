import { describe, expect, it } from "vitest";
import {
  analyzeFiveDollarG3TargetLinks,
  isFiveDollarEgyptPremierLeagueTarget,
  linkFiveDollarG3Targets,
  parseFiveDollarG3Fixtures,
  parseFiveDollarG3Odds1X2,
  normalizeFiveDollarApiKey,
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
  it("normalizes raw tokens and pasted Bearer header values without duplicating the scheme", () => {
    expect(normalizeFiveDollarApiKey("fb_live_example123")).toBe("fb_live_example123");
    expect(normalizeFiveDollarApiKey("Bearer fb_live_example123")).toBe("fb_live_example123");
    expect(normalizeFiveDollarApiKey('"Bearer fb_live_example123"')).toBe("fb_live_example123");
    expect(normalizeFiveDollarApiKey("   ")).toBe("");
  });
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

describe("5Dollar Community Bet365 1X2 G3 evidence", () => {
  const closingPayload = {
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
              opened_at: "2026-08-29T03:00:00Z",
            },
            closing: { home: 1.55, draw: 4.0, away: 5.5 },
            inplay: null,
          },
        },
      }],
    },
  };

  it("uses the documented completed-fixture closing 1X2 without inventing a timestamp", () => {
    const quotes = parseFiveDollarG3Odds1X2(closingPayload, "7001", target.kickoff_at, "finished");
    expect(quotes).toHaveLength(3);
    expect(quotes.map(row => row.selection)).toEqual(["1", "X", "2"]);
    expect(quotes.map(row => row.odds)).toEqual([1.55, 4.0, 5.5]);
    expect(quotes.every(row => row.priceTimestamp === null)).toBe(true);
    expect(quotes.every(row => row.priceTimeKind === "closing_before_kickoff")).toBe(true);
    expect(quotes.every(row => row.raw["odds_stage"] === "closing")).toBe(true);
  });

  it("refuses to call a not-yet-finished fixture's current latest pre-match price a verified closing", () => {
    expect(parseFiveDollarG3Odds1X2(closingPayload, "7001", target.kickoff_at, "scheduled")).toEqual([]);
  });

  it("falls back to an authentic opening timestamp only when it is within the G3 14-day window", () => {
    const payload = JSON.parse(JSON.stringify(closingPayload));
    payload.data.bookmakers[0].odds["1x2"].closing = null;
    payload.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-10-24T11:00:00+00:00";
    const quotes = parseFiveDollarG3Odds1X2(payload, "7001", target.kickoff_at, "finished");
    expect(quotes).toHaveLength(3);
    expect(quotes.every(row => row.priceTimeKind === "timestamped")).toBe(true);
    expect(quotes.every(row => row.priceTimestamp === "2026-10-24T11:00:00.000Z")).toBe(true);
  });

  it("does not accept an opening more than 14 days before kickoff as G3 quote evidence", () => {
    const payload = JSON.parse(JSON.stringify(closingPayload));
    payload.data.bookmakers[0].odds["1x2"].closing = null;
    payload.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-08-29T03:00:00Z";
    expect(parseFiveDollarG3Odds1X2(payload, "7001", target.kickoff_at, "finished")).toEqual([]);
  });

  it("rejects mismatched fixture ids, post-kickoff opening timestamps and incomplete prices", () => {
    const payload = JSON.parse(JSON.stringify(closingPayload));
    payload.data.bookmakers[0].odds["1x2"].closing = null;
    expect(parseFiveDollarG3Odds1X2(payload, "7002", target.kickoff_at, "finished")).toEqual([]);
    payload.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-10-26T10:00:00Z";
    expect(parseFiveDollarG3Odds1X2(payload, "7001", target.kickoff_at, "finished")).toEqual([]);
    payload.data.bookmakers[0].odds["1x2"].opening.opened_at = "2026-10-24T11:00:00Z";
    payload.data.bookmakers[0].odds["1x2"].opening.away = null;
    expect(parseFiveDollarG3Odds1X2(payload, "7001", target.kickoff_at, "finished")).toEqual([]);
  });

  it("requires the actual Bet365 bookmaker", () => {
    const payload = JSON.parse(JSON.stringify(closingPayload));
    payload.data.bookmakers[0].slug = "pinnacle";
    expect(parseFiveDollarG3Odds1X2(payload, "7001", target.kickoff_at, "finished")).toEqual([]);
  });
});
