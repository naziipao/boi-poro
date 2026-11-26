"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Highlighter, Undo2 } from "lucide-react";
import { getPdfJs } from "@/lib/pdfHelper";
import type { Highlight, HighlightRect } from "@/lib/supabase";
import type { AppTheme, ReaderTool } from "@/store/readerStore";

interface PositionedTextSpan {
  key: string;
  str: string;
  left: number;
  top: number;
  fontSize: number;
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
  onCreateHighlight: (payload: {
    pageNumber: number;
    textContent: string;
    color: string;
    rects: HighlightRect[];
  }) => Promise<void>;
  onDeleteHighlight?: (highlightId: string) => Promise<void>;
}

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
  onCreateHighlight,
  onDeleteHighlight,
}: TextLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [spans, setSpans] = useState<PositionedTextSpan[]>([]);
  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(
    null
  );

  // Clear selected highlight popover if tool changes or that highlight is removed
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
    let cancelled = false;

    async function buildTextSpans() {
      try {
        const pdfjs = await getPdfJs();
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const textContent = await page.getTextContent();
        if (cancelled) return;

        const measureCanvas = document.createElement("canvas");
        const measureCtx = measureCanvas.getContext("2d");

        const nextSpans: PositionedTextSpan[] = [];

        textContent.items.forEach((rawItem, idx) => {
          if (!("str" in rawItem) || !rawItem.str) return;

          const tx = pdfjs.Util.transform(viewport.transform, rawItem.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]);
          if (fontHeight < 1) return;

          const angle = Math.atan2(tx[1], tx[0]);
          const left = tx[4];
          const top = tx[5] - fontHeight * 0.85;
          const targetWidth = rawItem.width * scale;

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
            left,
            top,
            fontSize: fontHeight,
            scaleX,
            angle,
          });
        });

        setSpans(nextSpans);
      } catch (err) {
        if (!cancelled) {
          console.warn(`Text layer error on page ${pageNumber}:`, err);
        }
      }
    }

    buildTextSpans();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, scale]);

  const handleInteractionEnd = useCallback(
    async (clientX?: number, clientY?: number) => {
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
    [activeTool, highlightColor, highlights, onCreateHighlight, pageNumber]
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

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isDarkSurface =
    effectivePdfTheme === "dark" || effectivePdfTheme === "midnight";
  const interactive = activeTool === "select" || activeTool === "highlight";

  return (
    <div
      ref={layerRef}
      onMouseUp={(e) => handleInteractionEnd(e.clientX, e.clientY)}
      onTouchEnd={(e) => {
        const touch = e.changedTouches[0];
        setTimeout(
          () => handleInteractionEnd(touch?.clientX, touch?.clientY),
          60
        );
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

      {/* Selectable Invisible PDF Text Spans */}
      {spans.map((span) => {
        const isMatch =
          normalizedSearch.length > 0 &&
          span.str.toLowerCase().includes(normalizedSearch);

        return (
          <span
            key={span.key}
            style={{
              position: "absolute",
              left: `${span.left}px`,
              top: `${span.top}px`,
              fontSize: `${span.fontSize}px`,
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
      })}

      {/* Floating 1-Tap Highlight Popover in Select Mode */}
      {pendingSelection && activeTool === "select" && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleConfirmPendingHighlight}
          className="absolute z-20 -translate-x-1/2 -translate-y-full inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-105 cursor-pointer"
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
            className="absolute z-20 -translate-x-1/2 -translate-y-full inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg transition-transform hover:scale-105 hover:bg-red-700 cursor-pointer"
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