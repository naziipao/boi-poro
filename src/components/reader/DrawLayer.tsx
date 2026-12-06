"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ClipboardPaste,
  Copy,
  Layers,
  Maximize2,
  Minimize2,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type { DrawingStroke, Highlight, StrokePoint } from "@/lib/supabase";
import {
  SAFETY_MARGIN,
  covers,
  findScrollParent,
  getRenderBudget,
  isLiveZooming,
  planTile,
  visibleRegion,
  type Rect,
} from "@/lib/pageRegion";
import {
  useReaderStore,
  type CopiedStroke,
  type CopiedTextAnnotation,
  type ReaderTool,
  type TextAnnotation,
} from "@/store/readerStore";

const ANNOTATION_POPUP_COLORS = [
  { label: "Red", value: "#ef4444" },
  { label: "Blue", value: "#3b82f6" },
  { label: "Green", value: "#10b981" },
  { label: "Amber", value: "#f59e0b" },
  { label: "Violet", value: "#8b5cf6" },
  { label: "Ink", value: "#18181b" },
];

interface DrawLayerProps {
  pageNumber: number;
  width: number;
  height: number;
  activeTool: ReaderTool;
  penColor: string;
  penWidth: number;
  strokes: DrawingStroke[];
  highlights?: Highlight[];
  textAnnotations?: TextAnnotation[];
  selectedStrokeId?: string | null;
  touchGestureLocked?: boolean;
  onSelectStroke?: (strokeId: string | null) => void;
  onCreateStroke: (payload: {
    pageNumber: number;
    color: string;
    strokeWidth: number;
    points: StrokePoint[];
  }) => Promise<DrawingStroke | null>;
  onUpdateStroke: (
    strokeId: string,
    updates: { color?: string; points?: StrokePoint[] }
  ) => Promise<void>;
  onDeleteStroke: (strokeId: string) => Promise<void>;
  onDeleteHighlight?: (highlightId: string) => Promise<void>;
  onCreateTextAnnotation?: (payload: {
    pageNumber: number;
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
  }) => Promise<TextAnnotation | null>;
  onUpdateTextAnnotation?: (
    id: string,
    updates: {
      x?: number;
      y?: number;
      text?: string;
      color?: string;
      font_size?: number;
    }
  ) => Promise<void>;
  onDeleteTextAnnotation?: (id: string) => Promise<void>;
}

interface WorkingStrokeEntry {
  tempId: string;
  originalId: string;
  stroke: DrawingStroke;
  modified: boolean;
}

interface NormalizedRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface ActiveTextDraft {
  id: string | null; // null = creating new, string = editing existing
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  text: string;
  color: string;
  fontSize: number;
}

function drawSmoothPath(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  width: number,
  height: number,
  color: string,
  lineWidth: number,
  offsetX = 0,
  offsetY = 0
) {
  if (points.length === 0) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(
      (points[0].x + offsetX) * width,
      (points[0].y + offsetY) * height,
      lineWidth / 2,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo((points[0].x + offsetX) * width, (points[0].y + offsetY) * height);

  for (let i = 1; i < points.length - 1; i++) {
    const midX = ((points[i].x + points[i + 1].x) / 2 + offsetX) * width;
    const midY = ((points[i].y + points[i + 1].y) / 2 + offsetY) * height;
    ctx.quadraticCurveTo(
      (points[i].x + offsetX) * width,
      (points[i].y + offsetY) * height,
      midX,
      midY
    );
  }

  const last = points[points.length - 1];
  ctx.lineTo((last.x + offsetX) * width, (last.y + offsetY) * height);
  ctx.stroke();
  ctx.restore();
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function isNearStroke(
  px: number,
  py: number,
  stroke: DrawingStroke,
  width: number,
  height: number,
  thresholdPx = 14
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return (
      Math.hypot(px - pts[0].x * width, py - pts[0].y * height) <= thresholdPx
    );
  }
  for (let i = 1; i < pts.length; i++) {
    const d = distPointToSegment(
      px,
      py,
      pts[i - 1].x * width,
      pts[i - 1].y * height,
      pts[i].x * width,
      pts[i].y * height
    );
    if (d <= thresholdPx) return true;
  }
  return false;
}

function getStrokeBounds(points: StrokePoint[]): NormalizedRect {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function rectsOverlap(a: NormalizedRect, b: NormalizedRect): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY
  );
}

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rect: NormalizedRect
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const checks: [number, number][] = [
    [-dx, ax - rect.minX],
    [dx, rect.maxX - ax],
    [-dy, ay - rect.minY],
    [dy, rect.maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function strokeIntersectsRect(
  stroke: DrawingStroke,
  rect: NormalizedRect
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return (
      pts[0].x >= rect.minX &&
      pts[0].x <= rect.maxX &&
      pts[0].y >= rect.minY &&
      pts[0].y <= rect.maxY
    );
  }
  for (let i = 1; i < pts.length; i++) {
    if (
      segmentIntersectsRect(
        pts[i - 1].x,
        pts[i - 1].y,
        pts[i].x,
        pts[i].y,
        rect
      )
    ) {
      return true;
    }
  }
  return false;
}

function resampleStrokePoints(
  points: StrokePoint[],
  width: number,
  height: number,
  maxStepPx = 3.5
): StrokePoint[] {
  if (points.length <= 1) return points;
  const out: StrokePoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dist = Math.hypot((b.x - a.x) * width, (b.y - a.y) * height);
    if (dist > maxStepPx) {
      const steps = Math.ceil(dist / maxStepPx);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
        });
      }
    }
    out.push(b);
  }
  return out;
}

function splitPointsByEraserSegment(
  points: StrokePoint[],
  width: number,
  height: number,
  axPx: number,
  ayPx: number,
  bxPx: number,
  byPx: number,
  radiusPx: number
): { fragments: StrokePoint[][]; touched: boolean } {
  const b = getStrokeBounds(points);
  const segMinX = Math.min(axPx, bxPx) - radiusPx - 4;
  const segMaxX = Math.max(axPx, bxPx) + radiusPx + 4;
  const segMinY = Math.min(ayPx, byPx) - radiusPx - 4;
  const segMaxY = Math.max(ayPx, byPx) + radiusPx + 4;

  if (
    b.maxX * width < segMinX ||
    b.minX * width > segMaxX ||
    b.maxY * height < segMinY ||
    b.minY * height > segMaxY
  ) {
    return { fragments: [points], touched: false };
  }

  const dense = resampleStrokePoints(points, width, height, 3.5);
  const fragments: StrokePoint[][] = [];
  let current: StrokePoint[] = [];
  let touched = false;

  for (const p of dense) {
    const d = distPointToSegment(
      p.x * width,
      p.y * height,
      axPx,
      ayPx,
      bxPx,
      byPx
    );
    if (d <= radiusPx) {
      touched = true;
      if (current.length > 0) {
        fragments.push(current);
        current = [];
      }
    } else {
      current.push(p);
    }
  }
  if (current.length > 0) {
    fragments.push(current);
  }

  if (!touched) {
    return { fragments: [points], touched: false };
  }

  const minLen = points.length === 1 ? 1 : 2;
  const cleaned = fragments.filter((f) => f.length >= minLen);
  return { fragments: cleaned, touched: true };
}

function buildSvgPath(
  points: StrokePoint[],
  width: number,
  height: number
): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const cx = points[0].x * width;
    const cy = points[0].y * height;
    return `M ${cx} ${cy} L ${cx + 0.1} ${cy + 0.1}`;
  }
  const commands = [`M ${points[0].x * width} ${points[0].y * height}`];
  for (let i = 1; i < points.length; i++) {
    commands.push(`L ${points[i].x * width} ${points[i].y * height}`);
  }
  return commands.join(" ");
}

export function DrawLayer({
  pageNumber,
  width,
  height,
  activeTool,
  penColor,
  penWidth,
  strokes,
  highlights = [],
  textAnnotations = [],
  touchGestureLocked = false,
  onSelectStroke,
  onCreateStroke,
  onUpdateStroke,
  onDeleteStroke,
  onDeleteHighlight,
  onCreateTextAnnotation,
  onUpdateTextAnnotation,
  onDeleteTextAnnotation,
}: DrawLayerProps) {
  const {
    textColor,
    textFontSize,
    eraserMode,
    eraserSize,
    selectedPage,
    selectedStrokeIds,
    selectedTextIds,
    toggleSelectedStroke,
    toggleSelectedText,
    setGroupSelection,
    clearAllSelections,
    copiedStrokes,
    copiedTexts,
    copiedFromPage,
    pasteRequestNonce,
    setCopiedItems,
    clearCopiedStrokes,
  } = useReaderStore(
    useShallow((s) => ({
      textColor: s.textColor,
      textFontSize: s.textFontSize,
      eraserMode: s.eraserMode,
      eraserSize: s.eraserSize,
      selectedPage: s.selectedPage,
      selectedStrokeIds: s.selectedStrokeIds,
      selectedTextIds: s.selectedTextIds,
      toggleSelectedStroke: s.toggleSelectedStroke,
      toggleSelectedText: s.toggleSelectedText,
      setGroupSelection: s.setGroupSelection,
      clearAllSelections: s.clearAllSelections,
      copiedStrokes: s.copiedStrokes,
      copiedTexts: s.copiedTexts,
      copiedFromPage: s.copiedFromPage,
      pasteRequestNonce: s.pasteRequestNonce,
      setCopiedItems: s.setCopiedItems,
      clearCopiedStrokes: s.clearCopiedStrokes,
    }))
  );
  // Only re-render when this page gains or loses "current page" status
  const isCurrentPage = useReaderStore((s) => s.currentPage === pageNumber);

  const containerRef = useRef<HTMLDivElement>(null);
  // Invisible, page-sized surface that receives pen / eraser / lasso pointer events
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Where the strokes are actually painted (only the on-screen part of the page)
  const paintRef = useRef<HTMLCanvasElement>(null);
  const paintStateRef = useRef<{
    region: Rect;
    dpr: number;
    full: boolean;
    width: number;
    height: number;
  } | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const textBoxElsRef = useRef(new Map<string, HTMLDivElement>());

  const isDrawingRef = useRef(false);
  const pointerDownClientRef = useRef<{ x: number; y: number } | null>(null);
  const currentPointsRef = useRef<StrokePoint[]>([]);
  const erasingStrokeIdsRef = useRef(new Set<string>());
  const erasingHighlightIdsRef = useRef(new Set<string>());

  // Partial / pixel eraser live working state
  const pixelWorkingRef = useRef<WorkingStrokeEntry[] | null>(null);
  const lastPixelPosRef = useRef<{ x: number; y: number } | null>(null);
  const pixelTouchedOriginalsRef = useRef(new Set<string>());
  const [eraserCursor, setEraserCursor] = useState<{
    x: number;
    y: number;
  } | null>(null);

  // Marquee selection / Area eraser box
  const marqueeStartRef = useRef<{
    x: number;
    y: number;
    shiftKey: boolean;
  } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<NormalizedRect | null>(null);

  // Active inline text box editor
  const [textDraft, setTextDraft] = useState<ActiveTextDraft | null>(null);
  const committingDraftRef = useRef(false);

  // Popup UI states
  const [popupWidth, setPopupWidth] = useState<number>(300);
  const [viewportTick, setViewportTick] = useState<number>(0);
  const [isPopupExpanded, setIsPopupExpanded] = useState<boolean>(true);
  const [multiSelectMode, setMultiSelectMode] = useState<boolean>(false);
  const [justCopied, setJustCopied] = useState<boolean>(false);

  // Right-click paste popover
  const [pasteMenuPos, setPasteMenuPos] = useState<{
    xPx: number;
    yPx: number;
    nx: number;
    ny: number;
  } | null>(null);

  // Live drag offset for selected group (strokes + texts)
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({
    dx: 0,
    dy: 0,
  });
  const isDraggingGroupRef = useRef(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    bounds: NormalizedRect;
  } | null>(null);
  const latestDragOffsetRef = useRef<{ dx: number; dy: number }>({
    dx: 0,
    dy: 0,
  });

  // Active selections on THIS page
  const pageSelectedStrokeIds = useMemo(
    () => (selectedPage === pageNumber ? selectedStrokeIds : []),
    [selectedPage, pageNumber, selectedStrokeIds]
  );

  const pageSelectedTextIds = useMemo(
    () => (selectedPage === pageNumber ? selectedTextIds : []),
    [selectedPage, pageNumber, selectedTextIds]
  );

  const selectedStrokes = useMemo(() => {
    if (pageSelectedStrokeIds.length === 0) return [];
    const idSet = new Set(pageSelectedStrokeIds);
    return strokes.filter((s) => idSet.has(s.id));
  }, [strokes, pageSelectedStrokeIds]);

  const selectedTexts = useMemo(() => {
    if (pageSelectedTextIds.length === 0) return [];
    const idSet = new Set(pageSelectedTextIds);
    return textAnnotations.filter((t) => idSet.has(t.id));
  }, [textAnnotations, pageSelectedTextIds]);

  const totalSelectedCount = selectedStrokes.length + selectedTexts.length;
  const totalCopiedCount = copiedStrokes.length + copiedTexts.length;

  const getTextBounds = useCallback(
    (item: TextAnnotation): NormalizedRect => {
      const el = textBoxElsRef.current.get(item.id);
      if (el && width > 0 && height > 0 && el.offsetWidth > 0) {
        const wNorm = el.offsetWidth / width;
        const hNorm = el.offsetHeight / height;
        return {
          minX: item.x,
          minY: item.y,
          maxX: Math.min(1, item.x + wNorm),
          maxY: Math.min(1, item.y + hNorm),
        };
      }
      const lines = item.text.split("\n");
      const maxChars = Math.max(1, ...lines.map((l) => l.length));
      const scaleFactor = width > 0 ? width / 800 : 1;
      const fontPx = item.font_size * scaleFactor;
      const estW =
        width > 0
          ? Math.min(0.85, (maxChars * fontPx * 0.58 + 12) / width)
          : 0.15;
      const estH =
        height > 0
          ? Math.min(0.85, (lines.length * fontPx * 1.35 + 8) / height)
          : 0.04;
      return {
        minX: item.x,
        minY: item.y,
        maxX: Math.min(1, item.x + estW),
        maxY: Math.min(1, item.y + estH),
      };
    },
    [width, height]
  );

  const getCombinedBounds = useCallback(
    (
      strokeList: { points: StrokePoint[] }[],
      textList: TextAnnotation[]
    ): NormalizedRect => {
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      let hasAny = false;

      for (const s of strokeList) {
        for (const p of s.points) {
          hasAny = true;
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }

      for (const t of textList) {
        hasAny = true;
        const tb = getTextBounds(t);
        if (tb.minX < minX) minX = tb.minX;
        if (tb.minY < minY) minY = tb.minY;
        if (tb.maxX > maxX) maxX = tb.maxX;
        if (tb.maxY > maxY) maxY = tb.maxY;
      }

      return hasAny
        ? { minX, minY, maxX, maxY }
        : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    },
    [getTextBounds]
  );

  const syncLegacySelect = useCallback(
    (strokeIds: string[]) => {
      onSelectStroke?.(strokeIds[0] ?? null);
    },
    [onSelectStroke]
  );

  const selectGroup = useCallback(
    (strokeIds: string[], textIds: string[]) => {
      const hasAny = strokeIds.length > 0 || textIds.length > 0;
      setGroupSelection(hasAny ? pageNumber : null, strokeIds, textIds);
      syncLegacySelect(strokeIds);
    },
    [pageNumber, setGroupSelection, syncLegacySelect]
  );

  // Reset drag & multi-select mode when selection clears
  useEffect(() => {
    setDragOffset({ dx: 0, dy: 0 });
    latestDragOffsetRef.current = { dx: 0, dy: 0 };
    isDraggingGroupRef.current = false;
    if (totalSelectedCount === 0) {
      setMultiSelectMode(false);
    }
  }, [totalSelectedCount]);

  // Measure actual popup width whenever content or expand/squeeze changes
  useLayoutEffect(() => {
    if (totalSelectedCount === 0 || !popupRef.current) return;
    const measured = popupRef.current.offsetWidth;
    if (measured > 0 && Math.abs(measured - popupWidth) > 1) {
      setPopupWidth(measured);
    }
  }, [
    totalSelectedCount,
    selectedTexts.length,
    isPopupExpanded,
    multiSelectMode,
    justCopied,
    width,
    popupWidth,
  ]);

  // Auto-focus inline text editor when opened
  useEffect(() => {
    if (!textDraft) return;
    const frame = requestAnimationFrame(() => {
      const el = textEditorRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [textDraft?.id, textDraft?.x, textDraft?.y]);

  // Sync toolbar textColor / textFontSize into active draft if user adjusts them while typing
  useEffect(() => {
    setTextDraft((prev) =>
      prev ? { ...prev, color: textColor, fontSize: textFontSize } : null
    );
  }, [textColor, textFontSize]);

  // Recalculate visible horizontal bounds on scroll / resize
  useEffect(() => {
    if (totalSelectedCount === 0) return;
    const scrollParent = containerRef.current?.closest(".overflow-auto");
    const bump = () => setViewportTick((t) => t + 1);

    scrollParent?.addEventListener("scroll", bump, { passive: true });
    window.addEventListener("resize", bump);
    return () => {
      scrollParent?.removeEventListener("scroll", bump);
      window.removeEventListener("resize", bump);
    };
  }, [totalSelectedCount]);

  // Close right-click paste menu on outside click
  useEffect(() => {
    if (!pasteMenuPos) return;
    const close = () => setPasteMenuPos(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [pasteMenuPos]);

  const redrawAll = useCallback(() => {
    const canvas = paintRef.current;
    const container = containerRef.current;
    if (!canvas || !container || width <= 0 || height <= 0) return;

    const strokesToDraw = pixelWorkingRef.current
      ? pixelWorkingRef.current.map((w) => w.stroke)
      : strokes;
    const hasLiveStroke = currentPointsRef.current.length > 0;

    // Nothing to paint: give the backing store back instead of holding a page-sized bitmap.
    if (strokesToDraw.length === 0 && !hasLiveStroke) {
      if (canvas.width !== 0 || canvas.height !== 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      paintStateRef.current = null;
      return;
    }

    const budget = getRenderBudget();
    let dpr = Math.min(window.devicePixelRatio || 1, budget.maxDpr);
    let region: Rect = { x: 0, y: 0, w: width, h: height };
    let full =
      width * height * dpr * dpr <= budget.fullPixels &&
      width * dpr <= budget.maxDim &&
      height * dpr <= budget.maxDim;

    if (!full) {
      const scroller = findScrollParent(container);
      const prev = paintStateRef.current;
      let reused = false;
      // Keep the current tile while it still covers the screen (cheap incremental redraws)
      if (prev && !prev.full && prev.width === width && prev.height === height) {
        const need = visibleRegion(container, scroller, width, height, SAFETY_MARGIN);
        if (!need || covers(prev.region, need)) {
          region = prev.region;
          dpr = prev.dpr;
          reused = true;
        }
      }
      if (!reused) {
        const plan = planTile(container, scroller, width, height, dpr, budget);
        if (!plan) {
          // Page is nowhere near the screen yet; the scroll listener repaints it later.
          if (canvas.width !== 0 || canvas.height !== 0) {
            canvas.width = 0;
            canvas.height = 0;
          }
          paintStateRef.current = null;
          return;
        }
        region = plan.region;
        dpr = plan.dpr;
        if (region.w >= width && region.h >= height) full = true;
      }
    } else {
      dpr = Math.max(0.5, dpr);
    }

    const pixelW = Math.max(1, Math.ceil(region.w * dpr));
    const pixelH = Math.max(1, Math.ceil(region.h * dpr));
    // Only touch the bitmap size when it really changed: assigning width clears and reallocates it.
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    canvas.style.left = `${region.x}px`;
    canvas.style.top = `${region.y}px`;
    canvas.style.width = `${region.w}px`;
    canvas.style.height = `${region.h}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelW, pixelH);
    // Page css coordinates -> tile pixels
    ctx.setTransform(dpr, 0, 0, dpr, -region.x * dpr, -region.y * dpr);

    const scaleFactor = width / 800;
    const selectedSet = new Set(pageSelectedStrokeIds);

    for (const stroke of strokesToDraw) {
      const isSelected = selectedSet.has(stroke.id);
      const ox = isSelected ? dragOffset.dx : 0;
      const oy = isSelected ? dragOffset.dy : 0;

      if (isSelected && totalSelectedCount > 1) {
        drawSmoothPath(
          ctx,
          stroke.points,
          width,
          height,
          "rgba(99, 102, 241, 0.28)",
          Math.max(5, stroke.stroke_width * scaleFactor + 6),
          ox,
          oy
        );
      }

      drawSmoothPath(
        ctx,
        stroke.points,
        width,
        height,
        stroke.color,
        Math.max(1.2, stroke.stroke_width * scaleFactor),
        ox,
        oy
      );
    }

    if (hasLiveStroke) {
      drawSmoothPath(
        ctx,
        currentPointsRef.current,
        width,
        height,
        penColor,
        Math.max(1.2, penWidth * scaleFactor)
      );
    }

    paintStateRef.current = { region, dpr, full, width, height };
  }, [
    width,
    height,
    strokes,
    pageSelectedStrokeIds,
    totalSelectedCount,
    dragOffset,
    penColor,
    penWidth,
  ]);

  // Keep the newest redraw reachable from the scroll listener below
  const redrawRef = useRef(redrawAll);
  redrawRef.current = redrawAll;
  const hasStrokesRef = useRef(false);
  hasStrokesRef.current = strokes.length > 0;

  // On zoom, stretch the painted strokes to the new page size right away (before the sharp redraw)
  useLayoutEffect(() => {
    const canvas = paintRef.current;
    const st = paintStateRef.current;
    if (!canvas || !st || st.width <= 0 || st.width === width) return;
    const ratio = width / st.width;
    canvas.style.left = `${st.region.x * ratio}px`;
    canvas.style.top = `${st.region.y * ratio}px`;
    canvas.style.width = `${st.region.w * ratio}px`;
    canvas.style.height = `${st.region.h * ratio}px`;
  }, [width, height]);

  // At high zoom the stroke canvas only covers the screen; follow the scroll position
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const scroller = findScrollParent(container);
    const target: HTMLElement | Window = scroller ?? window;
    let frame = 0;
    const check = () => {
      frame = 0;
      if (isLiveZooming(container)) return;
      const st = paintStateRef.current;
      if (!st) {
        if (hasStrokesRef.current) redrawRef.current();
        return;
      }
      if (st.full) return;
      const need = visibleRegion(container, scroller, st.width, st.height, SAFETY_MARGIN);
      if (need && !covers(st.region, need)) redrawRef.current();
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    redrawAll();
  }, [redrawAll]);

  // Cancel any in-progress 1-finger stroke if a 2-finger pinch/pan locks gestures
  useEffect(() => {
    if (!touchGestureLocked) return;
    if (isDrawingRef.current) {
      isDrawingRef.current = false;
      pointerDownClientRef.current = null;
      currentPointsRef.current = [];
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      pixelWorkingRef.current = null;
      lastPixelPosRef.current = null;
      pixelTouchedOriginalsRef.current.clear();
      setEraserCursor(null);
      redrawAll();
    }
  }, [touchGestureLocked, redrawAll]);

  // --- Inline Text Commit ---
  const commitTextDraft = useCallback(async () => {
    if (committingDraftRef.current) return;
    const draft = textDraft;
    if (!draft) return;

    committingDraftRef.current = true;
    setTextDraft(null);

    try {
      const cleaned = draft.text.replace(/\s+$/g, "");
      if (!cleaned.trim()) {
        if (draft.id && onDeleteTextAnnotation) {
          await onDeleteTextAnnotation(draft.id);
        }
        return;
      }

      if (draft.id) {
        if (onUpdateTextAnnotation) {
          await onUpdateTextAnnotation(draft.id, {
            text: cleaned,
            color: draft.color,
            font_size: draft.fontSize,
          });
        }
        selectGroup([], [draft.id]);
      } else if (onCreateTextAnnotation) {
        const created = await onCreateTextAnnotation({
          pageNumber,
          x: draft.x,
          y: draft.y,
          text: cleaned,
          color: draft.color,
          fontSize: draft.fontSize,
        });
        if (created) {
          selectGroup([], [created.id]);
        }
      }
    } finally {
      committingDraftRef.current = false;
    }
  }, [
    textDraft,
    pageNumber,
    onCreateTextAnnotation,
    onUpdateTextAnnotation,
    onDeleteTextAnnotation,
    selectGroup,
  ]);

  // --- Unified Copy / Paste / Delete / Recolor Group Handlers ---

  const handleCopySelectedGroup = useCallback(() => {
    if (totalSelectedCount === 0) return;
    const strokePayload: CopiedStroke[] = selectedStrokes.map((s) => ({
      color: s.color,
      strokeWidth: s.stroke_width,
      points: s.points.map((p) => ({ x: p.x, y: p.y })),
    }));
    const textPayload: CopiedTextAnnotation[] = selectedTexts.map((t) => ({
      x: t.x,
      y: t.y,
      text: t.text,
      color: t.color,
      fontSize: t.font_size,
    }));
    setCopiedItems(pageNumber, strokePayload, textPayload);
    setJustCopied(true);
    window.setTimeout(() => setJustCopied(false), 1400);
  }, [
    totalSelectedCount,
    selectedStrokes,
    selectedTexts,
    setCopiedItems,
    pageNumber,
  ]);

  const handlePasteItems = useCallback(
    async (targetCenter?: { x: number; y: number }) => {
      if (totalCopiedCount === 0) return;

      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      for (const s of copiedStrokes) {
        for (const p of s.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      for (const t of copiedTexts) {
        if (t.x < minX) minX = t.x;
        if (t.y < minY) minY = t.y;
        if (t.x + 0.12 > maxX) maxX = Math.min(1, t.x + 0.12);
        if (t.y + 0.04 > maxY) maxY = Math.min(1, t.y + 0.04);
      }

      let shiftX = 0;
      let shiftY = 0;

      if (targetCenter) {
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        shiftX = targetCenter.x - cx;
        shiftY = targetCenter.y - cy;
      } else if (copiedFromPage === pageNumber) {
        shiftX = maxX + 0.03 <= 0.99 ? 0.03 : -0.03;
        shiftY = maxY + 0.03 <= 0.99 ? 0.03 : -0.03;
      }

      shiftX = Math.min(1 - maxX, Math.max(-minX, shiftX));
      shiftY = Math.min(1 - maxY, Math.max(-minY, shiftY));

      const createdStrokeIds: string[] = [];
      for (const item of copiedStrokes) {
        const pastedPoints = item.points.map((p) => ({
          x: Math.max(0, Math.min(1, p.x + shiftX)),
          y: Math.max(0, Math.min(1, p.y + shiftY)),
        }));
        const created = await onCreateStroke({
          pageNumber,
          color: item.color,
          strokeWidth: item.strokeWidth,
          points: pastedPoints,
        });
        if (created) createdStrokeIds.push(created.id);
      }

      const createdTextIds: string[] = [];
      if (onCreateTextAnnotation) {
        for (const t of copiedTexts) {
          const created = await onCreateTextAnnotation({
            pageNumber,
            x: Math.max(0, Math.min(0.95, t.x + shiftX)),
            y: Math.max(0, Math.min(0.96, t.y + shiftY)),
            text: t.text,
            color: t.color,
            fontSize: t.fontSize,
          });
          if (created) createdTextIds.push(created.id);
        }
      }

      if (createdStrokeIds.length > 0 || createdTextIds.length > 0) {
        selectGroup(createdStrokeIds, createdTextIds);
      }
    },
    [
      totalCopiedCount,
      copiedStrokes,
      copiedTexts,
      copiedFromPage,
      pageNumber,
      onCreateStroke,
      onCreateTextAnnotation,
      selectGroup,
    ]
  );

  const handleDeleteSelectedGroup = useCallback(async () => {
    if (totalSelectedCount === 0) return;
    const sIds = selectedStrokes.map((s) => s.id);
    const tIds = selectedTexts.map((t) => t.id);
    clearAllSelections();
    syncLegacySelect([]);

    await Promise.all([
      ...sIds.map((id) => onDeleteStroke(id)),
      ...(onDeleteTextAnnotation
        ? tIds.map((id) => onDeleteTextAnnotation(id))
        : []),
    ]);
  }, [
    totalSelectedCount,
    selectedStrokes,
    selectedTexts,
    clearAllSelections,
    syncLegacySelect,
    onDeleteStroke,
    onDeleteTextAnnotation,
  ]);

  const handleRecolorSelectedGroup = useCallback(
    async (color: string) => {
      if (totalSelectedCount === 0) return;
      await Promise.all([
        ...selectedStrokes.map((s) => onUpdateStroke(s.id, { color })),
        ...(onUpdateTextAnnotation
          ? selectedTexts.map((t) => onUpdateTextAnnotation(t.id, { color }))
          : []),
      ]);
    },
    [
      totalSelectedCount,
      selectedStrokes,
      selectedTexts,
      onUpdateStroke,
      onUpdateTextAnnotation,
    ]
  );

  const handleResizeSelectedTexts = useCallback(
    async (delta: number) => {
      if (selectedTexts.length === 0 || !onUpdateTextAnnotation) return;
      await Promise.all(
        selectedTexts.map((t) =>
          onUpdateTextAnnotation(t.id, {
            font_size: Math.max(10, Math.min(48, t.font_size + delta)),
          })
        )
      );
    },
    [selectedTexts, onUpdateTextAnnotation]
  );

  // Listen to Toolbar "Paste" trigger for the active page
  const lastPasteNonceRef = useRef(pasteRequestNonce);
  useEffect(() => {
    if (pasteRequestNonce > lastPasteNonceRef.current) {
      lastPasteNonceRef.current = pasteRequestNonce;
      if (isCurrentPage && totalCopiedCount > 0) {
        void handlePasteItems();
      }
    }
  }, [
    pasteRequestNonce,
    isCurrentPage,
    pageNumber,
    totalCopiedCount,
    handlePasteItems,
  ]);

  // Keyboard shortcuts: Ctrl/Cmd+C, Ctrl/Cmd+V, Delete/Backspace, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "c" && totalSelectedCount > 0) {
        e.preventDefault();
        handleCopySelectedGroup();
        return;
      }

      if (
        mod &&
        e.key.toLowerCase() === "v" &&
        isCurrentPage &&
        totalCopiedCount > 0
      ) {
        e.preventDefault();
        void handlePasteItems();
        return;
      }

      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        totalSelectedCount > 0
      ) {
        e.preventDefault();
        void handleDeleteSelectedGroup();
        return;
      }

      if (e.key === "Escape" && totalSelectedCount > 0) {
        clearAllSelections();
        syncLegacySelect([]);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    totalSelectedCount,
    isCurrentPage,
    pageNumber,
    totalCopiedCount,
    handleCopySelectedGroup,
    handlePasteItems,
    handleDeleteSelectedGroup,
    clearAllSelections,
    syncLegacySelect,
  ]);

  // --- Global pointer listeners while dragging a selected group ---
  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (
        !isDraggingGroupRef.current ||
        !dragStartRef.current ||
        width <= 0 ||
        height <= 0
      ) {
        return;
      }
      const { clientX, clientY, bounds } = dragStartRef.current;
      const rawDx = (e.clientX - clientX) / width;
      const rawDy = (e.clientY - clientY) / height;

      const clampedDx = Math.min(1 - bounds.maxX, Math.max(-bounds.minX, rawDx));
      const clampedDy = Math.min(1 - bounds.maxY, Math.max(-bounds.minY, rawDy));

      const nextOffset = { dx: clampedDx, dy: clampedDy };
      latestDragOffsetRef.current = nextOffset;
      setDragOffset(nextOffset);
    };

    const handleWindowPointerUp = () => {
      if (!isDraggingGroupRef.current) return;
      isDraggingGroupRef.current = false;

      const { dx, dy } = latestDragOffsetRef.current;
      setDragOffset({ dx: 0, dy: 0 });
      latestDragOffsetRef.current = { dx: 0, dy: 0 };

      if (
        totalSelectedCount > 0 &&
        (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001)
      ) {
        void Promise.all([
          ...selectedStrokes.map((stroke) => {
            const movedPoints = stroke.points.map((p) => ({
              x: Math.max(0, Math.min(1, p.x + dx)),
              y: Math.max(0, Math.min(1, p.y + dy)),
            }));
            return onUpdateStroke(stroke.id, { points: movedPoints });
          }),
          ...(onUpdateTextAnnotation
            ? selectedTexts.map((txt) =>
                onUpdateTextAnnotation(txt.id, {
                  x: Math.max(0, Math.min(0.98, txt.x + dx)),
                  y: Math.max(0, Math.min(0.98, txt.y + dy)),
                })
              )
            : []),
        ]);
      }
    };

    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerUp);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerUp);
    };
  }, [
    totalSelectedCount,
    selectedStrokes,
    selectedTexts,
    width,
    height,
    onUpdateStroke,
    onUpdateTextAnnotation,
  ]);

  const startDraggingGroup = (e: React.PointerEvent) => {
    if (totalSelectedCount === 0 || touchGestureLocked) return;
    e.preventDefault();
    e.stopPropagation();

    isDraggingGroupRef.current = true;
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      bounds: getCombinedBounds(selectedStrokes, selectedTexts),
    };
  };

  // --- Pointer Helpers ---

  const getNormalizedPoint = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): StrokePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  // Mode 1: Single Stroke Eraser
  const eraseSingleStrokeAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const nx = px / rect.width;
    const ny = py / rect.height;

    for (const stroke of strokes) {
      if (
        !erasingStrokeIdsRef.current.has(stroke.id) &&
        isNearStroke(px, py, stroke, rect.width, rect.height)
      ) {
        erasingStrokeIdsRef.current.add(stroke.id);
        if (pageSelectedStrokeIds.includes(stroke.id)) {
          selectGroup(
            pageSelectedStrokeIds.filter((id) => id !== stroke.id),
            pageSelectedTextIds
          );
        }
        onDeleteStroke(stroke.id).finally(() => {
          erasingStrokeIdsRef.current.delete(stroke.id);
        });
      }
    }

    if (onDeleteHighlight) {
      for (const hl of highlights) {
        if (erasingHighlightIdsRef.current.has(hl.id)) continue;
        const hit = hl.rects.some(
          (r) =>
            nx >= r.x - 0.005 &&
            nx <= r.x + r.width + 0.005 &&
            ny >= r.y - 0.005 &&
            ny <= r.y + r.height + 0.005
        );
        if (hit) {
          erasingHighlightIdsRef.current.add(hl.id);
          onDeleteHighlight(hl.id).finally(() => {
            erasingHighlightIdsRef.current.delete(hl.id);
          });
        }
      }
    }
  };

  // Mode 2: Partial / Pixel Eraser
  const applyPixelEraseSegment = (
    axPx: number,
    ayPx: number,
    bxPx: number,
    byPx: number
  ) => {
    const working = pixelWorkingRef.current;
    if (!working) return;

    const radiusPx = eraserSize / 2;
    const nextWorking: WorkingStrokeEntry[] = [];
    let anyChanged = false;

    for (const entry of working) {
      const { fragments, touched } = splitPointsByEraserSegment(
        entry.stroke.points,
        width,
        height,
        axPx,
        ayPx,
        bxPx,
        byPx,
        radiusPx
      );

      if (!touched) {
        nextWorking.push(entry);
        continue;
      }

      anyChanged = true;
      pixelTouchedOriginalsRef.current.add(entry.originalId);

      fragments.forEach((pts, idx) => {
        nextWorking.push({
          tempId: `${entry.tempId}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          originalId: entry.originalId,
          stroke: {
            ...entry.stroke,
            points: pts,
          },
          modified: true,
        });
      });
    }

    if (anyChanged) {
      pixelWorkingRef.current = nextWorking;
      redrawAll();
    }
  };

  const commitPixelErase = async () => {
    const working = pixelWorkingRef.current;
    const touchedIds = Array.from(pixelTouchedOriginalsRef.current);
    pixelTouchedOriginalsRef.current.clear();

    if (!working || touchedIds.length === 0) {
      pixelWorkingRef.current = null;
      redrawAll();
      return;
    }

    const grouped = new Map<string, WorkingStrokeEntry[]>();
    for (const origId of touchedIds) {
      grouped.set(origId, []);
    }
    for (const entry of working) {
      if (grouped.has(entry.originalId)) {
        grouped.get(entry.originalId)!.push(entry);
      }
    }

    const tasks: Promise<unknown>[] = [];
    const deletedIds = new Set<string>();

    for (const [origId, remaining] of grouped.entries()) {
      if (remaining.length === 0) {
        deletedIds.add(origId);
        tasks.push(onDeleteStroke(origId));
      } else {
        tasks.push(
          onUpdateStroke(origId, { points: remaining[0].stroke.points })
        );
        for (let i = 1; i < remaining.length; i++) {
          const frag = remaining[i].stroke;
          tasks.push(
            onCreateStroke({
              pageNumber,
              color: frag.color,
              strokeWidth: frag.stroke_width,
              points: frag.points,
            })
          );
        }
      }
    }

    if (deletedIds.size > 0 && pageSelectedStrokeIds.length > 0) {
      selectGroup(
        pageSelectedStrokeIds.filter((id) => !deletedIds.has(id)),
        pageSelectedTextIds
      );
    }

    await Promise.all(tasks);
    pixelWorkingRef.current = null;
    redrawAll();
  };

  // --- Canvas Pointer Handlers ---

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (touchGestureLocked) return;
    if (e.pointerType === "touch" && !e.isPrimary) return;

    if (
      activeTool !== "pen" &&
      activeTool !== "eraser" &&
      activeTool !== "lasso" &&
      activeTool !== "text"
    ) {
      return;
    }
    if (e.button === 2) return;

    e.preventDefault();
    e.stopPropagation();

    const norm = getNormalizedPoint(e);

    // Type tool: pressing anywhere on the PDF opens an inline text editor
    if (activeTool === "text") {
      if (textDraft) {
        void commitTextDraft();
        return;
      }
      clearAllSelections();
      syncLegacySelect([]);
      setTextDraft({
        id: null,
        x: Math.min(0.86, Math.max(0.01, norm.x)),
        y: Math.min(0.93, Math.max(0.01, norm.y)),
        text: "",
        color: textColor,
        fontSize: textFontSize,
      });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    pointerDownClientRef.current = { x: e.clientX, y: e.clientY };

    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (activeTool === "pen") {
      currentPointsRef.current = [norm];
      redrawAll();
    } else if (activeTool === "lasso") {
      marqueeStartRef.current = { x: norm.x, y: norm.y, shiftKey: e.shiftKey };
      setMarqueeRect({ minX: norm.x, minY: norm.y, maxX: norm.x, maxY: norm.y });
    } else if (activeTool === "eraser") {
      if (eraserMode === "stroke") {
        eraseSingleStrokeAt(e);
      } else if (eraserMode === "pixel") {
        pixelWorkingRef.current = strokes.map((s) => ({
          tempId: s.id,
          originalId: s.id,
          stroke: s,
          modified: false,
        }));
        pixelTouchedOriginalsRef.current.clear();
        lastPixelPosRef.current = { x: px, y: py };
        setEraserCursor({ x: px, y: py });
        applyPixelEraseSegment(px, py, px, py);
      } else if (eraserMode === "area") {
        marqueeStartRef.current = { x: norm.x, y: norm.y, shiftKey: false };
        setMarqueeRect({
          minX: norm.x,
          minY: norm.y,
          maxX: norm.x,
          maxY: norm.y,
        });
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (touchGestureLocked) return;
    if (e.pointerType === "touch" && !e.isPrimary) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (activeTool === "eraser" && eraserMode === "pixel") {
      setEraserCursor({ x: px, y: py });
    }

    if (!isDrawingRef.current) return;

    if (activeTool === "pen") {
      const next = getNormalizedPoint(e);
      const pts = currentPointsRef.current;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(next.x - last.x, next.y - last.y) > 0.0015) {
        pts.push(next);
        redrawAll();
      }
    } else if (
      activeTool === "lasso" ||
      (activeTool === "eraser" && eraserMode === "area")
    ) {
      if (!marqueeStartRef.current) return;
      const curr = getNormalizedPoint(e);
      setMarqueeRect({
        minX: Math.min(marqueeStartRef.current.x, curr.x),
        minY: Math.min(marqueeStartRef.current.y, curr.y),
        maxX: Math.max(marqueeStartRef.current.x, curr.x),
        maxY: Math.max(marqueeStartRef.current.y, curr.y),
      });
    } else if (activeTool === "eraser") {
      if (eraserMode === "stroke") {
        eraseSingleStrokeAt(e);
      } else if (eraserMode === "pixel") {
        const prev = lastPixelPosRef.current ?? { x: px, y: py };
        applyPixelEraseSegment(prev.x, prev.y, px, py);
        lastPixelPosRef.current = { x: px, y: py };
      }
    }
  };

  const finishCanvasStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const downPos = pointerDownClientRef.current;
    pointerDownClientRef.current = null;
    const movedPx = downPos
      ? Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y)
      : 999;

    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (activeTool === "pen") {
      if (movedPx < 5) {
        const hitStroke = [...strokes]
          .reverse()
          .find((s) => isNearStroke(px, py, s, rect.width, rect.height, 14));

        if (hitStroke) {
          currentPointsRef.current = [];
          redrawAll();
          if (e.shiftKey || multiSelectMode) {
            toggleSelectedStroke(pageNumber, hitStroke.id);
          } else {
            const isOnlySelected =
              pageSelectedStrokeIds.length === 1 &&
              pageSelectedTextIds.length === 0 &&
              pageSelectedStrokeIds[0] === hitStroke.id;
            selectGroup(isOnlySelected ? [] : [hitStroke.id], []);
          }
          return;
        }

        if (totalSelectedCount > 0) {
          currentPointsRef.current = [];
          redrawAll();
          clearAllSelections();
          syncLegacySelect([]);
          return;
        }
      }

      if (currentPointsRef.current.length > 0) {
        const pointsToSave = [...currentPointsRef.current];
        currentPointsRef.current = [];
        clearAllSelections();
        syncLegacySelect([]);

        void onCreateStroke({
          pageNumber,
          color: penColor,
          strokeWidth: penWidth,
          points: pointsToSave,
        });
      }
    } else if (activeTool === "lasso") {
      const startMeta = marqueeStartRef.current;
      const box = marqueeRect;
      marqueeStartRef.current = null;
      setMarqueeRect(null);

      if (movedPx < 6) {
        const hitStroke = [...strokes]
          .reverse()
          .find((s) => isNearStroke(px, py, s, rect.width, rect.height, 14));
        if (hitStroke) {
          if (e.shiftKey || multiSelectMode) {
            toggleSelectedStroke(pageNumber, hitStroke.id);
          } else {
            selectGroup([hitStroke.id], []);
          }
        } else if (!e.shiftKey && !multiSelectMode) {
          clearAllSelections();
          syncLegacySelect([]);
        }
        return;
      }

      if (box) {
        const matchedStrokeIds = strokes
          .filter((s) => strokeIntersectsRect(s, box))
          .map((s) => s.id);
        const matchedTextIds = textAnnotations
          .filter((t) => rectsOverlap(getTextBounds(t), box))
          .map((t) => t.id);

        if (startMeta?.shiftKey || multiSelectMode) {
          const mergedStrokes = Array.from(
            new Set([...pageSelectedStrokeIds, ...matchedStrokeIds])
          );
          const mergedTexts = Array.from(
            new Set([...pageSelectedTextIds, ...matchedTextIds])
          );
          selectGroup(mergedStrokes, mergedTexts);
        } else {
          selectGroup(matchedStrokeIds, matchedTextIds);
        }
      }
    } else if (activeTool === "eraser") {
      if (eraserMode === "pixel") {
        lastPixelPosRef.current = null;
        void commitPixelErase();
      } else if (eraserMode === "area") {
        const box = marqueeRect;
        marqueeStartRef.current = null;
        setMarqueeRect(null);

        if (box && movedPx >= 5) {
          const toDeleteStrokes = strokes.filter((s) =>
            strokeIntersectsRect(s, box)
          );
          const toDeleteTexts = textAnnotations.filter((t) =>
            rectsOverlap(getTextBounds(t), box)
          );

          if (toDeleteStrokes.length > 0 || toDeleteTexts.length > 0) {
            const delStrokeSet = new Set(toDeleteStrokes.map((s) => s.id));
            const delTextSet = new Set(toDeleteTexts.map((t) => t.id));
            selectGroup(
              pageSelectedStrokeIds.filter((id) => !delStrokeSet.has(id)),
              pageSelectedTextIds.filter((id) => !delTextSet.has(id))
            );
            void Promise.all([
              ...toDeleteStrokes.map((s) => onDeleteStroke(s.id)),
              ...(onDeleteTextAnnotation
                ? toDeleteTexts.map((t) => onDeleteTextAnnotation(t.id))
                : []),
            ]);
          }

          if (onDeleteHighlight) {
            const toDeleteHighlights = highlights.filter((hl) =>
              hl.rects.some(
                (r) =>
                  r.x + r.width >= box.minX &&
                  r.x <= box.maxX &&
                  r.y + r.height >= box.minY &&
                  r.y <= box.maxY
              )
            );
            void Promise.all(
              toDeleteHighlights.map((hl) => onDeleteHighlight(hl.id))
            );
          }
        }
      }
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (totalCopiedCount === 0) return;
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const xPx = e.clientX - rect.left;
    const yPx = e.clientY - rect.top;
    setPasteMenuPos({
      xPx: Math.max(12, Math.min(rect.width - 140, xPx)),
      yPx: Math.max(12, Math.min(rect.height - 44, yPx)),
      nx: Math.max(0, Math.min(1, xPx / rect.width)),
      ny: Math.max(0, Math.min(1, yPx / rect.height)),
    });
  };

  const isCanvasInteractive =
    !touchGestureLocked &&
    (activeTool === "pen" ||
      activeTool === "eraser" ||
      activeTool === "lasso" ||
      activeTool === "text");

  // Unified selection box & floating popup geometry
  const selectionGeometry = useMemo(() => {
    void viewportTick;
    if (totalSelectedCount === 0 || width <= 0 || height <= 0) return null;

    const raw = getCombinedBounds(selectedStrokes, selectedTexts);
    const padX = Math.min(0.025, 8 / width);
    const padY = Math.min(0.025, 8 / height);

    const minX = Math.max(0, raw.minX + dragOffset.dx - padX);
    const minY = Math.max(0, raw.minY + dragOffset.dy - padY);
    const maxX = Math.min(1, raw.maxX + dragOffset.dx + padX);
    const maxY = Math.min(1, raw.maxY + dragOffset.dy + padY);

    const centerXPx = ((minX + maxX) / 2) * width;
    const halfPopupPx = popupWidth / 2 + 8;

    let visibleMinX = 0;
    let visibleMaxX = width;
    const containerEl = containerRef.current;
    if (containerEl) {
      const pageRect = containerEl.getBoundingClientRect();
      const scrollParent = containerEl.closest(".overflow-auto");
      const viewLeft = scrollParent
        ? scrollParent.getBoundingClientRect().left
        : 0;
      const viewRight = scrollParent
        ? scrollParent.getBoundingClientRect().right
        : window.innerWidth;

      if (pageRect.width > 0) {
        visibleMinX = Math.max(0, viewLeft - pageRect.left);
        visibleMaxX = Math.min(width, viewRight - pageRect.left);
      }
    }

    const minAllowedCenter = visibleMinX + halfPopupPx;
    const maxAllowedCenter = visibleMaxX - halfPopupPx;
    const clampedCenterXPx =
      minAllowedCenter <= maxAllowedCenter
        ? Math.min(maxAllowedCenter, Math.max(minAllowedCenter, centerXPx))
        : (visibleMinX + visibleMaxX) / 2;

    const placeBelow = minY * height < 58;

    return {
      minX,
      minY,
      maxX,
      maxY,
      popupLeftPx: clampedCenterXPx,
      popupTopPx: placeBelow ? maxY * height + 8 : minY * height - 8,
      placeBelow,
    };
  }, [
    totalSelectedCount,
    selectedStrokes,
    selectedTexts,
    getCombinedBounds,
    width,
    height,
    dragOffset,
    popupWidth,
    viewportTick,
  ]);

  const commonSelectedColor = useMemo(() => {
    const colors = [
      ...selectedStrokes.map((s) => s.color.toLowerCase()),
      ...selectedTexts.map((t) => t.color.toLowerCase()),
    ];
    if (colors.length === 0) return null;
    const first = colors[0];
    return colors.every((c) => c === first) ? first : null;
  }, [selectedStrokes, selectedTexts]);

  const scaleFactor = width > 0 ? width / 800 : 1;
  const selectedTextSet = useMemo(
    () => new Set(pageSelectedTextIds),
    [pageSelectedTextIds]
  );

  return (
    <div
      ref={containerRef}
      onContextMenu={handleContextMenu}
      className="absolute inset-0"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: "none",
      }}
    >
      {/* Drawing / Lasso / Eraser / Type Hit Canvas */}
      {/* Strokes are painted here; it is sized to the visible part of the page only */}
      <canvas
        ref={paintRef}
        aria-hidden="true"
        className="pointer-events-none absolute"
        width={0}
        height={0}
        style={{ left: 0, top: 0 }}
      />
      <canvas
        ref={canvasRef}
        width={1}
        height={1}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={finishCanvasStroke}
        onPointerCancel={finishCanvasStroke}
        onPointerLeave={() => setEraserCursor(null)}
        className="absolute inset-0"
        style={{
          width: `${width}px`,
          height: `${height}px`,
          pointerEvents: isCanvasInteractive ? "auto" : "none",
          touchAction: isCanvasInteractive ? "none" : "auto",
          cursor:
            activeTool === "text"
              ? "text"
              : activeTool === "pen" || activeTool === "lasso"
                ? "crosshair"
                : activeTool === "eraser"
                  ? eraserMode === "pixel"
                    ? "none"
                    : eraserMode === "area"
                      ? "crosshair"
                      : "cell"
                  : "default",
        }}
      />

      {/* Rendered Typed Text Annotations on This Page */}
      {textAnnotations.map((item) => {
        if (textDraft?.id === item.id) return null;
        const isSelected = selectedTextSet.has(item.id);
        const leftPct = (item.x + (isSelected ? dragOffset.dx : 0)) * 100;
        const topPct = (item.y + (isSelected ? dragOffset.dy : 0)) * 100;
        const fontPx = Math.max(9, item.font_size * scaleFactor);

        return (
          <div
            key={item.id}
            ref={(el) => {
              if (el) textBoxElsRef.current.set(item.id, el);
              else textBoxElsRef.current.delete(item.id);
            }}
            data-text-annotation="true"
            onPointerDown={(e) => {
              if (activeTool === "hand" || touchGestureLocked) return;
              if (activeTool === "eraser") {
                if (eraserMode === "stroke" && onDeleteTextAnnotation) {
                  e.stopPropagation();
                  void onDeleteTextAnnotation(item.id);
                }
                return;
              }
              e.stopPropagation();
              if (e.shiftKey || multiSelectMode) {
                toggleSelectedText(pageNumber, item.id);
              } else {
                const isOnlySelected =
                  pageSelectedTextIds.length === 1 &&
                  pageSelectedStrokeIds.length === 0 &&
                  pageSelectedTextIds[0] === item.id;
                if (!isOnlySelected) {
                  selectGroup([], [item.id]);
                }
              }
            }}
            onDoubleClick={(e) => {
              if (touchGestureLocked) return;
              e.stopPropagation();
              clearAllSelections();
              syncLegacySelect([]);
              setTextDraft({
                id: item.id,
                x: item.x,
                y: item.y,
                text: item.text,
                color: item.color,
                fontSize: item.font_size,
              });
            }}
            title="Click to select, drag to move, double-click to edit"
            className="absolute z-10 select-none whitespace-pre-wrap break-words rounded px-1 py-0.5 font-sans font-medium leading-snug"
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              maxWidth: `${Math.max(12, 98 - item.x * 100)}%`,
              color: item.color,
              fontSize: `${fontPx}px`,
              pointerEvents:
                activeTool === "hand" || touchGestureLocked ? "none" : "auto",
              cursor: "pointer",
              outline:
                isSelected && totalSelectedCount > 1
                  ? "1.5px dashed rgba(99, 102, 241, 0.7)"
                  : "none",
            }}
          >
            {item.text}
          </div>
        );
      })}

      {/* Active Inline Text Editor Box */}
      {textDraft && (
        <div
          data-text-editor="true"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute z-30 flex flex-col gap-1"
          style={{
            left: `${textDraft.x * 100}%`,
            top: `${textDraft.y * 100}%`,
            maxWidth: `${Math.max(20, 98 - textDraft.x * 100)}%`,
            pointerEvents: "auto",
          }}
        >
          <textarea
            ref={textEditorRef}
            rows={Math.max(1, textDraft.text.split("\n").length)}
            value={textDraft.text}
            placeholder="Type here..."
            onChange={(e) =>
              setTextDraft((prev) =>
                prev ? { ...prev, text: e.target.value } : null
              )
            }
            onBlur={() => void commitTextDraft()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setTextDraft(null);
              } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void commitTextDraft();
              }
            }}
            className="min-w-[140px] resize rounded-md border-2 border-dashed bg-white/85 px-1.5 py-0.5 font-sans font-medium leading-snug shadow-md outline-none backdrop-blur-sm dark:bg-zinc-900/85"
            style={{
              color: textDraft.color,
              borderColor: "var(--accent)",
              fontSize: `${Math.max(11, textDraft.fontSize * scaleFactor)}px`,
            }}
          />
        </div>
      )}

      {/* Live Circular Cursor for Partial / Pixel Eraser */}
      {activeTool === "eraser" && eraserMode === "pixel" && eraserCursor && (
        <div
          className="pointer-events-none absolute z-20 rounded-full border-2 border-red-500 bg-red-500/15"
          style={{
            left: `${eraserCursor.x}px`,
            top: `${eraserCursor.y}px`,
            width: `${eraserSize}px`,
            height: `${eraserSize}px`,
            transform: "translate(-50%, -50%)",
          }}
        />
      )}

      {/* Marquee Preview (Indigo for Group Select, Red for Area Eraser) */}
      {marqueeRect && (
        <div
          className="pointer-events-none absolute z-20 rounded-sm border-2 border-dashed"
          style={{
            left: `${marqueeRect.minX * 100}%`,
            top: `${marqueeRect.minY * 100}%`,
            width: `${(marqueeRect.maxX - marqueeRect.minX) * 100}%`,
            height: `${(marqueeRect.maxY - marqueeRect.minY) * 100}%`,
            borderColor:
              activeTool === "eraser" ? "#ef4444" : "var(--accent, #6366f1)",
            backgroundColor:
              activeTool === "eraser"
                ? "rgba(239, 68, 68, 0.12)"
                : "rgba(99, 102, 241, 0.12)",
          }}
        />
      )}

      {/* Transparent SVG Hit-Layer so clicking strokes in Select mode doesn't block PDF text selection */}
      {activeTool === "select" && !touchGestureLocked && strokes.length > 0 && (
        <svg
          width={width}
          height={height}
          className="absolute inset-0"
          style={{ pointerEvents: "none" }}
        >
          {strokes.map((stroke) => (
            <path
              key={`hit-${stroke.id}`}
              d={buildSvgPath(stroke.points, width, height)}
              fill="none"
              stroke="transparent"
              strokeWidth={18}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ pointerEvents: "stroke", cursor: "pointer" }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.shiftKey || multiSelectMode) {
                  toggleSelectedStroke(pageNumber, stroke.id);
                } else {
                  const isOnlySelected =
                    pageSelectedStrokeIds.length === 1 &&
                    pageSelectedTextIds.length === 0 &&
                    pageSelectedStrokeIds[0] === stroke.id;
                  selectGroup(isOnlySelected ? [] : [stroke.id], []);
                }
              }}
            />
          ))}
        </svg>
      )}

      {/* On-page Paste Pill on the active page whenever clipboard has items */}
      {totalCopiedCount > 0 && isCurrentPage && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-3 top-3 z-30 flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium shadow-lg backdrop-blur-md"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
            pointerEvents: "auto",
          }}
        >
          <button
            type="button"
            onClick={() => void handlePasteItems()}
            title="Paste copied annotations onto this page (Ctrl+V)"
            className="inline-flex items-center gap-1.5 pr-1 hover:opacity-80"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>
              Paste {totalCopiedCount > 1 ? `(${totalCopiedCount})` : ""}
            </span>
          </button>
          <button
            type="button"
            onClick={clearCopiedStrokes}
            title="Clear clipboard"
            className="rounded-full p-0.5 opacity-60 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Right-click "Paste here" popover */}
      {pasteMenuPos && totalCopiedCount > 0 && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            const target = { x: pasteMenuPos.nx, y: pasteMenuPos.ny };
            setPasteMenuPos(null);
            void handlePasteItems(target);
          }}
          className="absolute z-40 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-xl backdrop-blur-md hover:opacity-90"
          style={{
            left: `${pasteMenuPos.xPx}px`,
            top: `${pasteMenuPos.yPx}px`,
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
            pointerEvents: "auto",
          }}
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>
            Paste here{" "}
            {totalCopiedCount > 1 ? `(${totalCopiedCount})` : ""}
          </span>
        </button>
      )}

      {/* Unified Selection Bounding Box (Draggable) + Expandable/Squeezable Action Popup */}
      {totalSelectedCount > 0 && selectionGeometry && (
        <>
          <div
            data-stroke-selection="true"
            onPointerDown={startDraggingGroup}
            onDoubleClick={(e) => {
              if (
                selectedTexts.length === 1 &&
                selectedStrokes.length === 0
              ) {
                e.stopPropagation();
                const target = selectedTexts[0];
                clearAllSelections();
                syncLegacySelect([]);
                setTextDraft({
                  id: target.id,
                  x: target.x,
                  y: target.y,
                  text: target.text,
                  color: target.color,
                  fontSize: target.font_size,
                });
              }
            }}
            title="Press and drag to move selected items"
            className="absolute z-20 rounded-md border-2 border-dashed"
            style={{
              left: `${selectionGeometry.minX * 100}%`,
              top: `${selectionGeometry.minY * 100}%`,
              width: `${Math.max(0.02, selectionGeometry.maxX - selectionGeometry.minX) * 100}%`,
              height: `${Math.max(0.02, selectionGeometry.maxY - selectionGeometry.minY) * 100}%`,
              borderColor: "var(--accent)",
              backgroundColor: "rgba(99, 102, 241, 0.06)",
              pointerEvents: "auto",
              touchAction: "none",
              cursor: "grab",
            }}
          />

          <div
            ref={popupRef}
            data-stroke-popup="true"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute z-30 flex max-w-[calc(100vw-24px)] flex-wrap items-center justify-center gap-1.5 rounded-2xl sm:rounded-full border px-2 py-1.5 shadow-xl backdrop-blur-md"
            style={{
              left: `${selectionGeometry.popupLeftPx}px`,
              top: `${selectionGeometry.popupTopPx}px`,
              transform: selectionGeometry.placeBelow
                ? "translate(-50%, 0)"
                : "translate(-50%, -100%)",
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              pointerEvents: "auto",
            }}
          >
            {/* Expand / Squeeze Menu Button */}
            <button
              type="button"
              onClick={() => setIsPopupExpanded((prev) => !prev)}
              title={isPopupExpanded ? "Squeeze menu" : "Expand menu"}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-elevated)",
                color: "var(--text-primary)",
              }}
            >
              {isPopupExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Group Count Badge */}
            {totalSelectedCount > 1 && (
              <span
                className="rounded-full px-1.5 py-0.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  color: "var(--accent)",
                }}
              >
                {totalSelectedCount}
              </span>
            )}

            {/* Expanded Controls: Color Swatches, Font Size (if text), Edit, Group Toggle */}
            {isPopupExpanded && (
              <>
                <div className="flex items-center gap-1 px-0.5">
                  {ANNOTATION_POPUP_COLORS.map((c) => {
                    const isCurrent =
                      commonSelectedColor === c.value.toLowerCase();
                    return (
                      <button
                        key={c.value}
                        type="button"
                        title={`Color: ${c.label}`}
                        onClick={() => void handleRecolorSelectedGroup(c.value)}
                        className="h-4 w-4 rounded-full transition-transform hover:scale-115"
                        style={{
                          backgroundColor: c.value,
                          outline: isCurrent
                            ? "2px solid var(--accent)"
                            : "1px solid rgba(128,128,128,0.35)",
                          outlineOffset: "1px",
                        }}
                      />
                    );
                  })}
                </div>

                {/* Font size adjuster when any text annotation is selected */}
                {selectedTexts.length > 0 && (
                  <>
                    <div
                      className="h-4 w-px"
                      style={{ backgroundColor: "var(--border-subtle)" }}
                    />
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleResizeSelectedTexts(-2)}
                        title="Decrease text size"
                        className="rounded-full px-1.5 py-0.5 text-xs font-semibold hover:opacity-80"
                        style={{
                          backgroundColor: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                        }}
                      >
                        A-
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResizeSelectedTexts(2)}
                        title="Increase text size"
                        className="rounded-full px-1.5 py-0.5 text-xs font-semibold hover:opacity-80"
                        style={{
                          backgroundColor: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                        }}
                      >
                        A+
                      </button>
                    </div>
                  </>
                )}

                {/* Edit text button when a single text box is selected */}
                {selectedTexts.length === 1 && selectedStrokes.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedTexts[0];
                      clearAllSelections();
                      syncLegacySelect([]);
                      setTextDraft({
                        id: target.id,
                        x: target.x,
                        y: target.y,
                        text: target.text,
                        color: target.color,
                        fontSize: target.font_size,
                      });
                    }}
                    title="Edit text"
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium hover:opacity-80"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Edit</span>
                  </button>
                )}

                <div
                  className="h-4 w-px"
                  style={{ backgroundColor: "var(--border-subtle)" }}
                />

                {/* Tap-to-add Multi-Select Toggle */}
                <button
                  type="button"
                  onClick={() => setMultiSelectMode((prev) => !prev)}
                  title="Multi-select: tap other ink or text items to add/remove from group (or Shift+Click)"
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: multiSelectMode
                      ? "var(--accent)"
                      : "var(--bg-elevated)",
                    color: multiSelectMode ? "#ffffff" : "var(--text-primary)",
                  }}
                >
                  <Layers className="h-3 w-3" />
                  <span>Group</span>
                </button>
              </>
            )}

            {/* Copy to Clipboard */}
            <button
              type="button"
              onClick={handleCopySelectedGroup}
              title="Copy selected items to clipboard (paste on any page)"
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium transition-colors hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-elevated)",
                color: "var(--text-primary)",
              }}
            >
              {justCopied ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {isPopupExpanded && (
                <span>{justCopied ? "Copied" : "Copy"}</span>
              )}
            </button>

            {/* Delete Selected Item(s) */}
            <button
              type="button"
              onClick={() => void handleDeleteSelectedGroup()}
              title={
                totalSelectedCount > 1
                  ? `Delete ${totalSelectedCount} selected items`
                  : "Delete selected item"
              }
              className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-1 text-xs font-semibold text-white transition-colors hover:bg-red-700"
            >
              <Trash2 className="h-3 w-3" />
              {isPopupExpanded && totalSelectedCount > 1 && (
                <span>Delete ({totalSelectedCount})</span>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}