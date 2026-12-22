export type TrackerSourceClass = "USER" | "MODEL" | "PAPER";
export type TrackerAuditEntityType = "prediction" | "coupon";

export interface NormalizedTrackerSourceAuditBackupRow {
  id: string;
  entityType: TrackerAuditEntityType;
  entityId: string;
  previous: TrackerSourceClass | null;
  next: TrackerSourceClass;
  note: string | null;
  changedAt: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isSourceClass(value: unknown): value is TrackerSourceClass {
  return value === "USER" || value === "MODEL" || value === "PAPER";
}

/**
 * Validate one Tracker audit row before a restore batch is built.
 * The current authenticated session is authoritative for changed_by/owner_id.
 */
export function normalizeD1TrackerSourceAuditBackupRow(
  value: unknown,
  ownerId: string,
): NormalizedTrackerSourceAuditBackupRow {
  if (!value || typeof value !== "object" || Array.isArray(value) || !ownerId) {
    throw new Error("INVALID_TRACKER_AUDIT_ROW");
  }
  const row = value as Record<string, unknown>;
  const id = row["id"];
  const entityType = row["entity_type"];
  const entityId = row["entity_id"];
  const previous = row["previous_source_class"];
  const next = row["new_source_class"];
  const changedBy = row["changed_by"];
  const changedAt = row["changed_at"];
  const rawNote = row["note"];

  if (typeof id !== "string" || !UUID_PATTERN.test(id) ||
      typeof entityId !== "string" || !UUID_PATTERN.test(entityId) ||
      (entityType !== "prediction" && entityType !== "coupon") ||
      !isSourceClass(next) ||
      (previous !== null && previous !== undefined && !isSourceClass(previous)) ||
      changedBy !== ownerId ||
      typeof changedAt !== "string" || !changedAt.trim() || !Number.isFinite(Date.parse(changedAt)) ||
      (rawNote !== null && rawNote !== undefined && typeof rawNote !== "string") ||
      (typeof rawNote === "string" && rawNote.length > 500)) {
    throw new Error("INVALID_TRACKER_AUDIT_ROW");
  }

  return {
    id,
    entityType,
    entityId,
    previous: previous == null ? null : previous,
    next,
    note: typeof rawNote === "string" ? rawNote.trim() || null : null,
    changedAt: new Date(changedAt).toISOString(),
  };
}
