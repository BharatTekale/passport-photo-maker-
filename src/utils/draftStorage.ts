/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Local IndexedDB Auto-Save, Crash Recovery & Recent Reprint Queue (`PhotoStudioDraftsDB`).
 *
 * Persists active Passport Photo sets (including multi-photo sheets), Multi-Document
 * Scanner queues, Multi-Customer PVC Batch sheets, and the last 5 local Quick Reprint jobs
 * strictly inside the operator's browser. Includes 1-click full privacy wipe.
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

const DB_NAME = "PhotoStudioDraftsDB";
const DB_VERSION = 2;
const STORE_NAME = "workspace_drafts";
const REPRINT_STORE = "recent_reprints";
const MAX_REPRINT_JOBS = 5;
const REPRINT_EVENT = "photopdf-reprints-updated";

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
  payload: T
): Promise<void> {
  try {
    await withDraftsDb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const record: SavedDraftRecord<T> = {
            key,
            updatedAt: Date.now(),
            itemCount,
            label,
            payload,
          };
          store.put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IndexedDB write error"));
          tx.onabort = () => reject(tx.error || new Error("IndexedDB write aborted"));
        })
    );
  } catch {
    // Gracefully ignore storage quota / private mode failures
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

export async function saveReprintJob(
  job: Omit<LocalReprintJob, "id" | "createdAt" | "sizeBytes">
): Promise<void> {
  try {
    await withDraftsDb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          // Single atomic readwrite transaction eliminates race conditions between read & prune
          const tx = db.transaction(REPRINT_STORE, "readwrite");
          const store = tx.objectStore(REPRINT_STORE);
          const getReq = store.getAll();

          getReq.onsuccess = () => {
            const existing = (getReq.result as LocalReprintJob[]) || [];
            const record: LocalReprintJob = {
              ...job,
              id: `reprint-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: Date.now(),
              sizeBytes: job.blob.size,
            };

            const sortedOld = existing.sort((a, b) => b.createdAt - a.createdAt);
            const toDelete = sortedOld.slice(MAX_REPRINT_JOBS - 1).map((r) => r.id);

            store.put(record);
            for (const oldId of toDelete) {
              store.delete(oldId);
            }
          };

          getReq.onerror = () => reject(getReq.error);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IndexedDB reprint save failed"));
          tx.onabort = () => reject(tx.error || new Error("IndexedDB reprint save aborted"));
        })
    );

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(REPRINT_EVENT));
    }
  } catch {
    // Non-fatal if storage quota exceeded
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
    return records.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteReprintJob(id: string): Promise<void> {
  try {
    await withDraftsDb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(REPRINT_STORE, "readwrite");
          tx.objectStore(REPRINT_STORE).delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB reprint delete aborted"));
        })
    );
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(REPRINT_EVENT));
    }
  } catch {
    // ignore
  }
}

export async function clearAllWorkspaceDrafts(): Promise<void> {
  try {
    await withDraftsDb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE_NAME, REPRINT_STORE], "readwrite");
          tx.objectStore(STORE_NAME).clear();
          tx.objectStore(REPRINT_STORE).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error("IndexedDB clear aborted"));
        })
    );
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(REPRINT_EVENT));
    }
  } catch {
    // ignore
  }
}

export const REPRINT_SYNC_EVENT = REPRINT_EVENT;
