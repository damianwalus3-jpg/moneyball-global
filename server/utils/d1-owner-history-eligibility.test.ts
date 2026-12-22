import { describe, expect, it } from "vitest";
import { isEligibleApiFootballHistoryLookupRecord, isEligibleOwnerVerifiedGlobalHistoryRecord, isEligibleOwnerVerifiedHistoryRecord } from "./d1-owner-history-eligibility";

const base = {
  source: "FootyNomad",
  gender: "men",
  country: "England",
  competition: "Premier League",
  home_team: "Arsenal",
  away_team: "Chelsea",
};

describe("isEligibleOwnerVerifiedHistoryRecord", () => {
  it("accepts only scoped senior domestic men's results from known fixture feeds", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord(base)).toBe(true);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "API-Football",
      competition: "National League - North",
    })).toBe(true);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "API-Football-History",
      competition: "3. liga - CFL B",
    })).toBe(true);
  });

  it("rejects cup and international competitions even when the score is verified", () => {
    for (const competition of [
      "FA Cup",
      "UEFA Champions League",
      "UEFA Nations League",
      "International Friendly",
    ]) {
      expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, competition })).toBe(false);
    }
  });

  it("fails closed for missing or unknown gender, country, competition and source", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, gender: null })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, gender: "unknown" })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, country: "" })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, country: "Unknown" })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, competition: "" })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({ ...base, source: "manual" })).toBe(false);
  });

  it("rejects women's, youth, reserve and B-team records", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      competition: "Women's Super League",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      home_team: "Arsenal Women",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      away_team: "Chelsea U21",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      home_team: "Arsenal Reserves",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      away_team: "Chelsea B",
    })).toBe(false);
  });

  it("rejects non-European countries even when their competition name looks like a league", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      country: "Israel",
      competition: "Premier League",
    })).toBe(false);
  });

  it("uses API-Football provider league classification while keeping FootyNomad name filtering strict", () => {
    // API-Football's League type is checked before the record is persisted;
    // local names need not match our hand-maintained keyword catalogue.
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "API-Football",
      competition: "Mato Grosso",
    })).toBe(true);
    // FootyNomad has no equivalent provider type field, so its local name
    // classifier must recognize the domestic league explicitly.
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "FootyNomad",
      competition: "Mato Grosso",
    })).toBe(false);
  });
});


describe("isEligibleOwnerVerifiedGlobalHistoryRecord", () => {
  it("accepts verified domestic senior men's history from worldwide countries", () => {
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "United States", competition: "Major League Soccer",
    })).toBe(true);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "Brazil", competition: "Serie A",
    })).toBe(true);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "Japan", competition: "J1 League",
    })).toBe(true);
  });

  it("accepts API-Football history written from the explicit Global Beta lookup only in Global scope", () => {
    const globalApiHistory = {
      ...base,
      source: "API-Football-History",
      country: "Brazil",
      competition: "Serie A",
    };
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord(globalApiHistory)).toBe(true);
    expect(isEligibleOwnerVerifiedHistoryRecord(globalApiHistory)).toBe(false);
    const isolatedGlobalImport = { ...globalApiHistory, source: "API-Football-Global-History" };
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord(isolatedGlobalImport)).toBe(true);
    expect(isEligibleOwnerVerifiedHistoryRecord(isolatedGlobalImport)).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...isolatedGlobalImport, competition: "U20 League",
    })).toBe(false);
  });

  it("allows explicit continental senior club tournaments but not national-team events", () => {
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "World", competition: "Copa Libertadores",
    })).toBe(true);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "World", competition: "FIFA World Cup",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({
      ...base, country: "World", competition: "International Friendly",
    })).toBe(false);
  });

  it("rejects unknown gender, country, source, women's, youth and reserve data", () => {
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, gender: "unknown", country: "USA" })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, country: "", source: "API-Football" })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, source: "manual", country: "USA" })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, country: "USA", competition: "Women's League" })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, country: "USA", away_team: "Chelsea U21" })).toBe(false);
    expect(isEligibleOwnerVerifiedGlobalHistoryRecord({ ...base, country: "USA", home_team: "Arsenal Reserves" })).toBe(false);
  });

  it("does not widen the European owner-history gate", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base, country: "United States", competition: "Major League Soccer",
    })).toBe(false);
  });
});


describe("isEligibleApiFootballHistoryLookupRecord", () => {
  const base = {
    country: "Brazil",
    competition: "Serie A",
    league_type: "League",
    home_team: "Palmeiras",
    away_team: "Santos",
    gender: "men",
  };

  it("accepts named-country Global Beta senior leagues and cups with provider type", () => {
    expect(isEligibleApiFootballHistoryLookupRecord({ ...base, scan_scope: "global" })).toBe(true);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", competition: "Copa do Brasil", league_type: "Cup",
    })).toBe(true);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", country: "World", competition: "Copa Libertadores", league_type: "Cup",
    })).toBe(true);
  });

  it("rejects unknown provider types, international friendlies, youth and women's history", () => {
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", league_type: "",
    })).toBe(false);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", competition: "International Friendly",
    })).toBe(false);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", competition: "U20 League",
    })).toBe(false);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "global", competition: "Women's League",
    })).toBe(false);
  });

  it("keeps the Europe history importer geographically scoped", () => {
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "europe", country: "England", competition: "Premier League",
    })).toBe(true);
    expect(isEligibleApiFootballHistoryLookupRecord({
      ...base, scan_scope: "europe", country: "Japan", competition: "J1 League",
    })).toBe(false);
  });
});
