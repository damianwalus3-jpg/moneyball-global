import { describe, expect, it } from "vitest";
import { getApiFootballAllMatchedFixturesStartedDiagnostic } from "./d1-europa-odds-diagnostic";

describe("EUROPA API-Football no-quote diagnostic", () => {
  it("explains when every matched odds event has already kicked off", () => {
    expect(getApiFootballAllMatchedFixturesStartedDiagnostic({
      matched_fixtures: 19,
      started_or_finished_fixtures: 19,
    })).toEqual({
      code: "ALL_MATCHED_FIXTURES_ALREADY_STARTED",
      message: expect.stringContaining("Wszystkie 19 dopasowane pozycje kursowe"),
    });
  });

  it("does not claim that all matches have started when some remain pre-match", () => {
    expect(getApiFootballAllMatchedFixturesStartedDiagnostic({
      matched_fixtures: 19,
      started_or_finished_fixtures: 18,
    })).toBeNull();
  });

  it("does not classify empty or invalid diagnostics", () => {
    expect(getApiFootballAllMatchedFixturesStartedDiagnostic({
      matched_fixtures: 0,
      started_or_finished_fixtures: 0,
    })).toBeNull();
    expect(getApiFootballAllMatchedFixturesStartedDiagnostic({
      matched_fixtures: 4,
      started_or_finished_fixtures: Number.NaN,
    })).toBeNull();
  });
});
