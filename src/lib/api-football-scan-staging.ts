import type { ApiFootballScanScope, BrowserOddsInput } from "./api-football-browser";

const DATABASE_NAME = "moneyball-api-football-scan-staging-v1";
const DATABASE_VERSION = 1;
const STORE_NAME = "pending-scans";
const STAGING_TTL_MS = 12 * 60 * 60 * 1000;
const PROBE_ID = "__storage_probe__";
const inMemoryFallback = new Map<string, { saved_at: number; payload: BrowserOddsInput }>();

interface StagedScanRecord {
  id: string;
  date: string;
  scope: ApiFootballScanScope;
  saved_at: number;
  payload: BrowserOddsInput;
}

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
  inMemoryFallback.set(id, { saved_at: savedAt, payload });
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({
      id,
      date: payload.api_football_date,
      scope: payload.api_football_scan_scope,
      saved_at: savedAt,
      payload,
    } satisfies StagedScanRecord);
    await waitForTransaction(transaction);
    inMemoryFallback.delete(id);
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
