import type { D1DatabaseBinding } from "./d1-auth";
import { buildD1GlobalOwnerG3ValidationSnapshot } from "./d1-global-owner-g3-readiness";
import { readD1GlobalG4Readiness } from "./d1-global-g4-readiness";
import {
  canBootstrapGlobalG6,
  evaluateGlobalG6SettlementGate,
  type GlobalG6SettlementCounts,
} from "./d1-global-g6-gate";
import { buildD1GlobalCouponSettlementIntegrityQuery } from "./d1-coupon-finance";
import { runReadinessQueryStage } from "./d1-readiness-diagnostic";

export const GLOBAL_G6_BOOTSTRAP_LOCK_PREFIX = "global_g6_bootstrap_v1:";
export const GLOBAL_G6_BOOTSTRAP_LOCK_LEASE_MS = 15 * 60 * 1000;

export type GlobalGeneratorReadinessStatus =
  | "GENERATOR_READY"
  | "BOOTSTRAP_READY"
  | "BOOTSTRAP_IN_PROGRESS"
  | "BLOCKED";

export interface D1GlobalGeneratorReadiness {
  status: GlobalGeneratorReadinessStatus;
  generator_ready: boolean;
  bootstrap_ready: boolean;
  reasons: string[];
  generated_at: string;
  g3: {
    gate: string;
    history_fixtures: number;
    validation_fixtures: number;
    holdout_fixtures: number;
    market_validation_sample: number;
    market_holdout_sample: number;
    complete_bookmaker_triplets: number;
  };
  g4: {
    gate: "PASS" | "PARTIAL" | "BLOCKED";
    fresh_global_fixtures: number;
    named_bookmakers: number;
    fresh_quote_rows: number;
    complete_1x2_triplets: number;
    fixtures_with_complete_1x2_triplets: number;
  };
  g6: {
    status: "PASS" | "BLOCKED" | "UNAVAILABLE";
    gate: string;
    reasons: string[];
    counts: GlobalG6SettlementCounts | null;
  };
  bootstrap_lock: {
    status: string | null;
    available: boolean;
    updated_at: string | null;
  };
}

export function getD1GlobalG6BootstrapLockDataset(ownerId: string): string {
  return GLOBAL_G6_BOOTSTRAP_LOCK_PREFIX + String(ownerId ?? "").trim();
}

function staleLock(updatedAt: string | null, nowMs: number): boolean {
  const timestamp = Date.parse(String(updatedAt ?? ""));
  return Number.isFinite(timestamp) &&
    nowMs - timestamp >= GLOBAL_G6_BOOTSTRAP_LOCK_LEASE_MS;
}

/** One source-of-truth decision for both the readiness API and coupon writer. */
export async function readD1GlobalGeneratorReadiness(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding | undefined,
  ownerId: string,
  now = new Date(),
): Promise<D1GlobalGeneratorReadiness> {
  const g3Snapshot = await runReadinessQueryStage("GLOBAL_GENERATOR_READINESS_STAGE", "G3_SNAPSHOT", () => buildD1GlobalOwnerG3ValidationSnapshot(db, oddsDb, ownerId, now));
  const g4 = oddsDb
    ? await runReadinessQueryStage("GLOBAL_GENERATOR_READINESS_STAGE", "G4_ODDS_READINESS", () => readD1GlobalG4Readiness(oddsDb, ownerId, now))
    : {
        gate: "BLOCKED" as const,
        fresh_global_fixtures: 0,
        named_bookmakers: 0,
        fresh_quote_rows: 0,
        complete_1x2_triplets: 0,
        fixtures_with_complete_1x2_triplets: 0,
        rejected_quote_rows: 0,
        generated_at: now.toISOString(),
      };
  const g6Statement = db.prepare(buildD1GlobalCouponSettlementIntegrityQuery(ownerId));
  const rawG6 = await runReadinessQueryStage(
    "GLOBAL_GENERATOR_READINESS_STAGE",
    "G6_SETTLEMENT_AGGREGATE",
    () => ownerId
      ? g6Statement.bind(ownerId).first<GlobalG6SettlementCounts>()
      : g6Statement.first<GlobalG6SettlementCounts>(),
  );
  const g6 = evaluateGlobalG6SettlementGate(rawG6, now.toISOString());

  const dataset = getD1GlobalG6BootstrapLockDataset(ownerId);
  const lock = await runReadinessQueryStage(
    "GLOBAL_GENERATOR_READINESS_STAGE",
    "G6_BOOTSTRAP_LOCK",
    () => db.prepare(
      "SELECT status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(dataset).first<{ status: string; updated_at: string }>(),
  );
  const lockStatus = lock?.status ?? null;
  const lockUpdatedAt = lock?.updated_at ?? null;
  const lockReservedFresh = lockStatus === "reserved" && !staleLock(lockUpdatedAt, now.getTime());
  const lockCompleted = lockStatus === "complete";
  const lockAvailable = !lockCompleted &&
    !lockReservedFresh &&
    (lockStatus == null || lockStatus === "failed" || lockStatus === "released" ||
      (lockStatus === "reserved" && staleLock(lockUpdatedAt, now.getTime())));

  const g3Pass = g3Snapshot.report.gate === "PASS";
  const g4Pass = g4.gate === "PASS";
  const g6Pass = g6.status === "PASS";
  const bootstrapG6Allowed = canBootstrapGlobalG6(rawG6);
  const reasons: string[] = [];
  if (!g3Pass) reasons.push("G3_" + g3Snapshot.report.gate);
  if (!g4Pass) reasons.push("G4_" + g4.gate);
  if (!g6Pass && !bootstrapG6Allowed) reasons.push(...g6.reasons.map(reason => "G6_" + reason));
  if (bootstrapG6Allowed && lockReservedFresh) reasons.push("G6_BOOTSTRAP_IN_PROGRESS");
  if (bootstrapG6Allowed && lockCompleted) reasons.push("G6_BOOTSTRAP_ALREADY_CONSUMED");

  const generatorReady = g3Pass && g4Pass && g6Pass;
  const bootstrapReady = !generatorReady && g3Pass && g4Pass &&
    bootstrapG6Allowed && lockAvailable;

  const status: GlobalGeneratorReadinessStatus = generatorReady
    ? "GENERATOR_READY"
    : bootstrapReady
      ? "BOOTSTRAP_READY"
      : bootstrapG6Allowed && lockReservedFresh
        ? "BOOTSTRAP_IN_PROGRESS"
        : "BLOCKED";

  return {
    status,
    generator_ready: generatorReady,
    bootstrap_ready: bootstrapReady,
    reasons,
    generated_at: now.toISOString(),
    g3: {
      gate: g3Snapshot.report.gate,
      history_fixtures: g3Snapshot.report.owner_verified_history_fixtures,
      validation_fixtures: g3Snapshot.report.validation.evaluated,
      holdout_fixtures: g3Snapshot.report.untouched_holdout.evaluated,
      market_validation_sample: g3Snapshot.report.market_implied_comparison.validation_sample,
      market_holdout_sample: g3Snapshot.report.market_implied_comparison.holdout_sample,
      complete_bookmaker_triplets: g3Snapshot.report.market_implied_comparison.complete_bookmaker_triplets,
    },
    g4: {
      gate: g4.gate,
      fresh_global_fixtures: g4.fresh_global_fixtures,
      named_bookmakers: g4.named_bookmakers,
      fresh_quote_rows: g4.fresh_quote_rows,
      complete_1x2_triplets: g4.complete_1x2_triplets,
      fixtures_with_complete_1x2_triplets: g4.fixtures_with_complete_1x2_triplets,
    },
    g6: {
      status: g6.status,
      gate: g6.gate,
      reasons: g6.reasons,
      counts: g6.counts,
    },
    bootstrap_lock: {
      status: lockStatus,
      available: lockAvailable,
      updated_at: lockUpdatedAt,
    },
  };
}

/**
 * Atomically reserve the owner's single G6 bootstrap coupon slot. The unique
 * dataset key serializes concurrent Android requests. An expired 15-minute
 * lease can be reclaimed only while G6 still reports zero official coupons.
 */
export async function reserveD1GlobalG6BootstrapLock(
  db: D1DatabaseBinding,
  ownerId: string,
  requestId: string,
  now = new Date(),
): Promise<boolean> {
  const dataset = getD1GlobalG6BootstrapLockDataset(ownerId);
  const updatedAt = now.toISOString();
  const inserted = await db.prepare(
    "INSERT OR IGNORE INTO moneyball_import_state " +
      "(dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,0,1,'reserved',?)",
  ).bind(dataset, requestId, updatedAt).run();
  if (Number(inserted.meta?.changes ?? 0) > 0) return true;

  const expiredBefore = new Date(now.getTime() - GLOBAL_G6_BOOTSTRAP_LOCK_LEASE_MS).toISOString();
  const reclaimed = await db.prepare(
    "UPDATE moneyball_import_state SET last_id=?,status='reserved',updated_at=? " +
      "WHERE dataset=? AND (status IN ('failed','released') OR " +
      "(status='reserved' AND updated_at<?))",
  ).bind(requestId, updatedAt, dataset, expiredBefore).run();
  return Number(reclaimed.meta?.changes ?? 0) > 0;
}

export async function completeD1GlobalG6BootstrapLock(
  db: D1DatabaseBinding,
  ownerId: string,
  requestId: string,
  couponId: string,
  now = new Date(),
): Promise<boolean> {
  const dataset = getD1GlobalG6BootstrapLockDataset(ownerId);
  const result = await db.prepare(
    "UPDATE moneyball_import_state SET last_id=?,imported_rows=1,expected_rows=1,status='complete',updated_at=? " +
      "WHERE dataset=? AND last_id=? AND status='reserved'",
  ).bind(requestId + "|" + couponId, now.toISOString(), dataset, requestId).run();
  return Number(result.meta?.changes ?? 0) > 0;
}

export async function releaseD1GlobalG6BootstrapLock(
  db: D1DatabaseBinding,
  ownerId: string,
  requestId: string,
  now = new Date(),
): Promise<void> {
  const dataset = getD1GlobalG6BootstrapLockDataset(ownerId);
  await db.prepare(
    "UPDATE moneyball_import_state SET status='failed',updated_at=? " +
      "WHERE dataset=? AND last_id=? AND status='reserved'",
  ).bind(now.toISOString(), dataset, requestId).run();
}
