import { describe, expect, it } from "vitest";
import { normalizeD1TrackerSourceAuditBackupRow } from "./d1-tracker-source-audit-restore";

const OWNER = "123e4567-e89b-42d3-a456-426614174000";
const VALID = {
  id: "123e4567-e89b-42d3-a456-426614174001",
  entity_type: "prediction",
  entity_id: "123e4567-e89b-42d3-a456-426614174002",
  previous_source_class: "PAPER",
  new_source_class: "MODEL",
  changed_by: OWNER,
  changed_at: "2026-11-17T13:00:00Z",
  note: " verified ",
};

describe("strict owner-scoped Tracker audit restore validation", () => {
  it("normalizes a valid audit record and binds the change to the session owner", () => {
    expect(normalizeD1TrackerSourceAuditBackupRow(VALID, OWNER)).toEqual({
      id: VALID.id,
      entityType: "prediction",
      entityId: VALID.entity_id,
      previous: "PAPER",
      next: "MODEL",
      note: "verified",
      changedAt: "2026-11-17T13:00:00.000Z",
    });
  });

  it("accepts a coupon audit with no previous class or note", () => {
    expect(normalizeD1TrackerSourceAuditBackupRow({
      ...VALID,
      entity_type: "coupon",
      previous_source_class: null,
      note: null,
    }, OWNER)).toMatchObject({
      entityType: "coupon",
      previous: null,
      note: null,
      next: "MODEL",
    });
  });

  it.each([
    ["foreign changed_by", { changed_by: "123e4567-e89b-42d3-a456-426614174099" }],
    ["malformed audit id", { id: "123e4567----42d3----426614174001" }],
    ["malformed entity id", { entity_id: "not-a-uuid" }],
    ["unsupported entity type", { entity_type: "bankroll" }],
    ["invalid next class", { new_source_class: "UNKNOWN" }],
    ["invalid previous class", { previous_source_class: "UNKNOWN" }],
    ["non-string changed_at", { changed_at: 1700000000000 }],
    ["invalid changed_at", { changed_at: "not-a-date" }],
    ["non-string note", { note: { text: "invalid" } }],
    ["oversized note", { note: "x".repeat(501) }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => normalizeD1TrackerSourceAuditBackupRow({
      ...VALID,
      ...overrides,
    }, OWNER)).toThrow("INVALID_TRACKER_AUDIT_ROW");
  });

  it("rejects primitive and array row values before route writes", () => {
    expect(() => normalizeD1TrackerSourceAuditBackupRow(null, OWNER)).toThrow("INVALID_TRACKER_AUDIT_ROW");
    expect(() => normalizeD1TrackerSourceAuditBackupRow(["bad"], OWNER)).toThrow("INVALID_TRACKER_AUDIT_ROW");
    expect(() => normalizeD1TrackerSourceAuditBackupRow("bad", OWNER)).toThrow("INVALID_TRACKER_AUDIT_ROW");
  });
});
