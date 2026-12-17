import { isEligibleEuropeanMatch } from "../../src/lib/domain";
import type { Match, Prediction } from "../../src/lib/types";

export interface D1PredictionCursor {
  created_at: string;
  id: string;
}
export interface D1PredictionPageCounts {
  total_count: number;
  pending_count: number;
  won: number;
  settled: number;
}
export interface D1PredictionPage {
  rows: Prediction[];
  matches: Match[];
  has_more: boolean;
  next_cursor: D1PredictionCursor | null;
  total_count: number;
  pending_count: number;
  won: number;
  settled: number;
}

function parseCoverage(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function normalizePrediction(value: Record<string, unknown>): Prediction {
  return {
    id: String(value["id"] ?? ""),
    owner_id: String(value["owner_id"] ?? ""),
    match_id: String(value["match_id"] ?? ""),
    model_version: String(value["model_version"] ?? ""),
    market: String(value["market"] ?? "1X2") as Prediction["market"],
    selection: String(value["selection"] ?? "—") as Prediction["selection"],
    probability: value["probability"] == null ? null : Number(value["probability"]),
    confidence: value["confidence"] == null ? null : String(value["confidence"]),
    verdict: String(value["verdict"] ?? "ODRZUCONY") as Prediction["verdict"],
    rationale: value["rationale"] == null ? null : String(value["rationale"]),
    created_at: String(value["created_at"] ?? ""),
    group_name: String(value["group_name"] ?? ""),
    odds: value["odds"] == null ? null : Number(value["odds"]),
    settlement_status: String(value["settlement_status"] ?? "pending") as Prediction["settlement_status"],
    verified: value["verified"] === true || Number(value["verified"]) === 1,
    note: value["note"] == null ? null : String(value["note"]),
    ...(value["stake"] == null ? {} : { stake: Number(value["stake"]) }),
    potential_return: value["potential_return"] == null ? null : Number(value["potential_return"]),
    profit_loss: value["profit_loss"] == null ? null : Number(value["profit_loss"]),
    data_source: value["data_source"] == null ? null : String(value["data_source"]),
    data_coverage: parseCoverage(value["data_coverage"]),
    rejection_reason: value["rejection_reason"] == null ? null : String(value["rejection_reason"]),
    scan_run_id: value["scan_run_id"] == null ? null : String(value["scan_run_id"]),
    settled_at: value["settled_at"] == null ? null : String(value["settled_at"]),
    decision_status: value["decision_status"] == null ? null : String(value["decision_status"]) as NonNullable<Prediction["decision_status"]>,
    source_class: value["source_class"] == null ? null : String(value["source_class"]) as NonNullable<Prediction["source_class"]>,
  };
}

export function isCurrentD1Model(model: string): boolean {
  return model === "MONEYBALL GLOBAL 3.8" || model.startsWith("MANUAL");
}

export function compareD1PredictionNewest(left: Prediction, right: Prediction): number {
  return right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id);
}

/** Merge the per-shard top rows into one stable global page without losing the full-scope aggregate counts. */
export function buildD1PredictionPage(args: {
  predictions: Record<string, unknown>[];
  matches: Match[];
  market: Prediction["market"];
  modelScope: "current" | "all";
  verdict: "all" | "WYBRANY" | "ODRZUCONY";
  cursor: D1PredictionCursor | null;
  counts: D1PredictionPageCounts;
  pageSize?: number;
}): D1PredictionPage {
  const pageSize = Math.max(1, Math.min(100, Math.trunc(args.pageSize ?? 50)));
  const matches = args.matches.filter(isEligibleEuropeanMatch);
  const matchById = new Map(matches.map((match) => [match.id, match]));
  const unique = new Map<string, Prediction>();

  for (const raw of args.predictions) {
    const prediction = normalizePrediction(raw);
    if (!prediction.id || prediction.market !== args.market || !matchById.has(prediction.match_id)) continue;
    if (args.modelScope === "current" && !isCurrentD1Model(prediction.model_version)) continue;
    if (args.verdict !== "all" && prediction.verdict !== args.verdict) continue;
    if (unique.has(prediction.id)) continue;
    unique.set(prediction.id, prediction);
  }

  const ordered = [...unique.values()]
    .filter((prediction) => !args.cursor ||
      prediction.created_at < args.cursor.created_at ||
      (prediction.created_at === args.cursor.created_at && prediction.id < args.cursor.id))
    .sort(compareD1PredictionNewest);
  const pagePlus = ordered.slice(0, pageSize + 1);
  const hasMore = pagePlus.length > pageSize;
  const rows = pagePlus.slice(0, pageSize);
  const last = rows[rows.length - 1];
  const visibleMatchIds = new Set(rows.map((row) => row.match_id));

  return {
    rows,
    matches: matches.filter((match) => visibleMatchIds.has(match.id)),
    has_more: hasMore,
    next_cursor: hasMore && last ? { created_at: last.created_at, id: last.id } : null,
    total_count: args.counts.total_count,
    pending_count: args.counts.pending_count,
    won: args.counts.won,
    settled: args.counts.settled,
  };
}
