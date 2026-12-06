import { openDB, type DBSchema, type IDBPDatabase } from "idb";

/**
 * Book covers are stored as base64 data URLs in the database, which makes the
 * `books` query heavy. The library loads book details first and then fills in
 * covers; covers never change after upload, so they are cached locally and only
 * missing ones are downloaded.
 */

interface CoverDB extends DBSchema {
  covers: {
    key: string;
    value: { id: string; dataUrl: string | null; cachedAt: number };
  };
}

const DB_NAME = "boi-pori-covers";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<CoverDB>> | null = null;

function getDB() {
  if (typeof window === "undefined" || !("indexedDB" in window)) return null;
  if (!dbPromise) {
    dbPromise = openDB<CoverDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("covers")) {
          db.createObjectStore("covers", { keyPath: "id" });
        }
      },
    });
  }
  return dbPromise;
}

/** Cached covers for the given book ids. A `null` value means "known to have no cover". */
export async function getCachedCovers(
  ids: string[]
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  try {
    const db = await getDB();
    if (!db || ids.length === 0) return result;
    const wanted = new Set(ids);
    const all = await db.getAll("covers");
    for (const record of all) {
      if (wanted.has(record.id)) result.set(record.id, record.dataUrl);
    }
  } catch {
    // Cache is an optimisation only
  }
  return result;
}

export async function putCovers(
  entries: Array<{ id: string; dataUrl: string | null }>
): Promise<void> {
  try {
    const db = await getDB();
    if (!db || entries.length === 0) return;
    const tx = db.transaction("covers", "readwrite");
    const now = Date.now();
    await Promise.all([
      ...entries.map((e) =>
        tx.store.put({ id: e.id, dataUrl: e.dataUrl, cachedAt: now })
      ),
      tx.done,
    ]);
  } catch {
    // Ignore quota errors
  }
}

/** Drops cached covers of books that no longer exist. */
export async function pruneCovers(keepIds: string[]): Promise<void> {
  try {
    const db = await getDB();
    if (!db) return;
    const keep = new Set(keepIds);
    const keys = await db.getAllKeys("covers");
    const stale = keys.filter((k) => !keep.has(k));
    if (stale.length === 0) return;
    const tx = db.transaction("covers", "readwrite");
    await Promise.all([...stale.map((k) => tx.store.delete(k)), tx.done]);
  } catch {
    // Ignore
  }
}
