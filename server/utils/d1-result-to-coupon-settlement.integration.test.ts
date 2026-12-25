import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import { confirmD1IndependentAlternatePair, processMatchResult, type D1DueMatch } from "./d1-automatic-results-sync";
import type { PublicScoreFixture } from "./d1-results-public-feeds";

interface PredictionRecord {
  id: string;
  owner_id: string;
  match_id: string;
  market: string;
  selection: string;
  prediction_type: string | null;
  pick: string | null;
  odds: number | null;
  stake: number | null;
  settlement_status: string | null;
  verdict: string | null;
  decision_status: string | null;
  data_coverage: string | null;
  settled_at: string | null;
  profit_loss: number | null;
}

interface CouponRecord {
  id: string;
  owner_id: string;
  name: string;
  coupon_type: string;
  target_legs: number;
  status: string;
  stake: number;
  source_class: string;
  combined_odds: number | null;
  total_odds: number | null;
  potential_return: number | null;
  settled_at: string | null;
}

interface CouponLegRecord {
  id: string;
  coupon_id: string;
  prediction_id: string;
  match_id: string;
  status: string;
  result_status: string | null;
  prediction_type: string;
  pick: string;
  odds: number;
}

interface LedgerRecord {
  id: string;
  owner_id: string;
  transaction_type: string;
  amount: number;
  balance_after: number | null;
  coupon_id: string | null;
  occurred_at: string;
  note: string;
  type: string;
}

interface ScenarioState {
  prediction: PredictionRecord;
  coupon: CouponRecord;
  leg: CouponLegRecord;
  matchResult: { verified: boolean; home_score: number; away_score: number; source: string } | null;
  matchStatus: string;
  transactions: LedgerRecord[];
  batchCalls: number;
  failCouponLegBatch: boolean;
  couponLegExists: boolean;
}

class MemoryStatement implements D1Statement {
  private values: (string | number | null)[] = [];

  constructor(readonly sql: string, private readonly state: ScenarioState, private readonly store: "main" | "predictions") {}

  bind(...values: (string | number | null)[]): D1Statement {
    this.values = values;
    return this;
  }

  get bindings(): (string | number | null)[] {
    return this.values;
  }

  async first<T>(): Promise<T | null> {
    if (this.store === "main" && this.sql.includes("FROM coupons WHERE id = ? AND owner_id = ?")) {
      return { ...this.state.coupon } as T;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    if (this.store === "predictions" && this.sql.includes("FROM predictions WHERE owner_id = ? AND match_id = ?")) {
      return { results: [{ ...this.state.prediction } as T], success: true };
    }
    if (this.store === "main" && this.sql.includes("FROM coupon_legs WHERE owner_id = ? AND (match_id = ?")) {
      if (!this.state.couponLegExists) return { results: [], success: true };
      return { results: [{
        id: this.state.leg.id,
        coupon_id: this.state.leg.coupon_id,
        prediction_id: this.state.leg.prediction_id,
        status: this.state.leg.status,
        prediction_type: this.state.leg.prediction_type,
        pick: this.state.leg.pick,
      } as T], success: true };
    }
    if (this.store === "main" && this.sql.includes("FROM coupon_legs WHERE owner_id = ? AND coupon_id = ?")) {
      return { results: [{
        id: this.state.leg.id,
        status: this.state.leg.status,
        odds: this.state.leg.odds,
      } as T], success: true };
    }
    return { results: [], success: true };
  }

  async run(): Promise<D1Result> {
    if (this.store === "main" && this.sql.startsWith("INSERT INTO match_results")) {
      this.state.matchResult = {
        verified: true,
        home_score: Number(this.values[3]),
        away_score: Number(this.values[4]),
        source: String(this.values[6]),
      };
    } else if (this.store === "main" && this.sql.startsWith("UPDATE matches SET status = ?")) {
      this.state.matchStatus = String(this.values[0]);
    }
    return { success: true, meta: { changes: 1 } };
  }
}

function createScenario(): { mainDb: D1DatabaseBinding; predictionDb: D1DatabaseBinding; state: ScenarioState } {
  const state: ScenarioState = {
    prediction: {
      id: "prediction-1",
      owner_id: "owner-1",
      match_id: "match-1",
      market: "1X2",
      selection: "1",
      prediction_type: "1X2",
      pick: "1",
      odds: 2,
      stake: 5,
      settlement_status: "pending",
      verdict: null,
      decision_status: "approved",
      data_coverage: null,
      settled_at: null,
      profit_loss: null,
    },
    coupon: {
      id: "coupon-1",
      owner_id: "owner-1",
      name: "MAIN integration",
      coupon_type: "MAIN",
      target_legs: 1,
      status: "pending",
      stake: 5,
      source_class: "MODEL",
      combined_odds: null,
      total_odds: null,
      potential_return: null,
      settled_at: null,
    },
    leg: {
      id: "leg-1",
      coupon_id: "coupon-1",
      prediction_id: "prediction-1",
      match_id: "match-1",
      status: "pending",
      result_status: null,
      prediction_type: "1X2",
      pick: "1",
      odds: 2,
    },
    matchResult: null,
    matchStatus: "scheduled",
    transactions: [{
      id: "deposit-1",
      owner_id: "owner-1",
      transaction_type: "deposit",
      amount: 100,
      balance_after: 100,
      coupon_id: null,
      occurred_at: "2026-12-22T00:00:00.000Z",
      note: "Initial test balance",
      type: "deposit",
    }],
    batchCalls: 0,
    failCouponLegBatch: false,
    couponLegExists: true,
  };

  const mainDb: D1DatabaseBinding = {
    prepare(sql: string): D1Statement {
      return new MemoryStatement(sql, state, "main");
    },
    async batch(statements: D1Statement[]): Promise<D1Result[]> {
      state.batchCalls += 1;
      const isCouponLegBatch = statements.every((raw) =>
        (raw as MemoryStatement).sql.startsWith("UPDATE coupon_legs SET status = ?")
      );
      if (isCouponLegBatch && state.failCouponLegBatch) {
        return statements.map(() => ({ success: false, meta: { changes: 0 } }));
      }

      const results: D1Result[] = [];
      for (const raw of statements) {
        const statement = raw as MemoryStatement;
        const values = statement.bindings;
        const sql = statement.sql;

        if (sql.startsWith("UPDATE coupon_legs SET status = ?")) {
          state.leg.status = String(values[0]);
          state.leg.result_status = String(values[1]);
        } else if (sql.startsWith("UPDATE coupons SET status = ?")) {
          state.coupon.status = String(values[0]);
          state.coupon.combined_odds = values[1] == null ? state.coupon.combined_odds : Number(values[1]);
          state.coupon.total_odds = values[2] == null ? state.coupon.total_odds : Number(values[2]);
          state.coupon.potential_return = values[3] == null ? state.coupon.potential_return : Number(values[3]);
          state.coupon.settled_at = String(values[4]);
        } else if (sql.startsWith("INSERT OR IGNORE INTO bankroll_transactions")) {
          const [id, occurredAt, note, couponId, ownerId] = values;
          const exists = state.transactions.some((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "stake"
          );
          if (!exists) state.transactions.push({
            id: String(id),
            owner_id: String(ownerId),
            transaction_type: "stake",
            amount: state.coupon.stake,
            balance_after: null,
            coupon_id: String(couponId),
            occurred_at: String(occurredAt),
            note: String(note),
            type: "stake",
          });
        } else if (sql.startsWith("INSERT INTO bankroll_transactions")) {
          const [id, amount, occurredAt, note, couponId, ownerId] = values;
          const hasStake = state.transactions.some((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "stake"
          );
          if (!hasStake) throw new Error("Return cannot be booked before its stake.");
          const index = state.transactions.findIndex((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "return"
          );
          const row: LedgerRecord = {
            id: index >= 0 ? state.transactions[index]!.id : String(id),
            owner_id: String(ownerId),
            transaction_type: "return",
            amount: Number(amount),
            balance_after: null,
            coupon_id: String(couponId),
            occurred_at: String(occurredAt),
            note: String(note),
            type: "payout",
          };
          if (index >= 0) state.transactions[index] = row;
          else state.transactions.push(row);
        } else if (sql.startsWith("DELETE FROM bankroll_transactions")) {
          const [ownerId, couponId] = values;
          state.transactions = state.transactions.filter((tx) =>
            !(tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "return")
          );
        } else if (sql.startsWith("WITH ledger AS")) {
          let balance = 0;
          const ordered = [...state.transactions].sort((a, b) =>
            a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)
          );
          for (const tx of ordered) {
            if (tx.transaction_type === "deposit" || tx.transaction_type === "return") balance += Math.abs(tx.amount);
            else if (tx.transaction_type === "adjustment") balance += tx.amount;
            else balance -= Math.abs(tx.amount);
            tx.balance_after = Math.round(balance * 100) / 100;
          }
        } else {
          throw new Error("Unexpected main D1 batch statement: " + sql.slice(0, 100));
        }
        results.push({ success: true, meta: { changes: 1 } });
      }
      return results;
    },
  };

  const predictionDb: D1DatabaseBinding = {
    prepare(sql: string): D1Statement {
      return new MemoryStatement(sql, state, "predictions");
    },
    async batch(statements: D1Statement[]): Promise<D1Result[]> {
      const results: D1Result[] = [];
      for (const raw of statements) {
        const statement = raw as MemoryStatement;
        if (!statement.sql.startsWith("UPDATE predictions SET settlement_status = ?")) {
          throw new Error("Unexpected predictions D1 statement: " + statement.sql.slice(0, 100));
        }
        state.prediction.settlement_status = String(statement.bindings[0]);
        state.prediction.settled_at = String(statement.bindings[2]);
        state.prediction.profit_loss = Number(statement.bindings[3]);
        results.push({ success: true, meta: { changes: 1 } });
      }
      return results;
    },
  };

  return { mainDb, predictionDb, state };
}

function lastBalance(state: ScenarioState): number | null {
  const ordered = [...state.transactions].sort((a, b) =>
    a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)
  );
  return ordered.at(-1)?.balance_after ?? null;
}

const match: D1DueMatch = {
  id: "match-1",
  owner_id: "owner-1",
  external_id: "fixture-1",
  source: "API-Football",
  home_team: "Home FC",
  away_team: "Away FC",
  kickoff_at: "2026-12-21T18:00:00.000Z",
  status: "scheduled",
  country: "England",
  competition: "Premier League",
  league: "Premier League",
  gender: "men",
};

const confirmedFixture: PublicScoreFixture = {
  source: "Highlightly",
  external_match_id: "highlightly-1",
  fixture_id: "highlightly-1",
  status_short: "FT",
  kickoff_at: match.kickoff_at,
  home_team: match.home_team,
  away_team: match.away_team,
  home_score: 2,
  away_score: 1,
};

describe("verified result → prediction → coupon leg → bankroll settlement integration", () => {
  const now = "2026-12-22T04:30:00.000Z";

  it("settles a linked MAIN coupon end-to-end with exactly one stake and one return", async () => {
    const { mainDb, predictionDb, state } = createScenario();

    const processed = await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    );

    expect(state.matchResult).toEqual({
      verified: true,
      home_score: 2,
      away_score: 1,
      source: "FootyNomad+Highlightly",
    });
    expect(state.prediction).toMatchObject({
      settlement_status: "won",
      settled_at: now,
      profit_loss: 5,
    });
    expect(state.leg).toMatchObject({ status: "won", result_status: "won" });
    expect(state.coupon).toMatchObject({
      status: "won",
      combined_odds: 2,
      total_odds: 2,
      potential_return: 10,
      settled_at: now,
    });
    expect(processed).toMatchObject({
      status: "finished",
      predictions: 1,
      coupons: 1,
      predictionsFound: 1,
      pendingPredictionsBefore: 1,
      couponLegsFound: 1,
      pendingCouponLegsBefore: 1,
      couponLegSnapshotSettlements: 0,
      couponsExamined: 1,
    });
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(10);
    expect(lastBalance(state)).toBe(105);
    expect(state.matchStatus).toBe("finished");
  });

  it.each([
    ["DOUBLE_CHANCE / 1X", "DOUBLE_CHANCE", "1X", 2, 1, "won", 10],
    ["GOALS / BTTS_YES", "GOALS", "BTTS_YES", 2, 1, "won", 10],
    ["GOALS / BTTS_YES losing result", "GOALS", "BTTS_YES", 2, 0, "lost", null],
  ] as const)(
    "settles the full result-to-ledger path for active market %s",
    async (_label, market, selection, homeScore, awayScore, expected, payout) => {
      const { mainDb, predictionDb, state } = createScenario();
      state.prediction.market = market;
      state.prediction.selection = selection;
      state.prediction.prediction_type = market;
      state.prediction.pick = selection;
      state.leg.prediction_type = market;
      state.leg.pick = selection;

      const processed = await processMatchResult(
        mainDb,
        [{ name: "DB", db: predictionDb }],
        match,
        { ...confirmedFixture, home_score: homeScore, away_score: awayScore },
        now,
        "FootyNomad+Highlightly",
      );

      expect(processed).toMatchObject({
        status: "finished",
        predictions: 1,
        coupons: 1,
        predictionsFound: 1,
        couponLegsFound: 1,
        pendingCouponLegsBefore: 1,
        couponsExamined: 1,
      });
      expect(state.matchResult).toMatchObject({
        verified: true,
        home_score: homeScore,
        away_score: awayScore,
      });
      expect(state.prediction.settlement_status).toBe(expected);
      expect(state.leg).toMatchObject({ status: expected, result_status: expected });
      expect(state.coupon.status).toBe(expected);
      expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
      expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(expected === "won" ? 1 : 0);
      if (payout == null) {
        expect(lastBalance(state)).toBe(95);
      } else {
        expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(payout);
        expect(lastBalance(state)).toBe(100 + payout - 5);
      }
    },
  );

  it("settles a GLOBAL coupon only through the GLOBAL result scope after dual-source confirmation", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    state.prediction.data_coverage = JSON.stringify({ global_analysis_only: true, fixture_scope: "global" });
    state.coupon.name = "MONEYBALL AUTO GLOBAL MAIN #1";
    const processed = await processMatchResult(
      mainDb, [{ name: "DB", db: predictionDb }], match, confirmedFixture, now,
      "FootyNomad+Highlightly", "global",
    );
    expect(state.matchResult).toEqual({ verified: true, home_score: 2, away_score: 1, source: "FootyNomad+Highlightly" });
    expect(processed).toMatchObject({
      status: "finished", predictions: 1, coupons: 1, predictionsFound: 1,
      pendingPredictionsBefore: 1, couponLegsFound: 1, pendingCouponLegsBefore: 1, couponsExamined: 1,
    });
    expect(state.prediction).toMatchObject({ settlement_status: "won", settled_at: now, profit_loss: 5 });
    expect(state.leg).toMatchObject({ status: "won", result_status: "won" });
    expect(state.coupon).toMatchObject({
      name: "MONEYBALL AUTO GLOBAL MAIN #1", status: "won", potential_return: 10, settled_at: now,
    });
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(10);
    expect(lastBalance(state)).toBe(105);
  });

  it("confirms two independent GLOBAL result feeds before exactly-once wallet settlement and replay", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    const globalMatch: D1DueMatch = {
      ...match,
      country: "United States",
      competition: "Major League Soccer",
      league: "Major League Soccer",
    };
    state.prediction.data_coverage = JSON.stringify({ global_analysis_only: true, fixture_scope: "global" });
    state.coupon.name = "MONEYBALL AUTO GLOBAL MAIN #G6";
    const footyNomad: PublicScoreFixture = {
      ...confirmedFixture,
      source: "FootyNomad",
      external_match_id: "footynomad-global-1",
      fixture_id: "footynomad-global-1",
      home_score: 2,
      away_score: 1,
    };
    const espn: PublicScoreFixture = {
      ...confirmedFixture,
      source: "ESPN",
      external_match_id: "espn-global-1",
      fixture_id: "espn-global-1",
      home_score: 2,
      away_score: 1,
    };

    const confirmation = confirmD1IndependentAlternatePair(globalMatch, [
      { fixtures: [footyNomad] },
      { fixtures: [espn] },
    ]);
    expect(confirmation).toMatchObject({
      confirmedBy: "FootyNomad+ESPN",
      failure: null,
      result: { home: 2, away: 1, status: "finished" },
    });
    expect(confirmation.result).not.toBeNull();

    const verifiedFixture: PublicScoreFixture = {
      ...footyNomad,
      source: confirmation.confirmedBy!,
      home_score: confirmation.result!.home,
      away_score: confirmation.result!.away,
    };
    const processed = await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      globalMatch,
      verifiedFixture,
      now,
      confirmation.confirmedBy!,
      "global",
    );
    expect(state.matchResult).toEqual({
      verified: true,
      home_score: 2,
      away_score: 1,
      source: "FootyNomad+ESPN",
    });
    expect(processed).toMatchObject({
      status: "finished",
      predictions: 1,
      coupons: 1,
      predictionsFound: 1,
      pendingPredictionsBefore: 1,
      couponLegsFound: 1,
      pendingCouponLegsBefore: 1,
      couponsExamined: 1,
    });
    expect(state.prediction).toMatchObject({ settlement_status: "won", profit_loss: 5 });
    expect(state.leg).toMatchObject({ status: "won", result_status: "won" });
    expect(state.coupon).toMatchObject({
      name: "MONEYBALL AUTO GLOBAL MAIN #G6",
      status: "won",
      potential_return: 10,
    });
    expect(state.transactions.filter(tx => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter(tx => tx.transaction_type === "return")).toHaveLength(1);
    expect(lastBalance(state)).toBe(105);

    // Replaying the same independently confirmed terminal result must not
    // duplicate the original stake or the single gross return.
    await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      globalMatch,
      verifiedFixture,
      now,
      confirmation.confirmedBy!,
      "global",
    );
    expect(state.transactions.filter(tx => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter(tx => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find(tx => tx.transaction_type === "return")?.amount).toBe(10);
    expect(lastBalance(state)).toBe(105);
  });

  it("refuses GLOBAL settlement when two independent result sources disagree", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    state.prediction.data_coverage = JSON.stringify({ global_analysis_only: true, fixture_scope: "global" });
    state.coupon.name = "MONEYBALL AUTO GLOBAL MAIN #G6-MISMATCH";
    const footyNomad: PublicScoreFixture = {
      ...confirmedFixture,
      source: "FootyNomad",
      external_match_id: "footynomad-mismatch-1",
      fixture_id: "footynomad-mismatch-1",
      home_score: 2,
      away_score: 1,
    };
    const espn: PublicScoreFixture = {
      ...confirmedFixture,
      source: "ESPN",
      external_match_id: "espn-mismatch-1",
      fixture_id: "espn-mismatch-1",
      home_score: 1,
      away_score: 1,
    };
    const confirmation = confirmD1IndependentAlternatePair(match, [
      { fixtures: [footyNomad] },
      { fixtures: [espn] },
    ]);
    expect(confirmation).toMatchObject({
      result: null,
      confirmedBy: null,
      failure: "INDEPENDENT_ALTERNATE_SCORE_OR_STATUS_MISMATCH",
    });
    expect(state.prediction.settlement_status).toBe("pending");
    expect(state.coupon.status).toBe("pending");
    expect(state.transactions.filter(tx => tx.transaction_type === "stake")).toHaveLength(0);
    expect(state.transactions.filter(tx => tx.transaction_type === "return")).toHaveLength(0);
    expect(lastBalance(state)).toBe(100);
  });

  it("never settles a Global Beta analysis-only prediction, even when its fixture is otherwise a European match", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    state.prediction.data_coverage = JSON.stringify({ global_analysis_only: true });
    state.couponLegExists = false;

    const processed = await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    );

    expect(processed).toMatchObject({
      status: "finished",
      predictions: 0,
      coupons: 0,
      predictionsFound: 1,
      pendingPredictionsBefore: 0,
      couponLegsFound: 0,
      pendingCouponLegsBefore: 0,
      couponsExamined: 0,
    });
    expect(state.prediction.settlement_status).toBe("pending");
    expect(state.prediction.settled_at).toBeNull();
    expect(state.prediction.profit_loss).toBeNull();
    expect(state.coupon.status).toBe("pending");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(0);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
  });

  it("uses the immutable coupon-leg selection when its linked prediction was later edited", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    // The later prediction edit says away win, which loses on a 2-1 home result.
    state.prediction.market = "1X2";
    state.prediction.selection = "2";
    state.prediction.prediction_type = "1X2";
    state.prediction.pick = "2";
    // The accepted coupon snapshot remains home-or-draw and must win.
    state.leg.prediction_type = "DOUBLE_CHANCE";
    state.leg.pick = "1X";

    await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    );

    expect(state.prediction.settlement_status).toBe("lost");
    expect(state.leg).toMatchObject({ status: "won", result_status: "won" });
    expect(state.coupon.status).toBe("won");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(lastBalance(state)).toBe(105);
  });

  it("does not mark a match terminal when the coupon-leg batch fails", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    state.failCouponLegBatch = true;

    await expect(processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    )).rejects.toThrow("coupon-leg settlement");

    expect(state.matchResult?.verified).toBe(true);
    expect(state.prediction.settlement_status).toBe("won");
    expect(state.leg.status).toBe("pending");
    expect(state.coupon.status).toBe("pending");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(0);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
    expect(state.matchStatus).toBe("scheduled");
  });

  it("replays the same verified result after a coupon-leg batch failure without duplicate ledger rows", async () => {
    const { mainDb, predictionDb, state } = createScenario();
    state.failCouponLegBatch = true;

    await expect(processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    )).rejects.toThrow("coupon-leg settlement");

    state.failCouponLegBatch = false;
    const replayed = await processMatchResult(
      mainDb,
      [{ name: "DB", db: predictionDb }],
      match,
      confirmedFixture,
      now,
      "FootyNomad+Highlightly",
    );

    expect(replayed).toMatchObject({
      status: "finished",
      predictions: 0,
      coupons: 1,
      predictionsFound: 1,
      pendingPredictionsBefore: 0,
      couponLegsFound: 1,
      pendingCouponLegsBefore: 1,
      couponsExamined: 1,
    });
    expect(state.prediction.settlement_status).toBe("won");
    expect(state.leg).toMatchObject({ status: "won", result_status: "won" });
    expect(state.coupon.status).toBe("won");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(10);
    expect(lastBalance(state)).toBe(105);
    expect(state.matchStatus).toBe("finished");
  });
});
