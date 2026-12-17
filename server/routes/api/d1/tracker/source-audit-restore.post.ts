import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin, type D1DatabaseBinding } from "../../../../utils/d1-auth";

type BackupRow = Record<string, unknown>;
type Group = { db: D1DatabaseBinding; rows: Array<{ id: string; entityType: string; entityId: string; previous: string | null; next: string; note: string | null; changedAt: string }> };

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}
function sourceClass(value: unknown): value is "USER" | "MODEL" | "PAPER" {
  return value === "USER" || value === "MODEL" || value === "PAPER";
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const body = await parseJson<{ rows?: BackupRow[] }>(request);
  if (!body || !Array.isArray(body.rows) || body.rows.length > 500) {
    return jsonResponse({ ok: false, error: "INVALID_TRACKER_AUDIT_BACKUP" }, 400);
  }

  const groups = new Map<D1DatabaseBinding, Group>();
  const stores = [db, a, b];
  try {
    for (const raw of body.rows) {
      const id = raw["id"];
      const entityType = raw["entity_type"];
      const entityId = raw["entity_id"];
      const previous = raw["previous_source_class"];
      const next = raw["new_source_class"];
      const changedBy = raw["changed_by"];
      const changedAt = raw["changed_at"];
      const note = raw["note"] == null ? null : String(raw["note"]);
      if (!uuid(id) || !uuid(entityId) || (entityType !== "prediction" && entityType !== "coupon") ||
          !sourceClass(next) || (previous !== null && previous !== undefined && !sourceClass(previous)) ||
          changedBy !== user.id || typeof changedAt !== "string" || !Number.isFinite(Date.parse(changedAt)) ||
          (note?.length ?? 0) > 500) {
        return jsonResponse({ ok: false, error: "INVALID_TRACKER_AUDIT_ROW" }, 400);
      }
      let target: D1DatabaseBinding | null = null;
      let currentClass: string | null = null;
      const candidates = entityType === "coupon" ? [db] : stores;
      for (const store of candidates) {
        const table = entityType === "coupon" ? "coupons" : "predictions";
        const row = await store.prepare(
          "SELECT source_class FROM " + table + " WHERE id = ? AND owner_id = ? LIMIT 1",
        ).bind(entityId, user.id).first<{ source_class: string | null }>();
        if (row) {
          if (target) return jsonResponse({ ok: false, error: "TRACKER_AUDIT_ENTITY_DUPLICATE" }, 409);
          target = store;
          currentClass = row.source_class;
        }
      }
      if (!target || currentClass !== next) {
        return jsonResponse({ ok: false, error: "TRACKER_AUDIT_ENTITY_MISMATCH" }, 409);
      }
      const group = groups.get(target) ?? { db: target, rows: [] };
      group.rows.push({
        id,
        entityType,
        entityId,
        previous: previous == null ? null : String(previous),
        next,
        note: note?.trim() || null,
        changedAt: new Date(changedAt).toISOString(),
      });
      groups.set(target, group);
    }

    let restored = 0;
    for (const group of groups.values()) {
      for (let offset = 0; offset < group.rows.length; offset += 40) {
        const chunk = group.rows.slice(offset, offset + 40);
        const statements = chunk.map((row) => group.db.prepare(
          "INSERT OR IGNORE INTO moneyball_tracker_source_audit (id, owner_id, entity_type, entity_id, previous_source_class, new_source_class, note, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).bind(row.id, user.id, row.entityType, row.entityId, row.previous, row.next, row.note, user.id, row.changedAt));
        const results = await group.db.batch(statements);
        restored += results.reduce((sum, result) => sum + Number(result.meta?.changes ?? 0), 0);
      }
    }
    return jsonResponse({ ok: true, restored });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_AUDIT_RESTORE_FAILED" }, 503);
  }
});
