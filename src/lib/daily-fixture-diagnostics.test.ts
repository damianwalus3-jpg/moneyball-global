import { describe, expect, it } from "vitest";
import { labelApiFootballFixtureFilterReason } from "./daily-fixture-diagnostics";

describe("Polish API-Football fixture filter labels", () => {
  it.each([
    ["eligible", "zakwalifikowane"],
    ["missing_metadata", "brak metadanych meczu lub ligi"],
    ["missing_league_catalog", "brak wpisu w katalogu ligi"],
    ["invalid_league_catalog", "niepełne metadane ligi"],
    ["non_europe_country", "poza zakresem Europy"],
    ["non_global_competition", "nieobsługiwane rozgrywki międzynarodowe"],
    ["cup", "puchar wyłączony z zakresu"],
    ["excluded_competition", "rozgrywki wyłączone"],
    ["excluded_team", "rezerwy lub drużyna młodzieżowa"],
    ["women", "rozgrywki kobiet"],
  ])("labels %s in Polish", (reason, expected) => {
    expect(labelApiFootballFixtureFilterReason(reason)).toBe(expected);
  });

  it("preserves an unknown provider reason rather than hiding it", () => {
    expect(labelApiFootballFixtureFilterReason("new_provider_reason")).toBe("new_provider_reason");
  });
});
