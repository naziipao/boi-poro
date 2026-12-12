"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  BoxSelect,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Eraser,
  Hand,
  Highlighter,
  ListTree,
  Loader2,
  Maximize2,
  MousePointer2,
  Pen,
  Redo2,
  Scan,
  Scissors,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  BOOK_LIST_COLUMNS,
  supabase,
  type Book,
  type Bookmark,
  type DrawingStroke,
  type Highlight,
  type HighlightRect,
  type StrokePoint,
} from "@/lib/supabase";
import { DriveAuthError, downloadPdfFromDrive } from "@/lib/storage";
import { loadProgress, saveProgress } from "@/lib/readingProgress";
import { getStoredIsAdmin } from "@/lib/roles";
import { startDriveConnect } from "@/lib/driveConnect";
import { getSessionOrStored } from "@/lib/offlineAuth";
import { replayQueue } from "@/lib/offlineQueue";
import { rememberOpenedBook } from "@/lib/offlineBooks";
import { getPdfJs } from "@/lib/pdfHelper";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  useReaderStore,
  type EraserMode,
  type ReaderTool,
  type TextAnnotation,
} from "@/store/readerStore";
import { ThemeMenu, ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { PdfCanvas } from "@/components/reader/PdfCanvas";
import { TextLayer } from "@/components/reader/TextLayer";
import { DrawLayer } from "@/components/reader/DrawLayer";
import { Sidebar } from "@/components/reader/Sidebar";

const HIGHLIGHT_COLORS = [
  { label: "Yellow", value: "rgba(250, 204, 21, 0.45)", swatch: "#facc15" },
  { label: "Green", value: "rgba(74, 222, 128, 0.42)", swatch: "#4ade80" },
  { label: "Pink", value: "rgba(244, 114, 182, 0.42)", swatch: "#f472b6" },
  { label: "Blue", value: "rgba(56, 189, 248, 0.42)", swatch: "#38bdf8" },
];

const PEN_COLORS = [
  "#ef4444",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#18181b",
];

const TEXT_COLORS = [
  "#ef4444",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#18181b",
];

const ERASER_OPTIONS: {
  mode: EraserMode;
  label: string;
  desc: string;
}[] = [
  {
    mode: "stroke",
    label: "Single Stroke",
    desc: "Erase an entire stroke on touch",
  },
  {
    mode: "pixel",
    label: "Partial / Pixel",
    desc: "Erase only the touched part",
  },
  {
    mode: "area",
    label: "Area / Box",
    desc: "Drag a box to erase multiple strokes",
  },
];

type HistoryAction =
  | { kind: "add-highlight"; item: Highlight }
  | { kind: "remove-highlight"; item: Highlight }
  | { kind: "add-stroke"; item: DrawingStroke }
  | { kind: "remove-stroke"; item: DrawingStroke }
  | { kind: "update-stroke"; before: DrawingStroke; after: DrawingStroke }
  | { kind: "add-text"; item: TextAnnotation }
  | { kind: "remove-text"; item: TextAnnotation }
  | { kind: "update-text"; before: TextAnnotation; after: TextAnnotation };

type RealtimeSyncStatus = "connecting" | "live" | "offline";

// --- Realtime Reconciliation Helpers ---

function reconcileSavedItem<T extends { id: string }>(
  prev: T[],
  tempId: string,
  finalItem: T
): T[] {
  const alreadyExists = prev.some((item) => item.id === finalItem.id);
  if (alreadyExists) {
    return prev
      .filter((item) => item.id !== tempId)
      .map((item) => (item.id === finalItem.id ? finalItem : item));
  }
  return prev.map((item) => (item.id === tempId ? finalItem : item));
}

function isMatchingTempHighlight(
  local: Highlight,
  incoming: Highlight
): boolean {
  return (
    local.id.startsWith("temp-") &&
    local.page_number === incoming.page_number &&
    local.color === incoming.color &&
    local.text_content === incoming.text_content &&
    local.rects.length === incoming.rects.length
  );
}

function isMatchingTempStroke(
  local: DrawingStroke,
  incoming: DrawingStroke
): boolean {
  if (!local.id.startsWith("temp-")) return false;
  if (
    local.page_number !== incoming.page_number ||
    local.color !== incoming.color ||
    local.stroke_width !== incoming.stroke_width ||
    local.points.length !== incoming.points.length
  ) {
    return false;
  }
  if (local.points.length === 0) return true;
  const firstL = local.points[0];
  const firstI = incoming.points[0];
  const lastL = local.points[local.points.length - 1];
  const lastI = incoming.points[incoming.points.length - 1];
  return (
    firstL.x === firstI.x &&
    firstL.y === firstI.y &&
    lastL.x === lastI.x &&
    lastL.y === lastI.y
  );
}

function isMatchingTempText(
  local: TextAnnotation,
  incoming: TextAnnotation
): boolean {
  return (
    local.id.startsWith("temp-") &&
    local.page_number === incoming.page_number &&
    local.x === incoming.x &&
    local.y === incoming.y &&
    local.text === incoming.text &&
    local.color === incoming.color &&
    local.font_size === incoming.font_size
  );
}

function isMatchingTempBookmark(local: Bookmark, incoming: Bookmark): boolean {
  return (
    local.id.startsWith("temp-") &&
    local.page_number === incoming.page_number &&
    local.title === incoming.title &&
    local.color === incoming.color
  );
}

function mergeSyncedItems<T extends { id: string }>(
  remoteItems: T[],
  currentItems: T[],
  deletedTempIds: Set<string>,
  matchesTemp: (local: T, remote: T) => boolean
): T[] {
  const unsavedLocal = currentItems.filter(
    (item) =>
      item.id.startsWith("temp-") &&
      !deletedTempIds.has(item.id) &&
      !remoteItems.some((remote) => matchesTemp(item, remote))
  );
  return [...remoteItems, ...unsavedLocal];
}

function getNativeTouchDistance(t1: Touch, t2: Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

interface PageShellProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  baseSize: { width: number; height: number };
  activeTool: ReaderTool;
  effectivePdfTheme: "light" | "sepia" | "dark" | "midnight";
  highlightColor: string;
  penColor: string;
  penWidth: number;
  highlights: Highlight[];
  strokes: DrawingStroke[];
  textAnnotations: TextAnnotation[];
  selectedStrokeId: string | null;
  isVisible: boolean;
  touchGestureLocked: boolean;
  onSelectStroke: (strokeId: string | null) => void;
  onBecomeCurrent: (page: number) => void;
  onVisibilityChange: (page: number, visible: boolean) => void;
  onCreateHighlight: (payload: {
    pageNumber: number;
    textContent: string;
    color: string;
    rects: HighlightRect[];
  }) => Promise<void>;
  onDeleteHighlight: (id: string) => Promise<void>;
  onCreateStroke: (payload: {
    pageNumber: number;
    color: string;
    strokeWidth: number;
    points: StrokePoint[];
  }) => Promise<DrawingStroke | null>;
  onUpdateStroke: (
    id: string,
    updates: { color?: string; points?: StrokePoint[] }
  ) => Promise<void>;
  onDeleteStroke: (id: string) => Promise<void>;
  onCreateTextAnnotation: (payload: {
    pageNumber: number;
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
  }) => Promise<TextAnnotation | null>;
  onUpdateTextAnnotation: (
    id: string,
    updates: {
      x?: number;
      y?: number;
      text?: string;
      color?: string;
      font_size?: number;
    }
  ) => Promise<void>;
  onDeleteTextAnnotation: (id: string) => Promise<void>;
  registerElement: (page: number, el: HTMLDivElement | null) => void;
}

function groupByPageStable<T extends { page_number: number }>(
  items: T[],
  previous: Map<number, T[]>
): Map<number, T[]> {
  const next = new Map<number, T[]>();
  for (const item of items) {
    const list = next.get(item.page_number);
    if (list) list.push(item);
    else next.set(item.page_number, [item]);
  }
  for (const [page, list] of next) {
    const old = previous.get(page);
    if (
      old &&
      old.length === list.length &&
      old.every((value, index) => value === list[index])
    ) {
      next.set(page, old);
    }
  }
  return next;
}

// One observer shared by every page shell: far cheaper than one per page in long books
type PageIntersectionHandler = (entry: IntersectionObserverEntry) => void;
const pageIntersectionHandlers = new WeakMap<Element, PageIntersectionHandler>();
let sharedPageObserver: IntersectionObserver | null = null;

function observePage(el: Element, handler: PageIntersectionHandler) {
  if (!sharedPageObserver) {
    sharedPageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          pageIntersectionHandlers.get(entry.target)?.(entry);
        }
      },
      {
        rootMargin: "450px 0px 450px 0px",
        threshold: [0, 0.45],
      }
    );
  }
  pageIntersectionHandlers.set(el, handler);
  sharedPageObserver.observe(el);
  return () => {
    pageIntersectionHandlers.delete(el);
    sharedPageObserver?.unobserve(el);
  };
}

// Stable empty lists so pages without annotations never look "changed"
const NO_HIGHLIGHTS: Highlight[] = [];
const NO_STROKES: DrawingStroke[] = [];
const NO_TEXTS: TextAnnotation[] = [];

function ReaderPageShellImpl({
  pdfDoc,
  pageNumber,
  scale,
  baseSize,
  activeTool,
  effectivePdfTheme,
  highlightColor,
  penColor,
  penWidth,
  highlights,
  strokes,
  textAnnotations,
  selectedStrokeId,
  isVisible,
  touchGestureLocked,
  onSelectStroke,
  onBecomeCurrent,
  onVisibilityChange,
  onCreateHighlight,
  onDeleteHighlight,
  onCreateStroke,
  onUpdateStroke,
  onDeleteStroke,
  onCreateTextAnnotation,
  onUpdateTextAnnotation,
  onDeleteTextAnnotation,
  registerElement,
}: PageShellProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const width = Math.max(1, Math.floor(baseSize.width * scale));
  const height = Math.max(1, Math.floor(baseSize.height * scale));

  useEffect(() => {
    const el = wrapperRef.current;
    registerElement(pageNumber, el);
    if (!el) return;

    const stopObserving = observePage(el, (entry) => {
      onVisibilityChange(pageNumber, entry.isIntersecting);
      if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
        onBecomeCurrent(pageNumber);
      }
    });
    return () => {
      stopObserving();
      registerElement(pageNumber, null);
    };
  }, [pageNumber, onBecomeCurrent, onVisibilityChange, registerElement]);

  return (
    <div
      ref={wrapperRef}
      data-page-number={pageNumber}
      className="relative mx-auto shrink-0 overflow-hidden rounded-md shadow-lg"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        backgroundColor: "var(--bg-surface)",
      }}
    >
      {isVisible ? (
        <>
          <PdfCanvas
            pdfDoc={pdfDoc}
            pageNumber={pageNumber}
            scale={scale}
            effectivePdfTheme={effectivePdfTheme}
          />
          <div
            className={
              touchGestureLocked ? "pointer-events-none select-none" : ""
            }
          >
            <TextLayer
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              scale={scale}
              width={width}
              height={height}
              activeTool={activeTool}
              effectivePdfTheme={effectivePdfTheme}
              highlightColor={highlightColor}
              highlights={highlights}
              touchGestureLocked={touchGestureLocked}
              onCreateHighlight={onCreateHighlight}
              onDeleteHighlight={onDeleteHighlight}
            />
            <DrawLayer
              pageNumber={pageNumber}
              width={width}
              height={height}
              activeTool={activeTool}
              penColor={penColor}
              penWidth={penWidth}
              strokes={strokes}
              highlights={highlights}
              textAnnotations={textAnnotations}
              selectedStrokeId={selectedStrokeId}
              touchGestureLocked={touchGestureLocked}
              onSelectStroke={onSelectStroke}
              onCreateStroke={onCreateStroke}
              onUpdateStroke={onUpdateStroke}
              onDeleteStroke={onDeleteStroke}
              onDeleteHighlight={onDeleteHighlight}
              onCreateTextAnnotation={onCreateTextAnnotation}
              onUpdateTextAnnotation={onUpdateTextAnnotation}
              onDeleteTextAnnotation={onDeleteTextAnnotation}
            />
          </div>
        </>
      ) : (
        <div
          className="flex h-full w-full items-center justify-center text-xs"
          style={{ color: "var(--text-secondary)" }}
        >
          Page {pageNumber}
        </div>
      )}
    </div>
  );
}

const ReaderPageShell = memo(ReaderPageShellImpl);

export default function ReaderPage() {
  const params = useParams<{ bookId: string }>();
  const router = useRouter();
  const bookId = params.bookId;

  const uiTheme = useReaderStore((s) => s.uiTheme);
  const pdfTheme = useReaderStore((s) => s.pdfTheme);
  const activeTool = useReaderStore((s) => s.activeTool);
  const zoom = useReaderStore((s) => s.zoom);
  const highlightColor = useReaderStore((s) => s.highlightColor);
  const penColor = useReaderStore((s) => s.penColor);
  const penWidth = useReaderStore((s) => s.penWidth);
  const textColor = useReaderStore((s) => s.textColor);
  const textFontSize = useReaderStore((s) => s.textFontSize);
  const eraserMode = useReaderStore((s) => s.eraserMode);
  const eraserSize = useReaderStore((s) => s.eraserSize);
  const copiedStrokes = useReaderStore((s) => s.copiedStrokes);
  const copiedTexts = useReaderStore((s) => s.copiedTexts);

  const setActiveTool = useReaderStore((s) => s.setActiveTool);
  const setZoom = useReaderStore((s) => s.setZoom);
  const zoomIn = useReaderStore((s) => s.zoomIn);
  const zoomOut = useReaderStore((s) => s.zoomOut);
  const setHighlightColor = useReaderStore((s) => s.setHighlightColor);
  const setPenColor = useReaderStore((s) => s.setPenColor);
  const setTextColor = useReaderStore((s) => s.setTextColor);
  const setTextFontSize = useReaderStore((s) => s.setTextFontSize);
  const setEraserMode = useReaderStore((s) => s.setEraserMode);
  const setEraserSize = useReaderStore((s) => s.setEraserSize);
  const setStoreCurrentPage = useReaderStore((s) => s.setCurrentPage);
  const setStoreTotalPages = useReaderStore((s) => s.setTotalPages);
  const clearAllSelections = useReaderStore((s) => s.clearAllSelections);
  const triggerPasteOnCurrentPage = useReaderStore(
    (s) => s.triggerPasteOnCurrentPage
  );

  const effectivePdfTheme = pdfTheme === "auto" ? uiTheme : pdfTheme;

  const [userId, setUserId] = useState<string | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [basePageSize, setBasePageSize] = useState<{
    width: number;
    height: number;
  }>({ width: 612, height: 792 });
  const [totalPages, setTotalPages] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageInput, setPageInput] = useState<string>("1");
  const [eraserMenuOpen, setEraserMenuOpen] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] =
    useState<RealtimeSyncStatus>("connecting");

  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [strokes, setStrokes] = useState<DrawingStroke[]>([]);
  const [textAnnotations, setTextAnnotations] = useState<TextAnnotation[]>([]);
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(
    () => new Set([1, 2, 3])
  );
  const [isPinching, setIsPinching] = useState<boolean>(false);

  // Undo / Redo History Stacks
  const [undoStack, setUndoStack] = useState<HistoryAction[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryAction[]>([]);
  const undoStackRef = useRef<HistoryAction[]>([]);
  const redoStackRef = useRef<HistoryAction[]>([]);
  const highlightsRef = useRef<Highlight[]>([]);
  const strokesRef = useRef<DrawingStroke[]>([]);
  const textAnnotationsRef = useRef<TextAnnotation[]>([]);
  const deletedTempIdsRef = useRef(new Set<string>());
  const selectedStrokeIdRef = useRef<string | null>(null);
  const eraserMenuRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<number>(zoom);
  const activeToolRef = useRef<ReaderTool>(activeTool);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    undoStackRef.current = undoStack;
  }, [undoStack]);

  useEffect(() => {
    redoStackRef.current = redoStack;
  }, [redoStack]);

  useEffect(() => {
    highlightsRef.current = highlights;
  }, [highlights]);

  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);

  useEffect(() => {
    textAnnotationsRef.current = textAnnotations;
    if (typeof window !== "undefined" && bookId) {
      try {
        window.localStorage.setItem(
          `inkread_texts_${bookId}`,
          JSON.stringify(textAnnotations)
        );
      } catch {
        // ignore storage quota errors
      }
    }
  }, [textAnnotations, bookId]);

  useEffect(() => {
    selectedStrokeIdRef.current = selectedStrokeId;
  }, [selectedStrokeId]);

  useEffect(() => {
    setStoreTotalPages(totalPages);
  }, [totalPages, setStoreTotalPages]);

  useEffect(() => {
    setStoreCurrentPage(currentPage);
  }, [currentPage, setStoreCurrentPage]);

  useEffect(() => {
    if (activeTool === "hand" || activeTool === "eraser") {
      setSelectedStrokeId(null);
      clearAllSelections();
    }
    if (activeTool !== "eraser") {
      setEraserMenuOpen(false);
    }
  }, [activeTool, clearAllSelections]);

  useEffect(() => {
    if (!eraserMenuOpen) return;
    const handleOutside = (e: Event) => {
      if (
        eraserMenuRef.current &&
        !eraserMenuRef.current.contains(e.target as Node)
      ) {
        setEraserMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("mousedown", handleOutside, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("mousedown", handleOutside, true);
    };
  }, [eraserMenuOpen]);

  const [statusText, setStatusText] = useState("Loading book...");
  const [error, setError] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);

  const rootShellRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pinchStageRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef(new Map<number, HTMLDivElement>());
  const initialJumpDoneRef = useRef(false);
  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  // Pending scroll sync after zoom state commits (prevents visual jump/flash)
  // Remembers which spot of which page sat under the zoom focus point, so the
  // same spot can be put back under the finger/cursor after the real zoom lands.
  const pendingZoomScrollRef = useRef<{
    page: number | null;
    fx: number;
    fy: number;
    px: number;
    py: number;
    fallbackLeft: number;
    fallbackTop: number;
  } | null>(null);

  // Live (GPU-only) zoom session: the stage is scaled with a CSS transform while
  // the user zooms, and the sharp re-render is committed once zooming settles.
  const liveZoomRef = useRef<{
    active: boolean;
    baseZoom: number;
    targetZoom: number;
    px: number;
    py: number;
    page: number | null;
    fx: number;
    fy: number;
    timer: ReturnType<typeof setTimeout> | null;
    clearOnLayout: boolean;
  }>({
    active: false,
    baseZoom: 1,
    targetZoom: 1,
    px: 0,
    py: 0,
    page: null,
    fx: 0,
    fy: 0,
    timer: null,
    clearOnLayout: false,
  });

  const pinchStateRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    startMidX: number;
    startMidY: number;
    lastMidX: number;
    lastMidY: number;
  }>({
    active: false,
    startDist: 0,
    startZoom: 1,
    startMidX: 0,
    startMidY: 0,
    lastMidX: 0,
    lastMidY: 0,
  });

  // After the real zoom lands: drop the temporary transform and put the page spot
  // that was under the focus point back under it, all before the browser paints.
  useLayoutEffect(() => {
    const live = liveZoomRef.current;
    const stage = pinchStageRef.current;
    if (live.clearOnLayout && stage) {
      stage.style.transition = "";
      stage.style.transform = "";
      stage.style.transformOrigin = "";
      stage.style.willChange = "";
      delete stage.dataset.liveZoom;
      live.clearOnLayout = false;
    }

    const pending = pendingZoomScrollRef.current;
    const container = scrollContainerRef.current;
    if (pending && container) {
      pendingZoomScrollRef.current = null;
      let left = pending.fallbackLeft;
      let top = pending.fallbackTop;
      const el =
        pending.page !== null
          ? pageElementsRef.current.get(pending.page)
          : undefined;
      if (el) {
        const cRect = container.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        left =
          container.scrollLeft +
          (r.left - cRect.left) +
          pending.fx * r.width -
          pending.px;
        top =
          container.scrollTop +
          (r.top - cRect.top) +
          pending.fy * r.height -
          pending.py;
      }
      container.scrollLeft = Math.max(0, left);
      container.scrollTop = Math.max(0, top);
    }
  }, [zoom]);

  // Keep fixed shell aligned with mobile visualViewport if browser ever shifts it
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;

    const syncVisualViewport = () => {
      const shell = rootShellRef.current;
      if (!shell) return;
      if (vv.scale > 1.01 || vv.offsetTop > 0 || vv.offsetLeft > 0) {
        shell.style.height = `${vv.height}px`;
        shell.style.transform = `translate3d(${vv.offsetLeft}px, ${vv.offsetTop}px, 0)`;
      } else {
        shell.style.height = "";
        shell.style.transform = "";
      }
    };

    vv.addEventListener("resize", syncVisualViewport);
    vv.addEventListener("scroll", syncVisualViewport);
    return () => {
      vv.removeEventListener("resize", syncVisualViewport);
      vv.removeEventListener("scroll", syncVisualViewport);
    };
  }, []);

  // Updates every "125%" label directly (no React re-render) while zooming live
  const setZoomLabels = useCallback((value: number) => {
    const text = `${Math.round(value * 100)}%`;
    document.querySelectorAll<HTMLElement>("[data-zoom-label]").forEach((el) => {
      const node = el.firstChild;
      if (node && node.nodeType === 3) node.nodeValue = text;
    });
  }, []);

  // Finds which page (and which fraction of it) is under a point of the viewer
  const captureAnchor = useCallback((px: number, py: number) => {
    const container = scrollContainerRef.current;
    if (!container) return { page: null as number | null, fx: 0, fy: 0 };
    const cRect = container.getBoundingClientRect();
    const x = cRect.left + px;
    const y = cRect.top + py;
    let bestPage: number | null = null;
    let bestDist = Infinity;
    let bestRect: DOMRect | null = null;
    pageElementsRef.current.forEach((el, page) => {
      const r = el.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < bestDist) {
        bestDist = d;
        bestPage = page;
        bestRect = r;
      }
    });
    if (bestPage === null || !bestRect) return { page: null, fx: 0, fy: 0 };
    const r = bestRect as DOMRect;
    return {
      page: bestPage as number,
      fx: (x - r.left) / Math.max(1, r.width),
      fy: (y - r.top) / Math.max(1, r.height),
    };
  }, []);

  // Starts a live zoom session around a focus point (no-op if one is running)
  const beginLiveZoom = useCallback(
    (px: number, py: number) => {
      const live = liveZoomRef.current;
      if (live.active) return;
      const container = scrollContainerRef.current;
      const stage = pinchStageRef.current;
      if (!container || !stage) return;

      const anchor = captureAnchor(px, py);
      live.active = true;
      live.baseZoom = zoomRef.current;
      live.targetZoom = zoomRef.current;
      live.px = px;
      live.py = py;
      live.page = anchor.page;
      live.fx = anchor.fx;
      live.fy = anchor.fy;

      const cRect = container.getBoundingClientRect();
      const sRect = stage.getBoundingClientRect();
      stage.style.transformOrigin = `${cRect.left + px - sRect.left}px ${
        cRect.top + py - sRect.top
      }px`;
      stage.style.willChange = "transform";
      stage.dataset.liveZoom = "true";
    },
    [captureAnchor]
  );

  // Moves the live zoom to a new target using only a CSS transform (instant, GPU)
  const applyLiveZoom = useCallback(
    (target: number, animate: boolean, panX = 0, panY = 0) => {
      const live = liveZoomRef.current;
      const stage = pinchStageRef.current;
      if (!live.active || !stage) return;
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
      live.targetZoom = next;
      const ratio = next / live.baseZoom;
      stage.style.transition = animate
        ? "transform 170ms cubic-bezier(0.2, 0.8, 0.2, 1)"
        : "none";
      stage.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${ratio})`;
      setZoomLabels(next);
    },
    [setZoomLabels]
  );

  // Ends the live session: do the real, sharp zoom once
  const commitLiveZoom = useCallback(
    (finalPx?: number, finalPy?: number) => {
      const live = liveZoomRef.current;
      if (live.timer) {
        clearTimeout(live.timer);
        live.timer = null;
      }
      if (!live.active) return;
      live.active = false;

      const stage = pinchStageRef.current;
      const container = scrollContainerRef.current;
      const next = live.targetZoom;
      const base = live.baseZoom;

      if (Math.abs(next - base) < 0.002 || !container) {
        if (stage) {
          stage.style.transition = "";
          stage.style.transform = "";
          stage.style.transformOrigin = "";
          stage.style.willChange = "";
          delete stage.dataset.liveZoom;
        }
        setZoomLabels(base);
        return;
      }

      const px = finalPx ?? live.px;
      const py = finalPy ?? live.py;
      const ratio = next / base;
      pendingZoomScrollRef.current = {
        page: live.page,
        fx: live.fx,
        fy: live.fy,
        px,
        py,
        fallbackLeft: (container.scrollLeft + live.px) * ratio - px,
        fallbackTop: (container.scrollTop + live.py) * ratio - py,
      };
      live.clearOnLayout = true;
      setZoom(next);

      // Safety net: never leave the temporary transform stuck on the stage
      setTimeout(() => {
        const l = liveZoomRef.current;
        const st = pinchStageRef.current;
        if (l.clearOnLayout && st) {
          st.style.transition = "";
          st.style.transform = "";
          st.style.transformOrigin = "";
          st.style.willChange = "";
          delete st.dataset.liveZoom;
          l.clearOnLayout = false;
        }
      }, 400);
    },
    [setZoom, setZoomLabels]
  );

  const scheduleLiveCommit = useCallback(
    (ms: number) => {
      const live = liveZoomRef.current;
      if (live.timer) clearTimeout(live.timer);
      live.timer = setTimeout(() => commitLiveZoom(), ms);
    },
    [commitLiveZoom]
  );

  // Zoom button steps: each click multiplies the zoom, animated smoothly
  const stepZoom = useCallback(
    (direction: 1 | -1) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      beginLiveZoom(container.clientWidth / 2, container.clientHeight / 2);
      const live = liveZoomRef.current;
      const factor = 1.25;
      applyLiveZoom(
        direction > 0 ? live.targetZoom * factor : live.targetZoom / factor,
        true
      );
      scheduleLiveCommit(260);
    },
    [beginLiveZoom, applyLiveZoom, scheduleLiveCommit]
  );

  // Non-passive native touch listeners on the PDF stage so 2-finger pinch never triggers browser zoom
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const commitPinchGesture = () => {
      if (!pinchStateRef.current.active) return;
      const { lastMidX, lastMidY } = pinchStateRef.current;
      pinchStateRef.current.active = false;
      setIsPinching(false);
      commitLiveZoom(lastMidX, lastMidY);
    };

    const onNativeTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        // Prevent browser from starting native page pinch-zoom
        e.preventDefault();
        isPanningRef.current = false;

        const dist = getNativeTouchDistance(e.touches[0], e.touches[1]);
        const rect = container.getBoundingClientRect();
        const midX =
          (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const midY =
          (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;

        // Join a running live zoom (e.g. a button animation) or start a new one
        beginLiveZoom(midX, midY);
        const live = liveZoomRef.current;
        if (live.timer) {
          clearTimeout(live.timer);
          live.timer = null;
        }

        pinchStateRef.current = {
          active: true,
          startDist: Math.max(12, dist),
          startZoom: live.targetZoom,
          startMidX: live.px,
          startMidY: live.py,
          lastMidX: live.px,
          lastMidY: live.py,
        };

        setIsPinching(true);
        return;
      }

      if (e.touches.length === 1 && activeToolRef.current === "hand") {
        isPanningRef.current = true;
        panStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          scrollLeft: container.scrollLeft,
          scrollTop: container.scrollTop,
        };
      }
    };

    const onNativeTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (!pinchStateRef.current.active) return;

        const dist = getNativeTouchDistance(e.touches[0], e.touches[1]);
        const rect = container.getBoundingClientRect();
        const midX =
          (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const midY =
          (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;

        const rawRatio = dist / pinchStateRef.current.startDist;
        const panDx = midX - pinchStateRef.current.startMidX;
        const panDy = midY - pinchStateRef.current.startMidY;

        pinchStateRef.current.lastMidX = midX;
        pinchStateRef.current.lastMidY = midY;

        applyLiveZoom(
          pinchStateRef.current.startZoom * rawRatio,
          false,
          panDx,
          panDy
        );
        return;
      }

      if (
        isPanningRef.current &&
        e.touches.length === 1 &&
        activeToolRef.current === "hand"
      ) {
        e.preventDefault();
        const dx = e.touches[0].clientX - panStartRef.current.x;
        const dy = e.touches[0].clientY - panStartRef.current.y;
        container.scrollLeft = panStartRef.current.scrollLeft - dx;
        container.scrollTop = panStartRef.current.scrollTop - dy;
      }
    };

    const onNativeTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2 && pinchStateRef.current.active) {
        commitPinchGesture();
      }
      if (e.touches.length === 0) {
        isPanningRef.current = false;
      }
    };

    container.addEventListener("touchstart", onNativeTouchStart, {
      passive: false,
    });
    container.addEventListener("touchmove", onNativeTouchMove, {
      passive: false,
    });
    container.addEventListener("touchend", onNativeTouchEnd, { passive: true });
    container.addEventListener("touchcancel", onNativeTouchEnd, {
      passive: true,
    });

    return () => {
      container.removeEventListener("touchstart", onNativeTouchStart);
      container.removeEventListener("touchmove", onNativeTouchMove);
      container.removeEventListener("touchend", onNativeTouchEnd);
      container.removeEventListener("touchcancel", onNativeTouchEnd);
    };
  }, [beginLiveZoom, applyLiveZoom, commitLiveZoom]);

  // Ctrl/Cmd + Mouse Scroll (and trackpad pinch) to zoom smoothly at the cursor
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      const container = scrollContainerRef.current;
      if (!container) return;

      const normalizedDelta =
        e.deltaMode === 1
          ? e.deltaY * 16
          : e.deltaMode === 2
            ? e.deltaY * 100
            : e.deltaY;
      const clampedDelta = Math.max(-120, Math.min(120, normalizedDelta));
      const factor = Math.exp(-clampedDelta * 0.0022);

      const rect = container.getBoundingClientRect();
      const pointerX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const pointerY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

      beginLiveZoom(pointerX, pointerY);
      const live = liveZoomRef.current;
      // Mouse-wheel notches glide; smooth trackpad deltas follow the fingers directly
      applyLiveZoom(
        live.targetZoom * factor,
        e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50
      );
      scheduleLiveCommit(170);
    };

    window.addEventListener("wheel", handleWheel, { passive: false });
    return () => window.removeEventListener("wheel", handleWheel);
  }, [beginLiveZoom, applyLiveZoom, scheduleLiveCommit]);

  // Catch-up fetch for tab resume / reconnect
  const refreshAnnotationsFromServer = useCallback(async () => {
    if (!bookId) return;
    // Send edits made offline first, so the fresh copy below already contains them
    await replayQueue();
    const [bmRes, hlRes, drawRes, textRes] = await Promise.all([
      supabase
        .from("bookmarks")
        .select("*")
        .eq("book_id", bookId)
        .order("page_number", { ascending: true }),
      supabase
        .from("highlights")
        .select("*")
        .eq("book_id", bookId)
        .order("created_at", { ascending: true }),
      supabase
        .from("drawings")
        .select("*")
        .eq("book_id", bookId)
        .order("created_at", { ascending: true }),
      supabase
        .from("text_annotations")
        .select("*")
        .eq("book_id", bookId)
        .order("created_at", { ascending: true }),
    ]);

    if (!bmRes.error && bmRes.data) {
      const remoteBookmarks = bmRes.data as Bookmark[];
      setBookmarks((prev) =>
        mergeSyncedItems(
          remoteBookmarks,
          prev,
          deletedTempIdsRef.current,
          isMatchingTempBookmark
        )
      );
    }

    if (!hlRes.error && hlRes.data) {
      const remoteHighlights = hlRes.data as Highlight[];
      setHighlights((prev) =>
        mergeSyncedItems(
          remoteHighlights,
          prev,
          deletedTempIdsRef.current,
          isMatchingTempHighlight
        )
      );
    }

    if (!drawRes.error && drawRes.data) {
      const remoteStrokes = drawRes.data as DrawingStroke[];
      setStrokes((prev) =>
        mergeSyncedItems(
          remoteStrokes,
          prev,
          deletedTempIdsRef.current,
          isMatchingTempStroke
        )
      );
    }

    if (!textRes.error && textRes.data) {
      const remoteTexts = textRes.data as TextAnnotation[];
      setTextAnnotations((prev) =>
        mergeSyncedItems(
          remoteTexts,
          prev,
          deletedTempIdsRef.current,
          isMatchingTempText
        )
      );
    }
  }, [bookId]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;

    async function initReader() {
      const session = await getSessionOrStored();

      if (!session) {
        router.replace("/login");
        return;
      }
      if (cancelled) return;
      setUserId(session.user.id);

      // Start loading the PDF engine now so it is ready when the file arrives
      void getPdfJs().catch(() => {});

      try {
        setStatusText("Fetching book details...");
        const [bookRes, bmRes, hlRes, drawRes, textRes] = await Promise.all([
          // The cover image is not needed in the reader, so it is not downloaded
          supabase
            .from("books")
            .select(BOOK_LIST_COLUMNS)
            .eq("id", bookId)
            .single(),
          supabase
            .from("bookmarks")
            .select("*")
            .eq("book_id", bookId)
            .order("page_number", { ascending: true }),
          supabase
            .from("highlights")
            .select("*")
            .eq("book_id", bookId)
            .order("created_at", { ascending: true }),
          supabase
            .from("drawings")
            .select("*")
            .eq("book_id", bookId)
            .order("created_at", { ascending: true }),
          supabase
            .from("text_annotations")
            .select("*")
            .eq("book_id", bookId)
            .order("created_at", { ascending: true }),
        ]);

        let bookRow = bookRes.data as unknown as Book | null;
        if (bookRes.error || !bookRow) {
          // Retry with the full row in case the column list does not match this database
          const retry = await supabase
            .from("books")
            .select("*")
            .eq("id", bookId)
            .single();
          bookRow = retry.error ? null : (retry.data as Book | null);
        }
        if (!bookRow) {
          throw new Error("Book not found in your library.");
        }

        // Where this person stopped (each reader has their own place in every book)
        const myProgress = (await loadProgress(session.user.id)).get(bookId);
        const loadedBook: Book = {
          ...bookRow,
          last_page: myProgress?.last_page ?? 1,
          last_opened_at: myProgress?.last_opened_at ?? null,
        };
        if (cancelled) return;

        setBook(loadedBook);
        setBookmarks((bmRes.data ?? []) as Bookmark[]);
        setHighlights((hlRes.data ?? []) as Highlight[]);
        setStrokes((drawRes.data ?? []) as DrawingStroke[]);

        if (!textRes.error && textRes.data) {
          setTextAnnotations(textRes.data as TextAnnotation[]);
        } else if (typeof window !== "undefined") {
          try {
            const cached = window.localStorage.getItem(
              `inkread_texts_${bookId}`
            );
            if (cached) {
              setTextAnnotations(JSON.parse(cached) as TextAnnotation[]);
            }
          } catch {
            // ignore parse errors
          }
        }

        const startPage = Math.max(1, loadedBook.last_page || 1);
        setCurrentPage(startPage);
        setPageInput(String(startPage));
        setVisiblePages(
          new Set([Math.max(1, startPage - 1), startPage, startPage + 1])
        );

        setStatusText("Opening book... 0%");
        const buffer = await downloadPdfFromDrive(
          loadedBook.drive_file_id,
          (pct) => {
            if (!cancelled) {
              setStatusText(`Loading PDF... ${pct}%`);
            }
          }
        );

        if (cancelled) return;
        setStatusText("Preparing pages...");

        const pdfjs = await getPdfJs();
        const task = pdfjs.getDocument({
          // `buffer` is already a private copy, so it can be handed to the worker as is
          data: new Uint8Array(buffer),
        });
        loadingTask = task;

        const doc = await task.promise;
        if (cancelled) return;

        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        firstPage.cleanup();

        const containerWidth = scrollContainerRef.current?.clientWidth ?? 800;
        const autoFitScale = Math.min(
          1.25,
          Math.max(0.55, (containerWidth - 36) / vp.width)
        );
        setZoom(autoFitScale);

        setBasePageSize({
          width: Math.floor(vp.width),
          height: Math.floor(vp.height),
        });
        setTotalPages(doc.numPages);
        setPdfDoc(doc);
        setStatusText("");
        // Keep this reader page on the device too, so the book also opens with no connection
        rememberOpenedBook(loadedBook.id);

        void saveProgress(session.user.id, loadedBook.id, loadedBook.last_page);
      } catch (err) {
        if (!cancelled) {
          // Only the admin can reconnect Google Drive; readers never need it
          if (err instanceof DriveAuthError && getStoredIsAdmin(session.user.id) === true) {
            setNeedsReconnect(true);
          }
          setError(
            err instanceof Error ? err.message : "Failed to open this PDF."
          );
          setStatusText("");
        }
      }
    }

    initReader();

    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [bookId, router, setZoom]);

  // --- Supabase Realtime Subscription ---
  useEffect(() => {
    if (!userId || !book?.id) return;

    const activeBookId = book.id;
    let hasSubscribedOnce = false;
    setSyncStatus("connecting");

    const channel = supabase
      .channel(`reader-sync-${activeBookId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "bookmarks",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as Bookmark;
          setBookmarks((prev) => {
            if (prev.some((b) => b.id === incoming.id)) return prev;
            const matchIdx = prev.findIndex((b) =>
              isMatchingTempBookmark(b, incoming)
            );
            if (matchIdx !== -1) {
              return prev.map((b, idx) => (idx === matchIdx ? incoming : b));
            }
            return [...prev, incoming].sort(
              (a, b) => a.page_number - b.page_number
            );
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "bookmarks",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as Bookmark;
          setBookmarks((prev) =>
            prev
              .map((b) => (b.id === incoming.id ? incoming : b))
              .sort((a, b) => a.page_number - b.page_number)
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "bookmarks",
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;
          setBookmarks((prev) => prev.filter((b) => b.id !== deletedId));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "highlights",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as Highlight;
          setHighlights((prev) => {
            if (prev.some((h) => h.id === incoming.id)) return prev;
            const matchIdx = prev.findIndex((h) =>
              isMatchingTempHighlight(h, incoming)
            );
            if (matchIdx !== -1) {
              return prev.map((h, idx) => (idx === matchIdx ? incoming : h));
            }
            return [...prev, incoming];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "highlights",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as Highlight;
          setHighlights((prev) => {
            if (!prev.some((h) => h.id === incoming.id)) {
              return [...prev, incoming];
            }
            return prev.map((h) => (h.id === incoming.id ? incoming : h));
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "highlights",
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;
          setHighlights((prev) => {
            if (!prev.some((h) => h.id === deletedId)) return prev;
            return prev.filter((h) => h.id !== deletedId);
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "drawings",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as DrawingStroke;
          setStrokes((prev) => {
            if (prev.some((s) => s.id === incoming.id)) return prev;
            const matchIdx = prev.findIndex((s) =>
              isMatchingTempStroke(s, incoming)
            );
            if (matchIdx !== -1) {
              return prev.map((s, idx) => (idx === matchIdx ? incoming : s));
            }
            return [...prev, incoming];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "drawings",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as DrawingStroke;
          setStrokes((prev) => {
            if (!prev.some((s) => s.id === incoming.id)) {
              return [...prev, incoming];
            }
            return prev.map((s) => (s.id === incoming.id ? incoming : s));
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "drawings",
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;

          if (selectedStrokeIdRef.current === deletedId) {
            setSelectedStrokeId(null);
          }

          const storeState = useReaderStore.getState();
          if (storeState.selectedStrokeIds.includes(deletedId)) {
            storeState.setGroupSelection(
              storeState.selectedPage,
              storeState.selectedStrokeIds.filter((id) => id !== deletedId),
              storeState.selectedTextIds
            );
          }

          setStrokes((prev) => {
            if (!prev.some((s) => s.id === deletedId)) return prev;
            return prev.filter((s) => s.id !== deletedId);
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "text_annotations",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as TextAnnotation;
          setTextAnnotations((prev) => {
            if (prev.some((t) => t.id === incoming.id)) return prev;
            const matchIdx = prev.findIndex((t) =>
              isMatchingTempText(t, incoming)
            );
            if (matchIdx !== -1) {
              return prev.map((t, idx) => (idx === matchIdx ? incoming : t));
            }
            return [...prev, incoming];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "text_annotations",
          filter: `book_id=eq.${activeBookId}`,
        },
        (payload) => {
          const incoming = payload.new as TextAnnotation;
          setTextAnnotations((prev) => {
            if (!prev.some((t) => t.id === incoming.id)) {
              return [...prev, incoming];
            }
            return prev.map((t) => (t.id === incoming.id ? incoming : t));
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "text_annotations",
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) return;

          const storeState = useReaderStore.getState();
          if (storeState.selectedTextIds.includes(deletedId)) {
            storeState.setGroupSelection(
              storeState.selectedPage,
              storeState.selectedStrokeIds,
              storeState.selectedTextIds.filter((id) => id !== deletedId)
            );
          }

          setTextAnnotations((prev) => {
            if (!prev.some((t) => t.id === deletedId)) return prev;
            return prev.filter((t) => t.id !== deletedId);
          });
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setSyncStatus("live");
          if (hasSubscribedOnce) {
            void refreshAnnotationsFromServer();
          }
          hasSubscribedOnce = true;
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setSyncStatus("offline");
        }
      });

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshAnnotationsFromServer();
      }
    };

    const handleOnline = () => {
      setSyncStatus("connecting");
      void refreshAnnotationsFromServer();
    };

    const handleOffline = () => {
      setSyncStatus("offline");
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      void supabase.removeChannel(channel);
    };
  }, [userId, book?.id, refreshAnnotationsFromServer]);

  useEffect(() => {
    if (!pdfDoc || !book || initialJumpDoneRef.current) return;
    initialJumpDoneRef.current = true;

    const target = Math.min(totalPages, Math.max(1, book.last_page || 1));
    if (target > 1) {
      requestAnimationFrame(() => {
        const el = pageElementsRef.current.get(target);
        el?.scrollIntoView({ behavior: "auto", block: "start" });
      });
    }
  }, [pdfDoc, book, totalPages]);

  useEffect(() => {
    if (!book || !pdfDoc) return;
    setPageInput(String(currentPage));

    const timer = setTimeout(() => {
      if (userId) void saveProgress(userId, book.id, currentPage);
    }, 900);

    return () => clearTimeout(timer);
  }, [currentPage, book, pdfDoc, userId]);

  const jumpToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(totalPages, Math.max(1, target));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      setVisiblePages((prev) => {
        const next = new Set(prev);
        next.add(clamped);
        if (clamped > 1) next.add(clamped - 1);
        if (clamped < totalPages) next.add(clamped + 1);
        return next;
      });
      const el = pageElementsRef.current.get(clamped);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [totalPages]
  );

  const handleFitWidth = () => {
    // Drop any in-progress live zoom so it cannot fight the fit-to-width
    const live = liveZoomRef.current;
    if (live.timer) clearTimeout(live.timer);
    live.timer = null;
    live.active = false;
    const stage = pinchStageRef.current;
    if (stage) {
      stage.style.transition = "";
      stage.style.transform = "";
      stage.style.transformOrigin = "";
      stage.style.willChange = "";
      delete stage.dataset.liveZoom;
    }
    const containerWidth = scrollContainerRef.current?.clientWidth ?? 800;
    const fit = Math.max(MIN_ZOOM, (containerWidth - 24) / basePageSize.width);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollLeft = 0;
    }
    setZoom(fit);
  };

  const handleZoomIn = () => stepZoom(1);

  const handleZoomOut = () => stepZoom(-1);

  // --- Bookmark CRUD Handlers ---

  const handleCreateBookmark = useCallback(
    async (payload: { pageNumber: number; title: string; color: string }) => {
      if (!userId || !book) return;
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimistic: Bookmark = {
        id: tempId,
        book_id: book.id,
        user_id: userId,
        page_number: payload.pageNumber,
        title: payload.title,
        color: payload.color,
        created_at: new Date().toISOString(),
      };

      setBookmarks((prev) =>
        [...prev, optimistic].sort((a, b) => a.page_number - b.page_number)
      );

      const { data, error: insertErr } = await supabase
        .from("bookmarks")
        .insert({
          user_id: userId,
          book_id: book.id,
          page_number: payload.pageNumber,
          title: payload.title,
          color: payload.color,
        })
        .select("*")
        .single();

      if (!insertErr && data) {
        const saved = data as Bookmark;
        if (deletedTempIdsRef.current.has(tempId)) {
          deletedTempIdsRef.current.delete(tempId);
          setBookmarks((prev) =>
            prev.filter((b) => b.id !== tempId && b.id !== saved.id)
          );
          await supabase.from("bookmarks").delete().eq("id", saved.id);
          return;
        }
        setBookmarks((prev) =>
          reconcileSavedItem(prev, tempId, saved).sort(
            (a, b) => a.page_number - b.page_number
          )
        );
      } else {
        setBookmarks((prev) => prev.filter((b) => b.id !== tempId));
      }
    },
    [userId, book]
  );

  const handleUpdateBookmark = useCallback(
    async (id: string, updates: { title?: string; color?: string }) => {
      setBookmarks((prev) =>
        prev.map((b) => (b.id === id ? { ...b, ...updates } : b))
      );
      if (!id.startsWith("temp-")) {
        await supabase.from("bookmarks").update(updates).eq("id", id);
      }
    },
    []
  );

  const handleDeleteBookmark = useCallback(async (id: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
    if (id.startsWith("temp-")) {
      deletedTempIdsRef.current.add(id);
    } else {
      await supabase.from("bookmarks").delete().eq("id", id);
    }
  }, []);

  const currentPageBookmark = useMemo(
    () => bookmarks.find((b) => b.page_number === currentPage) ?? null,
    [bookmarks, currentPage]
  );

  const handleToggleCurrentBookmark = async () => {
    if (currentPageBookmark) {
      await handleDeleteBookmark(currentPageBookmark.id);
    } else {
      await handleCreateBookmark({
        pageNumber: currentPage,
        title: `Page ${currentPage}`,
        color: "#6366f1",
      });
    }
  };

  // --- Persistence Helpers ---

  const persistHighlight = useCallback(
    async (item: Highlight) => {
      if (!userId || !book) return;
      const tempId = item.id;
      const { data, error: insertError } = await supabase
        .from("highlights")
        .insert({
          user_id: userId,
          book_id: book.id,
          page_number: item.page_number,
          text_content: item.text_content,
          color: item.color,
          rects: item.rects,
        })
        .select("*")
        .single();

      if (!insertError && data) {
        const saved = data as Highlight;
        if (deletedTempIdsRef.current.has(tempId)) {
          deletedTempIdsRef.current.delete(tempId);
          setHighlights((prev) =>
            prev.filter((h) => h.id !== tempId && h.id !== saved.id)
          );
          await supabase.from("highlights").delete().eq("id", saved.id);
          return;
        }
        setHighlights((prev) => reconcileSavedItem(prev, tempId, saved));
        const swapId = (stack: HistoryAction[]) =>
          stack.map((act) =>
            (act.kind === "add-highlight" || act.kind === "remove-highlight") &&
            act.item.id === tempId
              ? { ...act, item: saved }
              : act
          );
        setUndoStack(swapId);
        setRedoStack(swapId);
      } else {
        setHighlights((prev) => prev.filter((h) => h.id !== tempId));
      }
    },
    [userId, book]
  );

  const persistStroke = useCallback(
    async (item: DrawingStroke): Promise<DrawingStroke | null> => {
      if (!userId || !book) return null;
      const tempId = item.id;
      const { data, error: insertError } = await supabase
        .from("drawings")
        .insert({
          user_id: userId,
          book_id: book.id,
          page_number: item.page_number,
          color: item.color,
          stroke_width: item.stroke_width,
          points: item.points,
        })
        .select("*")
        .single();

      if (!insertError && data) {
        const saved = data as DrawingStroke;
        if (deletedTempIdsRef.current.has(tempId)) {
          deletedTempIdsRef.current.delete(tempId);
          setStrokes((prev) =>
            prev.filter((s) => s.id !== tempId && s.id !== saved.id)
          );
          await supabase.from("drawings").delete().eq("id", saved.id);
          return null;
        }

        const latestLocal = strokesRef.current.find((s) => s.id === tempId);
        const finalStroke: DrawingStroke = latestLocal
          ? {
              ...saved,
              color: latestLocal.color,
              points: latestLocal.points,
            }
          : saved;

        if (
          latestLocal &&
          (latestLocal.color !== saved.color ||
            latestLocal.points !== saved.points)
        ) {
          void supabase
            .from("drawings")
            .update({
              color: finalStroke.color,
              points: finalStroke.points,
            })
            .eq("id", saved.id);
        }

        setStrokes((prev) => reconcileSavedItem(prev, tempId, finalStroke));
        if (selectedStrokeIdRef.current === tempId) {
          setSelectedStrokeId(finalStroke.id);
        }

        const storeState = useReaderStore.getState();
        if (storeState.selectedStrokeIds.includes(tempId)) {
          storeState.setGroupSelection(
            storeState.selectedPage,
            storeState.selectedStrokeIds.map((id) =>
              id === tempId ? finalStroke.id : id
            ),
            storeState.selectedTextIds
          );
        }

        const swapId = (stack: HistoryAction[]) =>
          stack.map((act) => {
            if (
              (act.kind === "add-stroke" || act.kind === "remove-stroke") &&
              act.item.id === tempId
            ) {
              return { ...act, item: { ...act.item, id: finalStroke.id } };
            }
            if (act.kind === "update-stroke") {
              return {
                ...act,
                before:
                  act.before.id === tempId
                    ? { ...act.before, id: finalStroke.id }
                    : act.before,
                after:
                  act.after.id === tempId
                    ? { ...act.after, id: finalStroke.id }
                    : act.after,
              };
            }
            return act;
          });
        setUndoStack(swapId);
        setRedoStack(swapId);
        return finalStroke;
      } else {
        setStrokes((prev) => prev.filter((s) => s.id !== tempId));
        if (selectedStrokeIdRef.current === tempId) {
          setSelectedStrokeId(null);
        }
        return null;
      }
    },
    [userId, book]
  );

  const persistTextAnnotation = useCallback(
    async (item: TextAnnotation): Promise<TextAnnotation> => {
      if (!userId || !book) return item;
      const tempId = item.id;
      const { data, error: insertError } = await supabase
        .from("text_annotations")
        .insert({
          user_id: userId,
          book_id: book.id,
          page_number: item.page_number,
          x: item.x,
          y: item.y,
          text: item.text,
          color: item.color,
          font_size: item.font_size,
        })
        .select("*")
        .single();

      if (insertError || !data) {
        return item;
      }

      const saved = data as TextAnnotation;
      if (deletedTempIdsRef.current.has(tempId)) {
        deletedTempIdsRef.current.delete(tempId);
        setTextAnnotations((prev) =>
          prev.filter((t) => t.id !== tempId && t.id !== saved.id)
        );
        await supabase.from("text_annotations").delete().eq("id", saved.id);
        return saved;
      }

      const latestLocal = textAnnotationsRef.current.find(
        (t) => t.id === tempId
      );
      const finalItem: TextAnnotation = latestLocal
        ? {
            ...saved,
            x: latestLocal.x,
            y: latestLocal.y,
            text: latestLocal.text,
            color: latestLocal.color,
            font_size: latestLocal.font_size,
          }
        : saved;

      if (
        latestLocal &&
        (latestLocal.x !== saved.x ||
          latestLocal.y !== saved.y ||
          latestLocal.text !== saved.text ||
          latestLocal.color !== saved.color ||
          latestLocal.font_size !== saved.font_size)
      ) {
        void supabase
          .from("text_annotations")
          .update({
            x: finalItem.x,
            y: finalItem.y,
            text: finalItem.text,
            color: finalItem.color,
            font_size: finalItem.font_size,
          })
          .eq("id", saved.id);
      }

      setTextAnnotations((prev) => reconcileSavedItem(prev, tempId, finalItem));

      const storeState = useReaderStore.getState();
      if (storeState.selectedTextIds.includes(tempId)) {
        storeState.setGroupSelection(
          storeState.selectedPage,
          storeState.selectedStrokeIds,
          storeState.selectedTextIds.map((id) =>
            id === tempId ? finalItem.id : id
          )
        );
      }

      const swapId = (stack: HistoryAction[]) =>
        stack.map((act) => {
          if (
            (act.kind === "add-text" || act.kind === "remove-text") &&
            act.item.id === tempId
          ) {
            return { ...act, item: { ...act.item, id: finalItem.id } };
          }
          if (act.kind === "update-text") {
            return {
              ...act,
              before:
                act.before.id === tempId
                  ? { ...act.before, id: finalItem.id }
                  : act.before,
              after:
                act.after.id === tempId
                  ? { ...act.after, id: finalItem.id }
                  : act.after,
            };
          }
          return act;
        });
      setUndoStack(swapId);
      setRedoStack(swapId);
      return finalItem;
    },
    [userId, book]
  );

  const removeHighlightRecord = useCallback(async (id: string) => {
    if (id.startsWith("temp-")) {
      deletedTempIdsRef.current.add(id);
    } else {
      await supabase.from("highlights").delete().eq("id", id);
    }
  }, []);

  const removeStrokeRecord = useCallback(async (id: string) => {
    if (id.startsWith("temp-")) {
      deletedTempIdsRef.current.add(id);
    } else {
      await supabase.from("drawings").delete().eq("id", id);
    }
  }, []);

  const removeTextRecord = useCallback(async (id: string) => {
    if (id.startsWith("temp-")) {
      deletedTempIdsRef.current.add(id);
    } else {
      await supabase.from("text_annotations").delete().eq("id", id);
    }
  }, []);

  // --- Highlight Handlers ---
  const handleCreateHighlight = useCallback(
    async (payload: {
      pageNumber: number;
      textContent: string;
      color: string;
      rects: HighlightRect[];
    }) => {
      if (!userId || !book) return;

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimisticHighlight: Highlight = {
        id: tempId,
        user_id: userId,
        book_id: book.id,
        page_number: payload.pageNumber,
        text_content: payload.textContent,
        color: payload.color,
        rects: payload.rects,
        note: null,
        created_at: new Date().toISOString(),
      };

      setHighlights((prev) => [...prev, optimisticHighlight]);
      setUndoStack((prev) => [
        ...prev,
        { kind: "add-highlight", item: optimisticHighlight },
      ]);
      setRedoStack([]);

      await persistHighlight(optimisticHighlight);
    },
    [userId, book, persistHighlight]
  );

  const handleDeleteHighlight = useCallback(
    async (id: string) => {
      const target = highlightsRef.current.find((h) => h.id === id);
      if (!target) return;

      setHighlights((prev) => prev.filter((h) => h.id !== id));
      setUndoStack((prev) => [
        ...prev,
        { kind: "remove-highlight", item: target },
      ]);
      setRedoStack([]);

      await removeHighlightRecord(id);
    },
    [removeHighlightRecord]
  );

  // --- Stroke Handlers ---
  const handleCreateStroke = useCallback(
    async (payload: {
      pageNumber: number;
      color: string;
      strokeWidth: number;
      points: StrokePoint[];
    }): Promise<DrawingStroke | null> => {
      if (!userId || !book) return null;

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimisticStroke: DrawingStroke = {
        id: tempId,
        user_id: userId,
        book_id: book.id,
        page_number: payload.pageNumber,
        color: payload.color,
        stroke_width: payload.strokeWidth,
        points: payload.points,
        created_at: new Date().toISOString(),
      };

      setStrokes((prev) => [...prev, optimisticStroke]);
      setUndoStack((prev) => [
        ...prev,
        { kind: "add-stroke", item: optimisticStroke },
      ]);
      setRedoStack([]);

      void persistStroke(optimisticStroke);
      return optimisticStroke;
    },
    [userId, book, persistStroke]
  );

  const handleUpdateStroke = useCallback(
    async (
      id: string,
      updates: { color?: string; points?: StrokePoint[] }
    ) => {
      const before = strokesRef.current.find((s) => s.id === id);
      if (!before) return;

      const after: DrawingStroke = {
        ...before,
        color: updates.color ?? before.color,
        points: updates.points ?? before.points,
      };

      setStrokes((prev) => prev.map((s) => (s.id === id ? after : s)));
      setUndoStack((prev) => [
        ...prev,
        { kind: "update-stroke", before, after },
      ]);
      setRedoStack([]);

      if (!id.startsWith("temp-")) {
        await supabase
          .from("drawings")
          .update({
            color: after.color,
            points: after.points,
          })
          .eq("id", id);
      }
    },
    []
  );

  const handleDeleteStroke = useCallback(
    async (id: string) => {
      const target = strokesRef.current.find((s) => s.id === id);
      if (!target) return;

      if (selectedStrokeIdRef.current === id) {
        setSelectedStrokeId(null);
      }

      setStrokes((prev) => prev.filter((s) => s.id !== id));
      setUndoStack((prev) => [
        ...prev,
        { kind: "remove-stroke", item: target },
      ]);
      setRedoStack([]);

      await removeStrokeRecord(id);
    },
    [removeStrokeRecord]
  );

  // --- Text Annotation Handlers ---
  const handleCreateTextAnnotation = useCallback(
    async (payload: {
      pageNumber: number;
      x: number;
      y: number;
      text: string;
      color: string;
      fontSize: number;
    }): Promise<TextAnnotation | null> => {
      if (!userId || !book) return null;

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimisticText: TextAnnotation = {
        id: tempId,
        user_id: userId,
        book_id: book.id,
        page_number: payload.pageNumber,
        x: payload.x,
        y: payload.y,
        text: payload.text,
        color: payload.color,
        font_size: payload.fontSize,
        created_at: new Date().toISOString(),
      };

      setTextAnnotations((prev) => [...prev, optimisticText]);
      setUndoStack((prev) => [
        ...prev,
        { kind: "add-text", item: optimisticText },
      ]);
      setRedoStack([]);

      void persistTextAnnotation(optimisticText);
      return optimisticText;
    },
    [userId, book, persistTextAnnotation]
  );

  const handleUpdateTextAnnotation = useCallback(
    async (
      id: string,
      updates: {
        x?: number;
        y?: number;
        text?: string;
        color?: string;
        font_size?: number;
      }
    ) => {
      const before = textAnnotationsRef.current.find((t) => t.id === id);
      if (!before) return;

      const after: TextAnnotation = {
        ...before,
        x: updates.x ?? before.x,
        y: updates.y ?? before.y,
        text: updates.text ?? before.text,
        color: updates.color ?? before.color,
        font_size: updates.font_size ?? before.font_size,
      };

      setTextAnnotations((prev) => prev.map((t) => (t.id === id ? after : t)));
      setUndoStack((prev) => [
        ...prev,
        { kind: "update-text", before, after },
      ]);
      setRedoStack([]);

      if (!id.startsWith("temp-")) {
        await supabase
          .from("text_annotations")
          .update({
            x: after.x,
            y: after.y,
            text: after.text,
            color: after.color,
            font_size: after.font_size,
          })
          .eq("id", id);
      }
    },
    []
  );

  const handleDeleteTextAnnotation = useCallback(
    async (id: string) => {
      const target = textAnnotationsRef.current.find((t) => t.id === id);
      if (!target) return;

      setTextAnnotations((prev) => prev.filter((t) => t.id !== id));
      setUndoStack((prev) => [
        ...prev,
        { kind: "remove-text", item: target },
      ]);
      setRedoStack([]);

      await removeTextRecord(id);
    },
    [removeTextRecord]
  );

  // --- Undo / Redo ---
  const handleUndo = useCallback(async () => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;

    const action = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    undoStackRef.current = nextUndo;
    setUndoStack(nextUndo);
    setRedoStack((prev) => [...prev, action]);

    const targetPage =
      action.kind === "update-stroke" || action.kind === "update-text"
        ? action.before.page_number
        : action.item.page_number;

    if (targetPage !== currentPage) {
      jumpToPage(targetPage);
    }

    if (action.kind === "add-highlight") {
      setHighlights((prev) => prev.filter((h) => h.id !== action.item.id));
      await removeHighlightRecord(action.item.id);
    } else if (action.kind === "remove-highlight") {
      const restored: Highlight = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setHighlights((prev) => [...prev, restored]);
      setRedoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistHighlight(restored);
    } else if (action.kind === "add-stroke") {
      if (selectedStrokeIdRef.current === action.item.id) {
        setSelectedStrokeId(null);
      }
      setStrokes((prev) => prev.filter((s) => s.id !== action.item.id));
      await removeStrokeRecord(action.item.id);
    } else if (action.kind === "remove-stroke") {
      const restored: DrawingStroke = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setStrokes((prev) => [...prev, restored]);
      setRedoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistStroke(restored);
    } else if (action.kind === "update-stroke") {
      setStrokes((prev) =>
        prev.map((s) => (s.id === action.before.id ? action.before : s))
      );
      if (!action.before.id.startsWith("temp-")) {
        await supabase
          .from("drawings")
          .update({
            color: action.before.color,
            points: action.before.points,
          })
          .eq("id", action.before.id);
      }
    } else if (action.kind === "add-text") {
      setTextAnnotations((prev) => prev.filter((t) => t.id !== action.item.id));
      await removeTextRecord(action.item.id);
    } else if (action.kind === "remove-text") {
      const restored: TextAnnotation = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setTextAnnotations((prev) => [...prev, restored]);
      setRedoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistTextAnnotation(restored);
    } else if (action.kind === "update-text") {
      setTextAnnotations((prev) =>
        prev.map((t) => (t.id === action.before.id ? action.before : t))
      );
      if (!action.before.id.startsWith("temp-")) {
        await supabase
          .from("text_annotations")
          .update({
            x: action.before.x,
            y: action.before.y,
            text: action.before.text,
            color: action.before.color,
            font_size: action.before.font_size,
          })
          .eq("id", action.before.id);
      }
    }
  }, [
    currentPage,
    jumpToPage,
    persistHighlight,
    persistStroke,
    persistTextAnnotation,
    removeHighlightRecord,
    removeStrokeRecord,
    removeTextRecord,
  ]);

  const handleRedo = useCallback(async () => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;

    const action = stack[stack.length - 1];
    const nextRedo = stack.slice(0, -1);
    redoStackRef.current = nextRedo;
    setRedoStack(nextRedo);
    setUndoStack((prev) => [...prev, action]);

    const targetPage =
      action.kind === "update-stroke" || action.kind === "update-text"
        ? action.after.page_number
        : action.item.page_number;

    if (targetPage !== currentPage) {
      jumpToPage(targetPage);
    }

    if (action.kind === "add-highlight") {
      const restored: Highlight = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setHighlights((prev) => [...prev, restored]);
      setUndoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistHighlight(restored);
    } else if (action.kind === "remove-highlight") {
      setHighlights((prev) => prev.filter((h) => h.id !== action.item.id));
      await removeHighlightRecord(action.item.id);
    } else if (action.kind === "add-stroke") {
      const restored: DrawingStroke = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setStrokes((prev) => [...prev, restored]);
      setUndoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistStroke(restored);
    } else if (action.kind === "remove-stroke") {
      if (selectedStrokeIdRef.current === action.item.id) {
        setSelectedStrokeId(null);
      }
      setStrokes((prev) => prev.filter((s) => s.id !== action.item.id));
      await removeStrokeRecord(action.item.id);
    } else if (action.kind === "update-stroke") {
      setStrokes((prev) =>
        prev.map((s) => (s.id === action.after.id ? action.after : s))
      );
      if (!action.after.id.startsWith("temp-")) {
        await supabase
          .from("drawings")
          .update({
            color: action.after.color,
            points: action.after.points,
          })
          .eq("id", action.after.id);
      }
    } else if (action.kind === "add-text") {
      const restored: TextAnnotation = {
        ...action.item,
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      setTextAnnotations((prev) => [...prev, restored]);
      setUndoStack((list) =>
        list.map((a) => (a === action ? { ...a, item: restored } : a))
      );
      await persistTextAnnotation(restored);
    } else if (action.kind === "remove-text") {
      setTextAnnotations((prev) => prev.filter((t) => t.id !== action.item.id));
      await removeTextRecord(action.item.id);
    } else if (action.kind === "update-text") {
      setTextAnnotations((prev) =>
        prev.map((t) => (t.id === action.after.id ? action.after : t))
      );
      if (!action.after.id.startsWith("temp-")) {
        await supabase
          .from("text_annotations")
          .update({
            x: action.after.x,
            y: action.after.y,
            text: action.after.text,
            color: action.after.color,
            font_size: action.after.font_size,
          })
          .eq("id", action.after.id);
      }
    }
  }, [
    currentPage,
    jumpToPage,
    persistHighlight,
    persistStroke,
    persistTextAnnotation,
    removeHighlightRecord,
    removeStrokeRecord,
    removeTextRecord,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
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
      if (!mod) return;

      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        void handleUndo();
      } else if (
        e.key.toLowerCase() === "y" ||
        (e.key.toLowerCase() === "z" && e.shiftKey)
      ) {
        e.preventDefault();
        void handleRedo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Group annotations per page, reusing the previous array for pages whose content did not change
  // so memoized page components are not re-rendered by edits on other pages.
  const prevHighlightsByPageRef = useRef(new Map<number, Highlight[]>());
  const prevStrokesByPageRef = useRef(new Map<number, DrawingStroke[]>());
  const prevTextsByPageRef = useRef(new Map<number, TextAnnotation[]>());

  const highlightsByPage = useMemo(() => {
    const next = groupByPageStable(highlights, prevHighlightsByPageRef.current);
    prevHighlightsByPageRef.current = next;
    return next;
  }, [highlights]);

  const strokesByPage = useMemo(() => {
    const next = groupByPageStable(strokes, prevStrokesByPageRef.current);
    prevStrokesByPageRef.current = next;
    return next;
  }, [strokes]);

  const textsByPage = useMemo(() => {
    const next = groupByPageStable(
      textAnnotations,
      prevTextsByPageRef.current
    );
    prevTextsByPageRef.current = next;
    return next;
  }, [textAnnotations]);

  const registerElement = useCallback(
    (page: number, el: HTMLDivElement | null) => {
      if (el) pageElementsRef.current.set(page, el);
      else pageElementsRef.current.delete(page);
    },
    []
  );

  const handleVisibilityChange = useCallback(
    (page: number, visible: boolean) => {
      setVisiblePages((prev) => {
        const has = prev.has(page);
        if (has === visible) return prev;
        const next = new Set(prev);
        if (visible) next.add(page);
        else next.delete(page);
        return next;
      });
    },
    []
  );

  // --- Mouse Pan Handlers ---

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      !target?.closest("[data-stroke-popup]") &&
      !target?.closest("[data-stroke-selection]") &&
      !target?.closest("[data-text-annotation]") &&
      !target?.closest("[data-text-editor]")
    ) {
      setSelectedStrokeId(null);
      clearAllSelections();
    }
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== "hand" || !scrollContainerRef.current) return;
    isPanningRef.current = true;
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: scrollContainerRef.current.scrollLeft,
      scrollTop: scrollContainerRef.current.scrollTop,
    };
  };

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPanningRef.current || !scrollContainerRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    scrollContainerRef.current.scrollLeft = panStartRef.current.scrollLeft - dx;
    scrollContainerRef.current.scrollTop = panStartRef.current.scrollTop - dy;
  };

  const handleStageMouseUp = () => {
    isPanningRef.current = false;
  };

  // Admin only; readers never see the reconnect button because they never need Google
  const handleReconnectDrive = async () => {
    try {
      await startDriveConnect();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the Google Drive connection.");
    }
  };

  const primaryTools: {
    id: ReaderTool;
    label: string;
    icon: typeof MousePointer2;
  }[] = [
    { id: "select", label: "Select", icon: MousePointer2 },
    { id: "hand", label: "Hand Pan", icon: Hand },
    { id: "highlight", label: "Highlight", icon: Highlighter },
    { id: "pen", label: "Pen", icon: Pen },
    { id: "text", label: "Type", icon: Type },
    { id: "lasso", label: "Group Select", icon: Scan },
  ];

  const activeEraserLabel =
    eraserMode === "stroke"
      ? "Stroke"
      : eraserMode === "pixel"
        ? "Pixel"
        : "Area";

  const totalCopiedCount = copiedStrokes.length + copiedTexts.length;

  const pageNumbers = useMemo(
    () => Array.from({ length: totalPages }, (_, i) => i + 1),
    [totalPages]
  );

  // Keep unused store zoomIn/zoomOut referenced safely if needed elsewhere
  void zoomIn;
  void zoomOut;

  return (
    <div
      ref={rootShellRef}
      className="fixed inset-0 flex flex-col overflow-hidden overscroll-none"
      style={{
        backgroundColor: "var(--reader-stage)",
        color: "var(--text-primary)",
      }}
    >
      {/* Reader Top Bar (Always Pinned) */}
      <header
        className="relative z-30 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b px-2.5 py-2 sm:px-4"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          paddingTop: "max(0.5rem, env(safe-area-inset-top))",
        }}
      >
        {/* Left: Back + Sidebar Toggle + Quick Bookmark + Title */}
        <div className="order-1 flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2 lg:flex-none">
          <Link
            href="/"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 touch-manipulation"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
            title="Back to Library"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          {/* Chapters & Bookmarks Sidebar Toggle */}
          <button
            type="button"
            onClick={() => setSidebarOpen((prev) => !prev)}
            className="flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors touch-manipulation"
            style={{
              backgroundColor: sidebarOpen
                ? "var(--accent-soft)"
                : "var(--bg-elevated)",
              borderColor: sidebarOpen
                ? "var(--accent)"
                : "var(--border-subtle)",
              color: sidebarOpen ? "var(--accent)" : "var(--text-primary)",
            }}
            title="Chapters, Bookmarks & Notes"
          >
            <ListTree className="h-4 w-4 shrink-0" />
            <span className="hidden xl:inline">Contents</span>
          </button>

          {/* 1-Tap Quick Bookmark Toggle for Current Page */}
          {pdfDoc && (
            <button
              type="button"
              onClick={() => void handleToggleCurrentBookmark()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors touch-manipulation"
              style={{
                backgroundColor: currentPageBookmark
                  ? "var(--accent-soft)"
                  : "var(--bg-elevated)",
                borderColor: currentPageBookmark
                  ? "var(--accent)"
                  : "var(--border-subtle)",
                color: currentPageBookmark
                  ? "var(--accent)"
                  : "var(--text-secondary)",
              }}
              title={
                currentPageBookmark
                  ? `Remove bookmark on Page ${currentPage}`
                  : `Bookmark Page ${currentPage}`
              }
              aria-label="Toggle bookmark on current page"
            >
              <BookmarkIcon
                className={`h-4 w-4 ${currentPageBookmark ? "fill-current" : ""}`}
              />
            </button>
          )}

          <div className="min-w-0 flex-1 md:max-w-[260px] lg:max-w-[220px] lg:flex-none">
            <h1 className="truncate text-sm font-semibold leading-tight">
              {book?.title ?? "Loading..."}
            </h1>
            {pdfDoc && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(pageInput);
                  if (!Number.isNaN(parsed)) jumpToPage(parsed);
                }}
                className="mt-0.5 flex items-center gap-1 text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                <button
                  type="button"
                  onClick={() => jumpToPage(Math.max(1, currentPage - 1))}
                  disabled={currentPage <= 1}
                  aria-label="Previous page"
                  title="Previous page"
                  className="hidden h-5 w-5 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30 md:flex"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="hidden sm:inline">Page</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  className="w-10 rounded-md border px-1 py-0.5 text-center text-xs font-semibold outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:w-11"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <span>/ {totalPages}</span>
                <button
                  type="button"
                  onClick={() => jumpToPage(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage >= totalPages}
                  aria-label="Next page"
                  title="Next page"
                  className="hidden h-5 w-5 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30 md:flex"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Center: Annotation Tools + 3-Mode Eraser + Paste + Undo/Redo */}
        <div className="order-3 flex w-full flex-wrap items-center gap-1.5 lg:order-2 lg:w-auto lg:flex-1 lg:justify-center">
          <div
            className="inline-flex items-center gap-0.5 rounded-xl border p-1"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {primaryTools.map(({ id, label, icon: Icon }) => {
              const active = activeTool === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => setActiveTool(id)}
                  aria-pressed={active}
                  className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-all touch-manipulation hover:bg-[var(--bg-surface)] sm:px-2.5"
                  style={{
                    backgroundColor: active ? "var(--accent)" : undefined,
                    color: active ? "var(--accent-contrast)" : "var(--text-secondary)",
                    boxShadow: active ? "0 1px 3px rgba(0,0,0,0.18)" : "none",
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {active && <span className="hidden lg:inline">{label}</span>}
                </button>
              );
            })}

            {/* 3-Mode Eraser Button + Popover */}
            <div ref={eraserMenuRef} className="relative">
              <button
                type="button"
                title="Eraser options (Single Stroke, Partial/Pixel, Area)"
                onClick={() => {
                  if (activeTool === "eraser") {
                    setEraserMenuOpen((o) => !o);
                  } else {
                    setActiveTool("eraser");
                    setEraserMenuOpen(true);
                  }
                }}
                aria-pressed={activeTool === "eraser"}
                className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-all touch-manipulation hover:bg-[var(--bg-surface)] sm:px-2.5"
                style={{
                  backgroundColor:
                    activeTool === "eraser" ? "#dc2626" : undefined,
                  color:
                    activeTool === "eraser" ? "#ffffff" : "var(--text-secondary)",
                  boxShadow:
                    activeTool === "eraser"
                      ? "0 1px 3px rgba(0,0,0,0.18)"
                      : "none",
                }}
              >
                <Eraser className="h-4 w-4 shrink-0" />
                {activeTool === "eraser" && (
                  <span className="hidden lg:inline">
                    Eraser · {activeEraserLabel}
                  </span>
                )}
                <ChevronDown className="h-3 w-3 opacity-75" />
              </button>

              {eraserMenuOpen && (
                <div
                  className="absolute left-0 top-full z-50 mt-2 w-64 rounded-xl border p-2 shadow-2xl sm:left-auto sm:right-0"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex flex-col gap-1">
                    {ERASER_OPTIONS.map((opt) => {
                      const isSelected = eraserMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => {
                            setActiveTool("eraser");
                            setEraserMode(opt.mode);
                            if (opt.mode !== "pixel") setEraserMenuOpen(false);
                          }}
                          className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors touch-manipulation"
                          style={{
                            backgroundColor: isSelected
                              ? "var(--bg-elevated)"
                              : "transparent",
                            color: "var(--text-primary)",
                          }}
                        >
                          <span className="mt-0.5 shrink-0">
                            {opt.mode === "stroke" && (
                              <Trash2 className="h-4 w-4 text-red-500" />
                            )}
                            {opt.mode === "pixel" && (
                              <Scissors className="h-4 w-4 text-red-500" />
                            )}
                            {opt.mode === "area" && (
                              <BoxSelect className="h-4 w-4 text-red-500" />
                            )}
                          </span>
                          <span className="flex flex-col">
                            <span className="text-xs font-semibold">
                              {opt.label}
                            </span>
                            <span className="text-xs opacity-70">
                              {opt.desc}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {eraserMode === "pixel" && (
                    <div
                      className="mt-2 border-t pt-2"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span style={{ color: "var(--text-secondary)" }}>
                          Pixel Eraser Size
                        </span>
                        <span className="font-sans font-semibold">
                          {eraserSize}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={44}
                        value={eraserSize}
                        onChange={(e) => setEraserSize(Number(e.target.value))}
                        className="w-full accent-red-500"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Paste Copied Ink / Text onto Current Page */}
          {totalCopiedCount > 0 && (
            <button
              type="button"
              onClick={triggerPasteOnCurrentPage}
              title="Paste copied annotations onto current page (Ctrl+V)"
              className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-85 touch-manipulation"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--accent)",
                color: "var(--text-primary)",
              }}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Paste ({totalCopiedCount})</span>
            </button>
          )}

          {/* Undo & Redo Controls */}
          <div
            className="inline-flex items-center gap-0.5 rounded-xl border p-1"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={() => void handleUndo()}
              disabled={undoStack.length === 0}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="flex items-center justify-center rounded-lg p-1.5 transition-opacity hover:opacity-80 disabled:opacity-35 touch-manipulation"
              style={{ color: "var(--text-primary)" }}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleRedo()}
              disabled={redoStack.length === 0}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="flex items-center justify-center rounded-lg p-1.5 transition-opacity hover:opacity-80 disabled:opacity-35 touch-manipulation"
              style={{ color: "var(--text-primary)" }}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Highlight Color Swatches */}
          {activeTool === "highlight" && (
            <div
              className="flex items-center gap-1.5 rounded-xl border px-2 py-1.5"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  title={c.label}
                  onClick={() => setHighlightColor(c.value)}
                  className="h-4 w-4 rounded-full transition-transform hover:scale-110 touch-manipulation"
                  style={{
                    backgroundColor: c.swatch,
                    outline:
                      highlightColor === c.value
                        ? "2px solid var(--text-primary)"
                        : "none",
                    outlineOffset: "1px",
                  }}
                />
              ))}
            </div>
          )}

          {/* Pen Color Swatches */}
          {activeTool === "pen" && (
            <div
              className="flex items-center gap-1.5 rounded-xl border px-2 py-1.5"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {PEN_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setPenColor(hex)}
                  className="h-4 w-4 rounded-full transition-transform hover:scale-110 touch-manipulation"
                  style={{
                    backgroundColor: hex,
                    outline:
                      penColor === hex
                        ? "2px solid var(--text-primary)"
                        : "none",
                    outlineOffset: "1px",
                  }}
                />
              ))}
            </div>
          )}

          {/* Type Tool Color & Font Size Bar */}
          {activeTool === "text" && (
            <div
              className="flex items-center gap-1.5 rounded-xl border px-2 py-1.5"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {TEXT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={`Text color: ${hex}`}
                  onClick={() => setTextColor(hex)}
                  className="h-4 w-4 rounded-full transition-transform hover:scale-110 touch-manipulation"
                  style={{
                    backgroundColor: hex,
                    outline:
                      textColor.toLowerCase() === hex.toLowerCase()
                        ? "2px solid var(--text-primary)"
                        : "none",
                    outlineOffset: "1px",
                  }}
                />
              ))}

              <div
                className="mx-0.5 h-3.5 w-px"
                style={{ backgroundColor: "var(--border-subtle)" }}
              />

              <button
                type="button"
                onClick={() => setTextFontSize(textFontSize - 2)}
                title="Smaller text"
                className="rounded px-1 text-xs font-semibold hover:opacity-80 touch-manipulation"
              >
                A-
              </button>
              <span className="min-w-[26px] text-center font-sans text-xs">
                {textFontSize}
              </span>
              <button
                type="button"
                onClick={() => setTextFontSize(textFontSize + 2)}
                title="Larger text"
                className="rounded px-1 text-xs font-semibold hover:opacity-80 touch-manipulation"
              >
                A+
              </button>
            </div>
          )}
        </div>

        {/* Right: Realtime Status + Desktop Zoom + Theme Switcher */}
        <div className="order-2 flex shrink-0 items-center gap-1.5 lg:order-3">
          {book && (
            <div
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
              title={
                syncStatus === "live"
                  ? "Annotations sync in real time across devices"
                  : syncStatus === "connecting"
                    ? "Connecting to real-time sync..."
                    : "Real-time sync disconnected; changes will catch up on reconnect"
              }
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  syncStatus === "live"
                    ? "bg-emerald-500"
                    : syncStatus === "connecting"
                      ? "animate-pulse bg-amber-400"
                      : "bg-red-500"
                }`}
              />
              <span className="md:hidden xl:inline">
                {syncStatus === "live"
                  ? "Live"
                  : syncStatus === "connecting"
                    ? "Syncing"
                    : "Offline"}
              </span>
            </div>
          )}

          <div
            className="hidden md:inline-flex h-9 items-center gap-1 rounded-xl border px-1.5 text-xs"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={handleZoomOut}
              title="Zoom out (Ctrl + Scroll Down)"
              className="rounded-lg p-1 hover:opacity-75"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span
              data-zoom-label
              className="min-w-[42px] text-center font-medium"
            >
              {`${Math.round(zoom * 100)}%`}
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              title="Zoom in (Ctrl + Scroll Up)"
              className="rounded-lg p-1 hover:opacity-75"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitWidth}
              title="Fit to width"
              className="rounded-lg p-1 hover:opacity-75"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Full 4-button switcher on wide screens, compact dropdown otherwise */}
          <div className="hidden xl:block">
            <ThemeSwitcher compact />
          </div>
          <div className="xl:hidden">
            <ThemeMenu />
          </div>
        </div>

        {/* Thin reading-progress line along the bottom edge of the top bar */}
        {pdfDoc && totalPages > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-[-1px] h-[2px]"
          >
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${Math.min(100, (currentPage / totalPages) * 100)}%`,
                backgroundColor: "var(--accent)",
              }}
            />
          </div>
        )}
      </header>

      {/* Main Content Area: Sidebar + PDF Viewport */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          isOpen={sidebarOpen}
          bookmarks={bookmarks}
          highlights={highlights}
          textAnnotations={textAnnotations}
          onClose={() => setSidebarOpen(false)}
          onJumpToPage={jumpToPage}
          onCreateBookmark={handleCreateBookmark}
          onUpdateBookmark={handleUpdateBookmark}
          onDeleteBookmark={handleDeleteBookmark}
        />

        <div
          ref={scrollContainerRef}
          data-reader-scroll
          onPointerDown={handleStagePointerDown}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
          onMouseLeave={handleStageMouseUp}
          className="min-h-0 flex-1 overflow-auto overscroll-contain px-3 py-5 sm:px-6 sm:py-6"
          style={{
            cursor: activeTool === "hand" ? "grab" : "default",
            touchAction:
              activeTool === "pen" ||
              activeTool === "eraser" ||
              activeTool === "lasso"
                ? "none"
                : "pan-x pan-y",
            WebkitOverflowScrolling: "touch",
            WebkitTouchCallout:
              activeTool === "hand" || isPinching ? "none" : "default",
          }}
        >
          {statusText && !error && (
            <div className="flex h-full flex-col items-center justify-center gap-3">
              <div
                className="flex h-14 w-14 items-center justify-center rounded-2xl"
                style={{ backgroundColor: "var(--accent-soft)" }}
              >
                <Loader2
                  className="h-6 w-6 animate-spin"
                  style={{ color: "var(--accent)" }}
                />
              </div>
              <p
                className="text-sm font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                {statusText}
              </p>
            </div>
          )}

          {error && (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center text-sm text-red-500">
              <p className="mb-2 font-semibold">Could not open book</p>
              <p className="mb-4 text-xs opacity-90">{error}</p>
              <div className="flex justify-center gap-2">
                {needsReconnect && (
                  <button
                    type="button"
                    onClick={handleReconnectDrive}
                    className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Reconnect Google Drive
                  </button>
                )}
                <Link
                  href="/"
                  className="rounded-xl border px-4 py-2 text-xs font-medium"
                  style={{
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  Back to Library
                </Link>
              </div>
            </div>
          )}

          {pdfDoc && !error && (
            <div
              ref={pinchStageRef}
              className="mx-auto flex w-max min-w-full flex-col items-center gap-5 pb-20 sm:pb-16"
            >
              {pageNumbers.map((pageNum) => (
                <ReaderPageShell
                  key={pageNum}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={zoom}
                  baseSize={basePageSize}
                  activeTool={activeTool}
                  effectivePdfTheme={effectivePdfTheme}
                  highlightColor={highlightColor}
                  penColor={penColor}
                  penWidth={penWidth}
                  highlights={highlightsByPage.get(pageNum) ?? NO_HIGHLIGHTS}
                  strokes={strokesByPage.get(pageNum) ?? NO_STROKES}
                  textAnnotations={textsByPage.get(pageNum) ?? NO_TEXTS}
                  selectedStrokeId={selectedStrokeId}
                  isVisible={visiblePages.has(pageNum)}
                  touchGestureLocked={activeTool === "hand" || isPinching}
                  onSelectStroke={setSelectedStrokeId}
                  onBecomeCurrent={setCurrentPage}
                  onVisibilityChange={handleVisibilityChange}
                  onCreateHighlight={handleCreateHighlight}
                  onDeleteHighlight={handleDeleteHighlight}
                  onCreateStroke={handleCreateStroke}
                  onUpdateStroke={handleUpdateStroke}
                  onDeleteStroke={handleDeleteStroke}
                  onCreateTextAnnotation={handleCreateTextAnnotation}
                  onUpdateTextAnnotation={handleUpdateTextAnnotation}
                  onDeleteTextAnnotation={handleDeleteTextAnnotation}
                  registerElement={registerElement}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Bottom Quick-Scrubber & Zoom Controls (Always Pinned) */}
      {pdfDoc && !error && (
        <div
          className="z-30 flex shrink-0 items-center gap-2 border-t px-3 py-2 sm:hidden"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))",
          }}
        >
          {/* Fast Page Scrubber */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className="shrink-0 text-xs font-semibold tabular-nums"
              style={{ color: "var(--text-secondary)" }}
            >
              {currentPage}/{totalPages}
            </span>
            <input
              type="range"
              min={1}
              max={totalPages}
              value={currentPage}
              onChange={(e) => jumpToPage(Number(e.target.value))}
              aria-label="Jump to page"
              className="h-6 flex-1 accent-[var(--accent)] touch-manipulation"
            />
          </div>

          {/* Mobile Zoom Controls */}
          <div
            className="flex shrink-0 items-center gap-0.5 rounded-xl border px-1 py-0.5 text-xs"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={handleZoomOut}
              aria-label="Zoom out"
              className="flex h-8 w-8 items-center justify-center rounded-lg touch-manipulation"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitWidth}
              title="Fit width"
              data-zoom-label
              className="px-1.5 text-xs font-semibold tabular-nums touch-manipulation"
            >
              {`${Math.round(zoom * 100)}%`}
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              aria-label="Zoom in"
              className="flex h-8 w-8 items-center justify-center rounded-lg touch-manipulation"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}