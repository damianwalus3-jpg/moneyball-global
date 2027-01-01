import type { ApiFootballScanScope, BrowserOddsInput } from "./api-football-browser";

const DATABASE_NAME = "moneyball-api-football-scan-staging-v1";
const DATABASE_VERSION = 1;
const STORE_NAME = "pending-scans";
const STAGING_TTL_MS = 12 * 60 * 60 * 1000;
const PROBE_ID = "__storage_probe__";

export interface BrowserApiFootballHistoryImportProgress {
  cursor: number;
  fixtures_received: number;
  eligible_fixtures: number;
  results_saved: number;
  fixtures_skipped: number;
  persistence_warnings: Array<{
    external_fixture_id: string;
    stage: "MATCHES" | "RESULTS";
    code: string;
    statement_offset?: number;
    detail?: string;
  }>;
}

const EMPTY_HISTORY_PROGRESS: BrowserApiFootballHistoryImportProgress = {
  cursor: 0,
  fixtures_received: 0,
  eligible_fixtures: 0,
  results_saved: 0,
  fixtures_skipped: 0,
  persistence_warnings: [],
};

interface StagedScanRecord {
  id: string;
  date: string;
  scope: ApiFootballScanScope;
  saved_at: number;
  payload: BrowserOddsInput;
  history_progress?: BrowserApiFootballHistoryImportProgress;
}

const inMemoryFallback = new Map<string, {
  saved_at: number;
  payload: BrowserOddsInput;
  history_progress: BrowserApiFootballHistoryImportProgress;
}>();

function recordId(date: string, scope: ApiFootballScanScope): string {
  return scope + ":" + date;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("PAMIĘĆ_WZNOWIENIA_NIEDOSTĘPNA: ta przeglądarka nie udostępnia IndexedDB."));
  }
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    let settled = false;
    try {
      request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      reject(error instanceof Error ? error : new Error("Nie można otworzyć pamięci wznowienia skanu."));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error("Nie można otworzyć pamięci wznowienia skanu."));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("PAMIĘĆ_WZNOWIENIA_ZABLOKOWANA: zamknij inną kartę MONEYBALL i spróbuj ponownie."));
    };
  });
}

function waitForTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Zapis pamięci wznowienia został przerwany."));
    transaction.onerror = () => reject(transaction.error ?? new Error("Błąd pamięci wznowienia skanu."));
  });
}

/**
 * Verifies IndexedDB write access before requesting any API-Football pages.
 * This prevents a scan from consuming provider quota when its recovery copy
 * cannot be persisted on the device.
 */
export async function assertBrowserApiFootballScanStagingAvailable(): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const probeId = PROBE_ID + ":" + Date.now() + ":" + Math.random().toString(36).slice(2);
    store.put({ id: probeId, saved_at: Date.now() });
    store.delete(probeId);
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}

export async function loadPendingBrowserApiFootballScan(
  date: string,
  scope: ApiFootballScanScope,
): Promise<BrowserOddsInput | null> {
  const id = recordId(date, scope);
  const memoryRecord = inMemoryFallback.get(id);
  if (memoryRecord) {
    const age = Date.now() - memoryRecord.saved_at;
    if (age >= 0 && age <= STAGING_TTL_MS) return memoryRecord.payload;
    inMemoryFallback.delete(id);
  }
  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch (error) {
    // Defer the unsupported-browser error until the preflight/scan guard. That
    // still prevents provider calls, but allows a free read-only D1 diagnostic
    // to explain the blocker first.
    if (error instanceof Error && error.message.includes("PAMIĘĆ_WZNOWIENIA_NIEDOSTĘPNA")) return null;
    throw error;
  }
  try {
    return await new Promise<BrowserOddsInput | null>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      let result: BrowserOddsInput | null = null;
      let readError: Error | null = null;
      const request = store.get(recordId(date, scope));
      request.onsuccess = () => {
        const record = request.result as StagedScanRecord | undefined;
        if (!record) return;
        const now = Date.now();
        const valid =
          record.date === date &&
          record.scope === scope &&
          Number.isFinite(record.saved_at) &&
          now - record.saved_at >= 0 &&
          now - record.saved_at <= STAGING_TTL_MS &&
          record.payload?.api_football_date === date &&
          record.payload?.api_football_scan_scope === scope &&
          record.payload?.api_football_source === "browser";
        if (valid) result = record.payload;
        else store.delete(recordId(date, scope));
      };
      request.onerror = () => {
        readError = request.error ?? new Error("Nie udało się odczytać zapisanego skanu.");
        try { transaction.abort(); } catch { /* transaction may already be inactive */ }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(readError ?? transaction.error ?? new Error("Odczyt pamięci wznowienia został przerwany."));
      transaction.onerror = () => reject(readError ?? transaction.error ?? new Error("Błąd odczytu pamięci wznowienia."));
    });
  } finally {
    database.close();
  }
}

export async function savePendingBrowserApiFootballScan(
  payload: BrowserOddsInput,
): Promise<void> {
  const id = recordId(payload.api_football_date, payload.api_football_scan_scope);
  const savedAt = Date.now();
  // Keep the prepared payload in memory first. If IndexedDB runs out of space
  // after provider fetch, the current page can still retry without new API calls.
  inMemoryFallback.set(id, {
    saved_at: savedAt,
    payload,
    history_progress: { ...EMPTY_HISTORY_PROGRESS, persistence_warnings: [] },
  });
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({
      id,
      date: payload.api_football_date,
      scope: payload.api_football_scan_scope,
      saved_at: savedAt,
      payload,
      history_progress: { ...EMPTY_HISTORY_PROGRESS, persistence_warnings: [] },
    } satisfies StagedScanRecord);
    await waitForTransaction(transaction);
    inMemoryFallback.delete(id);
  } finally {
    database.close();
  }
}

export async function loadPendingBrowserApiFootballHistoryProgress(
  date: string,
  scope: ApiFootballScanScope,
): Promise<BrowserApiFootballHistoryImportProgress> {
  const id = recordId(date, scope);
  const memoryRecord = inMemoryFallback.get(id);
  if (memoryRecord) return {
    ...EMPTY_HISTORY_PROGRESS,
    ...memoryRecord.history_progress,
    persistence_warnings: [...memoryRecord.history_progress.persistence_warnings],
  };

  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch (error) {
    if (error instanceof Error && error.message.includes("PAMIĘĆ_WZNOWIENIA_NIEDOSTĘPNA")) {
      return { ...EMPTY_HISTORY_PROGRESS, persistence_warnings: [] };
    }
    throw error;
  }
  try {
    return await new Promise<BrowserApiFootballHistoryImportProgress>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(id);
      let result: BrowserApiFootballHistoryImportProgress = {
        ...EMPTY_HISTORY_PROGRESS,
        persistence_warnings: [],
      };
      request.onsuccess = () => {
        const record = request.result as StagedScanRecord | undefined;
        if (record?.date === date && record.scope === scope) {
          const saved = record.history_progress;
          if (saved && Number.isSafeInteger(saved.cursor) && saved.cursor >= 0) {
            result = {
              ...EMPTY_HISTORY_PROGRESS,
              ...saved,
              persistence_warnings: Array.isArray(saved.persistence_warnings)
                ? saved.persistence_warnings.slice(0, 50)
                : [],
            };
          }
        }
      };
      request.onerror = () => {
        reject(request.error ?? new Error("Nie udało się odczytać postępu importu historii."));
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error("Odczyt postępu historii został przerwany."));
      transaction.onerror = () => reject(transaction.error ?? new Error("Błąd odczytu postępu historii."));
    });
  } finally {
    database.close();
  }
}

export async function advancePendingBrowserApiFootballHistoryProgress(
  date: string,
  scope: ApiFootballScanScope,
  next: {
    cursor: number;
    fixtures_received: number;
    eligible_fixtures: number;
    results_saved: number;
    fixtures_skipped: number;
    persistence_warnings?: BrowserApiFootballHistoryImportProgress["persistence_warnings"];
  },
): Promise<BrowserApiFootballHistoryImportProgress> {
  const id = recordId(date, scope);
  const current = await loadPendingBrowserApiFootballHistoryProgress(date, scope);
  if (!Number.isSafeInteger(next.cursor) || next.cursor < current.cursor) {
    throw new Error("HISTORY_IMPORT_CURSOR_INVALID");
  }
  const combined: BrowserApiFootballHistoryImportProgress = {
    cursor: next.cursor,
    fixtures_received: current.fixtures_received + Math.max(0, next.fixtures_received),
    eligible_fixtures: current.eligible_fixtures + Math.max(0, next.eligible_fixtures),
    results_saved: current.results_saved + Math.max(0, next.results_saved),
    fixtures_skipped: current.fixtures_skipped + Math.max(0, next.fixtures_skipped),
    persistence_warnings: [
      ...current.persistence_warnings,
      ...(next.persistence_warnings ?? []),
    ].slice(0, 50),
  };
  const existingMemory = inMemoryFallback.get(id);
  if (existingMemory) {
    inMemoryFallback.set(id, {
      ...existingMemory,
      history_progress: combined,
    });
  }

  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch (error) {
    if (error instanceof Error && error.message.includes("PAMIĘĆ_WZNOWIENIA_NIEDOSTĘPNA") && existingMemory) {
      return combined;
    }
    throw error;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => {
        const record = request.result as StagedScanRecord | undefined;
        if (!record || record.date !== date || record.scope !== scope) {
          try { transaction.abort(); } catch { /* transaction may already be inactive */ }
          reject(new Error("BRAK_ZAPISANEGO_SKANU_DO_WZNOWIENIA"));
          return;
        }
        store.put({ ...record, history_progress: combined } satisfies StagedScanRecord);
      };
      request.onerror = () => {
        try { transaction.abort(); } catch { /* transaction may already be inactive */ }
        reject(request.error ?? new Error("Nie udało się zapisać postępu importu historii."));
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error("Zapis postępu historii został przerwany."));
      transaction.onerror = () => reject(transaction.error ?? new Error("Błąd zapisu postępu historii."));
    });
    return combined;
  } finally {
    database.close();
  }
}

export async function clearPendingBrowserApiFootballScan(
  date: string,
  scope: ApiFootballScanScope,
): Promise<void> {
  const id = recordId(date, scope);
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    await waitForTransaction(transaction);
    inMemoryFallback.delete(id);
  } finally {
    database.close();
  }
}
