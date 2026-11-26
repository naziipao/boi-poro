"use client";

import { useEffect } from "react";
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