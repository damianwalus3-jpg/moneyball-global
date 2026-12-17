import type { D1DatabaseBinding } from "./d1-auth";

export type D1ImportReadinessStatus =
  | "complete"
  | "in_progress"
  | "pending"
  | "missing"
  | "unavailable"
  | "count_mismatch";

export interface D1ImportReadiness {
  status: D1ImportReadinessStatus;
  complete: boolean;
}

export interface D1ImportMarkerRow {
  status?: unknown;
  imported_rows?: unknown;
  expected_rows?: unknown;
}

function finiteCount(value: unknown): number | null {
  if (value == null || value === "") return null;
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

/** A durable import marker is complete only after status and exact row counts agree. */
export function summarizeD1ImportMarker(
  marker: D1ImportMarkerRow | null | undefined,
): D1ImportReadiness {
  if (!marker) return { status: "missing", complete: false };

  const status = String(marker.status ?? "pending");
  if (status !== "complete") {
    return {
      status: status === "in_progress" ? "in_progress" : "pending",
      complete: false,
    };
  }

  const imported = finiteCount(marker.imported_rows);
  const expected = finiteCount(marker.expected_rows);
  if (imported == null || expected == null || imported !== expected) {
    return { status: "count_mismatch", complete: false };
  }

  return { status: "complete", complete: true };
}

/** Read one marker from a D1 database without exposing owner data or row counts. */
export async function inspectD1ImportMarker(
  db: D1DatabaseBinding | undefined,
  dataset: string,
): Promise<D1ImportReadiness> {
  if (!db) return { status: "unavailable", complete: false };
  try {
    const marker = await db.prepare(
      "SELECT status, imported_rows, expected_rows FROM moneyball_import_state WHERE dataset = ? LIMIT 1",
    ).bind(dataset).first<D1ImportMarkerRow>();
    return summarizeD1ImportMarker(marker);
  } catch {
    return { status: "unavailable", complete: false };
  }
}
