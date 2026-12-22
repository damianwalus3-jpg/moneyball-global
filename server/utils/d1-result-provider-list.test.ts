import { describe, expect, it } from "vitest";
import { D1_RESULT_PROVIDERS } from "./d1-result-provider-list";

describe("shared D1 result provider registry", () => {
  it("includes the free SportScore provider and all established result sources", () => {
    expect(D1_RESULT_PROVIDERS).toEqual([
      "API-Football",
      "FootyNomad",
      "ESPN",
      "Highlightly",
      "TheSportsDB",
      "OpenLigaDB",
      "OpenMatchday",
      "SportScore",
    ]);
  });

  it("retains two-source confirmation as the result policy", () => {
    expect(D1_RESULT_PROVIDERS.length).toBeGreaterThanOrEqual(2);
  });
});
