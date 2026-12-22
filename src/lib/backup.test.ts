import { beforeEach, describe, expect, it, vi } from "vitest";

const d1BackupMocks = vi.hoisted(() => ({
  fetchD1TableRows: vi.fn(),
  importD1TableRows: vi.fn(),
  fetchD1TrackerSourceAuditPage: vi.fn(),
  restoreD1TrackerSourceAudit: vi.fn(),
}));
vi.mock("./d1-api", () => d1BackupMocks);
import { BACKUP_FORMAT, backupReferencedPredictionIds, buildBackup, parseCsv, restoreBackup, toCsv, validateBackup } from "./backup";

function backup(tables: Record<string, unknown>) {
  return { format: BACKUP_FORMAT, version: 1, exported_at: "2026-11-17T12:00:00.000Z", tables };
}

describe("backup restore preflight", () => {
  it("accepts valid table rows and returns a table-count preview", () => {
    const result = validateBackup(backup({
      matches: [{ id: "match-1", home_team: "A", away_team: "B" }],
      coupons: [{ id: "coupon-1" }, { id: "coupon-2" }],
      moneyball_jackpot_entries: [],
    }));
    expect(result.counts).toEqual({
      matches: 1,
      coupons: 2,
      moneyball_jackpot_entries: 0,
    });
  });

  it("rejects unsupported format versions before restore", () => {
    expect(() => validateBackup({ ...backup({}), version: 2 })).toThrow(/obsługiwana kopia/);
    expect(() => validateBackup({ ...backup({}), format: "other" })).toThrow(/obsługiwana kopia/);
  });

  it("rejects unknown tables and non-array table payloads", () => {
    expect(() => validateBackup(backup({ admin_users: [] }))).toThrow(/nieobsługiwaną tabelę/);
    expect(() => validateBackup(backup({ matches: { id: "x" } }))).toThrow(/listą rekordów/);
  });

  it("rejects rows without ids and duplicate ids within a table", () => {
    expect(() => validateBackup(backup({ matches: [{ home_team: "A" }] }))).toThrow(/wymagane jest id/);
    expect(() => validateBackup(backup({ matches: [{ id: "same" }, { id: "same" }] }))).toThrow(/Powtórzone id/);
  });

  it("validates audit trail rows and rejects duplicate audit IDs", () => {
    const result = validateBackup({
      ...backup({}),
      tracker_source_audit: [{
        id: "123e4567-e89b-42d3-a456-426614174000",
        entity_id: "123e4567-e89b-42d3-a456-426614174001",
        changed_by: "123e4567-e89b-42d3-a456-426614174002",
        entity_type: "prediction",
        new_source_class: "MODEL",
        changed_at: "2026-11-17T13:00:00Z",
      }],
    });
    expect(result.backup.tracker_source_audit).toHaveLength(1);
    expect(() => validateBackup({
      ...backup({}),
      tracker_source_audit: [{ id: "same" }, { id: "same" }],
    })).toThrow(/Nieprawidłowe pola wpisu audytu/);
    const valid = { id: "123e4567-e89b-42d3-a456-426614174000", entity_id: "123e4567-e89b-42d3-a456-426614174001", changed_by: "123e4567-e89b-42d3-a456-426614174002", entity_type: "prediction", new_source_class: "MODEL", previous_source_class: null, note: "verified", changed_at: "2026-11-17T13:00:00Z" };
    expect(() => validateBackup({ ...backup({}), tracker_source_audit: [valid, valid] })).toThrow(/Powtórzony identyfikator wpisu audytu/);
    expect(() => validateBackup({ ...backup({}), tracker_source_audit: [{ ...valid, previous_source_class: "UNKNOWN" }] })).toThrow(/Nieprawidłowe pola wpisu audytu/);
    expect(() => validateBackup({ ...backup({}), tracker_source_audit: [{ ...valid, note: "x".repeat(501) }] })).toThrow(/Nieprawidłowe pola wpisu audytu/);
  });

  it("rejects malformed top-level payloads", () => {
    expect(() => validateBackup(null)).toThrow(/Nieprawidłowy format/);
    expect(() => validateBackup([])).toThrow(/Nieprawidłowy format/);
  });
});


describe("CSV portability through D1", () => {
  it("round-trips JSON-valued cells without breaking comma and quote handling", () => {
    const rows = [{
      id: "prediction-1",
      data_coverage: { verified_history: true, source: "API, official" },
      note: 'quote "safe", newline',
    }];
    const csv = toCsv(rows);
    const parsed = parseCsv(csv);
    expect(parsed[0]?.["id"]).toBe("prediction-1");
    expect(JSON.parse(String(parsed[0]?.["data_coverage"]))).toEqual({
      verified_history: true,
      source: "API, official",
    });
    expect(parsed[0]?.["note"]).toBe('quote "safe", newline');
  });
});


describe("backup prediction shard references", () => {
  it("collects and de-duplicates references from coupon legs and odds snapshots", () => {
    expect(backupReferencedPredictionIds({
      coupon_legs: [
        { id: "leg-1", prediction_id: "prediction-a" },
        { id: "leg-2", prediction_id: "prediction-b" },
      ],
      odds_snapshots: [
        { id: "odds-1", prediction_id: "prediction-a" },
        { id: "odds-2", prediction_id: null },
      ],
    })).toEqual(["prediction-a", "prediction-b"]);
  });

  it("returns an empty reference list when no operational rows reference predictions", () => {
    expect(backupReferencedPredictionIds({ matches: [{ id: "match-1" }] })).toEqual([]);
  });
});
 

describe("D1 backup export and restore orchestration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    d1BackupMocks.fetchD1TableRows.mockImplementation(async (table: string) => [{ id: table + "-row", owner_id: "owner-1" }]);
    d1BackupMocks.fetchD1TrackerSourceAuditPage
      .mockResolvedValueOnce(Array.from({ length: 500 }, (_, index) => ({ id: "audit-" + index })))
      .mockResolvedValueOnce([{ id: "audit-last" }]);
    d1BackupMocks.importD1TableRows.mockImplementation(async (_table: string, rows: unknown[]) => rows.length);
    d1BackupMocks.restoreD1TrackerSourceAudit.mockResolvedValue(501);
  });

  it("exports each operational table and paginates the Tracker audit until the final short page", async () => {
    const result = await buildBackup();

    expect(result.format).toBe(BACKUP_FORMAT);
    expect(result.version).toBe(1);
    expect(Object.keys(result.tables)).toHaveLength(10);
    expect(result.tables.matches).toEqual([{ id: "matches-row", owner_id: "owner-1" }]);
    expect(d1BackupMocks.fetchD1TableRows).toHaveBeenCalledTimes(10);
    expect(d1BackupMocks.fetchD1TableRows.mock.calls.map(call => call[0])).toEqual([
      "scan_runs",
      "matches",
      "match_results",
      "predictions",
      "odds_snapshots",
      "coupons",
      "coupon_legs",
      "bankroll_transactions",
      "moneyball_tracker_categories",
      "moneyball_jackpot_entries",
    ]);
    expect(d1BackupMocks.fetchD1TrackerSourceAuditPage.mock.calls).toEqual([
      [0, 500],
      [500, 500],
    ]);
    expect(result.tracker_source_audit).toHaveLength(501);
    // Raw provider_odds belongs to the separate ODDS shard and is intentionally
    // excluded from this owner JSON backup.
    expect(Object.keys(result.tables)).not.toContain("provider_odds");
  });

  it("restores FK-ordered tables, keeps referenced predictions in the operational DB, then restores audit", async () => {
    const result = await restoreBackup({
      ...backup({
        coupons: [{ id: "coupon-1", owner_id: "owner-1" }],
        bankroll_transactions: [{ id: "txn-1", owner_id: "owner-1" }],
        matches: [{ id: "match-1", owner_id: "owner-1" }],
        odds_snapshots: [{ id: "odds-1", prediction_id: "prediction-a", owner_id: "owner-1" }],
        coupon_legs: [{ id: "leg-1", prediction_id: "prediction-a", owner_id: "owner-1" }],
        predictions: [{ id: "prediction-a", match_id: "match-1", owner_id: "owner-1" }],
      }),
      tracker_source_audit: [{
        id: "123e4567-e89b-42d3-a456-426614174000",
        entity_id: "123e4567-e89b-42d3-a456-426614174001",
        changed_by: "123e4567-e89b-42d3-a456-426614174002",
        entity_type: "prediction",
        new_source_class: "MODEL",
        changed_at: "2026-11-17T13:00:00Z",
      }],
    });

    expect(d1BackupMocks.importD1TableRows.mock.calls.map(call => call[0])).toEqual([
      "matches",
      "predictions",
      "odds_snapshots",
      "coupons",
      "coupon_legs",
      "bankroll_transactions",
    ]);
    const predictionImport = d1BackupMocks.importD1TableRows.mock.calls.find(call => call[0] === "predictions");
    expect(predictionImport?.[2]).toEqual(["prediction-a"]);
    expect(d1BackupMocks.restoreD1TrackerSourceAudit).toHaveBeenCalledTimes(1);
    expect(d1BackupMocks.restoreD1TrackerSourceAudit.mock.invocationCallOrder[0])
      .toBeGreaterThan(d1BackupMocks.importD1TableRows.mock.invocationCallOrder.at(-1)!);
    expect(result).toEqual({
      matches: 1,
      predictions: 1,
      odds_snapshots: 1,
      coupons: 1,
      coupon_legs: 1,
      bankroll_transactions: 1,
      tracker_source_audit: 501,
    });
  });

  it("rejects an invalid backup before invoking any D1 import or audit restore", async () => {
    await expect(restoreBackup(backup({
      matches: [{ id: "duplicate" }, { id: "duplicate" }],
      coupons: [{ id: "coupon-1" }],
    }))).rejects.toThrow(/Powtórzone id/);

    expect(d1BackupMocks.importD1TableRows).not.toHaveBeenCalled();
    expect(d1BackupMocks.restoreD1TrackerSourceAudit).not.toHaveBeenCalled();
  });
});
