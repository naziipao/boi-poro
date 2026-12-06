"use client";

import { useSyncExternalStore } from "react";
import { downloadPdfFromDrive } from "./storage";
import { listCachedPdfIds, removeCachedPdf } from "./offlineCache";
import { getPdfJs } from "./pdfHelper";
import { BOOK_LIST_COLUMNS, supabase, type Book } from "./supabase";

/** Which books are saved on this device, which are downloading, and whether we are online. */
interface OfflineState {
  online: boolean;
  saved: ReadonlySet<string>; // drive file ids
  progress: Readonly<Record<string, number>>; // drive file id -> percent while saving
}

let state: OfflineState = {
  online: true,
  saved: new Set(),
  progress: {},
};
const listeners = new Set<() => void>();
let started = false;

function set(next: Partial<OfflineState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

async function refreshSaved() {
  set({ saved: new Set(await listCachedPdfIds()) });
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  set({ online: navigator.onLine !== false });
  window.addEventListener("online", () => set({ online: true }));
  window.addEventListener("offline", () => set({ online: false }));
  void refreshSaved();
}

function subscribe(cb: () => void) {
  start();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = (): OfflineState => ({
  online: true,
  saved: new Set(),
  progress: {},
});

export function useOfflineState(): OfflineState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Asks the app-cache worker to keep a page (and its scripts) so it opens offline. */
function cachePageForOffline(url: string) {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "cache-pages", urls: [url] });
  } catch {
    // no service worker (older browser / dev mode): the PDF itself is still saved
  }
}

/** Downloads the PDF and everything the reader needs so the book opens with no connection. */
export async function saveBookOffline(book: Book): Promise<void> {
  const id = book.drive_file_id;
  if (state.progress[id] !== undefined) return;
  set({ progress: { ...state.progress, [id]: 0 } });
  try {
    // Ask the browser not to throw the saved books away when it is short of space
    void navigator.storage?.persist?.();

    await downloadPdfFromDrive(
      id,
      (pct) => {
        set({ progress: { ...state.progress, [id]: pct } });
      },
      { mustSaveOffline: true }
    );
    // The PDF is safely on the device now. Everything below only makes the reader page
    // and notes available offline too, so a hiccup there must not report a failed save.
    await saveExtras(book).catch((err) => console.warn("Offline extras skipped:", err));
  } finally {
    const { [id]: _done, ...rest } = state.progress;
    void _done;
    set({ progress: rest });
    await refreshSaved();
  }
}

async function saveExtras(book: Book): Promise<void> {
  {
    // Remember the book details and annotations (same queries the reader makes)
    await Promise.all([
      supabase.from("books").select(BOOK_LIST_COLUMNS).eq("id", book.id).single(),
      supabase
        .from("bookmarks")
        .select("*")
        .eq("book_id", book.id)
        .order("page_number", { ascending: true }),
      supabase
        .from("highlights")
        .select("*")
        .eq("book_id", book.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("drawings")
        .select("*")
        .eq("book_id", book.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("text_annotations")
        .select("*")
        .eq("book_id", book.id)
        .order("created_at", { ascending: true }),
    ]);

    await getPdfJs().catch(() => {});
    cachePageForOffline(`/read/${book.id}`);
    cachePageForOffline("/");
  }
}

export async function removeBookOffline(book: Book): Promise<void> {
  await removeCachedPdf(book.drive_file_id);
  await refreshSaved();
}

/** Called after a book is opened online, so its reader page is kept for offline too. */
export function rememberOpenedBook(bookId: string) {
  cachePageForOffline(`/read/${bookId}`);
}

export function warmAppShell() {
  cachePageForOffline("/");
  void getPdfJs().catch(() => {});
}
