import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchD1ApiFootballResults, getExactD1ApiFootballFixture, parseD1ApiFootballFixtures } from "./d1-results-api-football";

const date = "2026-12-17";

function fixture(id: number, status: string, kickoff = "2026-12-17T19:00:00+01:00") {
  return {
    fixture: { id, date: kickoff, status: { short: status } },
    teams: { home: { name: "Versailles" }, away: { name: "Nantes" } },
    goals: { home: 2, away: 1 },
  };
}

describe("API-Football result fixtures", () => {
  it("maps finished fixtures with real integer scores and Brussels dates", () => {
    const rows = parseD1ApiFootballFixtures({ response: [fixture(123, "FT")] }, date);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "API-Football",
      fixture_id: "123",
      status_short: "FT",
      home_team: "Versailles",
      away_team: "Nantes",
      home_score: 2,
      away_score: 1,
    });
  });

  it("does not turn live, postponed or scoreless fixtures into final scores", () => {
    const rows = parseD1ApiFootballFixtures({
      response: [
        fixture(1, "LIVE"),
        fixture(2, "PST"),
        { ...fixture(3, "FT"), goals: { home: null, away: 1 } },
      ],
    }, date);
    expect(rows.map((row) => row.status_short)).toEqual(["LIVE", "PST"]);
    expect(rows.every((row) => row.home_score === null && row.away_score === null)).toBe(true);
  });

  it("filters wrong dates, malformed IDs and duplicate fixture IDs", () => {
    const rows = parseD1ApiFootballFixtures({
      response: [
        fixture(123, "FT"),
        fixture(123, "FT"),
        fixture(124, "FT", "2026-12-18T00:30:00+01:00"),
        fixture(0, "FT"),
      ],
    }, date);
    expect(rows.map((row) => row.fixture_id)).toEqual(["123"]);
  });

  it("requires the immutable API-Football ID, exact teams and near kickoff", () => {
    const rows = parseD1ApiFootballFixtures({ response: [fixture(123, "FT")] }, date);
    const match = {
      external_id: "123",
      home_team: "Versailles",
      away_team: "Nantes",
      kickoff_at: "2026-12-17T18:00:00.000Z",
    };
    expect(getExactD1ApiFootballFixture(match, rows)).toHaveLength(1);
    expect(getExactD1ApiFootballFixture({ ...match, external_id: "124" }, rows)).toHaveLength(0);
    expect(getExactD1ApiFootballFixture({ ...match, away_team: "Lorient" }, rows)).toHaveLength(0);
    expect(getExactD1ApiFootballFixture({ ...match, kickoff_at: "2026-12-18T05:30:00.000Z" }, rows)).toHaveLength(0);
  });
});


describe("API-Football Pro transport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the configured API_FOOTBALL_API_KEY secret and Brussels date endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      errors: [],
      response: [fixture(123, "FT")],
    }), { status: 200, headers: { "X-RateLimit-Remaining": "12", "x-ratelimit-requests-remaining": "7100" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchD1ApiFootballResults({ API_FOOTBALL_API_KEY: "test-secret-value" }, date);
    expect(result.configured).toBe(true);
    expect(result.error).toBeNull();
    expect(result.fixtures).toHaveLength(1);
    expect(result.remaining_per_minute).toBe(12);
    expect(result.remaining_daily).toBe(7100);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://v3.football.api-sports.io/fixtures?date=2026-12-17&timezone=Europe%2FBrussels");
    expect((init.headers as Record<string, string>)["x-apisports-key"]).toBe("test-secret-value");
  });

  it("supports the older API_FOOTBALL_KEY secret alias", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [], response: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchD1ApiFootballResults({ API_FOOTBALL_KEY: "legacy-secret" }, date);
    expect(result.configured).toBe(true);
    expect(result.error).toBeNull();
  });

  it("uses the documented Worker PROXY secrets and keeps the provider key on the relay", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [], response: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const relayToken = "relay-token-" + "x".repeat(48);
    const result = await fetchD1ApiFootballResults({
      API_FOOTBALL_KEY: "direct-fallback-secret",
      API_FOOTBALL_PROXY_URL: "https://relay.example",
      API_FOOTBALL_PROXY_TOKEN: relayToken,
    }, date);

    expect(result.configured).toBe(true);
    expect(result.error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe(
      "https://relay.example/v1/fixtures?date=2026-12-17&timezone=Europe%2FBrussels",
    );
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer " + relayToken);
    expect((init.headers as Record<string, string>)["x-apisports-key"]).toBeUndefined();
  });

  it("does not fall back to shared Worker egress when the relay is partially configured", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [], response: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchD1ApiFootballResults({
      API_FOOTBALL_KEY: "direct-fallback-secret",
      API_FOOTBALL_PROXY_URL: "https://relay.example",
    }, date);

    expect(result.configured).toBe(true);
    expect(result.error).toBe("API_FOOTBALL_NETWORK_OR_TRANSPORT_ERROR");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports missing configuration without making an outbound request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchD1ApiFootballResults({}, date);
    expect(result.error).toBe("API_FOOTBALL_NOT_CONFIGURED");
    expect(result.configured).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies rejected credentials without returning provider payloads", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: { token: "invalid api key" }, response: [] }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchD1ApiFootballResults({ API_FOOTBALL_API_KEY: "secret" }, date);
    expect(result.error).toBe("AUTHENTICATION_ERROR");
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});
