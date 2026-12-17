import { describe, expect, it } from "vitest";
import { partitionD1ResultMatches } from "./d1-result-match-scope";

describe("D1 result settlement fixture scope", () => {
  it("keeps all geographic-European senior domestic league tiers", () => {
    const matches = [
      { id: "1", country: "Belgium", competition: "Jupiler Pro League" },
      { id: "2", country: "Poland", competition: "III Liga - Group 3" },
      { id: "3", country: "England", competition: "National League - North" },
      { id: "4", country: "Germany", competition: "Oberliga - Hessen" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible.map((match) => match.id)).toEqual(["1", "2", "3", "4"]);
    expect(result.excluded).toEqual([]);
  });

  it("excludes non-European fixtures and non-domestic competitions", () => {
    const matches = [
      { id: "az", country: "Azerbaijan", competition: "Premyer Liqa" },
      { id: "bh", country: "Bahrain", competition: "Super Cup" },
      { id: "world", country: "World", competition: "UAE-Qatar Super Cup" },
      { id: "cup", country: "Belgium", competition: "Belgian Cup" },
      { id: "uefa", country: "World", competition: "UEFA Champions League" },
      { id: "women", country: "Poland", competition: "Ekstraliga Women" },
    ];
    const result = partitionD1ResultMatches(matches);
    expect(result.eligible).toEqual([]);
    expect(result.excluded.map((match) => match.id)).toEqual(["az", "bh", "world", "cup", "uefa", "women"]);
  });
});
