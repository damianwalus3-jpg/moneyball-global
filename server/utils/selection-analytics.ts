export interface ApprovedPredictionAggregate {
  approved: number;
  approved_pending: number;
  approved_won: number;
  approved_lost: number;
  approved_void: number;
}

export interface ApprovedUnselectedStatistics {
  total: number;
  pending: number;
  won: number;
  lost: number;
  void: number;
  win_rate: number | null;
}

export interface ApprovedMarketAggregate {
  market: string;
  total: number;
  pending: number;
  won: number;
  lost: number;
  void: number;
}

export interface ApprovedUnselectedMarketStatistics extends ApprovedUnselectedStatistics {
  market: string;
}

/**
 * Produces the control group: predictions accepted by the model (WYBRANY)
 * that have never been included in any coupon leg. Results count only when
 * settlement is verified. Cancelled coupons still count as selected because
 * their prediction was actually included in a coupon at generation time.
 */
export function approvedUnselectedStatistics(
  allApproved: ApprovedPredictionAggregate,
  includedInCoupons: ApprovedPredictionAggregate,
): ApprovedUnselectedStatistics {
  const total = Math.max(0, allApproved.approved - includedInCoupons.approved);
  const pending = Math.max(0, allApproved.approved_pending - includedInCoupons.approved_pending);
  const won = Math.max(0, allApproved.approved_won - includedInCoupons.approved_won);
  const lost = Math.max(0, allApproved.approved_lost - includedInCoupons.approved_lost);
  const voided = Math.max(0, allApproved.approved_void - includedInCoupons.approved_void);
  const settled = won + lost;

  return {
    total,
    pending,
    won,
    lost,
    void: voided,
    win_rate: settled > 0 ? Math.round((won / settled) * 1000) / 10 : null,
  };
}

export function approvedUnselectedMarketStatistics(
  allMarkets: readonly ApprovedMarketAggregate[],
  includedMarkets: readonly ApprovedMarketAggregate[],
): ApprovedUnselectedMarketStatistics[] {
  const includedByMarket = new Map<string, ApprovedMarketAggregate>();
  for (const row of includedMarkets) {
    includedByMarket.set(row.market, row);
  }

  return allMarkets
    .map((row) => {
      const included = includedByMarket.get(row.market);
      const stats = approvedUnselectedStatistics(
        {
          approved: row.total,
          approved_pending: row.pending,
          approved_won: row.won,
          approved_lost: row.lost,
          approved_void: row.void,
        },
        {
          approved: included?.total ?? 0,
          approved_pending: included?.pending ?? 0,
          approved_won: included?.won ?? 0,
          approved_lost: included?.lost ?? 0,
          approved_void: included?.void ?? 0,
        },
      );
      return { market: row.market, ...stats };
    })
    .filter((row) => row.total > 0)
    .sort((a, b) => a.market.localeCompare(b.market));
}
