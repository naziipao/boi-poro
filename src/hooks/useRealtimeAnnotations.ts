"use client";

import { useEffect, useRef, useState } from "react";
import type {
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from "@supabase/supabase-js";
import {
  supabase as defaultSupabase,
  type DrawingStroke,
  type Highlight,
} from "@/lib/supabase";
import type { TextAnnotation } from "@/store/readerStore";
import {
  normalizeHighlightRow,
  normalizeStrokeRow,
  normalizeTextAnnotationRow,
  removeById,
  upsertById,
} from "@/lib/realtimeSyncHelpers";

type AnnotationRowRecord = Record<string, unknown>;
type AnnotationRealtimePayload =
  RealtimePostgresChangesPayload<AnnotationRowRecord>;

export type AnnotationListSetter<T> = (
  updater: T[] | ((prev: T[]) => T[])
) => void;

export type RealtimeSyncStatus =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "error";

export interface UseRealtimeAnnotationsOptions {
  /** Active book ID; subscription is scoped strictly to this single book */
  bookId: string | null | undefined;
  /** Current authenticated user ID for defense-in-depth payload filtering */
  userId?: string | null;
  /** Toggle real-time sync on/off without unmounting the reader */
  enabled?: boolean;
  /** Optional Supabase client override; defaults to `@/lib/supabase` */
  client?: SupabaseClient;
  /** React state setters for highlights, ink strokes, and typed text */
  setHighlights: AnnotationListSetter<Highlight>;
  setStrokes: AnnotationListSetter<DrawingStroke>;
  setTextAnnotations?: AnnotationListSetter<TextAnnotation>;
  /**
   * Optional catch-up fetcher invoked automatically when a backgrounded
   * mobile/desktop tab wakes up or reconnects after network loss.
   */
  onResync?: () => Promise<void> | void;
}

export function useRealtimeAnnotations({
  bookId,
  userId,
  enabled = true,
  client,
  setHighlights,
  setStrokes,
  setTextAnnotations,
  onResync,
}: UseRealtimeAnnotationsOptions): { status: RealtimeSyncStatus } {
  const [status, setStatus] = useState<RealtimeSyncStatus>("idle");
  const activeClient = client ?? defaultSupabase;

  const setHighlightsRef = useRef(setHighlights);
  const setStrokesRef = useRef(setStrokes);
  const setTextAnnotationsRef = useRef(setTextAnnotations);
  const onResyncRef = useRef(onResync);
  const userIdRef = useRef(userId);

  useEffect(() => {
    setHighlightsRef.current = setHighlights;
    setStrokesRef.current = setStrokes;
    setTextAnnotationsRef.current = setTextAnnotations;
    onResyncRef.current = onResync;
    userIdRef.current = userId;
  }, [setHighlights, setStrokes, setTextAnnotations, onResync, userId]);

  useEffect(() => {
    if (!enabled || !bookId) {
      setStatus("idle");
      return;
    }

    setStatus("connecting");
    let isDisposed = false;
    let hasSubscribedOnce = false;

    const matchesCurrentUser = (
      row: AnnotationRowRecord | null | undefined
    ) => {
      const currentUid = userIdRef.current;
      if (!currentUid || !row) return true;
      const rowUid = row.user_id;
      return typeof rowUid !== "string" || rowUid === currentUid;
    };

    const handleHighlightChange = (payload: AnnotationRealtimePayload) => {
      if (isDisposed) return;

      if (payload.eventType === "DELETE") {
        const deletedId =
          typeof payload.old?.id === "string" ? payload.old.id : "";
        if (deletedId) {
          setHighlightsRef.current((prev) => removeById(prev, deletedId));
        }
        return;
      }

      if (!matchesCurrentUser(payload.new)) return;
      const normalized = normalizeHighlightRow(payload.new);
      if (!normalized) return;

      setHighlightsRef.current((prev) => upsertById(prev, normalized));
    };

    const handleDrawingChange = (payload: AnnotationRealtimePayload) => {
      if (isDisposed) return;

      if (payload.eventType === "DELETE") {
        const deletedId =
          typeof payload.old?.id === "string" ? payload.old.id : "";
        if (deletedId) {
          setStrokesRef.current((prev) => removeById(prev, deletedId));
        }
        return;
      }

      if (!matchesCurrentUser(payload.new)) return;
      const normalized = normalizeStrokeRow(payload.new);
      if (!normalized) return;

      setStrokesRef.current((prev) => upsertById(prev, normalized));
    };

    const handleTextAnnotationChange = (payload: AnnotationRealtimePayload) => {
      if (isDisposed || !setTextAnnotationsRef.current) return;

      if (payload.eventType === "DELETE") {
        const deletedId =
          typeof payload.old?.id === "string" ? payload.old.id : "";
        if (deletedId) {
          setTextAnnotationsRef.current((prev) => removeById(prev, deletedId));
        }
        return;
      }

      if (!matchesCurrentUser(payload.new)) return;
      const normalized = normalizeTextAnnotationRow(payload.new);
      if (!normalized) return;

      setTextAnnotationsRef.current((prev) => upsertById(prev, normalized));
    };

    const filter = `book_id=eq.${bookId}`;
    const channel = activeClient
      .channel(`reader-annotations:${bookId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "highlights",
          filter,
        },
        handleHighlightChange
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "drawings",
          filter,
        },
        handleDrawingChange
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "text_annotations",
          filter,
        },
        handleTextAnnotationChange
      )
      .subscribe((channelStatus) => {
        if (isDisposed) return;

        if (channelStatus === "SUBSCRIBED") {
          setStatus("live");
          if (hasSubscribedOnce) {
            void onResyncRef.current?.();
          }
          hasSubscribedOnce = true;
        } else if (
          channelStatus === "TIMED_OUT" ||
          channelStatus === "CLOSED"
        ) {
          setStatus("reconnecting");
        } else if (channelStatus === "CHANNEL_ERROR") {
          setStatus("error");
        }
      });

    let lastWakeSyncAt = Date.now();
    const triggerWakeResync = () => {
      if (isDisposed) return;
      if (document.visibilityState && document.visibilityState !== "visible") {
        return;
      }
      const now = Date.now();
      if (now - lastWakeSyncAt < 2000) return;
      lastWakeSyncAt = now;
      void onResyncRef.current?.();
    };

    document.addEventListener("visibilitychange", triggerWakeResync);
    window.addEventListener("online", triggerWakeResync);

    return () => {
      isDisposed = true;
      document.removeEventListener("visibilitychange", triggerWakeResync);
      window.removeEventListener("online", triggerWakeResync);
      void activeClient.removeChannel(channel);
    };
  }, [activeClient, bookId, enabled]);

  return { status };
}