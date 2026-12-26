import { mkdir, writeFile } from "node:fs/promises";

import { evaluateGlobalG6SettlementGate } from "../../server/utils/d1-global-g6-gate";
export { evaluateGlobalG6SettlementGate } from "../../server/utils/d1-global-g6-gate";
export type { GlobalG6SettlementCounts, GlobalG6AuditResult } from "../../server/utils/d1-global-g6-gate";


async function main(): Promise<void> {
  const healthUrl = process.env.MONEYBALL_HEALTH_URL ??
    "https://moneyball-global.damianwalus3.workers.dev/api/d1/health";
  const reportPath = process.env.G6_REPORT_PATH ?? "artifacts/global-g6-live-settlement-report.json";
  const response = await fetch(healthUrl, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("PRODUCTION_HEALTH_HTTP_" + response.status);
  const health = await response.json() as Record<string, unknown>;
  const result = evaluateGlobalG6SettlementGate(
    health["global_coupon_settlement_integrity"],
  );
  await mkdir(reportPath.slice(0, Math.max(0, reportPath.lastIndexOf("/"))) || ".", { recursive: true });
  await writeFile(reportPath, JSON.stringify(result, null, 2), "utf8");
  console.log("GLOBAL_G6_AUDIT " + JSON.stringify({
    status: result.status,
    gate: result.gate,
    reasons: result.reasons,
    generated_at: result.generated_at,
    counts: result.counts,
  }));
  // BLOCKED is a valid audit outcome (for example, no official GLOBAL coupon yet),
  // not a workflow execution failure. The artifact records the actual gate state.
}

if (import.meta.main) await main();
