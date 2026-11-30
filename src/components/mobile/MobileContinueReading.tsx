"use client";

import Link from "next/link";
import { BookOpen } from "lucide-react";
import type { Book } from "@/lib/supabase";

interface MobileContinueReadingProps {
  books: Book[];
}

export function MobileContinueReading({ books }: MobileContinueReadingProps) {
  if (books.length === 0) return null;

  return (
    <section className="mb-6 lg:hidden">
      <div className="mb-2 flex items-center justify-between">
        <h2
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em]"
          style={{ color: "var(--text-secondary)" }}
        >
          CONTINUE READING // RECENT SESSIONS
        </h2>
      </div>

      {/* Horizontal Snap Carousel so Active Books Stay Compact */}
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {books.map((book) => {
          const pct = Math.min(
            100,
            Math.round(
              (Math.max(1, book.last_page) / Math.max(1, book.total_pages)) *
                100
            )
          );

          return (
            <Link
              key={book.id}
              href={`/read/${book.id}`}
              className="flex w-[265px] shrink-0 snap-start items-center gap-3 rounded-sm border p-2.5 transition-colors active:opacity-85 sm:w-[290px]"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div
                className="h-14 w-10 shrink-0 overflow-hidden rounded-xs border"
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
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <BookOpen
                      className="h-4 w-4"
                      style={{ color: "var(--accent)" }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <p className="truncate font-serif text-sm font-bold">
                  {book.title}
                </p>
                <p
                  className="mt-0.5 font-mono text-[11px] uppercase tracking-wider"
                  style={{ color: "var(--text-secondary)" }}
                >
                  P.{book.last_page}/{book.total_pages} · {pct}%
                </p>
                <div
                  className="mt-1.5 h-1.5 w-full overflow-hidden"
                  style={{ backgroundColor: "var(--bg-elevated)" }}
                >
                  <div
                    className="h-full"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: "var(--accent)",
                    }}
                  />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}