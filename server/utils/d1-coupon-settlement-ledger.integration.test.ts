import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";
import { reconcileD1Coupon } from "./d1-automatic-results-sync";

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

interface LegRecord {
  id: string;
  status: string;
  odds: number;
}

interface TransactionRecord {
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

interface FinanceState {
  coupon: CouponRecord;
  legs: LegRecord[];
  transactions: TransactionRecord[];
  batchCalls: number;
}

class CouponFinanceStatement implements D1Statement {
  private values: (string | number | null)[] = [];

  constructor(
    readonly sql: string,
    private readonly state: FinanceState,
  ) {}

  bind(...values: (string | number | null)[]): D1Statement {
    this.values = values;
    return this;
  }

  async first<T>(): Promise<T | null> {
    if (this.sql.includes("FROM coupons WHERE id = ? AND owner_id = ?")) {
      const [couponId, ownerId] = this.values;
      if (couponId !== this.state.coupon.id || ownerId !== this.state.coupon.owner_id) return null;
      return { ...this.state.coupon } as T;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    if (this.sql.includes("FROM coupon_legs WHERE owner_id = ? AND coupon_id = ?")) {
      const [ownerId, couponId] = this.values;
      if (ownerId !== this.state.coupon.owner_id || couponId !== this.state.coupon.id) {
        return { results: [], success: true };
      }
      return { results: this.state.legs.map((leg) => ({ ...leg })) as T[], success: true };
    }
    return { results: [], success: true };
  }

  async run(): Promise<D1Result> {
    return { success: true, meta: { changes: 1 } };
  }

  get bindings(): (string | number | null)[] {
    return this.values;
  }
}

function createFinanceDatabase(legStatuses: string[]): {
  db: D1DatabaseBinding;
  state: FinanceState;
} {
  const state: FinanceState = {
    coupon: {
      id: "coupon-1",
      owner_id: "owner-1",
      name: "Settlement integration test",
      coupon_type: "JACKPOT",
      target_legs: 3,
      status: "pending",
      stake: 5,
      source_class: "MODEL",
      combined_odds: null,
      total_odds: null,
      potential_return: null,
      settled_at: null,
    },
    legs: legStatuses.map((status, index) => ({
      id: "leg-" + (index + 1),
      status,
      odds: 1.4,
    })),
    transactions: [{
      id: "deposit-1",
      owner_id: "owner-1",
      transaction_type: "deposit",
      amount: 100,
      balance_after: 100,
      coupon_id: null,
      occurred_at: "2026-12-20T08:00:00.000Z",
      note: "Initial test balance",
      type: "deposit",
    }],
    batchCalls: 0,
  };

  const db: D1DatabaseBinding = {
    prepare(sql: string): D1Statement {
      return new CouponFinanceStatement(sql, state);
    },
    async batch(statements: D1Statement[]): Promise<D1Result[]> {
      state.batchCalls += 1;
      const results: D1Result[] = [];

      for (const raw of statements) {
        const statement = raw as CouponFinanceStatement;
        const values = statement.bindings;
        const sql = statement.sql;

        if (sql.startsWith("UPDATE coupons SET status = ?")) {
          state.coupon.status = String(values[0]);
          state.coupon.combined_odds = values[1] == null ? state.coupon.combined_odds : Number(values[1]);
          state.coupon.total_odds = values[2] == null ? state.coupon.total_odds : Number(values[2]);
          state.coupon.potential_return = values[3] == null ? state.coupon.potential_return : Number(values[3]);
          state.coupon.settled_at = String(values[4]);
        } else if (sql.startsWith("INSERT OR IGNORE INTO bankroll_transactions")) {
          const [, occurredAt, note, couponId, ownerId] = values;
          const alreadyHasStake = state.transactions.some((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "stake"
          );
          if (!alreadyHasStake) {
            state.transactions.push({
              id: String(values[0]),
              owner_id: String(ownerId),
              transaction_type: "stake",
              amount: state.coupon.stake,
              balance_after: null,
              coupon_id: String(couponId),
              occurred_at: String(occurredAt),
              note: String(note),
              type: "stake",
            });
          }
        } else if (sql.startsWith("INSERT INTO bankroll_transactions")) {
          const [id, amount, occurredAt, note, couponId, ownerId] = values;
          if (!state.transactions.some((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "stake"
          )) {
            throw new Error("Return cannot be inserted before its stake");
          }
          const existingIndex = state.transactions.findIndex((tx) =>
            tx.owner_id === ownerId && tx.coupon_id === couponId && tx.transaction_type === "return"
          );
          const replacement: TransactionRecord = {
            id: existingIndex >= 0 ? state.transactions[existingIndex]!.id : String(id),
            owner_id: String(ownerId),
            transaction_type: "return",
            amount: Number(amount),
            balance_after: null,
            coupon_id: String(couponId),
            occurred_at: String(occurredAt),
            note: String(note),
            type: "payout",
          };
          if (existingIndex >= 0) state.transactions[existingIndex] = replacement;
          else state.transactions.push(replacement);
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
            const type = tx.transaction_type.toLowerCase();
            if (type === "deposit" || type === "return") balance += Math.abs(tx.amount);
            else if (type === "adjustment") balance += tx.amount;
            else balance -= Math.abs(tx.amount);
            tx.balance_after = Math.round(balance * 100) / 100;
          }
        } else {
          throw new Error("Unexpected settlement statement in test: " + sql.slice(0, 80));
        }

        results.push({ success: true, meta: { changes: 1 } });
      }
      return results;
    },
  };

  return { db, state };
}

function getLastLedgerBalance(state: FinanceState): number | null {
  const ordered = [...state.transactions].sort((a, b) =>
    a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)
  );
  return ordered.at(-1)?.balance_after ?? null;
}

describe("official coupon settlement and bankroll ledger integration", () => {
  const now = "2026-12-21T21:00:00.000Z";

  it("does not settle or write finance rows when the caller does not own the coupon", async () => {
    const { db, state } = createFinanceDatabase(["won", "won", "won"]);
    const transactionsBefore = JSON.stringify(state.transactions);

    await expect(reconcileD1Coupon(db, "owner-2", "coupon-1", now)).resolves.toBe("skipped");

    expect(state.coupon.status).toBe("pending");
    expect(state.batchCalls).toBe(0);
    expect(JSON.stringify(state.transactions)).toBe(transactionsBefore);
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(0);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
  });

  it("writes exactly one stake and one winning return, recalculates balance, and is idempotent on retry", async () => {
    const { db, state } = createFinanceDatabase(["won", "won", "won"]);

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("won");

    expect(state.coupon).toMatchObject({
      status: "won",
      stake: 5,
      combined_odds: 2.74,
      total_odds: 2.74,
      potential_return: 13.7,
      settled_at: now,
    });
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(13.7);
    expect(getLastLedgerBalance(state)).toBe(108.7);

    const transactionsAfterFirstSettlement = JSON.stringify(state.transactions);
    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("skipped");
    expect(JSON.stringify(state.transactions)).toBe(transactionsAfterFirstSettlement);
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.batchCalls).toBe(1);
  });

  it("keeps a three-leg MEGA pending until every leg is terminal, then settles once", async () => {
    const { db, state } = createFinanceDatabase(["won", "pending", "won"]);
    state.coupon.coupon_type = "MEGA";

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("pending");
    expect(state.coupon.status).toBe("pending");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(0);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
    expect(state.batchCalls).toBe(0);

    state.legs[1]!.status = "won";
    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("won");
    expect(state.coupon).toMatchObject({
      status: "won",
      combined_odds: 2.74,
      total_odds: 2.74,
      potential_return: 13.7,
    });
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(13.7);
    expect(getLastLedgerBalance(state)).toBe(108.7);

    const afterSettlement = JSON.stringify(state.transactions);
    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("skipped");
    expect(JSON.stringify(state.transactions)).toBe(afterSettlement);
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.batchCalls).toBe(1);
  });

  it("settles a losing multi-leg coupon immediately even while other legs are pending", async () => {
    const { db, state } = createFinanceDatabase(["lost", "pending", "pending"]);
    state.coupon.coupon_type = "MEGA";

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("lost");
    expect(state.coupon.status).toBe("lost");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
    expect(getLastLedgerBalance(state)).toBe(95);
  });

  it("removes void legs from combined odds while keeping the remaining winning legs", async () => {
    const { db, state } = createFinanceDatabase(["void", "won", "won"]);
    state.coupon.coupon_type = "MEGA";

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("won");
    expect(state.coupon).toMatchObject({
      status: "won",
      combined_odds: 1.96,
      total_odds: 1.96,
      potential_return: 9.8,
    });
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(9.8);
    expect(getLastLedgerBalance(state)).toBe(104.8);
  });

  it("records the stake for a lost coupon but never creates a return transaction", async () => {
    const { db, state } = createFinanceDatabase(["lost", "won", "won"]);

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("lost");

    expect(state.coupon.status).toBe("lost");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(0);
    expect(state.transactions.find((tx) => tx.transaction_type === "stake")?.balance_after).toBe(95);
  });

  it("returns exactly the stake for a fully void coupon", async () => {
    const { db, state } = createFinanceDatabase(["void", "void", "void"]);

    await expect(reconcileD1Coupon(db, "owner-1", "coupon-1", now)).resolves.toBe("void");

    expect(state.coupon.status).toBe("void");
    expect(state.transactions.filter((tx) => tx.transaction_type === "stake")).toHaveLength(1);
    expect(state.transactions.filter((tx) => tx.transaction_type === "return")).toHaveLength(1);
    expect(state.transactions.find((tx) => tx.transaction_type === "return")?.amount).toBe(5);
    expect(getLastLedgerBalance(state)).toBe(100);
  });
});
