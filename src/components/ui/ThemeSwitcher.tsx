"use client";

import { useEffect, useRef, useState } from "react";
import { Sun, Moon, Eye, Sparkles } from "lucide-react";
import { useReaderStore, type AppTheme } from "@/store/readerStore";

const THEMES: { id: AppTheme; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "Light", icon: Sun },
  { id: "sepia", label: "Eye Care", icon: Eye },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "midnight", label: "OLED", icon: Sparkles },
];

/** Keeps the <html data-theme="..."> attribute in sync across all routes */
export function ThemeSync() {
  const uiTheme = useReaderStore((s) => s.uiTheme);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", uiTheme);
  }, [uiTheme]);

  return null;
}

/** Compact theme picker that scales cleanly on both mobile and desktop */
export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const uiTheme = useReaderStore((s) => s.uiTheme);
  const setUiTheme = useReaderStore((s) => s.setUiTheme);

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className="inline-flex items-center gap-1 rounded-xl p-1 border"
      style={{
        backgroundColor: "var(--bg-elevated)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {THEMES.map(({ id, label, icon: Icon }) => {
        const isActive = uiTheme === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={isActive}
            title={label}
            onClick={() => setUiTheme(id)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all cursor-pointer"
            style={{
              backgroundColor: isActive ? "var(--bg-surface)" : "transparent",
              color: isActive ? "var(--accent)" : "var(--text-secondary)",
              boxShadow: isActive ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
            }}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            {!compact && <span className="hidden sm:inline">{label}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Single-button theme picker with a small dropdown (saves space on phones) */
export function ThemeMenu() {
  const uiTheme = useReaderStore((s) => s.uiTheme);
  const setUiTheme = useReaderStore((s) => s.setUiTheme);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close the dropdown when tapping outside or pressing Escape
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = THEMES.find((t) => t.id === uiTheme) ?? THEMES[0];
  const CurrentIcon = current.icon;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Change color theme"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Color theme"
        className="flex h-9 w-9 items-center justify-center rounded-xl border transition-colors touch-manipulation"
        style={{
          backgroundColor: open ? "var(--accent-soft)" : "var(--bg-elevated)",
          borderColor: open ? "var(--accent)" : "var(--border-subtle)",
          color: open ? "var(--accent)" : "var(--text-primary)",
        }}
      >
        <CurrentIcon className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-44 rounded-xl border p-1 shadow-xl"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {THEMES.map(({ id, label, icon: Icon }) => {
            const isActive = uiTheme === id;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                onClick={() => {
                  setUiTheme(id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-[var(--bg-elevated)] touch-manipulation"
                style={{
                  color: isActive ? "var(--accent)" : "var(--text-primary)",
                  fontWeight: isActive ? 600 : 400,
                }}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{label}</span>
                {isActive && <span className="text-xs">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
