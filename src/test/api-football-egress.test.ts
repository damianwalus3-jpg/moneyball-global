import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchApiFootball } from "../../server/utils/api-football";

describe("API-Football fixed-egress transport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the authenticated HTTPS relay and does not send the provider key to Cloudflare fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"errors":[]}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await fetchApiFootball({
      apiKey: "provider-key-that-stays-on-server",
      proxyUrl: "https://relay-abc.run.app",
      proxyToken: "a".repeat(40),
    }, "/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1");
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("https://relay-abc.run.app/v1/odds?date=2026-12-16&timezone=Europe%2FBrussels&page=1");
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + "a".repeat(40));
    expect(new Headers(init.headers).get("x-apisports-key")).toBeNull();
  });

  it("rejects proxy URLs without HTTPS and missing proxy tokens", async () => {
    await expect(fetchApiFootball({
      apiKey: "provider-key",
      proxyUrl: "http://relay.example",
      proxyToken: "a".repeat(40),
    }, "/status")).rejects.toThrow("HTTPS");
    await expect(fetchApiFootball({
      apiKey: "provider-key",
      proxyUrl: "https://relay.example",
    }, "/status")).rejects.toThrow("token");
  });

  it("rejects unsupported upstream paths", async () => {
    await expect(fetchApiFootball({ apiKey: "provider-key" }, "/fixtures")).rejects.toThrow("Unsupported");
  });

  it("retains direct mode when no relay is configured", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"errors":[]}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchApiFootball({ apiKey: "provider-key" }, "/status");
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("https://v3.football.api-sports.io/status");
    expect(new Headers(init.headers).get("x-apisports-key")).toBe("provider-key");
  });
});
