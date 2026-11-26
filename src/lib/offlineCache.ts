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
}

const DB_NAME = "boi-pori-offline-cache";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<BoiPoriCacheDB>> | null = null;

function getDB() {
  if (typeof window === "undefined") return null;
  if (!dbPromise) {
    dbPromise = openDB<BoiPoriCacheDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("pdfs")) {
          db.createObjectStore("pdfs", { keyPath: "driveFileId" });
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
    const db = await getDB();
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
): Promise<void> {
  try {
    const db = await getDB();
    if (!db) return;
    await db.put("pdfs", {
      driveFileId,
      data: data.slice(0),
      cachedAt: Date.now(),
    });
  } catch {
    // Ignore quota errors so reading still works without offline cache
  }
}

export async function removeCachedPdf(driveFileId: string): Promise<void> {
  try {
    const db = await getDB();
    if (!db) return;
    await db.delete("pdfs", driveFileId);
  } catch {
    // Ignore
  }
}