"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Highlighter, Undo2 } from "lucide-react";
import { getPdfJs } from "@/lib/pdfHelper";
import type { Highlight, HighlightRect } from "@/lib/supabase";
import type { AppTheme, ReaderTool } from "@/store/readerStore";

interface BaseTextSpan {
  key: string;
  str: string;
  left1x: number;
  top1x: number;
  fontSize1x: number;
  scaleX: number;
  angle: number;
}

interface PendingSelection {
  text: string;
  rects: HighlightRect[];
  popupX: number;
  popupY: number;
}

interface TextLayerProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  width: number;
  height: number;
  activeTool: ReaderTool;
  effectivePdfTheme: AppTheme;
  highlightColor: string;
  highlights: Highlight[];
  searchQuery?: string;
  touchGestureLocked?: boolean;
  onCreateHighlight: (payload: {
    pageNumber: number;
    textContent: string;
    color: string;
    rects: HighlightRect[];
  }) => Promise<void>;
  onDeleteHighlight?: (highlightId: string) => Promise<void>;
}

// Cache 1x text geometry per PDF document & page so zoom changes never re-parse or re-measure text
const baseTextCache = new WeakMap<
  PDFDocumentProxy,
  Map<number, BaseTextSpan[]>
>();

function mergeLineRects(rects: HighlightRect[]): HighlightRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.y - b.y) < 0.008 ? a.x - b.x : a.y - b.y
  );

  const merged: HighlightRect[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    const sameLine =
      Math.abs(prev.y - curr.y) < 0.01 &&
      Math.abs(prev.height - curr.height) < 0.012;
    const closeHorizontally = curr.x <= prev.x + prev.width + 0.012;

    if (sameLine && closeHorizontally) {
      const right = Math.max(prev.x + prev.width, curr.x + curr.width);
      const bottom = Math.max(prev.y + prev.height, curr.y + curr.height);
      prev.x = Math.min(prev.x, curr.x);
      prev.y = Math.min(prev.y, curr.y);
      prev.width = right - prev.x;
      prev.height = bottom - prev.y;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export function TextLayer({
  pdfDoc,
  pageNumber,
  scale,
  width,
  height,
  activeTool,
  effectivePdfTheme,
  highlightColor,
  highlights,
  searchQuery = "",
  touchGestureLocked = false,
  onCreateHighlight,
  onDeleteHighlight,
}: TextLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [baseSpans, setBaseSpans] = useState<BaseTextSpan[]>([]);
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(
    null
  );

  useEffect(() => {
    setSelectedHighlightId(null);
    setPendingSelection(null);
  }, [activeTool]);

  useEffect(() => {
    if (
      selectedHighlightId &&
      !highlights.some((h) => h.id === selectedHighlightId)
    ) {
      setSelectedHighlightId(null);
    }
  }, [highlights, selectedHighlightId]);

  useEffect(() => {
    return () => {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
      }
    };
  }, []);

  // Extract 1x text geometry only once per (pdfDoc, pageNumber)
  useEffect(() => {
    let cancelled = false;

    const docCache = baseTextCache.get(pdfDoc);
    const cached = docCache?.get(pageNumber);
    if (cached) {
      setBaseSpans(cached);
      return;
    }

    async function buildBaseTextSpans() {
      let measureCanvas: HTMLCanvasElement | null = null;
      try {
        const pdfjs = await getPdfJs();
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        if (cancelled) return;

        measureCanvas = document.createElement("canvas");
        const measureCtx = measureCanvas.getContext("2d");

        const nextSpans: BaseTextSpan[] = [];

        textContent.items.forEach((rawItem, idx) => {
          if (!("str" in rawItem) || !rawItem.str) return;

          const tx = pdfjs.Util.transform(viewport.transform, rawItem.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]);
          if (fontHeight < 1) return;

          const angle = Math.atan2(tx[1], tx[0]);
          const left1x = tx[4];
          const top1x = tx[5] - fontHeight * 0.85;
          const targetWidth = rawItem.width;

          let scaleX = 1;
          if (measureCtx && targetWidth > 0) {
            measureCtx.font = `${fontHeight}px sans-serif`;
            const measured = measureCtx.measureText(rawItem.str).width;
            if (measured > 0) {
              scaleX = targetWidth / measured;
            }
          }

          nextSpans.push({
            key: `${pageNumber}-${idx}`,
            str: rawItem.str,
            left1x,
            top1x,
            fontSize1x: fontHeight,
            scaleX,
            angle,
          });
        });

        let mapForDoc = baseTextCache.get(pdfDoc);
        if (!mapForDoc) {
          mapForDoc = new Map();
          baseTextCache.set(pdfDoc, mapForDoc);
        }
        mapForDoc.set(pageNumber, nextSpans);

        if (!cancelled) {
          setBaseSpans(nextSpans);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn(`Text layer error on page ${pageNumber}:`, err);
        }
      } finally {
        if (measureCanvas) {
          measureCanvas.width = 0;
          measureCanvas.height = 0;
        }
      }
    }

    buildBaseTextSpans();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber]);

  const normalizedSearch = searchQuery.trim().toLowerCase();

  // The text is laid out once at 1x and the whole layer is scaled with one CSS transform,
  // so a zoom change is a single style update instead of re-rendering every span.
  const spanNodes = useMemo(
    () =>
      baseSpans.map((span) => {
        const isMatch =
          normalizedSearch.length > 0 &&
          span.str.toLowerCase().includes(normalizedSearch);
        return (
          <span
            key={span.key}
            style={{
              position: "absolute",
              left: span.left1x,
              top: span.top1x,
              fontSize: span.fontSize1x,
              lineHeight: 1,
              fontFamily: "sans-serif",
              whiteSpace: "pre",
              color: "transparent",
              transformOrigin: "0 0",
              transform: `rotate(${span.angle}rad) scaleX(${span.scaleX})`,
              backgroundColor: isMatch
                ? "rgba(56, 189, 248, 0.38)"
                : "transparent",
              borderRadius: isMatch ? "2px" : undefined,
            }}
          >
            {span.str}
          </span>
        );
      }),
    [baseSpans, normalizedSearch]
  );
  const layerScale = Number.isFinite(scale) && scale > 0 ? scale : 1;

  const handleInteractionEnd = useCallback(
    async (clientX?: number, clientY?: number) => {
      if (touchGestureLocked) return;
      const container = layerRef.current;
      if (!container) return;

      const selection = window.getSelection();
      const hasTextSelection =
        selection &&
        !selection.isCollapsed &&
        selection.rangeCount > 0 &&
        selection.toString().trim().length > 0;

      // Case 1: User dragged across text to select/highlight
      if (hasTextSelection && selection) {
        setSelectedHighlightId(null);
        const text = selection.toString().trim();
        const range = selection.getRangeAt(0);
        if (!container.contains(range.commonAncestorContainer)) {
          return;
        }

        const box = container.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return;

        const rawRects = Array.from(range.getClientRects())
          .map((r) => ({
            x: Math.max(0, Math.min(1, (r.left - box.left) / box.width)),
            y: Math.max(0, Math.min(1, (r.top - box.top) / box.height)),
            width: Math.max(0, Math.min(1, r.width / box.width)),
            height: Math.max(0, Math.min(1, r.height / box.height)),
          }))
          .filter((r) => r.width > 0.002 && r.height > 0.002);

        const rects = mergeLineRects(rawRects);
        if (rects.length === 0) return;

        if (activeTool === "highlight") {
          selection.removeAllRanges();
          setPendingSelection(null);
          await onCreateHighlight({
            pageNumber,
            textContent: text,
            color: highlightColor,
            rects,
          });
        } else if (activeTool === "select") {
          const first = rects[0];
          setPendingSelection({
            text,
            rects,
            popupX: Math.min(0.82, Math.max(0.06, first.x + first.width / 2)),
            popupY: Math.max(0.03, first.y - 0.01),
          });
        }
        return;
      }

      // Case 2: Simple tap/click — check if user clicked an existing highlight
      setPendingSelection(null);
      if (clientX !== undefined && clientY !== undefined) {
        const box = container.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          const nx = (clientX - box.left) / box.width;
          const ny = (clientY - box.top) / box.height;

          const hit = [...highlights].reverse().find((hl) =>
            hl.rects.some(
              (r) =>
                nx >= r.x - 0.004 &&
                nx <= r.x + r.width + 0.004 &&
                ny >= r.y - 0.004 &&
                ny <= r.y + r.height + 0.004
            )
          );

          setSelectedHighlightId((prev) =>
            hit ? (prev === hit.id ? null : hit.id) : null
          );
        }
      }
    },
    [
      touchGestureLocked,
      activeTool,
      highlightColor,
      highlights,
      onCreateHighlight,
      pageNumber,
    ]
  );

  const handleConfirmPendingHighlight = async () => {
    if (!pendingSelection) return;
    const payload = pendingSelection;
    setPendingSelection(null);
    window.getSelection()?.removeAllRanges();
    await onCreateHighlight({
      pageNumber,
      textContent: payload.text,
      color: highlightColor,
      rects: payload.rects,
    });
  };

  const selectedHighlight = selectedHighlightId
    ? highlights.find((h) => h.id === selectedHighlightId) ?? null
    : null;

  const isDarkSurface =
    effectivePdfTheme === "dark" || effectivePdfTheme === "midnight";
  const interactive =
    !touchGestureLocked &&
    (activeTool === "select" || activeTool === "highlight");

  return (
    <div
      ref={layerRef}
      onMouseUp={(e) => handleInteractionEnd(e.clientX, e.clientY)}
      onTouchEnd={(e) => {
        if (touchGestureLocked || e.touches.length > 0) return;
        const touch = e.changedTouches[0];
        if (touchTimerRef.current) {
          clearTimeout(touchTimerRef.current);
        }
        touchTimerRef.current = setTimeout(() => {
          void handleInteractionEnd(touch?.clientX, touch?.clientY);
        }, 60);
      }}
      className="absolute inset-0 overflow-hidden"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: interactive ? "auto" : "none",
        cursor: activeTool === "highlight" ? "text" : "auto",
      }}
    >
      {/* Saved Highlight Rectangles */}
      <div className="pointer-events-none absolute inset-0">
        {highlights.map((hl) => {
          const isSelected = hl.id === selectedHighlightId;
          return hl.rects.map((rect, idx) => (
            <div
              key={`${hl.id}-${idx}`}
              title={hl.text_content}
              className="absolute rounded-[2px] transition-all"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
                backgroundColor: hl.color,
                mixBlendMode: isDarkSurface ? "screen" : "multiply",
                outline: isSelected ? "2px solid var(--accent)" : "none",
                outlineOffset: "1px",
              }}
            />
          ));
        })}
      </div>

      {/* Selectable Invisible PDF Text Spans (laid out at 1x, scaled as one unit) */}
      <div
        className="absolute left-0 top-0"
        style={{
          width: 0,
          height: 0,
          transformOrigin: "0 0",
          transform: `scale(${layerScale})`,
        }}
      >
        {spanNodes}
      </div>

      {/* Floating 1-Tap Highlight Popover in Select Mode */}
      {pendingSelection && activeTool === "select" && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleConfirmPendingHighlight}
          className="absolute z-20 -translate-x-1/2 -translate-y-full inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] shadow-lg transition-transform hover:scale-105 cursor-pointer touch-manipulation"
          style={{
            left: `${pendingSelection.popupX * 100}%`,
            top: `${pendingSelection.popupY * 100}%`,
            backgroundColor: "var(--accent)",
          }}
        >
          <Highlighter className="h-3.5 w-3.5" />
          Highlight
        </button>
      )}

      {/* Floating Remove/Undo Popover when clicking an existing Highlight */}
      {selectedHighlight &&
        selectedHighlight.rects.length > 0 &&
        onDeleteHighlight && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const id = selectedHighlight.id;
              setSelectedHighlightId(null);
              void onDeleteHighlight(id);
            }}
            className="absolute z-20 -translate-x-1/2 -translate-y-full inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-105 hover:bg-red-700 cursor-pointer touch-manipulation"
            style={{
              left: `${
                Math.min(
                  0.84,
                  Math.max(
                    0.12,
                    selectedHighlight.rects[0].x +
                      selectedHighlight.rects[0].width / 2
                  )
                ) * 100
              }%`,
              top: `${Math.max(0.04, selectedHighlight.rects[0].y - 0.01) * 100}%`,
            }}
          >
            <Undo2 className="h-3.5 w-3.5" />
            Remove Highlight
          </button>
        )}
    </div>
  );
}