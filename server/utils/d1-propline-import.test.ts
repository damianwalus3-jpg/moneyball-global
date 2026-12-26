import { afterEach, describe, expect, it, vi } from "vitest";
import { importD1PropLineOdds } from "./d1-propline-import";
import type { D1DatabaseBinding } from "./d1-auth";

describe("PropLine live catalog discovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not spend a request for an empty target list unless catalog discovery is explicitly requested", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await importD1PropLineOdds(
      "test-key",
      [],
      {} as D1DatabaseBinding,
    );

    expect(result.status).toBe("no_quotes");
    expect(result.requests).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses exactly one /sports request to discover the real live soccer catalogue without fetching odds", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.prop-line.com/v1/sports");
      expect(new Headers(init?.headers).get("X-API-Key")).toBe("test-key");
      return new Response(JSON.stringify([
        { key: "soccer_brazil_serie_a", title: "Brazil Serie A", active: true },
        { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX", active: true },
        { key: "soccer_egypt_premier_league", title: "Egypt Premier League", active: true },
        { key: "soccer_england_premier_league", title: "England Premier League", active: true },
        { key: "soccer_japan_j1", title: "Japan J1 League", active: false },
        { key: "basketball_nba", title: "NBA", active: true },
      ]), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await importD1PropLineOdds(
      "test-key",
      [],
      {} as D1DatabaseBinding,
      true,
    );

    expect(result.status).toBe("no_supported_scope");
    expect(result.requests).toBe(1);
    expect(result.quotes_saved).toBe(0);
    expect(result.available_soccer_sport_catalog).toEqual([
      { key: "soccer_brazil_serie_a", title: "Brazil Serie A" },
      { key: "soccer_egypt_premier_league", title: "Egypt Premier League" },
      { key: "soccer_england_premier_league", title: "England Premier League" },
      { key: "soccer_mexico_liga_mx", title: "Mexico Liga MX" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
