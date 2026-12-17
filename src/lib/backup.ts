import Papa from "papaparse";
import { fetchD1BackupTable, restoreD1BackupRows } from "./d1-api";
import { fetchD1TrackerSourceAuditPage, restoreD1TrackerSourceAudit } from "./d1-api";
import { TABLES_IN_ORDER, type TableName } from "./types";

export const BACKUP_FORMAT = "moneyball-global-2.0-backup";

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exported_at: string;
  tables: Partial<Record<TableName, Record<string, unknown>[]>>;
  tracker_source_audit?: Record<string, unknown>[];
}

export async function fetchBackupTableRows(table: TableName): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  while (true) {
    const page = await fetchD1BackupTable(table, cursor, 200);
    rows.push(...page.rows);
    if (!page.has_more) break;
    if (!page.next_cursor || page.next_cursor === cursor) {
      throw new Error("Eksport D1 nie zwrócił prawidłowego kursora. Przerwano, aby uniknąć niepełnego eksportu.");
    }
    cursor = page.next_cursor;
  }
  return rows;
}

export async function buildBackup(): Promise<Backup> {
  const tables: Backup["tables"] = {};
  for (const table of TABLES_IN_ORDER) {
    const rows: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    while (true) {
      const page = await fetchD1BackupTable(table, cursor, 200);
      rows.push(...page.rows);
      if (!page.has_more) break;
      if (!page.next_cursor || page.next_cursor === cursor) {
        throw new Error("Eksport D1 nie zwrócił prawidłowego kursora. Przerwano, aby uniknąć niepełnej kopii.");
      }
      cursor = page.next_cursor;
    }
    tables[table] = rows;
  }
  const audit: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await fetchD1TrackerSourceAuditPage(offset, 500);
    audit.push(...(page as unknown as Record<string, unknown>[]));
    if (page.length < 500) break;
  }
  return { format: BACKUP_FORMAT, version: 1, exported_at: new Date().toISOString(), tables, tracker_source_audit: audit };
}

export function toCsv(rows: Record<string, unknown>[]): string {
  return Papa.unparse(rows, { quotes: false });
}

export function parseCsv(text: string): Record<string, unknown>[] {
  const res = Papa.parse<Record<string, string>>(text.trim(), { header: true, skipEmptyLines: true });
  const firstErr = res.errors[0];
  if (firstErr) throw new Error(`Błąd CSV (wiersz ${(firstErr.row ?? 0) + 2}): ${firstErr.message}`);
  return res.data.map((r) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) o[k.trim()] = v === "" ? null : v;
    return o;
  });
}

export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function stamp() {
  return new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
}

/** Validate the complete payload before the first database write. */
export type BackupPreviewCounts = Partial<Record<TableName, number>> & { tracker_source_audit?: number };

export function validateBackup(data: unknown): { backup: Backup; counts: BackupPreviewCounts } {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Nieprawidłowy format kopii zapasowej.");
  const candidate = data as Partial<Backup>;
  if (candidate.format !== BACKUP_FORMAT || candidate.version !== 1 || !candidate.tables ||
      typeof candidate.tables !== "object" || Array.isArray(candidate.tables))
    throw new Error("To nie jest obsługiwana kopia zapasowa MONEYBALL GLOBAL 2.0.");

  const allowed = new Set<string>(TABLES_IN_ORDER);
  const counts: BackupPreviewCounts = {};
  for (const [tableName, rows] of Object.entries(candidate.tables)) {
    if (!allowed.has(tableName))
      throw new Error(`Kopia zawiera nieobsługiwaną tabelę: ${tableName}.`);
    if (!Array.isArray(rows))
      throw new Error(`Dane tabeli ${tableName} muszą być listą rekordów.`);
    const ids = new Set<string>();
    for (const [index, row] of rows.entries()) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`Nieprawidłowy rekord ${index + 1} w tabeli ${tableName}: wymagane jest id.`);
      }
      const rawId = (row as Record<string, unknown>)["id"];
      if (typeof rawId !== "string" || !rawId.trim()) {
        throw new Error(`Nieprawidłowy rekord ${index + 1} w tabeli ${tableName}: wymagane jest id.`);
      }
      const id = rawId;
      if (ids.has(id)) throw new Error(`Powtórzone id ${id} w tabeli ${tableName}.`);
      ids.add(id);
    }
    counts[tableName as TableName] = rows.length;
  }
  if (candidate.tracker_source_audit !== undefined) {
    if (!Array.isArray(candidate.tracker_source_audit)) throw new Error("Rejestr audytu w kopii musi być listą.");
    counts.tracker_source_audit = candidate.tracker_source_audit.length;
    const auditIds = new Set<string>();
    for (const [index, row] of candidate.tracker_source_audit.entries()) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`Nieprawidłowy wpis audytu nr ${index + 1}.`);
      }
      const auditRow = row as Record<string, unknown>;
      const id = auditRow["id"];
      const entityId = auditRow["entity_id"];
      const changedBy = auditRow["changed_by"];
      const entityType = auditRow["entity_type"];
      const sourceClass = auditRow["new_source_class"];
      const previousClass = auditRow["previous_source_class"];
      const note = auditRow["note"];
      const changedAt = auditRow["changed_at"];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof id !== "string" || !uuidPattern.test(id) ||
          typeof entityId !== "string" || !uuidPattern.test(entityId) ||
          typeof changedBy !== "string" || !uuidPattern.test(changedBy) ||
          (entityType !== "prediction" && entityType !== "coupon") ||
          (sourceClass !== "USER" && sourceClass !== "MODEL" && sourceClass !== "PAPER") ||
          (previousClass !== undefined && previousClass !== null && previousClass !== "USER" && previousClass !== "MODEL" && previousClass !== "PAPER") ||
          (note !== undefined && note !== null && (typeof note !== "string" || note.length > 500)) ||
          typeof changedAt !== "string" || Number.isNaN(Date.parse(changedAt))) {
        throw new Error(`Nieprawidłowe pola wpisu audytu nr ${index + 1}.`);
      }
      if (auditIds.has(id)) throw new Error(`Powtórzony identyfikator wpisu audytu: ${id}.`);
      auditIds.add(id);
    }
  }
  return { backup: candidate as Backup, counts };
}

/** Restores a backup in FK order. Existing rows (same id) are skipped, never overwritten. */
export async function restoreBackup(data: unknown): Promise<Record<string, number>> {
  const { backup: b } = validateBackup(data);
  const counts: Record<string, number> = {};
  const referencedPredictionIds = new Set<string>([
    ...(b.tables.coupon_legs ?? []).map((row) => String(row["prediction_id"] ?? "")),
    ...(b.tables.odds_snapshots ?? []).map((row) => String(row["prediction_id"] ?? "")),
  ].filter(Boolean));

  for (const table of TABLES_IN_ORDER) {
    const rows = b.tables[table];
    if (!Array.isArray(rows) || !rows.length) continue;
    let inserted = 0;
    for (let offset = 0; offset < rows.length; offset += 50) {
      const chunk = rows.slice(offset, offset + 50);
      const referenced = table === "predictions"
        ? chunk.map((row) => String(row["id"] ?? "")).filter((id) => referencedPredictionIds.has(id))
        : [];
      const result = await restoreD1BackupRows(table, chunk, referenced);
      inserted += result.inserted;
    }
    if (inserted > 0) counts[table] = inserted;
  }
  if (b.tracker_source_audit?.length) {
    counts["tracker_source_audit"] = await restoreD1TrackerSourceAudit(b.tracker_source_audit);
  }
  return counts;
}

export async function importTableCsv(table: TableName, text: string): Promise<number> {
  const rows = parseCsv(text);
  let inserted = 0;
  for (let offset = 0; offset < rows.length; offset += 50) {
    const result = await restoreD1BackupRows(table, rows.slice(offset, offset + 50));
    inserted += result.inserted;
  }
  return inserted;
}
