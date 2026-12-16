import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  brusselsDateKey,
  clearBrowserApiFootballKey,
  prepareBrowserApiFootballScanInput,
  readBrowserApiFootballKey,
  saveBrowserApiFootballKey,
} from "./api-football-browser";

describe("browser-direct API-Football transport", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("stores the API key only in this browser and supports removal", () => {
    const key = "test-api-football-key-123456789012345";
    saveBrowserApiFootballKey(key);
    expect(readBrowserApiFootballKey()).toBe(key);
    clearBrowserApiFootballKey();
    expect(readBrowserApiFootballKey()).toBe("");
  });

  it("fetches odds directly with the provider key and never includes it in the scan payload", async () => {
    const key = "test-api-football-key-123456789012345";
    saveBrowserApiFootballKey(key);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      errors: [],
      response: [{ fixture: { id: 7788 }, teams: {}, bookmakers: [] }],
      paging: { current: 1, total: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain("https://v3.football.api-sports.io/odds?");
    expect(String(url)).toContain("date=2026-12-16");
    expect(new Headers(init.headers).get("x-apisports-key")).toBe(key);
    expect(init.mode).toBe("cors");
    expect(init.credentials).toBe("omit");
    expect(result.api_football_source).toBe("browser");
    expect(result.api_football_odds).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(key);
  });

  it("fetches only the pages required by the provider paging response", async () => {
    saveBrowserApiFootballKey("test-api-football-key-123456789012345");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [], response: [{ fixture: { id: 1 } }], paging: { total: 2 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [], response: [{ fixture: { id: 2 } }], paging: { total: 2 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.api_football_odds.map(x => (x["fixture"] as Record<string, unknown>)["id"])).toEqual([1, 2]);
    expect(result.api_football_pages_fetched).toBe(2);
  });

  it("reports a provider firewall/rate-limit response without leaking the key", async () => {
    const key = "test-api-football-key-123456789012345";
    saveBrowserApiFootballKey(key);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      errors: { message: "Requests blocked by firewall due to abnormal traffic" },
      response: [],
    }), { status: 403 })));

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(result.api_football_error?.code).toBe("RATE_LIMIT");
    expect(JSON.stringify(result)).not.toContain(key);
  });

  it("fails safely when the user has not saved a key", async () => {
    await expect(prepareBrowserApiFootballScanInput("2026-12-16")).rejects.toThrow("Zapisz swój klucz");
  });

  it("formats the current date using the Brussels timezone", () => {
    expect(brusselsDateKey(new Date("2026-12-16T23:30:00.000Z"))).toBe("2026-12-17");
  });
});
