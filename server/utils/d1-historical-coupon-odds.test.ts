import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  loadLatestConfirmedPrematchQuoteObservations,
  selectLatestConfirmedPrematchQuoteForExpectedValue,
  type HistoricalPrematchQuoteRow,
} from "./d1-historical-coupon-odds";

const now = Date.parse("2026-12-29T10:00:00.000Z");
const kickoff = "2026-12-29T12:00:00.000Z";

function observation(
  id: string,
  bookmaker: string,
  odds: number,
  capturedAt: string,
  overrides: Partial<HistoricalPrematchQuoteRow> = {},
): HistoricalPrematchQuoteRow {
  const capturedMs = Date.parse(capturedAt);
  return {
    id,
    source_quote_id: "provider-" + id,
    match_id: "match-1",
    provider: "API-Football",
    bookmaker,
    odds,
    suspended: 0,
    phase: "prematch",
    price_timestamp: new Date(capturedMs - 60_000).toISOString(),
    provider_polled_at: new Date(capturedMs - 30_000).toISOString(),
    captured_at: capturedAt,
    raw_quote: null,
    mapped_market: "1X2",
    mapped_selection: "1",
    record_kind: "LIVE_OBSERVATION",
    ...overrides,
  };
}

describe("latest confirmed pre-match odds history", () => {
  it("uses the last stored price without a six-hour age cutoff, while preserving the original source quote ID", () => {
    const latestBwin = observation("observation-bwin", "Bwin Belgium", 1.62, "2026-12-29T03:55:00.000Z");
    const olderUnibet = observation("observation-unibet", "Unibet Belgium", 1.70, "2026-12-29T03:50:00.000Z");
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [olderUnibet, latestBwin], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("observation-bwin");
    expect(chosen?.source_quote_id).toBe("provider-observation-bwin");
    expect(chosen?.odds).toBe(1.62);
  });

  it("selects the most recently observed bookmaker quote even when Bwin has an older quote", () => {
    const earlierBwin = observation("bwin-earlier", "Bwin Belgium", 1.58, "2026-12-29T03:50:00.000Z");
    const laterUnibet = observation("unibet-later", "Unibet Belgium", 1.74, "2026-12-29T03:56:00.000Z");
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [laterUnibet, earlierBwin], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("unibet-later");
  });

  it("uses the later provider poll when two bookmakers share the same capture timestamp", () => {
    const sameCapture = "2026-12-29T03:56:00.000Z";
    const earlierPoll = observation("bwin-earlier-poll", "Bwin Belgium", 1.80, sameCapture, {
      provider_polled_at: "2026-12-29T03:54:00.000Z",
    });
    const laterPoll = observation("unibet-later-poll", "Unibet Belgium", 1.20, sameCapture, {
      provider_polled_at: "2026-12-29T03:55:00.000Z",
    });
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [earlierPoll, laterPoll], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("unibet-later-poll");
  });

  it("does not apply Bwin preference when every source timestamp is identical", () => {
    const sameTime = "2026-12-29T03:56:00.000Z";
    const unibet = observation("a-unibet", "Unibet Belgium", 1.70, sameTime, {
      provider_polled_at: sameTime,
      price_timestamp: sameTime,
    });
    const bwin = observation("z-bwin", "Bwin Belgium", 1.70, sameTime, {
      provider_polled_at: sameTime,
      price_timestamp: sameTime,
    });
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [bwin, unibet], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("a-unibet");
  });

  it("does not choose an older high-EV price over the latest confirmed quote", () => {
    const olderHighEv = observation("bwin-older-high-ev", "Bwin Belgium", 1.80, "2026-12-29T03:50:00.000Z");
    const latestLowEv = observation("unibet-latest-low-ev", "Unibet Belgium", 1.20, "2026-12-29T03:56:00.000Z");
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [olderHighEv, latestLowEv], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("unibet-latest-low-ev");
    expect((70 / 100) * Number(chosen?.odds) - 1).toBeLessThan(0.03);
  });

  it("does not revive an earlier price when a later row for that same bookmaker is suspended or live", () => {
    const rows = [
      observation("bwin-latest-suspended", "Bwin Belgium", 1.72, "2026-12-29T03:56:00.000Z", { suspended: 1 }),
      observation("unibet-latest", "Unibet Belgium", 1.65, "2026-12-29T03:55:00.000Z"),
    ];
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(rows, 70, kickoff, 0.03, 1, now);
    expect(chosen?.id).toBe("unibet-latest");
  });

  it("returns the newest confirmed price for diagnostics when its EV does not qualify", () => {
    const newest = observation("newest-low-ev", "Bwin Belgium", 1.20, "2026-12-29T03:55:00.000Z");
    const older = observation("older-low-ev", "Unibet Belgium", 1.18, "2026-12-29T03:50:00.000Z");
    const chosen = selectLatestConfirmedPrematchQuoteForExpectedValue(
      [older, newest], 70, kickoff, 0.03, 1, now,
    );
    expect(chosen?.id).toBe("newest-low-ev");
    expect((70 / 100) * Number(chosen?.odds) - 1).toBeLessThan(0.03);
  });

  it("reads append-only observations scoped to the owner and selected fixture IDs", async () => {
    const rows = [
      observation("observation-1", "Bwin Belgium", 1.62, "2026-12-29T03:55:00.000Z"),
      observation("observation-2", "Unibet Belgium", 1.70, "2026-12-29T03:50:00.000Z"),
    ];
    let capturedSql = "";
    let capturedBindings: unknown[] = [];
    const db = {
      prepare(query: string) {
        capturedSql = query;
        return {
          bind(...args: unknown[]) {
            capturedBindings = args;
            return {
              async all<T>() {
                return { results: rows as unknown as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await loadLatestConfirmedPrematchQuoteObservations(
      db,
      "owner-1",
      [{ id: "match-1", kickoff_at: kickoff }],
      now,
    );

    expect(capturedSql).toContain("FROM provider_odds_observations");
    expect(capturedSql).toContain("provider_odds_observations_owner_match_latest_idx");
    expect(capturedSql).toContain("ROW_NUMBER() OVER");
    expect(capturedSql).toContain("PARTITION BY o.match_id,o.mapped_market,o.mapped_selection,o.bookmaker,o.provider");
    expect(capturedSql).toContain("WHERE latest_rank=1");
    expect(capturedSql).toContain("ORDER BY match_id,mapped_market,mapped_selection,bookmaker,provider,provider_polled_at DESC");
    expect(capturedSql).toContain("o.owner_id=?");
    expect(capturedBindings).toEqual(["owner-1", "match-1", new Date(now).toISOString(), 0]);
    expect(result.get("match-1")?.map(row => row.id)).toEqual(["observation-1", "observation-2"]);
  });

  it("splits immutable history reads into bounded 35-fixture batches", async () => {
    const matches = Array.from({ length: 36 }, (_, index) => ({
      id: "match-" + index,
      kickoff_at: kickoff,
    }));
    const chunks: string[][] = [];
    const db = {
      prepare() {
        return {
          bind(...args: unknown[]) {
            chunks.push(args.slice(1, -2) as string[]);
            return {
              async all<T>() {
                return { results: [] as T[] };
              },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    await loadLatestConfirmedPrematchQuoteObservations(db, "owner-1", matches, now);

    expect(chunks.map(chunk => chunk.length)).toEqual([35, 1]);
    expect(chunks.flat()).toEqual(matches.map(match => match.id));
  });

  it("does not perform a query when there are no eligible future fixtures", async () => {
    let calls = 0;
    const db = {
      prepare() {
        calls++;
        throw new Error("should not be called");
      },
    } as unknown as D1DatabaseBinding;
    const result = await loadLatestConfirmedPrematchQuoteObservations(
      db, "owner-1", [{ id: "past", kickoff_at: "2026-12-28T12:00:00.000Z" }], now,
    );
    expect(calls).toBe(0);
    expect(result.size).toBe(0);
  });
});
