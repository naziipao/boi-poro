import { create } from "zustand";
import type { StrokePoint } from "@/lib/supabase";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 0.15;

export type AppTheme = "light" | "sepia" | "dark" | "midnight";
export type PdfTheme = "auto" | AppTheme;

export type ReaderTool =
  | "select"
  | "hand"
  | "highlight"
  | "pen"
  | "text"
  | "eraser"
  | "lasso"
  | "note";

export type EraserMode = "stroke" | "pixel" | "area";

export interface CopiedStroke {
  color: string;
  strokeWidth: number;
  points: StrokePoint[];
}

export interface TextAnnotation {
  id: string;
  user_id: string;
  book_id: string;
  page_number: number;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  text: string;
  color: string;
  font_size: number; // base px at 800px page width
  created_at: string;
}

export interface CopiedTextAnnotation {
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
}

export interface ReaderState {
  // UI & PDF Theme
  uiTheme: AppTheme;
  pdfTheme: PdfTheme;
  setUiTheme: (theme: AppTheme) => void;
  setPdfTheme: (theme: PdfTheme) => void;

  // Navigation & Zoom (zoom and scale stay in sync)
  currentPage: number;
  totalPages: number;
  zoom: number;
  scale: number;
  setCurrentPage: (page: number) => void;
  setTotalPages: (total: number) => void;
  setZoom: (zoom: number) => void;
  setScale: (scale: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;

  // Active Tool & Annotation Settings
  activeTool: ReaderTool;
  highlightColor: string;
  penColor: string;
  penWidth: number;
  textColor: string;
  textFontSize: number;
  setActiveTool: (tool: ReaderTool) => void;
  setHighlightColor: (color: string) => void;
  setPenColor: (color: string) => void;
  setPenWidth: (width: number) => void;
  setTextColor: (color: string) => void;
  setTextFontSize: (size: number) => void;

  // 3-Mode Eraser State
  eraserMode: EraserMode;
  eraserSize: number;
  setEraserMode: (mode: EraserMode) => void;
  setEraserSize: (size: number) => void;

  // Unified Group Selection State (Strokes + Text Annotations on a page)
  selectedPage: number | null;
  selectedStrokeIds: string[];
  selectedTextIds: string[];
  selectedStrokePage: number | null;
  setSelectedStrokes: (pageNumber: number | null, ids: string[]) => void;
  toggleSelectedStroke: (pageNumber: number, id: string) => void;
  clearSelectedStrokes: () => void;
  setSelectedTexts: (pageNumber: number | null, ids: string[]) => void;
  toggleSelectedText: (pageNumber: number, id: string) => void;
  setGroupSelection: (
    pageNumber: number | null,
    strokeIds: string[],
    textIds: string[]
  ) => void;
  clearAllSelections: () => void;

  // Cross-Page Clipboard (Strokes + Text Annotations)
  copiedStrokes: CopiedStroke[];
  copiedTexts: CopiedTextAnnotation[];
  copiedFromPage: number | null;
  pasteRequestNonce: number;
  setCopiedStrokes: (pageNumber: number, strokes: CopiedStroke[]) => void;
  setCopiedItems: (
    pageNumber: number,
    strokes: CopiedStroke[],
    texts: CopiedTextAnnotation[]
  ) => void;
  clearCopiedStrokes: () => void;
  triggerPasteOnCurrentPage: () => void;
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(value.toFixed(3))));
}

export const useReaderStore = create<ReaderState>((set) => ({
  // UI & PDF Theme
  uiTheme: "light",
  pdfTheme: "auto",
  setUiTheme: (uiTheme) => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", uiTheme);
    }
    set({ uiTheme });
  },
  setPdfTheme: (pdfTheme) => set({ pdfTheme }),

  // Navigation & Zoom
  currentPage: 1,
  totalPages: 1,
  zoom: 1,
  scale: 1,
  setCurrentPage: (page) =>
    set((state) => ({
      currentPage: Math.max(1, Math.min(state.totalPages || 1, page)),
    })),
  setTotalPages: (totalPages) => set({ totalPages: Math.max(1, totalPages) }),
  setZoom: (zoom) => {
    const clamped = clampZoom(zoom);
    set({ zoom: clamped, scale: clamped });
  },
  setScale: (scale) => {
    const clamped = clampZoom(scale);
    set({ zoom: clamped, scale: clamped });
  },
  zoomIn: () =>
    set((state) => {
      const next = clampZoom(state.zoom + ZOOM_STEP);
      return { zoom: next, scale: next };
    }),
  zoomOut: () =>
    set((state) => {
      const next = clampZoom(state.zoom - ZOOM_STEP);
      return { zoom: next, scale: next };
    }),

  // Active Tool & Annotation Settings
  activeTool: "select",
  highlightColor: "rgba(250, 204, 21, 0.45)",
  penColor: "#ef4444",
  penWidth: 3,
  textColor: "#ef4444",
  textFontSize: 16,
  setActiveTool: (activeTool) => set({ activeTool }),
  setHighlightColor: (highlightColor) => set({ highlightColor }),
  setPenColor: (penColor) => set({ penColor }),
  setPenWidth: (penWidth) =>
    set({ penWidth: Math.max(1, Math.min(16, penWidth)) }),
  setTextColor: (textColor) => set({ textColor }),
  setTextFontSize: (textFontSize) =>
    set({ textFontSize: Math.max(10, Math.min(48, textFontSize)) }),

  // 3-Mode Eraser State
  eraserMode: "stroke",
  eraserSize: 20,
  setEraserMode: (eraserMode) => set({ eraserMode }),
  setEraserSize: (eraserSize) =>
    set({ eraserSize: Math.max(8, Math.min(44, eraserSize)) }),

  // Unified Group Selection State
  selectedPage: null,
  selectedStrokeIds: [],
  selectedTextIds: [],
  selectedStrokePage: null,

  setSelectedStrokes: (pageNumber, ids) =>
    set((state) => {
      const samePage = state.selectedPage === pageNumber;
      const texts = samePage ? state.selectedTextIds : [];
      const hasAny = ids.length > 0 || texts.length > 0;
      return {
        selectedPage: hasAny ? pageNumber : null,
        selectedStrokePage: ids.length > 0 ? pageNumber : null,
        selectedStrokeIds: ids,
        selectedTextIds: texts,
      };
    }),

  toggleSelectedStroke: (pageNumber, id) =>
    set((state) => {
      const samePage = state.selectedPage === pageNumber;
      const baseStrokes = samePage ? state.selectedStrokeIds : [];
      const baseTexts = samePage ? state.selectedTextIds : [];
      const exists = baseStrokes.includes(id);
      const nextStrokes = exists
        ? baseStrokes.filter((x) => x !== id)
        : [...baseStrokes, id];
      const hasAny = nextStrokes.length > 0 || baseTexts.length > 0;
      return {
        selectedPage: hasAny ? pageNumber : null,
        selectedStrokePage: nextStrokes.length > 0 ? pageNumber : null,
        selectedStrokeIds: nextStrokes,
        selectedTextIds: baseTexts,
      };
    }),

  clearSelectedStrokes: () =>
    set((state) => ({
      selectedStrokeIds: [],
      selectedStrokePage: null,
      selectedPage: state.selectedTextIds.length > 0 ? state.selectedPage : null,
    })),

  setSelectedTexts: (pageNumber, ids) =>
    set((state) => {
      const samePage = state.selectedPage === pageNumber;
      const strokes = samePage ? state.selectedStrokeIds : [];
      const hasAny = ids.length > 0 || strokes.length > 0;
      return {
        selectedPage: hasAny ? pageNumber : null,
        selectedStrokePage: strokes.length > 0 ? pageNumber : null,
        selectedStrokeIds: strokes,
        selectedTextIds: ids,
      };
    }),

  toggleSelectedText: (pageNumber, id) =>
    set((state) => {
      const samePage = state.selectedPage === pageNumber;
      const baseStrokes = samePage ? state.selectedStrokeIds : [];
      const baseTexts = samePage ? state.selectedTextIds : [];
      const exists = baseTexts.includes(id);
      const nextTexts = exists
        ? baseTexts.filter((x) => x !== id)
        : [...baseTexts, id];
      const hasAny = baseStrokes.length > 0 || nextTexts.length > 0;
      return {
        selectedPage: hasAny ? pageNumber : null,
        selectedStrokePage: baseStrokes.length > 0 ? pageNumber : null,
        selectedStrokeIds: baseStrokes,
        selectedTextIds: nextTexts,
      };
    }),

  setGroupSelection: (pageNumber, strokeIds, textIds) =>
    set(() => {
      const hasAny =
        pageNumber !== null && (strokeIds.length > 0 || textIds.length > 0);
      return {
        selectedPage: hasAny ? pageNumber : null,
        selectedStrokePage:
          hasAny && strokeIds.length > 0 ? pageNumber : null,
        selectedStrokeIds: hasAny ? strokeIds : [],
        selectedTextIds: hasAny ? textIds : [],
      };
    }),

  clearAllSelections: () =>
    set({
      selectedPage: null,
      selectedStrokePage: null,
      selectedStrokeIds: [],
      selectedTextIds: [],
    }),

  // Cross-Page Clipboard
  copiedStrokes: [],
  copiedTexts: [],
  copiedFromPage: null,
  pasteRequestNonce: 0,
  setCopiedStrokes: (pageNumber, strokes) =>
    set({
      copiedStrokes: strokes,
      copiedTexts: [],
      copiedFromPage: pageNumber,
    }),
  setCopiedItems: (pageNumber, strokes, texts) =>
    set({
      copiedStrokes: strokes,
      copiedTexts: texts,
      copiedFromPage: pageNumber,
    }),
  clearCopiedStrokes: () =>
    set({ copiedStrokes: [], copiedTexts: [], copiedFromPage: null }),
  triggerPasteOnCurrentPage: () =>
    set((state) => ({ pasteRequestNonce: state.pasteRequestNonce + 1 })),
}));