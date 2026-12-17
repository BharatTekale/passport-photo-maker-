/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Local IndexedDB Auto-Save, Crash Recovery & Recent Reprint Queue (`PhotoStudioDraftsDB`).
 *
 * Persists active Passport Photo sets (including multi-photo sheets), Multi-Document
 * Scanner queues, Multi-Customer PVC Batch sheets, and the last 5 local Quick Reprint jobs
 * strictly inside the operator's browser. Includes 1-click full privacy wipe, atomic
 * write-token race protection (so in-flight autosaves can never resurrect wiped drafts),
 * and persistent dismissal tracking across app reloads.
 */

export type DraftWorkspaceKey = "scanner" | "passport" | "pvc-batch" | "pvc-maker-batch";

export interface SavedDraftRecord<T = unknown> {
  key: DraftWorkspaceKey;
  updatedAt: number;
  itemCount: number;
  label: string;
  payload: T;
}

export interface DraftSummary {
  key: DraftWorkspaceKey;
  updatedAt: number;
  itemCount: number;
  label: string;
}

export interface LocalReprintJob {
  id: string;
  createdAt: number;
  category: "passport-sheet" | "pvc-sheet" | "scanned-pdf";
  title: string;
  subtitle: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  sizeBytes: number;
}

export interface DraftWriteToken {
  globalEpoch: number;
  keyEpoch: number;
}

export interface SaveWorkspaceDraftOptions {
  writeToken?: DraftWriteToken;
}

const DB_NAME = "PhotoStudioDraftsDB";
const DB_VERSION = 2;
const STORE_NAME = "workspace_drafts";
const REPRINT_STORE = "recent_reprints";
export const MAX_REPRINT_JOBS = 4;
const REPRINT_EVENT = "photopdf-reprints-updated";
const DRAFT_WIPE_CUSTOM_EVENT = "photopdf-drafts-wiped";
const DRAFT_SYNC_CUSTOM_EVENT = "photopdf-drafts-updated";
export const DISMISSED_DRAFTS_STORAGE_KEY = "sunil_xerox_dismissed_drafts_v1";

const ALL_DRAFT_KEYS: DraftWorkspaceKey[] = [
  "scanner",
  "passport",
  "pvc-batch",
  "pvc-maker-batch",
];

let globalWriteEpoch = 0;
let reprintWriteEpoch = 0;
let wipeInFlightCount = 0;
const keyWriteEpochs: Record<DraftWorkspaceKey, number> = {
  scanner: 0,
  passport: 0,
  "pvc-batch": 0,
  "pvc-maker-batch": 0,
};

function safeGetLocalStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
      return (globalThis as unknown as { localStorage?: Storage }).localStorage ?? null;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function dispatchStudioEvent(eventName: string): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(eventName));
  }
}

export function getDraftWriteToken(key: DraftWorkspaceKey): DraftWriteToken {
  return {
    globalEpoch: globalWriteEpoch,
    keyEpoch: keyWriteEpochs[key],
  };
}

export function isDraftWriteTokenValid(
  key: DraftWorkspaceKey,
  token?: DraftWriteToken
): boolean {
  if (wipeInFlightCount > 0) return false;
  if (!token) return true;
  return (
    token.globalEpoch === globalWriteEpoch &&
    token.keyEpoch === keyWriteEpochs[key]
  );
}

export function getDismissedDraftTimestamps(): Partial<Record<DraftWorkspaceKey, number>> {
  const storage = safeGetLocalStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(DISMISSED_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Partial<Record<DraftWorkspaceKey, number>> = {};
    for (const key of ALL_DRAFT_KEYS) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeDismissedDraftTimestamps(
  map: Partial<Record<DraftWorkspaceKey, number>>
): void {
  const storage = safeGetLocalStorage();
  if (!storage) return;
  try {
    const entries = Object.entries(map).filter(
      ([, v]) => typeof v === "number" && Number.isFinite(v) && v > 0
    );
    if (entries.length === 0) {
      storage.removeItem(DISMISSED_DRAFTS_STORAGE_KEY);
    } else {
      storage.setItem(DISMISSED_DRAFTS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    }
  } catch {
    // Ignore private mode / quota failures
  }
}

/**
 * Persistently dismisses the provided draft summaries so closing or reloading the app
 * never resurfaces the same saved session(s). If the operator later creates a genuinely
 * newer draft (updatedAt > dismissedAt), the recovery bar will appear again automatically.
 */
export function markDraftsDismissed(drafts: DraftSummary[]): void {
  if (!drafts || drafts.length === 0) return;
  const current = getDismissedDraftTimestamps();
  for (const draft of drafts) {
    const prev = current[draft.key] ?? 0;
    current[draft.key] = Math.max(prev, draft.updatedAt || Date.now());
  }
  writeDismissedDraftTimestamps(current);
  dispatchStudioEvent(DRAFT_SYNC_CUSTOM_EVENT);
}

export function clearDismissedDraftRecord(key?: DraftWorkspaceKey): void {
  if (!key) {
    writeDismissedDraftTimestamps({});
    return;
  }
  const current = getDismissedDraftTimestamps();
  if (key in current) {
    delete current[key];
    writeDismissedDraftTimestamps(current);
  }
}

export function filterUndismissedDrafts(drafts: DraftSummary[]): DraftSummary[] {
  if (drafts.length === 0) return [];
  const dismissed = getDismissedDraftTimestamps();
  return drafts.filter((draft) => {
    const dismissedAt = dismissed[draft.key];
    if (dismissedAt === undefined) return true;
    return draft.updatedAt > dismissedAt;
  });
}

function openDraftsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(REPRINT_STORE)) {
        db.createObjectStore(REPRINT_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open IndexedDB"));
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

async function withDraftsDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDraftsDb();
  try {
    return await fn(db);
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

export async function saveWorkspaceDraft<T>(
  key: DraftWorkspaceKey,
  label: string,
  itemCount: number,
  payload: T,
  options?: SaveWorkspaceDraftOptions
): Promise<boolean> {
  const token = options?.writeToken ?? getDraftWriteToken(key);
  if (!isDraftWriteTokenValid(key, token)) {
    return false;
  }
  const writeUpdatedAt = Date.now();
  try {
    const committed = await withDraftsDb(
      (db) =>
        new Promise<boolean>((resolve, reject) => {
          if (!isDraftWriteTokenValid(key, token)) {
            resolve(false);
            return;
          }
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const record: SavedDraftRecord<T> = {
            key,
            updatedAt: writeUpdatedAt,
            itemCount,
            label,
            payload,
          };
          store.put(record);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error("IndexedDB write error"));
          tx.onabort = () => resolve(false);
        })
    );
    if (committed) {
      if (!isDraftWriteTokenValid(key, token)) {
        // A wipe or key-clear occurred while the transaction was committing; remove
        // ONLY if the stored record is still the one written by this call.
        await withDraftsDb(
          (db) =>
            new Promise<void>((resolve) => {
              const tx = db.transaction(STORE_NAME, "readwrite");
              const store = tx.objectStore(STORE_NAME);
              const req = store.get(key);
              req.onsuccess = () => {
                const existing = req.result as SavedDraftRecord<unknown> | undefined;
                if (existing && existing.updatedAt === writeUpdatedAt) {
                  store.delete(key);
                }
              };
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
              tx.onabort = () => resolve();
            })
        ).catch(() => {});
        return false;
      }
      clearDismissedDraftRecord(key);
      dispatchStudioEvent(DRAFT_SYNC_CUSTOM_EVENT);
    }
    return committed;
  } catch {
    // Gracefully ignore storage quota / private mode failures
    return false;
  }
}

async function deleteSingleDraftRecordRaw(key: DraftWorkspaceKey): Promise<void> {
  try {
    await withDraftsDb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB delete aborted"));
        })
    );
  } catch {
    // ignore
  }
}

export async function loadWorkspaceDraft<T>(
  key: DraftWorkspaceKey
): Promise<SavedDraftRecord<T> | null> {
  try {
    return await withDraftsDb(
      (db) =>
        new Promise<SavedDraftRecord<T> | null>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(key);
          req.onsuccess = () => resolve((req.result as SavedDraftRecord<T>) || null);
          req.onerror = () => reject(req.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB read aborted"));
        })
    );
  } catch {
    return null;
  }
}

export async function listSavedDraftSummaries(): Promise<DraftSummary[]> {
  try {
    const records = await withDraftsDb(
      (db) =>
        new Promise<SavedDraftRecord[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as SavedDraftRecord[]) || []);
          req.onerror = () => reject(req.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB list aborted"));
        })
    );
    return records
      .filter((r) => r && r.itemCount > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => ({
        key: r.key,
        updatedAt: r.updatedAt,
        itemCount: r.itemCount,
        label: r.label,
      }));
  } catch {
    return [];
  }
}

export async function clearWorkspaceDraft(key: DraftWorkspaceKey): Promise<void> {
  keyWriteEpochs[key] += 1;
  clearDismissedDraftRecord(key);
  await deleteSingleDraftRecordRaw(key);
  dispatchStudioEvent(DRAFT_SYNC_CUSTOM_EVENT);
}

/**
 * Pure rolling-window pruner: given existing reprint jobs before adding 1 new job,
 * returns the IDs of the oldest overflow jobs to permanently delete so total stored
 * count never exceeds `MAX_REPRINT_JOBS` (default 4).
 */
export function selectReprintIdsToPrune(
  existing: Array<Pick<LocalReprintJob, "id" | "createdAt">>,
  keepExistingCount: number = MAX_REPRINT_JOBS - 1
): string[] {
  const safeKeep = Math.max(0, keepExistingCount);
  const sortedNewestFirst = [...existing].sort((a, b) => b.createdAt - a.createdAt);
  return sortedNewestFirst.slice(safeKeep).map((r) => r.id);
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

async function deleteReprintJobRaw(id: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await withDraftsDb(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(REPRINT_STORE, "readwrite");
        tx.objectStore(REPRINT_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("IndexedDB reprint delete failed"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB reprint delete aborted"));
      })
  );
}

export async function saveReprintJob(
  job: Omit<LocalReprintJob, "id" | "createdAt" | "sizeBytes">
): Promise<boolean> {
  if (wipeInFlightCount > 0) return false;
  const globalEpochAtStart = globalWriteEpoch;
  const reprintEpochAtStart = reprintWriteEpoch;
  let writtenRecordId: string | null = null;
  try {
    const committed = await withDraftsDb(
      (db) =>
        new Promise<boolean>((resolve, reject) => {
          if (
            wipeInFlightCount > 0 ||
            globalEpochAtStart !== globalWriteEpoch ||
            reprintEpochAtStart !== reprintWriteEpoch
          ) {
            resolve(false);
            return;
          }
          // Single atomic readwrite transaction eliminates race conditions between read & prune
          const tx = db.transaction(REPRINT_STORE, "readwrite");
          const store = tx.objectStore(REPRINT_STORE);
          const getReq = store.getAll();

          getReq.onsuccess = () => {
            const existing = (getReq.result as LocalReprintJob[]) || [];
            // Guarantee strictly monotonic timestamp so the newest export is always #1
            // and the oldest 4th job is deterministically pruned even within the same millisecond.
            const maxExistingTs = existing.reduce(
              (maxTs, item) => Math.max(maxTs, item.createdAt || 0),
              0
            );
            const createdAt = Math.max(Date.now(), maxExistingTs + 1);
            const record: LocalReprintJob = {
              ...job,
              id: `reprint-${createdAt}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt,
              sizeBytes: job.blob.size,
            };
            writtenRecordId = record.id;

            const toDelete = selectReprintIdsToPrune(existing, MAX_REPRINT_JOBS - 1);

            store.put(record);
            for (const oldId of toDelete) {
              store.delete(oldId);
            }
          };

          getReq.onerror = () => reject(getReq.error);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error("IndexedDB reprint save failed"));
          tx.onabort = () => resolve(false);
        })
    );

    if (committed) {
      if (
        globalEpochAtStart !== globalWriteEpoch ||
        reprintEpochAtStart !== reprintWriteEpoch
      ) {
        if (writtenRecordId) {
          await deleteReprintJobRaw(writtenRecordId);
        }
        return false;
      }
      dispatchStudioEvent(REPRINT_EVENT);
    }
    return committed;
  } catch {
    // Non-fatal if storage quota exceeded
    return false;
  }
}

export async function listReprintJobs(): Promise<LocalReprintJob[]> {
  try {
    const records = await withDraftsDb(
      (db) =>
        new Promise<LocalReprintJob[]>((resolve, reject) => {
          const tx = db.transaction(REPRINT_STORE, "readonly");
          const req = tx.objectStore(REPRINT_STORE).getAll();
          req.onsuccess = () => resolve((req.result as LocalReprintJob[]) || []);
          req.onerror = () => reject(req.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB reprint list aborted"));
        })
    );
    return records
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_REPRINT_JOBS);
  } catch {
    return [];
  }
}

export async function deleteReprintJob(id: string): Promise<void> {
  await deleteReprintJobRaw(id);
  dispatchStudioEvent(REPRINT_EVENT);
}

export async function clearAllReprintJobs(): Promise<void> {
  reprintWriteEpoch += 1;
  try {
    if (isIndexedDbAvailable()) {
      await withDraftsDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(REPRINT_STORE, "readwrite");
            tx.objectStore(REPRINT_STORE).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error("IndexedDB reprint clear failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB reprint clear aborted"));
          })
      );
    }
  } finally {
    reprintWriteEpoch += 1;
    dispatchStudioEvent(REPRINT_EVENT);
  }
}

export async function clearAllWorkspaceDrafts(): Promise<void> {
  // Immediately invalidate every in-flight autosave across all workspaces before touching IndexedDB.
  globalWriteEpoch += 1;
  reprintWriteEpoch += 1;
  for (const key of ALL_DRAFT_KEYS) {
    keyWriteEpochs[key] += 1;
  }
  wipeInFlightCount += 1;

  try {
    if (isIndexedDbAvailable()) {
      await withDraftsDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction([STORE_NAME, REPRINT_STORE], "readwrite");
            tx.objectStore(STORE_NAME).clear();
            tx.objectStore(REPRINT_STORE).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error("IndexedDB clear failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB clear aborted"));
          })
      );
    }
    // Only clear dismissal markers and broadcast the wipe once storage deletion succeeded.
    clearDismissedDraftRecord();
    dispatchStudioEvent(DRAFT_WIPE_CUSTOM_EVENT);
  } finally {
    wipeInFlightCount = Math.max(0, wipeInFlightCount - 1);
    globalWriteEpoch += 1;
    reprintWriteEpoch += 1;
    for (const key of ALL_DRAFT_KEYS) {
      keyWriteEpochs[key] += 1;
    }
    dispatchStudioEvent(REPRINT_EVENT);
    dispatchStudioEvent(DRAFT_SYNC_CUSTOM_EVENT);
  }
}

export const REPRINT_SYNC_EVENT = REPRINT_EVENT;
export const DRAFT_WIPE_EVENT = DRAFT_WIPE_CUSTOM_EVENT;
export const DRAFT_SYNC_EVENT = DRAFT_SYNC_CUSTOM_EVENT;
