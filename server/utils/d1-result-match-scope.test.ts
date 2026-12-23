import { describe, expect, it } from "vitest";
import { partitionD1ResultMatches } from "./d1-result-match-scope";

const apiFootballMen = {
  source: "API-Football",
  gender: "men",
  home_team: "Home FC",
  away_team: "Away FC",
  external_id: "123456",
};

describe("independent GLOBAL result match scope", () => {
  it("accepts only reviewed senior men's Global competitions", () => {
    const matches = [
      { ...apiFootballMen, id:"mls", country:"United States", competition:"Major League Soccer" },
      { ...apiFootballMen, id:"ucl", country:"World", competition:"UEFA Champions League", home_team:"Real Madrid", away_team:"Manchester City" },
      { ...apiFootballMen, id:"women", country:"United States", competition:"Major League Soccer", gender:"women", home_team:"Orlando Pride", away_team:"NJ/NY Gotham" },
      { ...apiFootballMen, id:"u21", country:"Brazil", competition:"Brazil Serie A", home_team:"Palmeiras U21", away_team:"Santos U21" },
      { ...apiFootballMen, id:"unknown", country:"Unknownland", competition:"Premier League" },
      { ...apiFootballMen, id:"reserve", country:"Germany", competition:"2. Bundesliga", away_team:"Bayern II" },
    ];
    const result = partitionD1ResultMatches(matches, "global");
    expect(result.eligible.map((match) => match.id)).toEqual(["mls"]);
    expect(result.excluded.map((match) => match.id)).toEqual(["ucl", "women", "u21", "unknown", "reserve"]);
  });

  it("does not allow non-European fixtures into the default Europe settlement scope", () => {
    const result = partitionD1ResultMatches([
      { ...apiFootballMen, id:"mls", country:"United States", competition:"Major League Soccer" },
    ]);
    expect(result.eligible).toEqual([]);
    expect(result.excluded.map((match) => match.id)).toEqual(["mls"]);
  });
});

describe("D1 result settlement fixture scope", () => {
  it("keeps all geographic-European senior domestic league tiers", () => {
    const matches = [
      { ...apiFootballMen, id: "1", country: "Belgium", competition: "Jupiler Pro League" },
      { ...apiFootballMen, id: "2", country: "Poland", competition: "III Liga - Group 3" },
      { ...apiFootballMen, id: "3", country: "England", competition: "National League - North" },
      { ...apiFootballMen, id: "4", country: "Germany", competition: "Oberliga - Hessen" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible.map((match) => match.id)).toEqual(["1", "2", "3", "4"]);
    expect(result.excluded).toEqual([]);
  });

  it("settles UEFA club competitions that the coupon generator accepts", () => {
    const matches = [
      {
        ...apiFootballMen,
        id: "conference",
        country: "Lithuania",
        competition: "UEFA Europa Conference League",
        home_team: "Kauno Žalgiris",
        away_team: "SC Freiburg",
      },
      { ...apiFootballMen, id: "europa", country: "World", competition: "UEFA Europa League" },
      { ...apiFootballMen, id: "champions", country: "World", competition: "UEFA Champions League" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible.map((match) => match.id)).toEqual(["conference", "europa", "champions"]);
    expect(result.excluded).toEqual([]);
  });

  it("settles domestic cups when their fixtures are eligible for coupons", () => {
    const matches = [
      { ...apiFootballMen, id: "fa-cup", country: "England", competition: "FA Cup" },
      { ...apiFootballMen, id: "belgian-cup", country: "Belgium", competition: "Belgian Cup" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible.map((match) => match.id)).toEqual(["fa-cup", "belgian-cup"]);
  });

  it("excludes non-European, unsupported-source, women's and youth fixtures", () => {
    const matches = [
      { ...apiFootballMen, id: "az", country: "Azerbaijan", competition: "Premyer Liqa" },
      { ...apiFootballMen, id: "bh", country: "Bahrain", competition: "Super Cup" },
      { ...apiFootballMen, id: "world", country: "World", competition: "UAE-Qatar Super Cup" },
      { ...apiFootballMen, id: "manual-uefa", source: "manual", country: "World", competition: "UEFA Champions League" },
      { ...apiFootballMen, id: "women", country: "Poland", competition: "Ekstraliga Women", gender: "women" },
      { ...apiFootballMen, id: "youth", country: "Lithuania", competition: "UEFA Youth League", home_team: "Kauno Žalgiris U19" },
      { ...apiFootballMen, id: "reserve", country: "Germany", competition: "Oberliga - Hessen", away_team: "Freiburg II" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible).toEqual([]);
    expect(result.excluded.map((match) => match.id)).toEqual([
      "az", "bh", "world", "manual-uefa", "women", "youth", "reserve",
    ]);
  });
});
