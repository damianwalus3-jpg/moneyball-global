import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin, type D1DatabaseBinding } from "../../../../utils/d1-auth";

type Body = { entity_type?: string; entity_ids?: string[]; source_class?: string; note?: string };
type EntityRow = { id: string; source_class: string | null; owner_id: string };
type StoreGroup = { key: string; db: D1DatabaseBinding; ids: string[]; entityType: "prediction" | "coupon" };

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const body = await parseJson<Body>(request);
  if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);
  const entityType = body.entity_type;
  const sourceClass = body.source_class;
  const ids = Array.isArray(body.entity_ids) ? body.entity_ids : [];
  const note = String(body.note ?? "").trim();
  if ((entityType !== "prediction" && entityType !== "coupon") ||
      (sourceClass !== "USER" && sourceClass !== "MODEL" && sourceClass !== "PAPER") ||
      ids.length < 1 || ids.length > 100 ||
      ids.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) ||
      new Set(ids).size !== ids.length || note.length > 500) {
    return jsonResponse({ ok: false, error: "INVALID_TRACKER_CLASSIFICATION" }, 400);
  }

  const groups: StoreGroup[] = entityType === "coupon"
    ? [{ key: "operational", db, ids, entityType }]
    : [
        { key: "main", db, ids: [], entityType },
        { key: "shard_a", db: a, ids: [], entityType },
        { key: "shard_b", db: b, ids: [], entityType },
      ];
  const found = new Map<string, { group: StoreGroup; sourceClass: string | null }>();
  try {
    for (const group of groups) {
      const chunk = entityType === "coupon" ? ids : group.key === "main" ? ids : ids;
      for (let offset = 0; offset < chunk.length; offset += 80) {
        const part = chunk.slice(offset, offset + 80);
        if (!part.length) continue;
        const placeholders = part.map(() => "?").join(",");
        const table = entityType === "prediction" ? "predictions" : "coupons";
        const rows = await group.db.prepare(
          "SELECT id, owner_id, source_class FROM " + table + " WHERE owner_id = ? AND id IN (" + placeholders + ")",
        ).bind(user.id, ...part).all<EntityRow>();
        for (const row of rows.results ?? []) {
          if (found.has(row.id)) return jsonResponse({ ok: false, error: "DUPLICATE_TRACKER_ENTITY_ACROSS_SHARDS" }, 409);
          found.set(row.id, { group, sourceClass: row.source_class });
        }
      }
    }
    if (found.size !== ids.length) return jsonResponse({ ok: false, error: "TRACKER_ENTITY_NOT_FOUND_OR_NOT_OWNED" }, 409);
    for (const id of ids) {
      const current = found.get(id)!;
      if (current.sourceClass !== null && current.sourceClass !== sourceClass) {
        return jsonResponse({ ok: false, error: "TRACKER_ENTITY_ALREADY_CLASSIFIED_DIFFERENTLY", entity_id: id }, 409);
      }
    }
    if (entityType === "coupon" && sourceClass === "PAPER") {
      const placeholders = ids.map(() => "?").join(",");
      const ledger = await db.prepare(
        "SELECT coupon_id FROM bankroll_transactions WHERE owner_id = ? AND coupon_id IN (" + placeholders + ") LIMIT 1",
      ).bind(user.id, ...ids).first<{ coupon_id: string }>();
      if (ledger) return jsonResponse({ ok: false, error: "PAPER_COUPON_HAS_BANKROLL_HISTORY", coupon_id: ledger.coupon_id }, 409);
    }

    const groupsWithRows = new Map<string, { group: StoreGroup; ids: string[] }>();
    let alreadyClassified = 0;
    for (const id of ids) {
      const item = found.get(id)!;
      if (item.sourceClass !== null) {
        alreadyClassified += 1;
        continue;
      }
      const existing = groupsWithRows.get(item.group.key) ?? { group: item.group, ids: [] };
      existing.ids.push(id);
      groupsWithRows.set(item.group.key, existing);
    }
    let changed = 0;
    for (const { group, ids: groupIds } of groupsWithRows.values()) {
      for (let offset = 0; offset < groupIds.length; offset += 40) {
        const part = groupIds.slice(offset, offset + 40);
        const statements = [];
        for (const id of part) {
          statements.push(group.db.prepare(
            "UPDATE " + (entityType === "prediction" ? "predictions" : "coupons") + " SET source_class = ? WHERE id = ? AND owner_id = ? AND source_class IS NULL",
          ).bind(sourceClass, id, user.id));
          statements.push(group.db.prepare(
            "INSERT INTO moneyball_tracker_source_audit (id, owner_id, entity_type, entity_id, previous_source_class, new_source_class, note, changed_by, changed_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)",
          ).bind(crypto.randomUUID(), user.id, entityType, id, sourceClass, note || null, user.id, new Date().toISOString()));
        }
        const results = await group.db.batch(statements);
        if (results.some((result) => !result.success)) {
          return jsonResponse({ ok: false, error: "TRACKER_CLASSIFICATION_PARTIAL_RETRY_SAFE", changed, already_classified: alreadyClassified, completed_store: group.key }, 503);
        }
        changed += part.length;
      }
    }
    return jsonResponse({ ok: true, changed, already_classified: alreadyClassified });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_CLASSIFICATION_FAILED_RETRY_SAFE" }, 503);
  }
});
