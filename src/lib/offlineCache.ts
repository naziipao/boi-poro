import { openDB, type DBSchema, type IDBPDatabase } from "idb";

interface BoiPoriCacheDB extends DBSchema {
  pdfs: {
    key: string;
    value: {
      driveFileId: string;
      data: ArrayBuffer;
      cachedAt: number;
    };
  };
  // Last good answer for each database read, so the library and annotations open offline
  api: {
    key: string;
    value: {
      key: string;
      table: string;
      text: string;
      contentType: string;
      at: number;
    };
    indexes: { table: string };
  };
  // Edits made while offline, sent in order once the connection is back
  queue: {
    key: number;
    value: QueuedRequest;
  };
}

export interface QueuedRequest {
  id?: number;
  method: "POST" | "PATCH" | "DELETE";
  url: string;
  table: string;
  body: string | null;
  contentType: string | null;
  at: number;
}

const DB_NAME = "boi-pori-offline-cache";
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<BoiPoriCacheDB>> | null = null;

export function getOfflineDB() {
  if (typeof window === "undefined") return null;
  if (!dbPromise) {
    dbPromise = openDB<BoiPoriCacheDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("pdfs")) {
          db.createObjectStore("pdfs", { keyPath: "driveFileId" });
        }
        if (!db.objectStoreNames.contains("api")) {
          const api = db.createObjectStore("api", { keyPath: "key" });
          api.createIndex("table", "table");
        }
        if (!db.objectStoreNames.contains("queue")) {
          db.createObjectStore("queue", { keyPath: "id", autoIncrement: true });
        }
      },
    });
  }
  return dbPromise;
}

export async function getCachedPdf(
  driveFileId: string
): Promise<ArrayBuffer | null> {
  try {
    const db = await getOfflineDB();
    if (!db) return null;
    const record = await db.get("pdfs", driveFileId);
    return record ? record.data.slice(0) : null;
  } catch {
    return null;
  }
}

export async function cachePdf(
  driveFileId: string,
  data: ArrayBuffer
): Promise<boolean> {
  try {
    const db = await getOfflineDB();
    if (!db) return false;
    await db.put("pdfs", {
      driveFileId,
      data: data.slice(0),
      cachedAt: Date.now(),
    });
    return true;
  } catch {
    // Quota errors must not stop reading; the caller decides whether it matters
    return false;
  }
}

export async function removeCachedPdf(driveFileId: string): Promise<void> {
  try {
    const db = await getOfflineDB();
    if (!db) return;
    await db.delete("pdfs", driveFileId);
  } catch {
    // Ignore
  }
}

/** Drive file ids of every PDF that is saved on this device. */
export async function listCachedPdfIds(): Promise<string[]> {
  try {
    const db = await getOfflineDB();
    if (!db) return [];
    return (await db.getAllKeys("pdfs")) as string[];
  } catch {
    return [];
  }
}

/** Forgets the saved book list, annotations and waiting edits (used when signing out). */
export async function clearOfflineUserData(): Promise<void> {
  try {
    const db = await getOfflineDB();
    if (!db) return;
    await db.clear("api");
    await db.clear("queue");
  } catch {
    // ignore
  }
}
