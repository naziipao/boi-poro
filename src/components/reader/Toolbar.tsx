"use client";

import { useEffect, useRef, useState } from "react";
import {
  BoxSelect,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Eraser,
  Highlighter,
  MousePointer2,
  PenTool,
  Scan,
  Scissors,
  StickyNote,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useReaderStore, type EraserMode } from "@/store/readerStore";

const ANNOTATION_COLORS = [
  { label: "Red", value: "#ef4444" },
  { label: "Blue", value: "#3b82f6" },
  { label: "Green", value: "#10b981" },
  { label: "Amber", value: "#f59e0b" },
  { label: "Violet", value: "#8b5cf6" },
  { label: "Ink", value: "#18181b" },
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

interface ToolbarProps {
  title?: string;
  onJumpToPage?: (page: number) => void;
}

export function Toolbar({ title, onJumpToPage }: ToolbarProps) {
  const {
    currentPage,
    totalPages,
    zoom,
    setCurrentPage,
    zoomIn,
    zoomOut,
    activeTool,
    setActiveTool,
    penColor,
    setPenColor,
    penWidth,
    setPenWidth,
    textColor,
    setTextColor,
    textFontSize,
    setTextFontSize,
    eraserMode,
    setEraserMode,
    eraserSize,
    setEraserSize,
    copiedStrokes,
    copiedTexts,
    triggerPasteOnCurrentPage,
  } = useReaderStore();

  const [openMenu, setOpenMenu] = useState<"pen" | "text" | "eraser" | null>(
    null
  );
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (e: Event) => {
      if (
        toolbarRef.current &&
        !toolbarRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("mousedown", handleOutside, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("mousedown", handleOutside, true);
    };
  }, [openMenu]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setCurrentPage(clamped);
    onJumpToPage?.(clamped);
  };

  const toolButtonStyle = (isActive: boolean, danger = false) => ({
    backgroundColor: isActive
      ? danger
        ? "#dc2626"
        : "var(--accent)"
      : "var(--bg-elevated)",
    borderColor: isActive
      ? danger
        ? "#dc2626"
        : "var(--accent)"
      : "var(--border-subtle)",
    color: isActive ? "#ffffff" : "var(--text-primary)",
  });

  const activeEraserLabel =
    eraserMode === "stroke"
      ? "Stroke"
      : eraserMode === "pixel"
        ? "Pixel"
        : "Area";

  const totalCopiedCount = copiedStrokes.length + copiedTexts.length;

  return (
    <header
      ref={toolbarRef}
      className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 backdrop-blur-md"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      {/* Left: Document Title + Page Navigation */}
      <div className="flex items-center gap-2">
        {title && (
          <span className="hidden max-w-[180px] truncate text-sm font-semibold md:inline">
            {title}
          </span>
        )}

        <div
          className="flex items-center gap-1 rounded-lg border px-1.5 py-1 text-xs"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            title="Previous page"
            className="rounded p-0.5 hover:opacity-80 disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[54px] text-center font-mono text-[11px]">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= totalPages}
            title="Next page"
            className="rounded p-0.5 hover:opacity-80 disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Center: Annotation, Type & Ink Tools */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setActiveTool("select");
            setOpenMenu(null);
          }}
          title="Select text or click annotations"
          className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
          style={toolButtonStyle(activeTool === "select")}
        >
          <MousePointer2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Select</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTool("highlight");
            setOpenMenu(null);
          }}
          title="Highlight text"
          className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
          style={toolButtonStyle(activeTool === "highlight")}
        >
          <Highlighter className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Highlight</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTool("note");
            setOpenMenu(null);
          }}
          title="Add note"
          className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
          style={toolButtonStyle(activeTool === "note")}
        >
          <StickyNote className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Note</span>
        </button>

        {/* Pen Tool + Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (activeTool === "pen") {
                setOpenMenu((m) => (m === "pen" ? null : "pen"));
              } else {
                setActiveTool("pen");
                setOpenMenu("pen");
              }
            }}
            title="Draw ink"
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            style={toolButtonStyle(activeTool === "pen")}
          >
            <PenTool className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Draw</span>
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/60"
              style={{ backgroundColor: penColor }}
            />
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {openMenu === "pen" && (
            <div
              className="absolute left-0 top-full z-50 mt-2 w-52 rounded-xl border p-2.5 shadow-2xl backdrop-blur-md"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="mb-2 flex items-center justify-between gap-1.5">
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    onClick={() => setPenColor(c.value)}
                    className="h-5 w-5 rounded-full transition-transform hover:scale-110"
                    style={{
                      backgroundColor: c.value,
                      outline:
                        penColor.toLowerCase() === c.value.toLowerCase()
                          ? "2px solid var(--accent)"
                          : "1px solid rgba(128,128,128,0.35)",
                      outlineOffset: "2px",
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span style={{ color: "var(--text-secondary)" }}>Thickness</span>
                <span className="font-mono font-semibold">{penWidth}px</span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                value={penWidth}
                onChange={(e) => setPenWidth(Number(e.target.value))}
                className="mt-1 w-full"
              />
            </div>
          )}
        </div>

        {/* Type Text Tool + Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (activeTool === "text") {
                setOpenMenu((m) => (m === "text" ? null : "text"));
              } else {
                setActiveTool("text");
                setOpenMenu("text");
              }
            }}
            title="Type text anywhere on PDF"
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            style={toolButtonStyle(activeTool === "text")}
          >
            <Type className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Type</span>
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/60"
              style={{ backgroundColor: textColor }}
            />
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {openMenu === "text" && (
            <div
              className="absolute left-0 top-full z-50 mt-2 w-52 rounded-xl border p-2.5 shadow-2xl backdrop-blur-md"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="mb-2 flex items-center justify-between gap-1.5">
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    onClick={() => setTextColor(c.value)}
                    className="h-5 w-5 rounded-full transition-transform hover:scale-110"
                    style={{
                      backgroundColor: c.value,
                      outline:
                        textColor.toLowerCase() === c.value.toLowerCase()
                          ? "2px solid var(--accent)"
                          : "1px solid rgba(128,128,128,0.35)",
                      outlineOffset: "2px",
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span style={{ color: "var(--text-secondary)" }}>Font Size</span>
                <span className="font-mono font-semibold">{textFontSize}px</span>
              </div>
              <input
                type="range"
                min={10}
                max={40}
                value={textFontSize}
                onChange={(e) => setTextFontSize(Number(e.target.value))}
                className="mt-1 w-full"
              />
            </div>
          )}
        </div>

        {/* Group Select */}
        <button
          type="button"
          onClick={() => {
            setActiveTool("lasso");
            setOpenMenu(null);
          }}
          title="Group select ink & text (drag box around items to move, recolor, copy, or delete together)"
          className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
          style={toolButtonStyle(activeTool === "lasso")}
        >
          <Scan className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Group Select</span>
        </button>

        {/* 3-Mode Eraser Button + Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (activeTool === "eraser") {
                setOpenMenu((m) => (m === "eraser" ? null : "eraser"));
              } else {
                setActiveTool("eraser");
                setOpenMenu("eraser");
              }
            }}
            title="Eraser options (Single Stroke, Partial/Pixel, Area)"
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            style={toolButtonStyle(activeTool === "eraser", true)}
          >
            <Eraser className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              Eraser ({activeEraserLabel})
            </span>
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {openMenu === "eraser" && (
            <div
              className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border p-2 shadow-2xl backdrop-blur-md"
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
                        if (opt.mode !== "pixel") setOpenMenu(null);
                      }}
                      className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors"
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
                        <span className="text-[10px] opacity-70">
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
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span style={{ color: "var(--text-secondary)" }}>
                      Pixel Eraser Size
                    </span>
                    <span className="font-mono font-semibold">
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

        {/* Paste Copied Ink / Text onto Current Page */}
        {totalCopiedCount > 0 && (
          <button
            type="button"
            onClick={triggerPasteOnCurrentPage}
            title="Paste copied annotations onto current page (Ctrl+V)"
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:opacity-85"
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
      </div>

      {/* Right: Zoom Controls */}
      <div
        className="flex items-center gap-1 rounded-lg border px-1.5 py-1 text-xs"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <button
          type="button"
          onClick={zoomOut}
          title="Zoom out"
          className="rounded p-0.5 hover:opacity-80"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[40px] text-center font-mono text-[11px]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={zoomIn}
          title="Zoom in"
          className="rounded p-0.5 hover:opacity-80"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}

export default Toolbar;