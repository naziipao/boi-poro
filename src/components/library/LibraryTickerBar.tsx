"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Book } from "@/lib/supabase";

interface LibraryTickerBarProps {
  /** Books currently available on the main page or inside the active folder */
  books: Pick<Book, "id" | "title">[];
  /** Pass the current folder's name when inside a folder; omit/null on the main page */
  folderName?: string | null;
  /** Interval between upward transitions in ms (default: 3200) */
  intervalMs?: number;
  /** Optional custom click handler; defaults to opening /read/[bookId] */
  onSelectBook?: (bookId: string) => void;
}

export function LibraryTickerBar({
  books,
  folderName = null,
  intervalMs = 3200,
  onSelectBook,
}: LibraryTickerBarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [activeIndex, setActiveIndex] = useState(0);
  const [exitingBook, setExitingBook] = useState<Pick<
    Book,
    "id" | "title"
  > | null>(null);
  const [transitionKey, setTransitionKey] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Build a stable signature so switching folders or updating the list resets cleanly
  const listSignature = useMemo(
    () => `${folderName ?? "root"}:${books.map((b) => b.id).join(",")}`,
    [folderName, books]
  );

  useEffect(() => {
    setActiveIndex(0);
    setExitingBook(null);
    setTransitionKey((k) => k + 1);
  }, [listSignature]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (books.length <= 1 || isPaused) return;

    const timer = setInterval(() => {
      setActiveIndex((prev) => {
        const safePrev = prev < books.length ? prev : 0;
        const next = (safePrev + 1) % books.length;

        setExitingBook(books[safePrev] ?? null);
        setTransitionKey((k) => k + 1);

        if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
        exitTimerRef.current = setTimeout(() => {
          setExitingBook(null);
        }, 440);

        return next;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [books, intervalMs, isPaused]);

  // Never render inside the PDF reader route
  if (pathname?.startsWith("/read")) {
    return null;
  }

  // Hide cleanly when the main library or current folder has no PDFs
  if (books.length === 0) {
    return null;
  }

  const safeIndex = activeIndex < books.length ? activeIndex : 0;
  const currentBook = books[safeIndex];
  const badgeLabel = folderName ? folderName : "IN LIBRARY";

  const handleOpenCurrent = () => {
    if (!currentBook) return;
    if (onSelectBook) {
      onSelectBook(currentBook.id);
    } else {
      router.push(`/read/${currentBook.id}`);
    }
  };

  return (
    <div className="w-full px-4 pt-3 sm:px-6">
      <div
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        className="mx-auto flex h-10 max-w-7xl items-center justify-between gap-3 rounded-xl border px-3.5 shadow-xs transition-colors"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left: Pulsing Dot + Status Label + Vertical Slide-Up Book Title */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {/* Status Indicator Dot */}
          <span className="relative flex h-2 w-2 shrink-0">
            <span
              className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
              style={{ backgroundColor: "var(--accent)" }}
            />
            <span
              className="relative inline-flex h-2 w-2 rounded-full"
              style={{ backgroundColor: "var(--accent)" }}
            />
          </span>

          {/* Context Badge (Main Library vs Active Folder) */}
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            style={{
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            {badgeLabel}
          </span>

          {/* Vertical Transition Viewport */}
          <div className="relative h-6 min-w-0 flex-1 overflow-hidden">
            {exitingBook && (
              <div
                key={`exit-${transitionKey}-${exitingBook.id}`}
                aria-hidden="true"
                className="ticker-item-exit pointer-events-none absolute inset-0 flex items-center truncate text-xs font-semibold sm:text-sm"
                style={{ color: "var(--text-primary)" }}
              >
                <span className="truncate">{exitingBook.title}</span>
              </div>
            )}

            <button
              key={`enter-${transitionKey}-${currentBook.id}`}
              type="button"
              onClick={handleOpenCurrent}
              title={`Open "${currentBook.title}"`}
              className={`${
                transitionKey > 0 && books.length > 1 ? "ticker-item-enter" : ""
              } absolute inset-0 flex w-full items-center text-left text-xs font-semibold transition-opacity hover:opacity-80 sm:text-sm`}
              style={{ color: "var(--text-primary)" }}
            >
              <span className="truncate">{currentBook.title}</span>
            </button>
          </div>
        </div>

        {/* Right: Current / Total Counter (e.g., 4/18) */}
        <span
          className="shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums"
          style={{
            backgroundColor: "var(--bg-elevated)",
            color: "var(--text-secondary)",
          }}
        >
          {safeIndex + 1}/{books.length}
        </span>
      </div>
    </div>
  );
}