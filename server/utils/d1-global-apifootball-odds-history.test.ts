import { describe, expect, it } from "vitest";
import {
  buildApiFootballGlobalG3RecentTargets,
  parseApiFootballGlobalG3HistoricalOdds,
  type ApiFootballGlobalG3Target,
} from "./d1-global-apifootball-odds-history";
import type { GlobalOwnerHistoryInput } from "./d1-global-owner-history-benchmark";
import { getApiFootballGlobalG3CooldownUntil } from "./d1-global-apifootball-odds-history-scheduler";
import type { D1WorkerEnv } from "./d1-auth";

function ownerHistoryRow(index: number, nowMs: number, overrides: Partial<GlobalOwnerHistoryInput> = {}): GlobalOwnerHistoryInput {
  return {
    id: "owner-global-match-" + index,
    source: "API-Football-Global-History",
    external_id: String(9000 + index),
    country: "Japan",
    competition: "J1 League",
    home_team: "Kashima Antlers",
    away_team: "Gamba Osaka",
    gender: "men",
    kickoff_at: new Date(nowMs - (10 - index) * 24 * 60 * 60 * 1000).toISOString(),
    home_score: 2,
    away_score: 1,
    ...overrides,
  } as GlobalOwnerHistoryInput;
}

function target(overrides: Partial<ApiFootballGlobalG3Target> = {}): ApiFootballGlobalG3Target {
  return {
    id: "owner-global-match-1",
    owner_id: "owner-1",
    external_id: "9001",
    source: "API-Football-Global-History",
    country: "Japan",
    competition: "J1 League",
    gender: "men",
    home_team: "Kashima Antlers",
    away_team: "Gamba Osaka",
    kickoff_at: "2026-12-26T20:00:00.000Z",
    ...overrides,
  };
}

function oddsPayload(overrides: {
  fixtureId?: string;
  kickoff?: string;
  country?: string;
  competition?: string;
  update?: string;
  bookmakers?: unknown[];
} = {}) {
  const fixtureId = overrides.fixtureId ?? "9001";
  const kickoff = overrides.kickoff ?? "2026-12-26T20:00:00.000Z";
  return {
    response: [{
      fixture: { id: Number(fixtureId), date: kickoff, timestamp: Date.parse(kickoff) / 1000 },
      league: { id: 98, name: overrides.competition ?? "J1 League", country: overrides.country ?? "Japan" },
      update: overrides.update ?? "2026-12-26T18:00:00+00:00",
      bookmakers: overrides.bookmakers ?? [{
        id: 8,
        name: "Bet365",
        bets: [{
          id: 1,
          name: "Match Winner",
          values: [
            { value: "Home", odd: "2.10" },
            { value: "Draw", odd: "3.20" },
            { value: "Away", odd: "3.60" },
          ],
        }],
      }],
    }],
  };
}

describe("API-Football Pro recent GLOBAL G3 odds", () => {
  it("uses the shared six-hour direct-egress backoff and the shorter dedicated-proxy backoff", () => {
    const now = new Date("2026-12-27T20:00:00.000Z");
    expect(getApiFootballGlobalG3CooldownUntil(
      "RATE_LIMIT: HTTP 429",
      { API_FOOTBALL_KEY: "configured" } as D1WorkerEnv,
      now,
    )).toBe("2026-12-28T02:00:00.000Z");
    expect(getApiFootballGlobalG3CooldownUntil(
      "RATE_LIMIT: HTTP 429",
      {
        API_FOOTBALL_PROXY_URL: "https://api-football-egress.example",
        API_FOOTBALL_PROXY_TOKEN: "x".repeat(32),
      } as D1WorkerEnv,
      now,
    )).toBe("2026-12-27T20:30:00.000Z");
    expect(getApiFootballGlobalG3CooldownUntil(
      "PROVIDER_UNAVAILABLE: HTTP 503",
      { API_FOOTBALL_KEY: "configured" } as D1WorkerEnv,
      now,
    )).toBeNull();
  });

  it("uses only the existing newest 40% G3 owner targets in the seven-day retained window", () => {
    const now = Date.parse("2026-12-27T12:00:00.000Z");
    const rows = Array.from({ length: 10 }, (_, index) => ownerHistoryRow(index, now));
    const targets = buildApiFootballGlobalG3RecentTargets(rows, "owner-1", now);
    expect(targets).toHaveLength(4);
    expect(targets.every(item => Date.parse(item.kickoff_at) >= now - 7 * 24 * 60 * 60 * 1000)).toBe(true);
    expect(targets.map(item => item.external_id)).toEqual(["9006", "9007", "9008", "9009"]);
  });

  it("never adds Europe, Egypt, youth, non-API-Football IDs or another source", () => {
    const now = Date.parse("2026-12-27T12:00:00.000Z");
    const rows = Array.from({ length: 10 }, (_, index) => ownerHistoryRow(index, now));
    rows[6] = ownerHistoryRow(6, now, { country: "England", external_id: "9106" });
    rows[7] = ownerHistoryRow(7, now, { country: "Egypt", external_id: "9107" });
    rows[8] = ownerHistoryRow(8, now, { home_team: "Kashima U23", external_id: "9108" });
    rows[9] = ownerHistoryRow(9, now, { source: "FootyNomad", external_id: "9109" });
    const targets = buildApiFootballGlobalG3RecentTargets(rows, "owner-1", now);
    expect(targets.map(item => item.external_id)).toEqual(["9004", "9005"]);
    expect(targets.some(item => ["9106", "9107", "9108", "9109"].includes(item.external_id))).toBe(false);
  });

  it("accepts a source update timestamped before kickoff even when the archive is imported after the match", () => {
    const result = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload(),
      target(),
      "2026-12-27T12:00:00.000Z",
    );
    expect(result.fixture_matched).toBe(true);
    expect(result.source_timestamp_valid).toBe(true);
    expect(result.complete_bookmaker_triplets).toBe(1);
    expect(result.quotes).toHaveLength(3);
    expect(result.quotes.map(quote => quote.selection).sort()).toEqual(["1", "2", "X"]);
    expect(result.quotes.every(quote => quote.price_timestamp === "2026-12-26T18:00:00.000Z")).toBe(true);
    expect(result.quotes[0]?.bookmaker).toBe("Bet365");
  });

  it("rejects a post-kickoff source update rather than using the import time as a fake quote time", () => {
    const result = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ update: "2026-12-26T20:01:00+00:00" }),
      target(),
      "2026-12-27T12:00:00.000Z",
    );
    expect(result.source_timestamp_valid).toBe(false);
    expect(result.quotes).toHaveLength(0);
    expect(result.reason).toBe("SOURCE_UPDATE_NOT_PREKICKOFF_OR_OUTSIDE_14_DAYS");
  });

  it("rejects source updates older than the 14-day G3 evidence window", () => {
    const result = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ update: "2026-12-10T00:00:00+00:00" }),
      target(),
      "2026-12-27T12:00:00.000Z",
    );
    expect(result.source_timestamp_valid).toBe(false);
    expect(result.quotes).toHaveLength(0);
  });

  it("requires the exact provider fixture ID, country, competition and kickoff", () => {
    expect(parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ fixtureId: "9002" }), target(), "2026-12-27T12:00:00.000Z",
    ).fixture_matched).toBe(false);
    expect(parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ country: "Thailand" }), target(), "2026-12-27T12:00:00.000Z",
    ).reason).toBe("FIXTURE_COUNTRY_OR_COMPETITION_MISMATCH");
    expect(parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ competition: "Thai League 1" }), target(), "2026-12-27T12:00:00.000Z",
    ).reason).toBe("FIXTURE_COUNTRY_OR_COMPETITION_MISMATCH");
    expect(parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ kickoff: "2026-12-27T01:00:00.000Z" }), target(), "2026-12-27T12:00:00.000Z",
    ).reason).toBe("FIXTURE_KICKOFF_MISMATCH");
  });

  it("requires one unambiguous complete full-time 1X2 triplet per bookmaker", () => {
    const incomplete = [{
      id: 8,
      name: "Bet365",
      bets: [{
        id: 1,
        name: "Match Winner",
        values: [
          { value: "Home", odd: 2.1 },
          { value: "Draw", odd: 3.2 },
        ],
      }],
    }];
    const incompleteResult = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ bookmakers: incomplete }), target(), "2026-12-27T12:00:00.000Z",
    );
    expect(incompleteResult.complete_bookmaker_triplets).toBe(0);
    expect(incompleteResult.quotes).toHaveLength(0);
    expect(incompleteResult.incomplete_bookmakers).toBe(1);

    const duplicateMarket = [{
      id: 8,
      name: "Bet365",
      bets: [
        { id: 1, name: "Match Winner", values: [{ value: "Home", odd: 2.1 }, { value: "Draw", odd: 3.2 }, { value: "Away", odd: 3.6 }] },
        { id: 2, name: "Match Winner", values: [{ value: "Home", odd: 2.2 }, { value: "Draw", odd: 3.1 }, { value: "Away", odd: 3.7 }] },
      ],
    }];
    const duplicateResult = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ bookmakers: duplicateMarket }), target(), "2026-12-27T12:00:00.000Z",
    );
    expect(duplicateResult.complete_bookmaker_triplets).toBe(0);
    expect(duplicateResult.quotes).toHaveLength(0);
  });

  it("rejects suspended, invalid and out-of-range odds inside a triplet", () => {
    const bad = [{
      id: 8,
      name: "Bet365",
      bets: [{
        id: 1,
        name: "Match Winner",
        values: [
          { value: "Home", odd: 2.1 },
          { value: "Draw", odd: 0 },
          { value: "Away", odd: 3.6 },
        ],
      }],
    }];
    const result = parseApiFootballGlobalG3HistoricalOdds(
      oddsPayload({ bookmakers: bad }), target(), "2026-12-27T12:00:00.000Z",
    );
    expect(result.complete_bookmaker_triplets).toBe(0);
    expect(result.quotes).toHaveLength(0);
  });
});
