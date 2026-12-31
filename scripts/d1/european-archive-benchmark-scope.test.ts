import { describe, expect, it } from "vitest";
import { filterGeographicEuropeRows } from "./european-archive-benchmark-scope";

describe("geographic Europe archive benchmark scope", () => {
  it("keeps all geographic-Europe league rows and excludes other continents and UEFA-only countries", () => {
    const rows = [
      { country: "Belgium", id: 1 },
      { country: "Wales", id: 2 },
      { country: "Åland Islands", id: 3 },
      { country: "Poland", id: 4 },
      { country: "Zimbabwe", id: 5 },
      { country: "Japan", id: 6 },
      { country: "Turkey", id: 7 },
      { country: "Israel", id: 8 },
      { country: "Cyprus", id: 9 },
    ];
    expect(filterGeographicEuropeRows(rows).map((row) => row.id)).toEqual([1, 2, 3, 4]);
  });

  it("fails closed for missing, unknown or generic geographic scopes", () => {
    const rows = [
      { country: null, id: 1 },
      { country: "Unknown", id: 2 },
      { country: "Europe", id: 3 },
      { country: "Asia", id: 4 },
    ];
    expect(filterGeographicEuropeRows(rows)).toEqual([]);
  });
});
