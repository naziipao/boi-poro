"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, LogOut, Palette } from "lucide-react";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";

interface MobileTopNavProps {
  totalBooksCount: number;
  userEmail: string;
  isArchiveActive: boolean;
  isReadingActive: boolean;
  isUnfiledActive: boolean;
  onSelectArchive: () => void;
  onSelectReading: () => void;
  onSelectUnfiled: () => void;
  onCreateFolder: () => void;
  onUpload: () => void;
  onSignOut: () => void;
}

export function MobileTopNav({
  totalBooksCount,
  userEmail,
  isArchiveActive,
  isReadingActive,
  isUnfiledActive,
  onSelectArchive,
  onSelectReading,
  onSelectUnfiled,
  onCreateFolder,
  onUpload,
  onSignOut,
}: MobileTopNavProps) {
  const [themeOpen, setThemeOpen] = useState(false);
  const themePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!themeOpen) return;

    const handleOutside = (e: PointerEvent) => {
      if (
        themePopoverRef.current &&
        !themePopoverRef.current.contains(e.target as Node)
      ) {
        setThemeOpen(false);
      }
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setThemeOpen(false);
    };

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [themeOpen]);

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md lg:hidden"
      style={{
        backgroundColor: "color-mix(in srgb, var(--bg-app) 92%, transparent)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* Top Row: Brand Masthead + Compact Theme Popover + Sign Out */}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <button
          type="button"
          onClick={onSelectArchive}
          className="boi-pori-logo flex min-w-0 items-center gap-2.5 text-left"
        >
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm shadow-xs"
            style={{
              backgroundColor: "var(--accent)",
              color: "var(--accent-contrast)",
            }}
          >
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="block truncate font-serif text-lg font-bold leading-none tracking-tight">
              Boi Pori
            </span>
            <span
              className="mt-1 block truncate font-mono text-[10px] uppercase tracking-[0.18em]"
              style={{ color: "var(--text-secondary)" }}
            >
              {totalBooksCount} {totalBooksCount === 1 ? "VOLUME" : "VOLUMES"} //
              PDF
            </span>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {/* Full inline ThemeSwitcher on tablets (sm..lg) */}
          <div className="hidden sm:block">
            <ThemeSwitcher />
          </div>

          {/* Compact Theme Popover on phones (< sm) */}
          <div ref={themePopoverRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => setThemeOpen((prev) => !prev)}
              aria-label="Switch reading theme"
              aria-expanded={themeOpen}
              className="flex h-9 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors"
              style={{
                backgroundColor: themeOpen
                  ? "var(--bg-elevated)"
                  : "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <Palette
                className="h-3.5 w-3.5"
                style={{ color: "var(--accent)" }}
              />
              <span>THEME</span>
            </button>

            {themeOpen && (
              <div
                className="absolute right-0 top-11 z-40 rounded-sm border p-2 shadow-2xl"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <p
                  className="mb-1.5 px-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  PAPER SURFACE
                </p>
                <ThemeSwitcher />
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onSignOut}
            title={`Sign out (${userEmail})`}
            aria-label="Sign out"
            className="flex h-9 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-[11px] uppercase tracking-wider transition-opacity hover:opacity-80"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>EXIT</span>
          </button>
        </div>
      </div>

      {/* Second Row: Touch-Friendly Horizontal Section Tabs */}
      <nav
        aria-label="Mobile archive sections"
        className="border-t"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 sm:px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={onSelectArchive}
            className="relative shrink-0 px-3 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] transition-colors"
            style={{
              color: isArchiveActive
                ? "var(--accent)"
                : "var(--text-secondary)",
            }}
          >
            ARCHIVE
            {isArchiveActive && (
              <span
                className="absolute inset-x-3 bottom-0 h-0.5"
                style={{ backgroundColor: "var(--accent)" }}
              />
            )}
          </button>

          <button
            type="button"
            onClick={onSelectReading}
            className="relative shrink-0 px-3 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] transition-colors"
            style={{
              color: isReadingActive
                ? "var(--accent)"
                : "var(--text-secondary)",
            }}
          >
            READING
            {isReadingActive && (
              <span
                className="absolute inset-x-3 bottom-0 h-0.5"
                style={{ backgroundColor: "var(--accent)" }}
              />
            )}
          </button>

          <button
            type="button"
            onClick={onSelectUnfiled}
            className="relative shrink-0 px-3 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] transition-colors"
            style={{
              color: isUnfiledActive
                ? "var(--accent)"
                : "var(--text-secondary)",
            }}
          >
            UNFILED
            {isUnfiledActive && (
              <span
                className="absolute inset-x-3 bottom-0 h-0.5"
                style={{ backgroundColor: "var(--accent)" }}
              />
            )}
          </button>

          <span
            className="mx-1 h-3.5 w-px shrink-0"
            style={{ backgroundColor: "var(--border-subtle)" }}
          />

          <button
            type="button"
            onClick={onCreateFolder}
            className="shrink-0 px-2.5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] transition-opacity hover:opacity-80"
            style={{ color: "var(--text-primary)" }}
          >
            + FOLDER
          </button>

          <button
            type="button"
            onClick={onUpload}
            className="shrink-0 px-2.5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] transition-opacity hover:opacity-80"
            style={{ color: "var(--accent)" }}
          >
            + UPLOAD
          </button>
        </div>
      </nav>
    </header>
  );
}