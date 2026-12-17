import { describe, expect, it } from "vitest";
import {
  isD1BackupTable,
  mergeD1BackupRows,
  normalizeD1BackupRow,
  predictionRestorePlacement,
} from "./d1-backup";

describe("D1 backup helpers", () => {
  it("accepts only canonical user-data tables", () => {
    expect(isD1BackupTable("matches")).toBe(true);
    expect(isD1BackupTable("provider_odds" as never)).toBe(false);
    expect(isD1BackupTable("app_users" as never)).toBe(false);
  });

  it("merges prediction stores by stable ID order without duplicates", () => {
    const page = mergeD1BackupRows([
      [{ id: "c", market: "1X2" }, { id: "a" }, { id: "b" }],
      [{ id: "b", market: "1X2" }, { id: "d" }],
      [{ id: "a", market: "1X2" }],
    ], 2);
    expect(page.rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(page.has_more).toBe(true);
    expect(page.next_cursor).toBe("b");
  });

  it("keeps all source columns on the allowlist and always replaces the owner ID", () => {
    expect(normalizeD1BackupRow("matches", {
      id: "match-1", owner_id: "owner-1", home_team: "A", away_team: "B", league: "Premier League", injected: true,
    }, "owner-1", ["id", "owner_id", "home_team", "away_team", "league"])).toEqual({
      id: "match-1", owner_id: "owner-1", home_team: "A", away_team: "B", league: "Premier League",
    });
    expect(() => normalizeD1BackupRow("matches", {
      id: "match-2", owner_id: "attacker",
    }, "owner-1", ["id", "owner_id"])).toThrow(/innego konta/);
  });

  it("skips system/global tracker categories on restore", () => {
    expect(normalizeD1BackupRow("moneyball_tracker_categories", {
      id: "system", owner_id: null, is_system: 1, category_key: "CORE",
    }, "owner-1", ["id", "owner_id", "is_system", "category_key"])).toBeNull();
    expect(normalizeD1BackupRow("moneyball_tracker_categories", {
      id: "custom", owner_id: "owner-1", is_system: 0, category_key: "CUSTOM", display_name: "Custom",
    }, "owner-1", ["id", "owner_id", "is_system", "category_key", "display_name"])?.owner_id).toBe("owner-1");
    expect(() => normalizeD1BackupRow("moneyball_tracker_categories", {
      id: "foreign", owner_id: "old-owner", is_system: 0, category_key: "CUSTOM",
    }, "owner-1", ["id", "owner_id", "is_system", "category_key"])).toThrow(/innego konta/);
  });

  it("places coupon/odds-linked predictions in main and archives the rest by UUID", () => {
    const rows = [
      { id: "023e4567-e89b-42d3-a456-426614174000" },
      { id: "123e4567-e89b-42d3-a456-426614174001" },
      { id: "223e4567-e89b-42d3-a456-426614174002" },
    ];
    const placed = predictionRestorePlacement(rows, new Set([rows[1]!.id]));
    expect(placed.main.map((row) => row.id)).toEqual([rows[1]!.id]);
    expect(placed.predictions_a.map((row) => row.id)).toEqual([rows[0]!.id, rows[2]!.id]);
    expect(placed.predictions_b).toHaveLength(0);
  });

  it("rejects rows without a stable ID before any write", () => {
    expect(() => normalizeD1BackupRow("matches", { home_team: "A" }, "owner-1", ["id", "owner_id"])).toThrow(/id/);
  });
});
