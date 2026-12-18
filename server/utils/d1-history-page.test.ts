import { describe, expect, it } from "vitest";
import { attachCouponMembership, buildD1HistoryPage } from "./d1-history-page";

const row = (id: string, created_at: string) => ({ id, created_at });

describe("D1 history pagination merge", () => {
  it("merges all three stores newest-first and uses a stable ID tie-breaker", () => {
    const page = buildD1HistoryPage([
      [row("a", "2026-12-17T10:00:00.000Z"), row("c", "2026-12-17T09:00:00.000Z")],
      [row("b", "2026-12-17T10:00:00.000Z")],
      [row("d", "2026-12-17T08:00:00.000Z")],
    ], 3);
    expect(page.predictions.map((item) => item["id"])).toEqual(["b", "a", "c"]);
    expect(page.next_cursor).toEqual({ created_at: "2026-12-17T09:00:00.000Z", id: "c" });
  });

  it("de-duplicates mirrored IDs without losing the newest record", () => {
    const page = buildD1HistoryPage([
      [row("same", "2026-12-17T08:00:00.000Z"), row("older", "2026-12-17T07:00:00.000Z")],
      [row("same", "2026-12-17T08:00:00.000Z"), row("newer", "2026-12-17T09:00:00.000Z")],
      [row("third", "2026-12-17T06:00:00.000Z")],
    ], 3);
    expect(page.predictions.map((item) => item["id"])).toEqual(["newer", "same", "older"]);
    expect(page.next_cursor).toEqual({ created_at: "2026-12-17T07:00:00.000Z", id: "older" });
  });

  it("returns no cursor when the merged result fits in one page", () => {
    const page = buildD1HistoryPage([[row("a", "2026-12-17T10:00:00.000Z")], [], []], 100);
    expect(page.next_cursor).toBeNull();
  });

  it("does not include rows without a stable ID", () => {
    const page = buildD1HistoryPage([[{ created_at: "2026-12-17T10:00:00.000Z" }, row("a", "2026-12-17T09:00:00.000Z")]], 10);
    expect(page.predictions.map((item) => item["id"])).toEqual(["a"]);
  });
});


describe("D1 history coupon membership", () => {
  it("keeps algorithm-approved predictions separate from picks ever included in a coupon", () => {
    const annotated = attachCouponMembership(
      [
        { id: "in-coupon", verdict: "WYBRANY" },
        { id: "outside-coupon", verdict: "WYBRANY" },
        { id: "rejected", verdict: "ODRZUCONY" },
      ],
      new Set(["in-coupon"]),
    );
    expect(annotated.map((row) => row["included_in_coupon"])).toEqual([true, false, false]);
    expect(annotated[1]?.["verdict"]).toBe("WYBRANY");
  });
});
