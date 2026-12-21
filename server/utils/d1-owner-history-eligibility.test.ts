import { describe, expect, it } from "vitest";
import { isEligibleOwnerVerifiedHistoryRecord } from "./d1-owner-history-eligibility";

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

  it("keeps API-Football provider league classification separate from FootyNomad name filtering", () => {
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "API-Football",
      competition: "Mato Grosso",
    })).toBe(false);
    expect(isEligibleOwnerVerifiedHistoryRecord({
      ...base,
      source: "FootyNomad",
      competition: "Unknown Senior Division",
    })).toBe(false);
  });
});
