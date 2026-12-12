import { supabase } from "./supabase";

/**
 * Each person's own "where I stopped" for every book.
 * It is written to this device first and then to the database, so progress made while
 * offline is not lost and is sent the next time the library or a book is opened online.
 */

export interface Progress {
  last_page: number;
  last_opened_at: string;
}

interface LocalEntry extends Progress {
  dirty: boolean;
}

const keyFor = (userId: string) => `boi_pori_progress_${userId}`;

function readLocal(userId: string): Record<string, LocalEntry> {
  try {
    return JSON.parse(window.localStorage.getItem(keyFor(userId)) ?? "{}");
  } catch {
    return {};
  }
}

function writeLocal(userId: string, data: Record<string, LocalEntry>) {
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(data));
  } catch {
    // storage full: progress simply is not remembered offline
  }
}

async function push(userId: string, bookId: string, p: Progress): Promise<boolean> {
  try {
    const { error } = await supabase.from("reading_progress").upsert(
      { user_id: userId, book_id: bookId, last_page: p.last_page, last_opened_at: p.last_opened_at },
      { onConflict: "user_id,book_id" }
    );
    return !error;
  } catch {
    return false;
  }
}

/** Sends anything that is still waiting on this device. */
export async function flushProgress(userId: string) {
  if (typeof window === "undefined" || navigator.onLine === false) return;
  const local = readLocal(userId);
  for (const [bookId, entry] of Object.entries(local)) {
    if (!entry.dirty) continue;
    if (await push(userId, bookId, entry)) {
      const fresh = readLocal(userId);
      if (fresh[bookId]?.last_opened_at === entry.last_opened_at) {
        fresh[bookId] = { ...fresh[bookId], dirty: false };
        writeLocal(userId, fresh);
      }
    }
  }
}

export async function saveProgress(userId: string, bookId: string, lastPage: number) {
  if (typeof window === "undefined") return;
  const entry: LocalEntry = {
    last_page: Math.max(1, Math.round(lastPage)),
    last_opened_at: new Date().toISOString(),
    dirty: true,
  };
  const local = readLocal(userId);
  local[bookId] = entry;
  writeLocal(userId, local);
  await flushProgress(userId);
}

/** Every book's progress for this person, newest of (database, this device) winning. */
export async function loadProgress(userId: string): Promise<Map<string, Progress>> {
  const result = new Map<string, Progress>();
  try {
    await flushProgress(userId);
    const { data } = await supabase
      .from("reading_progress")
      .select("book_id,last_page,last_opened_at")
      .eq("user_id", userId);
    for (const row of (data ?? []) as Array<Progress & { book_id: string }>) {
      result.set(row.book_id, { last_page: row.last_page, last_opened_at: row.last_opened_at });
    }
  } catch {
    // fall back to what this device remembers
  }
  const local = readLocal(userId);
  for (const [bookId, entry] of Object.entries(local)) {
    const server = result.get(bookId);
    if (!server || new Date(entry.last_opened_at) > new Date(server.last_opened_at)) {
      result.set(bookId, { last_page: entry.last_page, last_opened_at: entry.last_opened_at });
    }
  }
  return result;
}

/** Puts a person's own progress onto the shared book list. */
export function withProgress<T extends { id: string; last_page: number; last_opened_at: string | null }>(
  books: T[],
  progress: Map<string, Progress>
): T[] {
  return books.map((b) => {
    const p = progress.get(b.id);
    return { ...b, last_page: p?.last_page ?? 1, last_opened_at: p?.last_opened_at ?? null };
  });
}
