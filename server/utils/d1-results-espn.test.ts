import { describe, expect, it, vi } from "vitest";
import { fetchD1EspnScoreboard, selectD1SupportedEspnLeagues } from "./d1-results-espn";

describe("D1 ESPN league availability", () => {
  it("keeps the working Belgian mapping", () => {
    expect(selectD1SupportedEspnLeagues([
      { country: "Belgium", league: "Jupiler Pro League", gender: "men" },
    ])).toContain("bel.1");
  });

  it("maps Romanian Liga I to the live-verified ESPN rou.1 scoreboard", () => {
    expect(selectD1SupportedEspnLeagues([
      { country: "Romania", league: "Liga I", gender: "men" },
    ])).toContain("rou.1");
  });

  it("does not call the independently verified unavailable Polish pol.1 slug", () => {
    expect(selectD1SupportedEspnLeagues([
      { country: "Poland", league: "Ekstraklasa", gender: "men" },
    ])).not.toContain("pol.1");
  });
});

describe("D1 ESPN scoreboard host fallback", () => {
  const payload = {
    events: [{
      id: "9988",
      date: "2026-12-17T19:00:00Z",
      status: { type: { name: "STATUS_FINAL", completed: true } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: "Club Brugge" }, score: "2" },
        { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
      ] }],
    }],
  };

  it("retries the web API host after an ESPN 403 and parses its score", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("forbidden", { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    const result = await fetchD1EspnScoreboard("bel.1", "2026-12-17", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("site.api.espn.com");
    expect(String(fetcher.mock.calls[1]?.[0])).toContain("site.web.api.espn.com");
    expect(result).toMatchObject([{ status_short: "FT", home_score: 2, away_score: 1 }]);
  });

  it("does not retry HTTP 400, which identifies an invalid or unavailable league slug", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: 400, message: "Failed to get events endpoint." }),
      { status: 400, headers: { "content-type": "application/json" } },
    ));
    await expect(fetchD1EspnScoreboard("pol.1", "2026-12-17", fetcher))
      .rejects.toThrow("ESPN pol.1 HTTP 400");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
