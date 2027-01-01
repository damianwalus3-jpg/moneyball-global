import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import { loadD1CouponMarketCalibrationProfiles } from "./d1-coupon-market-calibration";

type QueryCapture = { sql: string; bindings: unknown[] };

function fakeStore(
  predictions: Array<Record<string, unknown>>,
  results: Array<Record<string, unknown>>,
  captures: QueryCapture[],
  includeResults: boolean,
): D1DatabaseBinding {
  return {
    prepare(sql: string) {
      return {
        bind(...bindings: unknown[]) {
          return {
            async all<T>() {
              captures.push({ sql, bindings });
              if (sql.includes("FROM predictions p")) {
                return { success: true, results: predictions as T[] };
              }
              if (includeResults && sql.includes("FROM match_results")) {
                return { success: true, results: results as T[] };
              }
              throw new Error("Unexpected calibration query: " + sql);
            },
          };
        },
      };
    },
  } as unknown as D1DatabaseBinding;
}

describe("EUROPA D1 coupon calibration reads", () => {
  it("loads settlement timestamps only for match IDs in the bounded prediction samples", async () => {
    const mainCaptures: QueryCapture[] = [];
    const shardACaptures: QueryCapture[] = [];
    const shardBCaptures: QueryCapture[] = [];
    const predictions = [
      {
        id: "prediction-1",
        match_id: "match-1",
        market: "1X2",
        selection: "1",
        probability: 74,
        settlement_status: "won",
        verified: 1,
        created_at: "2026-10-01T12:00:00.000Z",
        source_class: "MODEL",
        data_coverage: "{}",
      },
      {
        id: "prediction-2",
        match_id: "match-2",
        market: "GOALS",
        selection: "OVER_2.5",
        probability: 72,
        settlement_status: "lost",
        verified: 1,
        created_at: "2026-10-02T12:00:00.000Z",
        source_class: "MODEL",
        data_coverage: "{}",
      },
    ];
    const resultRows = [
      { match_id: "match-1", settled_at: "2026-10-01T14:00:00.000Z" },
      { match_id: "match-2", settled_at: "2026-10-02T14:00:00.000Z" },
    ];
    const db = fakeStore(predictions, resultRows, mainCaptures, true);
    const shardA = fakeStore(predictions, [], shardACaptures, false);
    const shardB = fakeStore(predictions, [], shardBCaptures, false);

    await loadD1CouponMarketCalibrationProfiles(
      db, shardA, shardB, "owner-1", Date.parse("2027-01-01T12:00:00.000Z"), "europe",
    );

    const resultQueries = mainCaptures.filter(query => query.sql.includes("FROM match_results"));
    expect(resultQueries).toHaveLength(1);
    expect(resultQueries[0]?.sql).toContain("match_id IN (SELECT value FROM json_each(?))");
    expect(resultQueries[0]?.bindings[0]).toBe("owner-1");
    expect(JSON.parse(String(resultQueries[0]?.bindings[1]))).toEqual(["match-1", "match-2"]);
    expect(mainCaptures.some(query =>
      query.sql.includes("FROM match_results") && !query.sql.includes("json_each"),
    )).toBe(false);
  });

  it("does not query the results table when none of the three prediction stores returned a match", async () => {
    const mainCaptures: QueryCapture[] = [];
    const shardACaptures: QueryCapture[] = [];
    const shardBCaptures: QueryCapture[] = [];
    const db = fakeStore([], [], mainCaptures, true);
    const shardA = fakeStore([], [], shardACaptures, false);
    const shardB = fakeStore([], [], shardBCaptures, false);

    await loadD1CouponMarketCalibrationProfiles(
      db, shardA, shardB, "owner-1", Date.parse("2027-01-01T12:00:00.000Z"), "europe",
    );

    expect(mainCaptures.some(query => query.sql.includes("FROM match_results"))).toBe(false);
  });
});
