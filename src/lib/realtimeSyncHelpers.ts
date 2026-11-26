import type { DrawingStroke, Highlight, StrokePoint } from "@/lib/supabase";
import type { TextAnnotation } from "@/store/readerStore";

/**
 * Inserts a new record or updates an existing record in place by `id`.
 * Ensures idempotent deduplication when local optimistic inserts meet
 * incoming Supabase Realtime `INSERT` / `UPDATE` events.
 */
export function upsertById<T extends { id: string }>(
  items: T[],
  incoming: T
): T[] {
  const index = items.findIndex((item) => item.id === incoming.id);
  if (index === -1) {
    return [...items, incoming];
  }
  const next = items.slice();
  next[index] = { ...next[index], ...incoming };
  return next;
}

/**
 * Removes an item by `id`. Returns the exact same array reference when
 * the `id` is not present so React skips redundant re-renders.
 */
export function removeById<T extends { id: string }>(
  items: T[],
  id: string
): T[] {
  if (!id) return items;
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) return items;
  const next = items.slice();
  next.splice(index, 1);
  return next;
}

/**
 * Reconciles a fresh server snapshot (e.g., after a mobile tab wakes from sleep)
 * while preserving any in-flight local optimistic IDs not yet persisted.
 */
export function reconcileSnapshot<T extends { id: string }>(
  current: T[],
  serverRows: T[],
  pendingLocalIds?: ReadonlySet<string>
): T[] {
  if (!pendingLocalIds || pendingLocalIds.size === 0) {
    return serverRows;
  }
  const serverIds = new Set(serverRows.map((r) => r.id));
  const preservedOptimistic = current.filter(
    (item) => pendingLocalIds.has(item.id) && !serverIds.has(item.id)
  );
  return preservedOptimistic.length > 0
    ? [...serverRows, ...preservedOptimistic]
    : serverRows;
}

function parseJsonArray<T>(value: unknown): T[] | null {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeHighlightRow(
  raw: Record<string, unknown> | null | undefined
): Highlight | null {
  if (!raw || typeof raw.id !== "string") return null;
  const rects = parseJsonArray<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>(raw.rects);
  if (!rects) return null;

  return {
    ...(raw as unknown as Highlight),
    id: raw.id,
    page_number: Number(raw.page_number ?? 1),
    color: typeof raw.color === "string" ? raw.color : "#fde047",
    rects,
  };
}

export function normalizeStrokeRow(
  raw: Record<string, unknown> | null | undefined
): DrawingStroke | null {
  if (!raw || typeof raw.id !== "string") return null;
  const points = parseJsonArray<StrokePoint>(raw.points);
  if (!points) return null;

  return {
    ...(raw as unknown as DrawingStroke),
    id: raw.id,
    page_number: Number(raw.page_number ?? 1),
    color: typeof raw.color === "string" ? raw.color : "#ef4444",
    stroke_width: Number(raw.stroke_width ?? 2.5),
    points,
  };
}

export function normalizeTextAnnotationRow(
  raw: Record<string, unknown> | null | undefined
): TextAnnotation | null {
  if (!raw || typeof raw.id !== "string") return null;
  if (typeof raw.text !== "string") return null;

  return {
    ...(raw as unknown as TextAnnotation),
    id: raw.id,
    page_number: Number(raw.page_number ?? 1),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    text: raw.text,
    color: typeof raw.color === "string" ? raw.color : "#18181b",
    font_size: Number(raw.font_size ?? 16),
  };
}