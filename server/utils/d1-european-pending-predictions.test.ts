import { describe, expect, it } from "vitest";
import { buildEuropeanPendingPredictionQuery, EUROPEAN_COUPON_MODEL_VERSION } from "./d1-european-pending-predictions";

describe("EUROPA pending prediction refresh query", () => {
  it("reads only owner-scoped pending unverified rows for the active EUROPA model", () => {
    const query = buildEuropeanPendingPredictionQuery("owner-1", ["match-1", "match-2"]);
    expect(query).not.toBeNull();
    expect(query?.bindings).toEqual(["owner-1", "match-1", "match-2"]);
    expect(query?.sql).toContain("owner_id=? AND match_id IN (?,?)");
    expect(query?.sql).toContain("INDEXED BY predictions_europe_pending_model_idx");
    expect(query?.sql).toContain("model_version='MONEYBALL D1 POISSON 1.0'");
    expect(query?.sql).toContain("settlement_status='pending' AND verified=0");
    expect(query?.sql).toContain("ORDER BY created_at ASC,id ASC");
    expect(query?.sql).not.toContain(" LIMIT ");
    expect(EUROPEAN_COUPON_MODEL_VERSION).toBe("MONEYBALL D1 POISSON 1.0");
  });

  it("deduplicates match IDs and returns no query for an empty fixture set", () => {
    const query = buildEuropeanPendingPredictionQuery("owner-1", ["match-1", "match-1", ""]);
    expect(query?.bindings).toEqual(["owner-1", "match-1"]);
    expect(buildEuropeanPendingPredictionQuery("owner-1", [])).toBeNull();
  });
});
