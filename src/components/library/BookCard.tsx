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
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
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
      className="group relative flex flex-col overflow-visible rounded-2xl border transition-all hover:shadow-lg"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* Cover Link */}
      <Link
        href={`/read/${book.id}`}
        className="relative block aspect-[3/4] w-full overflow-hidden rounded-t-2xl"
        style={{ backgroundColor: "var(--bg-elevated)" }}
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
                "linear-gradient(145deg, var(--accent-soft), var(--bg-elevated))",
            }}
          >
            <BookOpen
              className="mb-3 h-9 w-9 opacity-75"
              style={{ color: "var(--accent)" }}
            />
            <p
              className="line-clamp-3 text-xs font-semibold leading-snug"
              style={{ color: "var(--text-primary)" }}
            >
              {book.title}
            </p>
          </div>
        )}

        {/* Top-left page badge */}
        <span
          className="absolute left-2.5 top-2.5 rounded-full px-2 py-0.5 text-[11px] font-medium backdrop-blur-md"
          style={{
            backgroundColor: "rgba(15, 23, 42, 0.72)",
            color: "#f8fafc",
          }}
        >
          {progressPercent > 0 ? `${progressPercent}%` : `${totalPages} pages`}
        </span>

        {/* Bottom reading progress bar */}
        {progressPercent > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/25">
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

      {/* Book Info + Menu */}
      <div className="flex items-start justify-between gap-1.5 p-3">
        <Link href={`/read/${book.id}`} className="min-w-0 flex-1">
          <h3
            className="line-clamp-2 text-sm font-semibold leading-snug"
            style={{ color: "var(--text-primary)" }}
            title={book.title}
          >
            {book.title}
          </h3>
          <p
            className="mt-1 truncate text-xs"
            style={{ color: "var(--text-secondary)" }}
          >
            {progressPercent > 0
              ? `p. ${lastPage} of ${totalPages}`
              : `${totalPages} ${totalPages === 1 ? "page" : "pages"}`}
            {book.file_size > 0 && ` · ${formatFileSize(book.file_size)}`}
          </p>
          {folderLabel && (
            <p
              className="mt-1 truncate text-[11px] font-medium"
              style={{ color: "var(--accent)" }}
            >
              in {folderLabel}
            </p>
          )}
        </Link>

        {/* 3-dot Action Menu */}
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            aria-label={`Book actions for ${book.title}`}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            style={{
              color: "var(--text-secondary)",
              backgroundColor: menuOpen ? "var(--bg-elevated)" : "transparent",
            }}
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {menuOpen && (
            <div
              className="absolute right-0 bottom-9 z-30 w-44 overflow-hidden rounded-xl border py-1 shadow-xl"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRename(book);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-80"
                style={{ color: "var(--text-primary)" }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Rename Book
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onMove(book);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-80"
                style={{ color: "var(--text-primary)" }}
              >
                <FolderInput className="h-3.5 w-3.5" />
                Move to Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(book);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-red-500 transition-colors hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Book
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}