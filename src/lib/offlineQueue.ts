import { getOfflineDB, type QueuedRequest } from "./offlineCache";

/**
 * Makes the database client work without a connection.
 *
 * - Reads: the last good answer is remembered, and handed back when the network is down.
 * - Edits to annotations/bookmarks/reading progress: while offline they are written to a
 *   local queue, the app is told "saved", and they are sent in order when we are back online.
 *
 * Everything else (auth, Drive, uploads, library edits) goes straight through untouched.
 */

const READ_TABLES = new Set([
  "books",
  "folders",
  "reading_progress",
  "bookmarks",
  "highlights",
  "drawings",
  "text_annotations",
]);
const EDIT_TABLES = new Set([
  "bookmarks",
  "highlights",
  "drawings",
  "text_annotations",
  "books",
]);
const MAX_CACHED_TEXT = 8 * 1024 * 1024;
const SYNC_EVENT = "boi-pori-queue";

type Row = Record<string, unknown>;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function isNetworkError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return false;
  return err instanceof TypeError || (typeof navigator !== "undefined" && !navigator.onLine);
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function tableOf(url: string): string {
  const after = url.split("/rest/v1/")[1] ?? "";
  return after.split("?")[0];
}

function readKey(url: string, accept: string): string {
  return `${url}|${accept.includes("object") ? "one" : "many"}`;
}

function jsonResponse(body: unknown, status: number, one = false): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": one
        ? "application/vnd.pgrst.object+json; charset=utf-8"
        : "application/json; charset=utf-8",
    },
  });
}

// ---------- pending count (for the "syncing" notice) ----------

export async function getPendingCount(): Promise<number> {
  try {
    const db = await getOfflineDB();
    return db ? await db.count("queue") : 0;
  } catch {
    return 0;
  }
}

async function announce() {
  if (typeof window === "undefined") return;
  const pending = await getPendingCount();
  window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { pending } }));
}

export function onQueueChange(cb: (pending: number) => void): () => void {
  const handler = (e: Event) => cb((e as CustomEvent).detail.pending as number);
  window.addEventListener(SYNC_EVENT, handler);
  void getPendingCount().then(cb);
  return () => window.removeEventListener(SYNC_EVENT, handler);
}

// ---------- keeping remembered reads in step with local edits ----------

function idFilter(url: string): string | null {
  const v = new URL(url, "http://x").searchParams.get("id");
  return v && v.startsWith("eq.") ? v.slice(3) : null;
}

function bookFilter(url: string): string | null {
  const v = new URL(url, "http://x").searchParams.get("book_id");
  return v && v.startsWith("eq.") ? v.slice(3) : null;
}

async function patchRememberedReads(
  table: string,
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  rows: Row[],
  patch: Row | null
) {
  try {
    const db = await getOfflineDB();
    if (!db) return;
    const entries = await db.getAllFromIndex("api", "table", table);
    const targetId = idFilter(url);

    for (const entry of entries) {
      let data: unknown;
      try {
        data = JSON.parse(entry.text);
      } catch {
        continue;
      }
      const entryUrl = entry.key.split("|")[0];
      const entryIdFilter = idFilter(entryUrl);
      const entryBook = bookFilter(entryUrl);
      let changed = false;

      if (method === "POST" && Array.isArray(data) && !entryIdFilter) {
        for (const row of rows) {
          if (entryBook && row.book_id !== entryBook) continue;
          if (!data.some((r) => (r as Row).id === row.id)) {
            data.push(row);
            changed = true;
          }
        }
      } else if (method === "PATCH" && targetId && patch) {
        const apply = (r: Row) => {
          if (r && r.id === targetId) {
            Object.assign(r, patch);
            changed = true;
          }
        };
        if (Array.isArray(data)) data.forEach((r) => apply(r as Row));
        else if (data && typeof data === "object") apply(data as Row);
      } else if (method === "DELETE" && targetId && Array.isArray(data)) {
        const next = data.filter((r) => (r as Row).id !== targetId);
        if (next.length !== data.length) {
          data = next;
          changed = true;
        }
      }

      if (changed) {
        await db.put("api", { ...entry, text: JSON.stringify(data), at: Date.now() });
      }
    }
  } catch {
    // The remembered copy is a convenience; never fail an edit because of it
  }
}

// ---------- the fetch wrapper ----------

async function queueEdit(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  table: string,
  method: "POST" | "PATCH" | "DELETE"
): Promise<Response> {
  const url = urlOf(input);
  const headers = new Headers(init?.headers);
  const prefer = headers.get("prefer") ?? "";
  const accept = headers.get("accept") ?? "";
  const wantsRows = prefer.includes("return=representation");
  const one = accept.includes("object");
  let body = typeof init?.body === "string" ? init.body : null;

  let rows: Row[] = [];
  let patch: Row | null = null;

  if (method === "POST") {
    let parsed: unknown = [];
    try {
      parsed = body ? JSON.parse(body) : [];
    } catch {
      parsed = [];
    }
    const list = (Array.isArray(parsed) ? parsed : [parsed]) as Row[];
    rows = list.map((r) => ({
      id: newId(),
      created_at: new Date().toISOString(),
      ...r,
    }));
    // The id is kept in the queued request so the server stores the row under the same id
    body = JSON.stringify(Array.isArray(parsed) ? rows : rows[0]);
  } else if (method === "PATCH") {
    try {
      patch = body ? (JSON.parse(body) as Row) : null;
    } catch {
      patch = null;
    }
  }

  const db = await getOfflineDB();
  if (!db) throw new TypeError("Offline and no local storage available");

  // Reading progress is overwritten constantly; keep only the latest per book
  if (table === "books" && method === "PATCH") {
    const all = await db.getAll("queue");
    for (const q of all) {
      if (q.table === "books" && q.method === "PATCH" && q.url === url && q.id != null) {
        const old = q.body ? (JSON.parse(q.body) as Row) : {};
        body = JSON.stringify({ ...old, ...(patch ?? {}) });
        await db.delete("queue", q.id);
      }
    }
  }

  await db.add("queue", {
    method,
    url,
    table,
    body,
    contentType: headers.get("content-type"),
    at: Date.now(),
  } as QueuedRequest);

  await patchRememberedReads(table, method, url, rows, patch);
  void announce();

  if (method === "POST") {
    if (!wantsRows) return jsonResponse(undefined, 201);
    return jsonResponse(one ? rows[0] : rows, 201, one);
  }
  if (method === "PATCH" && wantsRows) {
    // Hand back the merged row from the remembered copy when we have it
    const id = idFilter(url);
    const key = [...(await db.getAllFromIndex("api", "table", table))].find(
      (e) => e.key.includes(`id=eq.${id}`)
    );
    if (key) {
      try {
        const data = JSON.parse(key.text);
        const row = Array.isArray(data) ? data[0] : data;
        if (row) return jsonResponse(one ? row : [row], 200, one);
      } catch {
        /* fall through */
      }
    }
    return jsonResponse(one ? {} : [], 200, one);
  }
  return jsonResponse(undefined, wantsRows ? 200 : 204);
}

export const offlineFetch: typeof fetch = async (input, init) => {
  const url = urlOf(input);
  if (typeof window === "undefined" || !url.includes("/rest/v1/")) {
    return fetch(input, init);
  }

  const method = (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  const table = tableOf(url);

  // ----- reads -----
  if (method === "GET" || method === "HEAD") {
    const accept = new Headers(init?.headers).get("accept") ?? "";
    const key = readKey(url, accept);
    const cacheable =
      method === "GET" && READ_TABLES.has(table) && !url.includes("cover_data_url");
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false && cacheable) {
        throw new TypeError("offline");
      }
      const res = await fetch(input, init);
      if (res.ok && cacheable) {
        const copy = res.clone();
        void copy.text().then(async (text) => {
          if (text.length > MAX_CACHED_TEXT) return;
          try {
            const db = await getOfflineDB();
            await db?.put("api", {
              key,
              table,
              text,
              contentType:
                copy.headers.get("content-type") ?? "application/json; charset=utf-8",
              at: Date.now(),
            });
          } catch {
            /* ignore quota errors */
          }
        });
      }
      return res;
    } catch (err) {
      if (!cacheable || !isNetworkError(err)) throw err;
      try {
        const db = await getOfflineDB();
        const hit = await db?.get("api", key);
        if (hit) {
          return new Response(hit.text, {
            status: 200,
            headers: { "content-type": hit.contentType },
          });
        }
      } catch {
        /* fall through */
      }
      throw err;
    }
  }

  // ----- edits -----
  if (
    (method === "POST" || method === "PATCH" || method === "DELETE") &&
    EDIT_TABLES.has(table) &&
    !(table === "books" && method !== "PATCH")
  ) {
    // Keep order: anything still waiting goes out before a new edit
    if (typeof navigator !== "undefined" && navigator.onLine !== false) {
      await replayQueue();
    }
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new TypeError("offline");
      }
      return await fetch(input, init);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      return queueEdit(input, init, table, method);
    }
  }

  return fetch(input, init);
};

// ---------- sending the queue when we are back online ----------

let replaying: Promise<void> | null = null;

export function replayQueue(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (replaying) return replaying;
  replaying = (async () => {
    try {
      await runReplay();
    } finally {
      replaying = null;
      void announce();
    }
  })();
  return replaying;
}

async function runReplay() {
  const db = await getOfflineDB();
  if (!db || (await db.count("queue")) === 0) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;

  const { supabase } = await import("./supabase");
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!token) return; // not signed in right now; keep everything for later

  const items = await db.getAll("queue");
  const idMap = new Map<string, string>();

  const send = (q: QueuedRequest, url: string, body: string | null, rows: boolean) => {
    const headers: Record<string, string> = {
      apikey: anon,
      Authorization: `Bearer ${token}`,
      Prefer: rows ? "return=representation" : "return=minimal",
    };
    if (q.contentType) headers["Content-Type"] = q.contentType;
    return fetch(url, { method: q.method, headers, body });
  };

  for (const q of items) {
    if (q.id == null) continue;
    let url = q.url;
    for (const [from, to] of idMap) url = url.split(`eq.${from}`).join(`eq.${to}`);

    let res: Response;
    try {
      res = await send(q, url, q.body, false);
    } catch {
      return; // still offline; try again later
    }

    if (res.ok || res.status === 409) {
      // 409 = the row is already there from an earlier, interrupted attempt
      await db.delete("queue", q.id);
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429 || res.status >= 500) {
      return; // sign-in or server trouble: keep the rest and retry later
    }

    // A 4xx on a new row may mean the database wants to choose its own id. Retry without it.
    if (q.method === "POST" && q.body) {
      try {
        const parsed = JSON.parse(q.body) as Row | Row[];
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const stripped = list.map((r) => {
          const { id: _id, ...rest } = r;
          void _id;
          return rest;
        });
        const retry = await send(
          q,
          url,
          JSON.stringify(Array.isArray(parsed) ? stripped : stripped[0]),
          true
        );
        if (retry.ok) {
          const saved = (await retry.json()) as Row[] | Row;
          const savedList = Array.isArray(saved) ? saved : [saved];
          list.forEach((r, i) => {
            const real = savedList[i]?.id;
            if (typeof r.id === "string" && typeof real === "string") idMap.set(r.id, real);
          });
        }
      } catch {
        return;
      }
    }
    // Anything else the server refuses can never succeed; drop it so it does not block the rest
    await db.delete("queue", q.id);
  }
}

export function startOfflineSync() {
  if (typeof window === "undefined") return () => {};
  const run = () => void replayQueue();
  window.addEventListener("online", run);
  const onVisible = () => {
    if (document.visibilityState === "visible") run();
  };
  document.addEventListener("visibilitychange", onVisible);
  run();
  const timer = window.setInterval(run, 30000);
  return () => {
    window.removeEventListener("online", run);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(timer);
  };
}
