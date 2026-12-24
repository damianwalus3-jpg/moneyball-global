import { describe, expect, it } from "vitest";
import { D1_PAUSED_RESULT_PROVIDERS, D1_RESULT_PROVIDERS } from "./d1-result-provider-list";

describe("shared D1 result provider registry", () => {
  it("includes the free SportScore provider and all established result sources", () => {
    expect(D1_RESULT_PROVIDERS).toEqual([
      "API-Football",
      "FootyNomad",
      "ESPN",
      "FootballDataOrg",
      "Highlightly",
      "OpenLigaDB",
      "OpenMatchday",
      "SportScore",
    ]);
  });

  it("lists TheSportsDB separately as paused after repeated shared-IP 429 responses", () => {
    expect(D1_PAUSED_RESULT_PROVIDERS).toEqual([{
      provider: "TheSportsDB",
      reason: "Free shared key repeatedly returned HTTP 429 from Cloudflare shared egress",
    }]);
  });

  it("retains two-source confirmation as the result policy", () => {
    expect(D1_RESULT_PROVIDERS.length).toBeGreaterThanOrEqual(2);
  });
});
