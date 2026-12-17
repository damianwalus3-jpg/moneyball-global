import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, type D1DatabaseBinding } from "../../../../utils/d1-auth";

type CountRow = { label: string; count: number };
type GroupRow = { source_value: string; count: number };
async function allRows<T>(stores: D1DatabaseBinding[], sql: string, ownerId: string): Promise<T[]> {
  const pages = await Promise.all(stores.map((store) => store.prepare(sql).bind(ownerId).all<T>()));
  return pages.flatMap((page) => page.results ?? []);
}
function combineCounts(rows: CountRow[]): CountRow[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.label, (counts.get(row.label) ?? 0) + Number(row.count ?? 0));
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label));
}
function combineGroups(rows: GroupRow[]): GroupRow[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.source_value, (counts.get(row.source_value) ?? 0) + Number(row.count ?? 0));
  return [...counts].map(([source_value, count]) => ({ source_value, count }));
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const stores = [db, a, b];
  try {
    const [categoriesResult, aliasesResult, predictionGroups, couponGroups, decisions, predictionSources, couponSources, predictionSettlements, couponSettlements] = await Promise.all([
      db.prepare("SELECT id, owner_id, category_key, display_name, category_group, sort_order, is_active FROM moneyball_tracker_categories WHERE owner_id IS NULL OR owner_id = ? ORDER BY sort_order ASC, display_name COLLATE NOCASE ASC").bind(user.id).all<Record<string, unknown>>(),
      db.prepare("SELECT source_table, source_value, category_id FROM moneyball_tracker_category_aliases").all<{ source_table: string; source_value: string; category_id: string }>(),
      allRows<GroupRow>(stores, "SELECT COALESCE(NULLIF(UPPER(TRIM(group_name)), ''), '__NULL__') AS source_value, COUNT(*) AS count FROM predictions WHERE owner_id = ? GROUP BY 1", user.id),
      db.prepare("SELECT COALESCE(NULLIF(UPPER(TRIM(coupon_type)), ''), '__NULL__') AS source_value, COUNT(*) AS count FROM coupons WHERE owner_id = ? GROUP BY 1").bind(user.id).all<GroupRow>(),
      allRows<CountRow>(stores, "SELECT CASE WHEN decision_status IS NOT NULL THEN decision_status WHEN verdict = 'WYBRANY' THEN 'FINAL' WHEN verdict = 'ODRZUCONY' THEN 'REJECTED' WHEN verdict = 'WSTĘPNY' THEN 'PRELIMINARY' WHEN verdict = 'BRAK DANYCH' THEN 'NO_DATA' ELSE 'UNKNOWN' END AS label, COUNT(*) AS count FROM predictions WHERE owner_id = ? GROUP BY 1", user.id),
      allRows<CountRow>(stores, "SELECT COALESCE(source_class, 'UNCLASSIFIED') AS label, COUNT(*) AS count FROM predictions WHERE owner_id = ? GROUP BY 1", user.id),
      db.prepare("SELECT COALESCE(source_class, 'UNCLASSIFIED') AS label, COUNT(*) AS count FROM coupons WHERE owner_id = ? GROUP BY 1").bind(user.id).all<CountRow>(),
      allRows<CountRow>(stores, "SELECT UPPER(COALESCE(NULLIF(settlement_status, ''), 'PENDING')) AS label, COUNT(*) AS count FROM predictions WHERE owner_id = ? GROUP BY 1", user.id),
      db.prepare("SELECT UPPER(COALESCE(NULLIF(status, ''), 'PENDING')) AS label, COUNT(*) AS count FROM coupons WHERE owner_id = ? GROUP BY 1").bind(user.id).all<CountRow>(),
    ]);

    const categories = categoriesResult.results ?? [];
    const categoryKeyById = new Map(categories.map((row) => [String(row["id"]), String(row["category_key"])]));
    const unclassifiedKey = String(categories.find((row) => row["category_key"] === "UNCLASSIFIED")?.["category_key"] ?? "UNCLASSIFIED");
    const aliasToKey = new Map<string, string>();
    for (const alias of aliasesResult.results ?? []) {
      const key = categoryKeyById.get(alias.category_id);
      if (key) aliasToKey.set(alias.source_table + ":" + alias.source_value, key);
    }
    const categoryCounts = new Map<string, { prediction_count: number; coupon_count: number }>();
    for (const category of categories) categoryCounts.set(String(category["category_key"]), { prediction_count: 0, coupon_count: 0 });
    for (const row of combineGroups(predictionGroups)) {
      const key = aliasToKey.get("predictions:" + row.source_value) ?? unclassifiedKey;
      const item = categoryCounts.get(key) ?? { prediction_count: 0, coupon_count: 0 };
      item.prediction_count += row.count;
      categoryCounts.set(key, item);
    }
    for (const row of combineGroups(couponGroups.results ?? [])) {
      const key = aliasToKey.get("coupons:" + row.source_value) ?? unclassifiedKey;
      const item = categoryCounts.get(key) ?? { prediction_count: 0, coupon_count: 0 };
      item.coupon_count += row.count;
      categoryCounts.set(key, item);
    }
    return jsonResponse({
      ok: true,
      categories: categories.map((row) => {
        const counts = categoryCounts.get(String(row["category_key"])) ?? { prediction_count: 0, coupon_count: 0 };
        return {
          category_key: row["category_key"],
          display_name: row["display_name"],
          category_group: row["category_group"],
          is_active: Number(row["is_active"]) === 1,
          ...counts,
        };
      }),
      decisions: combineCounts(decisions),
      prediction_sources: combineCounts(predictionSources),
      coupon_sources: combineCounts(couponSources.results ?? []),
      prediction_settlements: combineCounts(predictionSettlements),
      coupon_settlements: combineCounts(couponSettlements.results ?? []),
    });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_CATEGORY_SUMMARY_FAILED" }, 503);
  }
});
