import { describe, expect, it } from "vitest";
import {
  fetchGlobalFootyNomadWindow,
  getGlobalFootyNomadWindow,
  GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS,
  parseGlobalFootyNomadFixturePage,
} from "./d1-global-footynomad-fixtures";

const NOW = Date.parse("2026-12-26T20:00:00.000Z");
const WINDOW = {
  day_start: "2026-12-26",
  day_end_exclusive: "2027-01-02",
};

function page(input: {
  country?: string;
  competition?: string;
  kickoff?: string;
  home?: string;
  away?: string;
  fixtureId?: string;
  className?: string;
} = {}): string {
  const country = input.country ?? "Indonesia";
  const competition = input.competition ?? "Liga 1";
  const kickoff = input.kickoff ?? "2026-12-27T12:00:00Z";
  const home = input.home ?? "Bali United";
  const away = input.away ?? "Persebaya Surabaya";
  const fixtureId = input.fixtureId ?? "12345";
  const className = input.className ?? "ticket ticket-scheduled";
  return [
    '<h2 class="section-title">' + country + ' 1</h2>',
    '<details class="league-group">',
    '<summary><a href="/league/test">' + competition + '</a></summary>',
    '<a class="' + className + '" href="/fixture/' + fixtureId + '">',
    '<span class="ticket-home">' + home + '</span>',
    '<span class="ticket-away">' + away + '</span>',
    '<time datetime="' + kickoff + '"></time>',
    '</a>',
    '</details>',
  ].join("");
}

describe("scheduled GLOBAL FootyNomad fixture discovery", () => {
  it("builds exactly seven Brussels calendar dates, including New Year and DST boundaries", () => {
    expect(GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS).toBe(7);
    expect(getGlobalFootyNomadWindow(Date.parse("2026-12-26T20:00:00.000Z"))).toEqual({
      day_start: "2026-12-26",
      day_end_exclusive: "2027-01-02",
      days: [
        "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29",
        "2026-12-30", "2026-12-31", "2027-01-01",
      ],
    });
    expect(getGlobalFootyNomadWindow(Date.parse("2027-03-25T12:00:00.000Z"))).toMatchObject({
      day_start: "2027-03-25",
      day_end_exclusive: "2027-04-01",
    });
    expect(getGlobalFootyNomadWindow(0)).toBeNull();
    expect(getGlobalFootyNomadWindow(Number.NaN)).toBeNull();
  });

  it.each([
    ["Indonesia", "Liga 1"],
    ["Cambodia", "C-League"],
    ["Morocco", "Botola Pro"],
  ])("accepts approved senior men's GLOBAL league %s / %s", (country, competition) => {
    const fixtures = parseGlobalFootyNomadFixturePage(page({ country, competition }), WINDOW, NOW);
    expect(fixtures).toHaveLength(1);
    expect(fixtures[0]).toMatchObject({
      source: "FootyNomad",
      country,
      competition,
      gender: "men",
      home_team: "Bali United",
      away_team: "Persebaya Surabaya",
      external_id: "12345",
      kickoff_at: "2026-12-27T12:00:00.000Z",
      kickoff_date: "2026-12-27",
      status: "scheduled",
    });
  });

  it("accepts the explicitly country-qualified Hong Kong domestic senior cup", () => {
    const fixtures = parseGlobalFootyNomadFixturePage(
      page({
        country: "Hong Kong",
        competition: "Senior Shield",
        home: "Warriors",
        away: "Kowloon City",
      }),
      WINDOW,
      NOW,
    );
    expect(fixtures).toHaveLength(1);
    expect(fixtures[0]?.competition).toBe("Senior Shield");
  });

  it.each([
    ["England", "Premier League"],
    ["Egypt", "Premier League"],
    ["Philippines", "Liga 1"],
    ["Indonesia", "Liga 3"],
    ["Cambodia", "Cambodia League 2"],
  ])("rejects out-of-scope country/competition %s / %s", (country, competition) => {
    expect(parseGlobalFootyNomadFixturePage(page({ country, competition }), WINDOW, NOW)).toEqual([]);
  });

  it.each([
    ["Bali United Women", "Persebaya Surabaya", "Liga 1"],
    ["Bali United U21", "Persebaya Surabaya", "Liga 1"],
    ["Bali United", "Persebaya Surabaya", "Liga 1 Women"],
  ])("rejects women/youth/reserve-like names: %s vs %s / %s", (home, away, competition) => {
    expect(parseGlobalFootyNomadFixturePage(page({ home, away, competition }), WINDOW, NOW)).toEqual([]);
  });

  it("rejects past, outside-window, live and finished fixture states", () => {
    expect(parseGlobalFootyNomadFixturePage(
      page({ kickoff: "2026-12-26T19:00:00Z" }), WINDOW, NOW,
    )).toEqual([]);
    expect(parseGlobalFootyNomadFixturePage(
      page({ kickoff: "2027-01-02T12:00:00Z" }), WINDOW, NOW,
    )).toEqual([]);
    expect(parseGlobalFootyNomadFixturePage(
      page({ className: "ticket ticket-live" }), WINDOW, NOW,
    )).toEqual([]);
    expect(parseGlobalFootyNomadFixturePage(
      page({ className: "ticket ticket-ft" }), WINDOW, NOW,
    )).toEqual([]);
  });

  it("deduplicates repeated fixture IDs and keeps only one exact event", () => {
    const html = page() + page({ fixtureId: "12345" });
    const fixtures = parseGlobalFootyNomadFixturePage(html, WINDOW, NOW);
    expect(fixtures).toHaveLength(1);
  });

  it("fetches each Brussels date independently with bounded concurrency and partial failure reporting", async () => {
    const window = getGlobalFootyNomadWindow(NOW)!;
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const day = url.split("/").pop() ?? "";
      if (day === "2026-12-28") {
        return new Response("unavailable", { status: 503 });
      }
      return new Response(day === "2026-12-27" ? page() : "", { status: 200 });
    }) as typeof fetch;
    try {
      const result = await fetchGlobalFootyNomadWindow(window, NOW);
      expect(calls).toHaveLength(7);
      expect(result).toMatchObject({
        pages_requested: 7,
        pages_succeeded: 6,
        pages_failed: 1,
        failed_dates: ["2026-12-28"],
        fixtures: [{ external_id: "12345", country: "Indonesia", competition: "Liga 1" }],
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("fails closed when the caller provides an incomplete window", async () => {
    const result = await fetchGlobalFootyNomadWindow({
      day_start: "2026-12-26",
      day_end_exclusive: "2026-12-29",
      days: ["2026-12-26", "2026-12-27", "2026-12-28"],
    }, NOW);
    expect(result).toMatchObject({
      pages_requested: 3,
      pages_failed: 1,
      failed_dates: ["2026-12-26"],
      fixtures: [],
    });
  });
});
