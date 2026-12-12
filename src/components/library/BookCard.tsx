"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Check,
  CloudDownload,
  CloudOff,
  FolderInput,
  LoaderCircle,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { getPdfJs } from "@/lib/pdfHelper";
import {
  removeBookOffline,
  saveBookOffline,
  useOfflineState,
} from "@/lib/offlineBooks";
import type { Book } from "@/lib/supabase";

// Begin loading the PDF engine as soon as someone reaches for a book
const warmPdfEngine = () => {
  void getPdfJs().catch(() => {});
};

interface BookCardProps {
  book: Book;
  folderLabel?: string | null;
  onRename: (book: Book) => void;
  onMove: (book: Book) => void;
  onDelete: (book: Book) => void;
  /** Only admins can rename, move or delete books */
  isAdmin?: boolean;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function BookCardImpl({
  book,
  folderLabel,
  onRename,
  onMove,
  onDelete,
  isAdmin = false,
}: BookCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const offline = useOfflineState();
  const isSaved = offline.saved.has(book.drive_file_id);
  const savingPct = offline.progress[book.drive_file_id];
  const isSaving = savingPct !== undefined;
  // Offline, only saved books can be opened
  const unavailable = !offline.online && !isSaved;

  const handleSaveOffline = () => {
    setSaveError(null);
    saveBookOffline(book).catch((err) => {
      console.error("Save for offline failed:", err);
      setSaveError(err instanceof Error ? err.message : "Something went wrong.");
      window.setTimeout(() => setSaveError(null), 9000);
    });
  };

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

  const totalPages = Math.max(1, book.total_pages || 1);
  const lastPage = Math.min(totalPages, Math.max(1, book.last_page || 1));
  const progressPercent =
    totalPages > 1 && lastPage > 1
      ? Math.round((lastPage / totalPages) * 100)
      : book.last_opened_at && totalPages === 1
        ? 100
        : 0;

  return (
    <div
      className="group relative flex flex-col overflow-visible card-lift rounded-2xl border"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
        opacity: unavailable ? 0.55 : 1,
      }}
    >
      {/* Cover Frame */}
      <Link
        href={`/read/${book.id}`}
        onPointerEnter={warmPdfEngine}
        onTouchStart={warmPdfEngine}
        className="relative block aspect-[3/4] w-full overflow-hidden rounded-t-2xl border-b"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {book.cover_data_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={book.cover_data_url}
            alt={book.title}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center p-5 text-center"
            style={{
              background:
                "linear-gradient(155deg, var(--bg-elevated), var(--bg-surface))",
            }}
          >
            <BookOpen
              className="mb-3 h-8 w-8 opacity-80"
              style={{ color: "var(--accent)" }}
            />
            <p
              className="line-clamp-3 font-serif text-sm font-bold leading-snug"
              style={{ color: "var(--text-primary)" }}
            >
              {book.title}
            </p>
          </div>
        )}

        {/* Top-left Monospace Stamp */}
        <span
          className="absolute left-2 top-2 rounded-full border px-2 py-0.5 font-sans text-[11px] font-semibold backdrop-blur-md"
          style={{
            backgroundColor: "rgba(18, 17, 15, 0.82)",
            borderColor: "rgba(242, 238, 228, 0.16)",
            color: "#f2eee4",
          }}
        >
          {progressPercent > 0 ? `${progressPercent}% read` : `${totalPages} pages`}
        </span>

        {/* Offline status */}
        {(isSaved || isSaving || saveError || unavailable) && (
          <span
            className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-sans text-[11px] font-semibold backdrop-blur-md"
            title={saveError ?? undefined}
            style={{
              backgroundColor: "rgba(18, 17, 15, 0.82)",
              borderColor: "rgba(242, 238, 228, 0.16)",
              color: saveError ? "#fca5a5" : "#f2eee4",
            }}
          >
            {isSaving ? (
              <>
                <LoaderCircle className="h-3 w-3 animate-spin" />
                {savingPct}%
              </>
            ) : saveError ? (
              "Save failed"
            ) : isSaved ? (
              <>
                <Check className="h-3 w-3" />
                Offline
              </>
            ) : (
              <>
                <CloudOff className="h-3 w-3" />
                Online only
              </>
            )}
          </span>
        )}

        {/* Bottom Reading Progress Bar */}
        {progressPercent > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/30">
            <div
              className="h-full transition-all"
              style={{
                width: `${progressPercent}%`,
                backgroundColor: "var(--accent)",
              }}
            />
          </div>
        )}
      </Link>

      {/* Editorial Metadata + Menu */}
      <div className="flex items-start justify-between gap-2 p-3">
        <Link href={`/read/${book.id}`} className="min-w-0 flex-1">
          <h3
            className="line-clamp-2 font-serif text-[15px] font-semibold leading-snug transition-colors group-hover:opacity-90"
            style={{ color: "var(--text-primary)" }}
            title={book.title}
          >
            {book.title}
          </h3>
          <p
            className="mt-1.5 font-sans text-xs leading-snug "
            style={{ color: "var(--text-secondary)" }}
          >
            {`${totalPages} ${totalPages === 1 ? "page" : "pages"}`}
            {book.file_size > 0 && ` · ${formatFileSize(book.file_size)}`}
          </p>
          {saveError && (
            <p className="mt-1 font-sans text-xs font-medium leading-snug text-red-500">
              {saveError}
            </p>
          )}
          {folderLabel && (
            <p
              className="mt-1 truncate font-sans text-xs font-semibold "
              style={{ color: "var(--accent)" }}
            >
              {folderLabel}
            </p>
          )}
        </Link>

        {/* 3-dot Action Menu */}
        <div
          ref={menuRef}
          className="relative shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            aria-label={`Book actions for ${book.title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              color: "var(--text-secondary)",
              borderColor: menuOpen ? "var(--border-subtle)" : "transparent",
              backgroundColor: menuOpen ? "var(--bg-elevated)" : "transparent",
            }}
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 bottom-8 z-30 w-44 overflow-hidden rounded-xl border p-1 shadow-xl"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <button
                type="button"
                role="menuitem"
                disabled={isSaving || (!isSaved && !offline.online)}
                onClick={() => {
                  setMenuOpen(false);
                  if (isSaved) void removeBookOffline(book);
                  else handleSaveOffline();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                style={{ color: "var(--text-primary)" }}
              >
                {isSaved ? (
                  <CloudOff className="h-3.5 w-3.5" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5" />
                )}
                {isSaved ? "Remove offline copy" : "Save for offline"}
              </button>
              {isAdmin && (<>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onRename(book);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                style={{ color: "var(--text-primary)" }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Rename
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onMove(book);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                style={{ color: "var(--text-primary)" }}
              >
                <FolderInput className="h-3.5 w-3.5" />
                Move
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(book);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm text-red-500 transition-colors hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
              </>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export const BookCard = memo(BookCardImpl);
