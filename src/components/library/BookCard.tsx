"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  FolderInput,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import type { Book } from "@/lib/supabase";

interface BookCardProps {
  book: Book;
  folderLabel?: string | null;
  onRename: (book: Book) => void;
  onMove: (book: Book) => void;
  onDelete: (book: Book) => void;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BookCard({
  book,
  folderLabel,
  onRename,
  onMove,
  onDelete,
}: BookCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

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
      className="group relative flex flex-col overflow-visible rounded-sm border transition-colors"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* Cover Frame */}
      <Link
        href={`/read/${book.id}`}
        className="relative block aspect-[3/4] w-full overflow-hidden border-b"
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
          className="absolute left-2 top-2 rounded-xs border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider backdrop-blur-md"
          style={{
            backgroundColor: "rgba(18, 17, 15, 0.82)",
            borderColor: "rgba(242, 238, 228, 0.16)",
            color: "#f2eee4",
          }}
        >
          {progressPercent > 0 ? `${progressPercent}% READ` : `${totalPages} PP`}
        </span>

        {/* Bottom Reading Progress Bar */}
        {progressPercent > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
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
            className="line-clamp-2 font-serif text-[15px] font-bold leading-snug tracking-tight transition-colors group-hover:opacity-90"
            style={{ color: "var(--text-primary)" }}
            title={book.title}
          >
            {book.title}
          </h3>
          <p
            className="mt-1.5 truncate font-mono text-[10px] uppercase tracking-wider"
            style={{ color: "var(--text-secondary)" }}
          >
            {`${totalPages} ${totalPages === 1 ? "PAGE" : "PAGES"}`}
            {book.file_size > 0 && ` // ${formatFileSize(book.file_size)}`}
          </p>
          {folderLabel && (
            <p
              className="mt-1 truncate font-mono text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--accent)" }}
            >
              IN {folderLabel}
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
            className="flex h-7 w-7 items-center justify-center rounded-xs border transition-colors"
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
              className="absolute right-0 bottom-8 z-30 w-44 overflow-hidden rounded-sm border py-1 shadow-xl"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onRename(book);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-mono text-[11px] uppercase tracking-wider transition-colors hover:opacity-80"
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
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-mono text-[11px] uppercase tracking-wider transition-colors hover:opacity-80"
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
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-mono text-[11px] uppercase tracking-wider text-red-500 transition-colors hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}