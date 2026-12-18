import { describe, expect, it } from "vitest";
import {
  approvedUnselectedMarketStatistics,
  approvedUnselectedStatistics,
  type ApprovedMarketAggregate,
  type ApprovedPredictionAggregate,
} from "./selection-analytics";

const aggregate = (
  approved: number,
  pending: number,
  won: number,
  lost: number,
): ApprovedPredictionAggregate => ({
  approved,
  approved_pending: pending,
  approved_won: won,
  approved_lost: lost,
  approved_void: 0,
});

const market = (
  name: string,
  total: number,
  pending: number,
  won: number,
  lost: number,
): ApprovedMarketAggregate => ({
  market: name,
  total,
  pending,
  won,
  lost,
  void: 0,
});

describe("approved but unselected prediction statistics", () => {
  it("subtracts coupon-included picks from accepted picks only", () => {
    expect(approvedUnselectedStatistics(
      aggregate(10, 4, 3, 3),
      aggregate(4, 1, 1, 2),
    )).toEqual({
      total: 6,
      pending: 3,
      won: 2,
      lost: 1,
      void: 0,
      win_rate: 66.7,
    });
  });

  it("does not include rejected prediction results in the control group", () => {
    // The aggregate contains only verdict= WYBRANY rows. Rejected rows are
    // deliberately not an input and therefore cannot inflate its win rate.
    expect(approvedUnselectedStatistics(
      aggregate(3, 1, 1, 1),
      aggregate(1, 0, 0, 1),
    )).toEqual({
      total: 2,
      pending: 1,
      won: 1,
      lost: 0,
      void: 0,
      win_rate: 100,
    });
  });

  it("returns no hit rate when no accepted unselected pick is settled", () => {
    expect(approvedUnselectedStatistics(
      aggregate(4, 4, 0, 0),
      aggregate(1, 1, 0, 0),
    )).toMatchObject({ total: 3, pending: 3, won: 0, lost: 0, void: 0, win_rate: null });
  });

  it("clamps inconsistent selected aggregates instead of producing negative counts", () => {
    expect(approvedUnselectedStatistics(
      aggregate(2, 1, 1, 0),
      aggregate(3, 2, 1, 1),
    )).toEqual({ total: 0, pending: 0, won: 0, lost: 0, void: 0, win_rate: null });
  });

  it("builds separate hit rates by market", () => {
    expect(approvedUnselectedMarketStatistics(
      [
        market("1X2", 10, 4, 3, 3),
        market("DOUBLE_CHANCE", 5, 1, 2, 2),
        market("GOALS", 2, 2, 0, 0),
      ],
      [
        market("1X2", 4, 1, 1, 2),
        market("DOUBLE_CHANCE", 1, 0, 0, 1),
      ],
    )).toEqual([
      { market: "1X2", total: 6, pending: 3, won: 2, lost: 1, void: 0, win_rate: 66.7 },
      { market: "DOUBLE_CHANCE", total: 4, pending: 1, won: 2, lost: 1, void: 0, win_rate: 66.7 },
      { market: "GOALS", total: 2, pending: 2, won: 0, lost: 0, void: 0, win_rate: null },
    ]);
  });
  it("reports voided picks separately without counting them as wins or losses", () => {
    const all = { ...aggregate(4, 1, 1, 1), approved_void: 1 };
    const selected = { ...aggregate(1, 0, 0, 1), approved_void: 0 };
    expect(approvedUnselectedStatistics(all, selected)).toEqual({
      total: 3,
      pending: 1,
      won: 1,
      lost: 0,
      void: 1,
      win_rate: 100,
    });
  });

});