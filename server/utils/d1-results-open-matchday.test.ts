import { describe, expect, it } from "vitest";
import {
  fetchOpenMatchdayResults,
  parseOpenMatchdayResultsCsv,
  selectOpenMatchdayFolder,
  selectOpenMatchdayObservation,
} from "./d1-results-open-matchday";
import { confirmPublicResult } from "./d1-results-public-feeds";

const belgianMatch = {
  external_id: "1558707",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
  country: "Belgium",
  competition: "Pro League",
};

const csv = [
  "gw,date,time,home,away,ft_home,ft_away,ft_result,ht_home,ht_away,ht_result,home_shots,away_shots,home_target,away_target,home_fouls,away_fouls,home_corners,away_corners,home_corners_1h,away_corners_1h,home_corners_2h,away_corners_2h,home_yellow,away_yellow,home_red,away_red,goal_minutes,source",
  '1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,H,1,0,H,20,9,8,3,6,10,6,1,,,,,1,1,0,0,"15,23",fixturedl',
  "1,2026-12-17,20:00,Club Brugge,KAA Gent,3,1,H,,,,,,,,,,,,,,,,,,,,,espn",
  "1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,H,,,,,,,,,,,,,,,,,,,,,openligadb",
  "1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,H,,,,,,,,,,,,,,,,,,,,,soccerway",
  "1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,H,,,,,,,,,,,,,,,,,,,,,fd.co.uk",
].join("\n");

describe("OpenMatchday source-aware result CSV", () => {
  it("maps Moneyball European domestic competitions to the exact 2026/27 CSV folders", () => {
    expect(selectOpenMatchdayFolder(belgianMatch)).toBe("BEL_1_pro-league");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "England", competition: "Premier League" }))
      .toBe("ENG_1_premier-league");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Germany", competition: "2. Bundesliga" }))
      .toBe("GER_2_2-bundesliga");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Scotland", competition: "Premiership" }))
      .toBe("SCO_1_premiership");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Hungary", competition: "NB I" }))
      .toBe("HUN_1_nb-i");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Croatia", competition: "HNL" }))
      .toBe("CRO_1_hnl");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Albania", competition: "Superliga" }))
      .toBe("ALB_1_abissnet-superiore");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Albania", competition: "Abissnet Superiore" }))
      .toBe("ALB_1_abissnet-superiore");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Bosnia", competition: "Premijer Liga" }))
      .toBe("BIH_1_wwin-liga");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Bosnia and Herzegovina", competition: "WWin Liga" }))
      .toBe("BIH_1_wwin-liga");
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Albania", competition: "1st Division" }))
      .toBeNull();
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Malta", competition: "FA Trophy" }))
      .toBeNull();
    expect(selectOpenMatchdayFolder({ ...belgianMatch, country: "Belgium", competition: "Unknown League" }))
      .toBeNull();
    expect(selectOpenMatchdayFolder({
      ...belgianMatch,
      country: "Lithuania",
      competition: "UEFA Europa Conference League",
      home_team: "Kauno Žalgiris",
      away_team: "SC Freiburg",
    })).toBe("UEFA_1_conference-league");
    expect(selectOpenMatchdayFolder({
      ...belgianMatch,
      country: "World",
      competition: "UEFA Europa Conference League",
    })).toBe("UEFA_1_conference-league");
  });

  it("parses the verified 20 December Albania Superliga CSV row but never treats it as a two-source result", () => {
    const match = {
      ...belgianMatch,
      external_id: "alb-20261220-egnatia-dinamo",
      kickoff_at: "2026-12-20T17:30:00.000Z",
      home_team: "Egnatia",
      away_team: "Dinamo City",
      country: "Albania",
      competition: "Superliga",
    };
    const csv = [
      "date,time,home,away,ft_home,ft_away,source",
      "2026-12-20,18:30,Egnatia,Dinamo City,1,1,soccerway",
    ].join("\n");
    const observation = parseOpenMatchdayResultsCsv(csv, [match], "ALB_1_abissnet-superiore");
    expect(observation).toHaveLength(1);
    expect(observation[0]).toMatchObject({
      source: "OpenMatchday-soccerway",
      status_short: "FT",
      home_score: 1,
      away_score: 1,
      home_team: "Egnatia",
      away_team: "Dinamo City",
    });
    expect(confirmPublicResult(match, [], observation)).toBeNull();
  });
  it("parses the verified 20 December Bosnia WWin Liga CSV row without relaxing two-source confirmation", () => {
    const match = {
      ...belgianMatch,
      external_id: "bih-20261220-velez-borac",
      kickoff_at: "2026-12-20T12:00:00.000Z",
      home_team: "Velez Mostar",
      away_team: "Borac Banja Luka",
      country: "Bosnia and Herzegovina",
      competition: "Premijer Liga",
    };
    const csv = [
      "date,time,home,away,ft_home,ft_away,source",
      "2026-12-20,13:00,Velez Mostar,Borac Banja Luka,1,3,soccerway",
    ].join("\n");
    const observation = parseOpenMatchdayResultsCsv(csv, [match], "BIH_1_wwin-liga");
    expect(observation).toHaveLength(1);
    expect(observation[0]).toMatchObject({
      source: "OpenMatchday-soccerway",
      status_short: "FT",
      home_score: 1,
      away_score: 3,
    });
    expect(confirmPublicResult(match, [], observation)).toBeNull();
  });
  it("accepts only independent fixturedl, soccerway and football-data.co.uk rows", () => {
    const fixtures = parseOpenMatchdayResultsCsv(csv, [belgianMatch], "BEL_1_pro-league");
    expect(fixtures).toHaveLength(3);
    expect(fixtures.map((fixture) => fixture.source)).toEqual([
      "OpenMatchday-fixturedl",
      "OpenMatchday-soccerway",
      "OpenMatchday-fd.co.uk",
    ]);
    expect(fixtures[0]).toMatchObject({
      status_short: "FT",
      kickoff_at: "2026-12-17T19:00:00.000Z",
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      home_score: 2,
      away_score: 1,
    });
  });

  it("does not count ESPN or OpenLigaDB rows as independent copies", () => {
    const filtered = [
      "gw,date,time,home,away,ft_home,ft_away,source",
      "1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,espn",
      "1,2026-12-17,20:00,Club Brugge,KAA Gent,2,1,openligadb",
    ].join("\n");
    expect(parseOpenMatchdayResultsCsv(filtered, [belgianMatch], "BEL_1_pro-league")).toEqual([]);
  });

  it("selects one agreeing observation when multiple independent upstream rows report the same match", () => {
    const fixtures = parseOpenMatchdayResultsCsv(csv, [belgianMatch], "BEL_1_pro-league");
    const selection = selectOpenMatchdayObservation(fixtures);
    expect(selection.failure).toBeNull();
    expect(selection.fixture?.source).toBe("OpenMatchday-fixturedl");
  });

  it("rejects conflicting scores or duplicate rows from the same upstream source", () => {
    const fixtures = parseOpenMatchdayResultsCsv(csv, [belgianMatch], "BEL_1_pro-league");
    const conflicting = selectOpenMatchdayObservation(fixtures.map((fixture) =>
      fixture.source === "OpenMatchday-soccerway"
        ? { ...fixture, home_score: 9 }
        : fixture
    ));
    expect(conflicting).toEqual({ fixture: null, failure: "OPENMATCHDAY_SOURCE_CONFLICT" });

    const duplicateSource = selectOpenMatchdayObservation([
      fixtures[0]!,
      { ...fixtures[0]!, external_match_id: "duplicate" },
    ]);
    expect(duplicateSource).toEqual({ fixture: null, failure: "OPENMATCHDAY_MATCH_NOT_UNIQUE" });
  });

  it("uses the documented fixed CET-1 source time and parses quoted CSV fields", () => {
    expect(parseOpenMatchdayResultsCsv(csv, [belgianMatch], "BEL_1_pro-league")[0]?.kickoff_at)
      .toBe("2026-12-17T19:00:00.000Z");
    expect(() => parseOpenMatchdayResultsCsv(
      "date,time,home,away,ft_home,ft_away,source\nnot-a-date,25:00,A,B,1,0,fixturedl",
      [{ ...belgianMatch, home_team: "A", away_team: "B" }],
      "BEL_1_pro-league",
    )).not.toThrow();
  });

  it("requires the same exact fixture and result as the independent primary provider", () => {
    const independent = parseOpenMatchdayResultsCsv(csv, [belgianMatch], "BEL_1_pro-league").slice(0, 1);
    const primary = [{
      source: "FootyNomad" as const,
      external_match_id: "footy-1",
      fixture_id: "footy-1",
      status_short: "FT",
      kickoff_at: belgianMatch.kickoff_at,
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      home_score: 2,
      away_score: 1,
    }];
    expect(confirmPublicResult(belgianMatch, primary, independent))
      .toEqual({ home: 2, away: 1, status: "finished" });
    expect(confirmPublicResult(belgianMatch, primary, independent.map((fixture) => ({
      ...fixture,
      home_score: 3,
    })))).toBeNull();
  });

  it("rotates and caps league downloads at eight CSV files per cron run", async () => {
    const countries: Array<[string, string]> = [
      ["England", "Premier League"], ["Spain", "La Liga"], ["Germany", "Bundesliga"],
      ["Italy", "Serie A"], ["France", "Ligue 1"], ["Belgium", "Pro League"],
      ["Netherlands", "Eredivisie"], ["Portugal", "Primeira Liga"], ["Scotland", "Premiership"],
      ["Norway", "Eliteserien"],
    ];
    const matches = countries.map(([country, competition], index) => ({
      ...belgianMatch,
      external_id: String(1000 + index),
      country,
      competition,
      home_team: "Home " + index,
      away_team: "Away " + index,
    }));
    const urls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response("date,time,home,away,ft_home,ft_away,source\n", { status: 200 });
    };
    const result = await fetchOpenMatchdayResults(matches, 0, 8, mockFetch);
    expect(urls).toHaveLength(8);
    expect(result.competitionsQueried).toHaveLength(8);
    expect(result.errors).toEqual([]);
  });
});

describe("OpenMatchday coupon priority", () => {
  it("fetches coupon-linked competition CSVs before rotating background competitions", async () => {
    const countries: Array<[string, string]> = [
      ["England", "Premier League"], ["Spain", "La Liga"], ["Germany", "Bundesliga"],
      ["Italy", "Serie A"], ["France", "Ligue 1"],
    ];
    const matches = countries.map(([country, competition], index) => ({
      ...belgianMatch,
      external_id: String(2000 + index),
      country,
      competition,
      home_team: "Priority Home " + index,
      away_team: "Priority Away " + index,
    }));
    const urls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response("date,time,home,away,ft_home,ft_away,source\n", { status: 200 });
    };

    const result = await fetchOpenMatchdayResults(
      matches,
      3,
      2,
      mockFetch,
      [matches[4]!],
    );

    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("FRA_1_ligue-1");
    expect(result.competitionsQueried[0]).toBe("FRA_1_ligue-1");
    expect(result.errors).toEqual([]);
  });

  it("rotates overflow coupon competitions so a stale coupon queue cannot starve the ninth league", async () => {
    const countries: Array<[string, string]> = [
      ["England", "Premier League"], ["England", "Championship"], ["England", "League One"],
      ["England", "League Two"], ["Spain", "La Liga"], ["Spain", "Segunda Division"],
      ["Germany", "Bundesliga"], ["Germany", "2. Bundesliga"], ["Italy", "Serie A"],
    ];
    const matches = countries.map(([country, competition], index) => ({
      ...belgianMatch,
      external_id: String(3000 + index),
      country,
      competition,
      home_team: "Overflow Home " + index,
      away_team: "Overflow Away " + index,
    }));
    const mockFetch: typeof fetch = async () =>
      new Response("date,time,home,away,ft_home,ft_away,source\n", { status: 200 });

    const first = await fetchOpenMatchdayResults(matches, 0, 8, mockFetch, matches);
    const ninthFolder = "ITA_1_serie-a";
    const second = await fetchOpenMatchdayResults(matches, 1, 8, mockFetch, matches);

    expect(first.competitionsQueried).toHaveLength(8);
    expect(second.competitionsQueried).toHaveLength(8);
    expect(first.competitionsQueried).not.toContain(ninthFolder);
    expect(second.competitionsQueried).toContain(ninthFolder);
  });
});

describe("UEFA Conference League coupon result confirmation", () => {
  it("matches the real Kauno Žalgiris 0-3 Freiburg result by teams and kickoff across independent feeds", () => {
    const match = {
      external_id: "conf-20261217-1",
      kickoff_at: "2026-12-17T20:00:00.000Z",
      home_team: "Kauno Žalgiris",
      away_team: "SC Freiburg",
      country: "Lithuania",
      competition: "UEFA Europa Conference League",
    };
    const conferenceCsv = [
      "date,time,home,away,ft_home,ft_away,source",
      "2026-12-17,21:00,Kauno Žalgiris,Freiburg,0,3,fixturedl",
    ].join("\n");
    const independent = parseOpenMatchdayResultsCsv(
      conferenceCsv,
      [match],
      "UEFA_1_conference-league",
    );
    expect(independent).toHaveLength(1);
    expect(independent[0]).toMatchObject({
      status_short: "FT",
      home_score: 0,
      away_score: 3,
      home_team: "Kauno Žalgiris",
      away_team: "Freiburg",
    });

    const primary = [{
      source: "FootyNomad" as const,
      external_match_id: "footy-20261217-1",
      fixture_id: "footy-20261217-1",
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: "Kauno Žalgiris",
      away_team: "SC Freiburg",
      home_score: 0,
      away_score: 3,
    }];
    expect(confirmPublicResult(match, primary, independent)).toEqual({
      home: 0,
      away: 3,
      status: "finished",
    });
  });
});
