import { describe, expect, it } from "vitest";
import {
  API_FOOTBALL_ODDS_MAX_AGE_MS,
  classifyApiFootballOddsUpdate,
} from "./api-football-odds-freshness";

describe("API-Football odds update freshness", () => {
  const now = Date.parse("2026-12-17T05:30:00.000Z");

  it("accepts a provider update exactly at the six-hour boundary", () => {
    const update = new Date(now - API_FOOTBALL_ODDS_MAX_AGE_MS).toISOString();
    expect(classifyApiFootballOddsUpdate(update, now)).toBe("fresh");
  });

  it("classifies an update older than six hours as stale", () => {
    const update = new Date(now - API_FOOTBALL_ODDS_MAX_AGE_MS - 1).toISOString();
    expect(classifyApiFootballOddsUpdate(update, now)).toBe("stale");
  });

  it("classifies missing and invalid provider timestamps separately from stale odds", () => {
    expect(classifyApiFootballOddsUpdate(null, now)).toBe("missing");
    expect(classifyApiFootballOddsUpdate("", now)).toBe("missing");
    expect(classifyApiFootballOddsUpdate("not-a-date", now)).toBe("missing");
  });

  it("rejects a provider update that lies in the future", () => {
    const update = new Date(now + 1).toISOString();
    expect(classifyApiFootballOddsUpdate(update, now)).toBe("future");
  });
});
