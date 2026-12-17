import { describe, expect, it } from "vitest";
import { parseScanRows } from "./scan-import";

const row = (overrides: Record<string, unknown> = {}) => ({
  kickoff_at: "2026-12-17T19:00:00.000Z",
  competition: "First Division A",
  country: "Belgium",
  gender: "men",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
  market: "1X2",
  selection: "1",
  probability: "70",
  odds: "1.80",
  confidence: "HIGH",
  verdict: "WYBRANY",
  rationale: "Forma i przewaga własnego boiska",
  model_version: "MANUAL_IMPORT",
  group_name: "TEST",
  ...overrides,
});

describe("CSV scan import scope", () => {
  it("accepts a valid senior men's European domestic fixture", () => {
    const parsed = parseScanRows([row()]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.matches).toHaveLength(1);
    expect(parsed.predictions).toHaveLength(1);
  });

  it("rejects a missing gender instead of silently importing an unknown competition", () => {
    const parsed = parseScanRows([row({ gender: "" })]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.matches).toHaveLength(0);
    expect(parsed.errors[0]?.message).toContain("gender=men");
  });

  it("rejects women's fixtures from the men's Moneyball scan", () => {
    const parsed = parseScanRows([row({ gender: "women" })]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.matches).toHaveLength(0);
  });

  it("rejects countries outside geographic Europe", () => {
    const parsed = parseScanRows([row({ country: "Japan", competition: "J1 League" })]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.matches).toHaveLength(0);
  });

  it("keeps the strict greater-than-65% selection rule for an omitted verdict", () => {
    const accepted = parseScanRows([row({ probability: "65", verdict: "" })]);
    const selected = parseScanRows([row({ probability: "65.01", verdict: "" })]);
    expect(accepted.predictions[0]?.verdict).toBe("ODRZUCONY");
    expect(selected.predictions[0]?.verdict).toBe("WYBRANY");
  });
});
