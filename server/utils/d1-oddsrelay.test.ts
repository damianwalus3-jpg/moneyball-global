import { describe, expect, it } from "vitest";
import {
  classifyOddsRelayError,
  fetchOddsRelayJson,
  summarizeOddsRelayFiles,
  summarizeOddsRelayRegions,
  summarizeOddsRelaySports,
  oddsRelayNextCursor,
  summarizeOddsRelayUsage,
} from "./d1-oddsrelay";

describe("OddsRelay discovery helpers", () => {
  it("extracts allowed regions without exposing provider payload fields", () => {
    expect(summarizeOddsRelayRegions({
      regions: [{ code: "global", name: "Global", bookmakers: ["x"] }, { code: "gh", title: "Ghana" }],
    })).toEqual([{ code: "global", name: "Global" }, { code: "gh", name: "Ghana" }]);
  });

  it("keeps football competitions and excludes other sports", () => {
    expect(summarizeOddsRelaySports({ sports: [
      { key: "soccer_ghana_premier_league", title: "Ghana Premier League", markets: ["h2h"] },
      { key: "basketball_nba", title: "NBA" },
    ] })).toEqual([{
      key: "soccer_ghana_premier_league",
      title: "Ghana Premier League",
      group: "",
      market_count: 1,
    }]);
  });

  it("extracts pagination cursor and historical product scope", () => {
    expect(oddsRelayNextCursor({ meta: { next_cursor: "next-page" } })).toBe("next-page");
    expect(summarizeOddsRelayUsage({
      plan: "free",
      account: { status: "active" },
      regions: ["global", "gh"],
      key: { products: ["raw"], regions: ["global", "gh"] },
      scope: { products: { raw: { sports: ["soccer"] }, historical: { sports: ["soccer"] } } },
    })).toEqual({
      products: ["raw"],
      region_scope: ["global", "gh"],
      account_status: "active",
      plan: "free",
      scope_products: ["historical", "raw"],
    });
  });

  it("summarizes historical file date coverage", () => {
    expect(summarizeOddsRelayFiles({ files: [
      { name: "closing_soccer_2026-11-16.csv.gz" },
      { url: "https://cdn.invalid/closing/2026-12-28.csv.gz" },
    ] })).toEqual({ count: 2, earliest_day: "2026-11-16", latest_day: "2026-12-28" });
  });

  it("classifies rejected credentials and never includes response bodies in errors", async () => {
    expect(classifyOddsRelayError(403)).toBe("KEY_OR_PRODUCT_SCOPE_REJECTED");
    const result = await fetchOddsRelayJson("secret", "/v2/regions", async () =>
      new Response(JSON.stringify({ error: "secret account detail" }), { status: 403 }),
    );
    expect(result).toMatchObject({ ok: false, status: 403, error_code: "KEY_OR_PRODUCT_SCOPE_REJECTED" });
    expect(result.error_code).not.toContain("secret");
  });

  it("refuses malformed request paths before calling the provider", async () => {
    let calls = 0;
    const result = await fetchOddsRelayJson("key", "//evil.invalid", async () => {
      calls++;
      return new Response("{}");
    });
    expect(calls).toBe(0);
    expect(result.error_code).toBe("INVALID_PROVIDER_PATH");
  });
});
