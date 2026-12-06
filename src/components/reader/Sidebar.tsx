"use client";

import { useEffect, useMemo, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  Bookmark as BookmarkIcon,
  Check,
  ChevronDown,
  ChevronRight,
  Highlighter,
  ListTree,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { Bookmark, Highlight } from "@/lib/supabase";
import type { TextAnnotation } from "@/store/readerStore";
import {
  extractPdfOutline,
  findActiveOutlineId,
  type PdfOutlineNode,
} from "@/lib/pdfHelper";

const BOOKMARK_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#f43f5e",
];

type SidebarTab = "chapters" | "bookmarks" | "notes";

interface SidebarProps {
  pdfDoc: PDFDocumentProxy | null;
  currentPage: number;
  isOpen: boolean;
  bookmarks: Bookmark[];
  highlights: Highlight[];
  textAnnotations: TextAnnotation[];
  onClose: () => void;
  onJumpToPage: (pageNumber: number) => void;
  onCreateBookmark: (payload: {
    pageNumber: number;
    title: string;
    color: string;
  }) => Promise<void>;
  onUpdateBookmark: (
    id: string,
    updates: { title?: string; color?: string }
  ) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
}

function filterOutlineTree(
  nodes: PdfOutlineNode[],
  query: string
): PdfOutlineNode[] {
  if (!query) return nodes;
  const q = query.toLowerCase();

  return nodes.reduce<PdfOutlineNode[]>((acc, node) => {
    const filteredChildren = filterOutlineTree(node.children, q);
    if (node.title.toLowerCase().includes(q) || filteredChildren.length > 0) {
      acc.push({ ...node, children: filteredChildren });
    }
    return acc;
  }, []);
}

export function Sidebar({
  pdfDoc,
  currentPage,
  isOpen,
  bookmarks,
  highlights,
  textAnnotations,
  onClose,
  onJumpToPage,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
}: SidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>("chapters");
  const [search, setSearch] = useState("");

  // Premade PDF chapters
  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [loadingOutline, setLoadingOutline] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Add bookmark form
  const [newTitle, setNewTitle] = useState("");
  const [newColor, setNewColor] = useState(BOOKMARK_COLORS[0]);
  const [saving, setSaving] = useState(false);

  // Inline rename
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (!pdfDoc) {
      setOutline([]);
      return;
    }

    setLoadingOutline(true);
    extractPdfOutline(pdfDoc)
      .then((tree) => {
        if (cancelled) return;
        setOutline(tree);
        setExpandedIds(new Set(tree.map((n) => n.id)));
        if (tree.length === 0) {
          setActiveTab("bookmarks");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOutline(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  const handleSelectPage = (pageNumber: number | null) => {
    if (!pageNumber) return;
    onJumpToPage(pageNumber);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      onClose();
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const title = newTitle.trim() || `Page ${currentPage}`;
    setSaving(true);
    try {
      await onCreateBookmark({
        pageNumber: currentPage,
        title,
        color: newColor,
      });
      setNewTitle("");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRename = async (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      await onUpdateBookmark(id, { title: trimmed });
    }
    setEditingId(null);
  };

  const activeOutlineId = useMemo(
    () => findActiveOutlineId(outline, currentPage),
    [outline, currentPage]
  );

  const filteredOutline = useMemo(
    () => filterOutlineTree(outline, search.trim()),
    [outline, search]
  );

  const filteredBookmarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...bookmarks].sort((a, b) => a.page_number - b.page_number);
    if (!q) return sorted;
    return sorted.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        String(b.page_number).includes(q)
    );
  }, [bookmarks, search]);

  const combinedNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const items: {
      id: string;
      kind: "highlight" | "text";
      pageNumber: number;
      text: string;
      color: string;
    }[] = [
      ...highlights.map((h) => ({
        id: `hl-${h.id}`,
        kind: "highlight" as const,
        pageNumber: h.page_number,
        text: h.text_content || "Highlighted passage",
        color: h.color,
      })),
      ...textAnnotations.map((t) => ({
        id: `txt-${t.id}`,
        kind: "text" as const,
        pageNumber: t.page_number,
        text: t.text,
        color: t.color,
      })),
    ].sort((a, b) => a.pageNumber - b.pageNumber);

    if (!q) return items;
    return items.filter(
      (item) =>
        item.text.toLowerCase().includes(q) ||
        String(item.pageNumber).includes(q)
    );
  }, [highlights, textAnnotations, search]);

  const currentPageBookmarked = bookmarks.some(
    (b) => b.page_number === currentPage
  );

  const renderOutlineNodes = (nodes: PdfOutlineNode[], depth = 0) =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = search.trim().length > 0 || expandedIds.has(node.id);
      const isActive = node.id === activeOutlineId;

      return (
        <div key={node.id}>
          <div
            className="flex min-h-11 items-center gap-1 rounded-lg pr-2 transition-colors"
            style={{
              paddingLeft: `${depth * 14 + 6}px`,
              backgroundColor: isActive ? "var(--accent-soft)" : "transparent",
              color: isActive ? "var(--accent)" : "var(--text-primary)",
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.id)}
                aria-label={isExpanded ? "Collapse section" : "Expand section"}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md touch-manipulation"
                style={{ color: "var(--text-secondary)" }}
              >
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="w-6 shrink-0" />
            )}

            <button
              type="button"
              onClick={() =>
                node.pageNumber
                  ? handleSelectPage(node.pageNumber)
                  : hasChildren && toggleExpand(node.id)
              }
              className="flex min-w-0 flex-1 items-center justify-between gap-2 py-2 text-left text-sm touch-manipulation"
            >
              <span
                className={`truncate ${
                  depth === 0 ? "font-semibold" : "font-normal"
                }`}
              >
                {node.title}
              </span>
              {node.pageNumber !== null && (
                <span
                  className="shrink-0 text-xs tabular-nums"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {node.pageNumber}
                </span>
              )}
            </button>
          </div>

          {hasChildren && isExpanded && (
            <div>{renderOutlineNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] lg:hidden"
        aria-hidden="true"
      />

      <aside
        className="fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-xs flex-col border-r shadow-2xl lg:static lg:z-auto lg:w-80 lg:shadow-none"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        {/* Top Tabs + Close */}
        <div
          className="flex items-center justify-between border-b px-2.5 py-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div
            className="flex flex-1 gap-1 rounded-xl p-1"
            style={{ backgroundColor: "var(--bg-elevated)" }}
          >
            <button
              type="button"
              onClick={() => setActiveTab("chapters")}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold shadow-none transition-colors touch-manipulation"
              style={{
                backgroundColor:
                  activeTab === "chapters" ? "var(--bg-surface)" : "transparent",
                color:
                  activeTab === "chapters"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              <ListTree className="h-3.5 w-3.5 shrink-0" />
              <span>Chapters</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("bookmarks")}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold shadow-none transition-colors touch-manipulation"
              style={{
                backgroundColor:
                  activeTab === "bookmarks"
                    ? "var(--bg-surface)"
                    : "transparent",
                color:
                  activeTab === "bookmarks"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              <BookmarkIcon className="h-3.5 w-3.5 shrink-0" />
              <span>Marks ({bookmarks.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("notes")}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold shadow-none transition-colors touch-manipulation"
              style={{
                backgroundColor:
                  activeTab === "notes" ? "var(--bg-surface)" : "transparent",
                color:
                  activeTab === "notes"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              <Highlighter className="h-3.5 w-3.5 shrink-0" />
              <span>Notes ({combinedNotes.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg touch-manipulation"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Input */}
        <div
          className="border-b px-3 py-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: "var(--text-secondary)" }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                activeTab === "chapters"
                  ? "Search chapters..."
                  : activeTab === "bookmarks"
                    ? "Search bookmarks..."
                    : "Search highlights & notes..."
              }
              className="w-full rounded-lg border py-1.5 pl-8 pr-7 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-secondary)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: PREMADE PDF CHAPTERS */}
        {activeTab === "chapters" && (
          <div className="flex-1 overflow-y-auto p-2 overscroll-contain">
            {loadingOutline ? (
              <div
                className="flex items-center justify-center gap-2 py-12 text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                Reading PDF chapters...
              </div>
            ) : filteredOutline.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <ListTree
                  className="mx-auto mb-2 h-7 w-7 opacity-40"
                  style={{ color: "var(--text-secondary)" }}
                />
                <p className="text-sm font-medium">
                  {outline.length === 0
                    ? "No premade chapters"
                    : "No matching chapters"}
                </p>
                <p
                  className="mt-1 text-xs"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {outline.length === 0
                    ? "This PDF does not include an embedded table of contents."
                    : "Try a different search keyword."}
                </p>
                {outline.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("bookmarks")}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[var(--accent-contrast)] touch-manipulation"
                    style={{ backgroundColor: "var(--accent)" }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create Custom Bookmarks
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {renderOutlineNodes(filteredOutline)}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: USER-CREATED BOOKMARKS */}
        {activeTab === "bookmarks" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <form
              onSubmit={handleAddBookmark}
              className="space-y-2 border-b p-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: "var(--text-secondary)" }}>
                  Current: <strong>Page {currentPage}</strong>
                </span>
                {currentPageBookmarked && (
                  <span
                    className="rounded-full px-2 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      color: "var(--accent)",
                    }}
                  >
                    Bookmarked
                  </span>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={`Chapter / Note (default: Page ${currentPage})`}
                  className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="flex shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-[var(--accent-contrast)] touch-manipulation disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Add
                </button>
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                {BOOKMARK_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNewColor(color)}
                    aria-label={`Select color ${color}`}
                    className="h-5 w-5 rounded-full transition-transform touch-manipulation"
                    style={{
                      backgroundColor: color,
                      transform: newColor === color ? "scale(1.2)" : "scale(1)",
                      outline:
                        newColor === color
                          ? "2px solid var(--text-primary)"
                          : "none",
                      outlineOffset: "2px",
                    }}
                  />
                ))}
              </div>
            </form>

            <div className="flex-1 overflow-y-auto p-2 overscroll-contain">
              {filteredBookmarks.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <BookmarkIcon
                    className="mx-auto mb-2 h-7 w-7 opacity-40"
                    style={{ color: "var(--text-secondary)" }}
                  />
                  <p className="text-sm font-medium">No bookmarks yet</p>
                  <p
                    className="mt-1 text-xs"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Save important pages or build your own chapter list above.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredBookmarks.map((bm) => {
                    const isCurrent = bm.page_number === currentPage;
                    const isEditing = editingId === bm.id;

                    return (
                      <div
                        key={bm.id}
                        className="group flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors"
                        style={{
                          backgroundColor: isCurrent
                            ? "var(--accent-soft)"
                            : "transparent",
                        }}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: bm.color }}
                        />

                        {isEditing ? (
                          <div className="flex flex-1 items-center gap-1">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  void handleSaveRename(bm.id);
                                }
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              autoFocus
                              className="min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none"
                              style={{
                                backgroundColor: "var(--bg-elevated)",
                                borderColor: "var(--border-subtle)",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveRename(bm.id)}
                              aria-label="Save bookmark name"
                              className="p-1 text-emerald-500"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSelectPage(bm.page_number)}
                              className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-sm touch-manipulation"
                            >
                              <span className="truncate font-medium">
                                {bm.title}
                              </span>
                              <span
                                className="shrink-0 text-xs tabular-nums"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                p.{bm.page_number}
                              </span>
                            </button>

                            <div className="flex shrink-0 items-center gap-0.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(bm.id);
                                  setEditTitle(bm.title);
                                }}
                                aria-label="Rename bookmark"
                                className="flex h-8 w-8 items-center justify-center rounded-md touch-manipulation"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteBookmark(bm.id)}
                                aria-label="Delete bookmark"
                                className="flex h-8 w-8 items-center justify-center rounded-md text-rose-500 touch-manipulation"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: HIGHLIGHTS & TYPED NOTES */}
        {activeTab === "notes" && (
          <div className="flex-1 overflow-y-auto p-2 overscroll-contain">
            {combinedNotes.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Highlighter
                  className="mx-auto mb-2 h-7 w-7 opacity-40"
                  style={{ color: "var(--text-secondary)" }}
                />
                <p className="text-sm font-medium">No highlights or notes</p>
                <p
                  className="mt-1 text-xs"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Highlight text or add typed notes on any page to see them
                  indexed here.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {combinedNotes.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPage(item.pageNumber)}
                    className="flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:opacity-90 touch-manipulation"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <span
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                      style={{ backgroundColor: item.color }}
                    >
                      {item.kind === "highlight" ? (
                        <Highlighter className="h-3 w-3 text-zinc-900" />
                      ) : (
                        <Type className="h-3 w-3 text-white" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-xs font-medium leading-relaxed">
                        {item.text}
                      </p>
                      <span
                        className="mt-1 block text-xs font-semibold"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        Page {item.pageNumber}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>
    </>
  );
}