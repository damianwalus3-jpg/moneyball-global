import type { ApiFootballScanScope, BrowserOddsInput } from "./api-football-browser";

const DATABASE_NAME = "moneyball-api-football-scan-staging-v1";
const DATABASE_VERSION = 1;
const STORE_NAME = "pending-scans";
const STAGING_TTL_MS = 12 * 60 * 60 * 1000;
const PROBE_ID = "__storage_probe__";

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
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Nie można otworzyć pamięci wznowienia skanu."));
    request.onblocked = () => reject(new Error("PAMIĘĆ_WZNOWIENIA_ZABLOKOWANA: zamknij inną kartę MONEYBALL i spróbuj ponownie."));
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
    store.put({ id: PROBE_ID, saved_at: Date.now() });
    store.delete(PROBE_ID);
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}

export async function loadPendingBrowserApiFootballScan(
  date: string,
  scope: ApiFootballScanScope,
): Promise<BrowserOddsInput | null> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(recordId(date, scope));
    const record = await new Promise<StagedScanRecord | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as StagedScanRecord | undefined);
      request.onerror = () => reject(request.error ?? new Error("Nie udało się odczytać zapisanego skanu."));
    });
    if (!record) {
      await waitForTransaction(transaction);
      return null;
    }
    const valid =
      record.date === date &&
      record.scope === scope &&
      Number.isFinite(record.saved_at) &&
      Date.now() - record.saved_at >= 0 &&
      Date.now() - record.saved_at <= STAGING_TTL_MS &&
      record.payload?.api_football_date === date &&
      record.payload?.api_football_scan_scope === scope &&
      record.payload?.api_football_source === "browser";
    if (!valid) store.delete(recordId(date, scope));
    await waitForTransaction(transaction);
    return valid ? record.payload : null;
  } finally {
    database.close();
  }
}

export async function savePendingBrowserApiFootballScan(
  payload: BrowserOddsInput,
): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({
      id: recordId(payload.api_football_date, payload.api_football_scan_scope),
      date: payload.api_football_date,
      scope: payload.api_football_scan_scope,
      saved_at: Date.now(),
      payload,
    } satisfies StagedScanRecord);
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}

export async function clearPendingBrowserApiFootballScan(
  date: string,
  scope: ApiFootballScanScope,
): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(recordId(date, scope));
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
}
