"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Book } from "@/lib/supabase";

type TickerBook = Pick<Book, "id" | "title">;

interface LibraryTickerBarProps {
  books: TickerBook[];
  folderName?: string | null;
  intervalMs?: number;
  onSelectBook?: (bookId: string) => void;
}

interface TickerState {
  activeIndex: number;
  exitingBook: TickerBook | null;
  transitionKey: number;
}

export function LibraryTickerBar({
  books,
  folderName = null,
  intervalMs = 3200,
  onSelectBook,
}: LibraryTickerBarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [ticker, setTicker] = useState<TickerState>({
    activeIndex: 0,
    exitingBook: null,
    transitionKey: 0,
  });
  const [isPaused, setIsPaused] = useState(false);

  const listSignature = useMemo(
    () => `${folderName ?? "root"}:${books.map((b) => b.id).join(",")}`,
    [folderName, books]
  );

  useEffect(() => {
    setTicker({
      activeIndex: 0,
      exitingBook: null,
      transitionKey: 0,
    });
  }, [listSignature]);

  useEffect(() => {
    if (books.length <= 1 || isPaused) return;

    const timer = setInterval(() => {
      setTicker((prev) => {
        const safePrev = prev.activeIndex < books.length ? prev.activeIndex : 0;
        const next = (safePrev + 1) % books.length;
        return {
          activeIndex: next,
          exitingBook: books[safePrev] ?? null,
          transitionKey: prev.transitionKey + 1,
        };
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [books, intervalMs, isPaused]);

  useEffect(() => {
    if (!ticker.exitingBook) return;
    const clearTimer = setTimeout(() => {
      setTicker((prev) => ({ ...prev, exitingBook: null }));
    }, 440);

    return () => clearTimeout(clearTimer);
  }, [ticker.transitionKey, ticker.exitingBook]);

  // Never render inside the PDF reader route
  if (pathname?.startsWith("/read")) {
    return null;
  }

  // Hide cleanly when the main library or current folder has no PDFs
  if (books.length === 0) {
    return null;
  }

  const safeIndex = ticker.activeIndex < books.length ? ticker.activeIndex : 0;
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
    <div className="w-full px-4 pt-4 sm:px-6">
      <div
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        className="mx-auto flex h-9 max-w-7xl items-center justify-between gap-3 rounded-sm border px-3 transition-colors"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left: Amber Dot + Monospace Scope + Vertical Slide-Up Title */}
        <div className="flex min-w-0 flex-1 items-center gap-2 font-mono text-[11px] uppercase tracking-wider">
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

          <span
            className="max-w-[130px] shrink-0 truncate font-semibold sm:max-w-[190px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {badgeLabel}
          </span>

          <span
            className="shrink-0"
            style={{ color: "var(--text-secondary)" }}
          >
            //
          </span>

          {/* Slide-Up Viewport */}
          <div className="relative h-5 min-w-0 flex-1 overflow-hidden">
            {ticker.exitingBook && (
              <div
                key={`exit-${ticker.transitionKey}-${ticker.exitingBook.id}`}
                aria-hidden="true"
                className="ticker-item-exit pointer-events-none absolute inset-0 flex items-center font-mono text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-primary)" }}
              >
                <span className="truncate">{ticker.exitingBook.title}</span>
              </div>
            )}

            <button
              key={`enter-${ticker.transitionKey}-${currentBook.id}`}
              type="button"
              onClick={handleOpenCurrent}
              title={`Open "${currentBook.title}"`}
              className={`${
                ticker.transitionKey > 0 && books.length > 1
                  ? "ticker-item-enter"
                  : ""
              } absolute inset-0 flex w-full items-center text-left font-mono text-[11px] font-semibold uppercase tracking-wider transition-opacity hover:opacity-80`}
              style={{ color: "var(--text-primary)" }}
            >
              <span className="truncate">{currentBook.title}</span>
            </button>
          </div>
        </div>

        {/* Right: Archive Counter */}
        <span
          className="shrink-0 font-mono text-[11px] uppercase tabular-nums tracking-wider"
          style={{ color: "var(--text-secondary)" }}
        >
          INDEX:{" "}
          <strong style={{ color: "var(--text-primary)" }}>
            {String(safeIndex + 1).padStart(2, "0")}/
            {String(books.length).padStart(2, "0")}
          </strong>
        </span>
      </div>
    </div>
  );
}