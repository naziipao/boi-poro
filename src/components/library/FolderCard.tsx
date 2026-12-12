"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Folder as FolderIcon, MoreVertical, Pencil, Trash2 } from "lucide-react";
import type { Folder } from "@/lib/supabase";

interface FolderCardProps {
  folder: Folder;
  subfolderCount: number;
  bookCount: number;
  active?: boolean;
  onOpen: (folder: Folder) => void;
  onEdit: (folder: Folder) => void;
  /** Only admins can rename or delete folders */
  isAdmin?: boolean;
  onDelete: (folder: Folder) => void;
}

function FolderCardImpl({
  folder,
  subfolderCount,
  bookCount,
  active = false,
  onOpen,
  onEdit,
  onDelete,
  isAdmin = false,
}: FolderCardProps) {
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

  const accentColor = folder.color || "var(--accent)";

  const countParts: string[] = [];
  if (subfolderCount > 0) {
    countParts.push(`${subfolderCount} sub`);
  }
  countParts.push(`${bookCount} ${bookCount === 1 ? "book" : "books"}`);

  return (
    <div
      onClick={() => onOpen(folder)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(folder);
        }
      }}
      className="group relative flex cursor-pointer select-none items-center justify-between gap-2.5 card-lift rounded-xl border px-3.5 py-3"
      style={{
        backgroundColor: active ? "var(--accent)" : "var(--bg-surface)",
        borderColor: active ? "var(--accent)" : "var(--border-subtle)",
        color: active ? "var(--accent-contrast)" : "var(--text-primary)",
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <FolderIcon
          className="h-4 w-4 shrink-0"
          style={{ color: active ? "var(--accent-contrast)" : accentColor }}
          fill="currentColor"
          fillOpacity={0.22}
        />
        <span
          className="truncate font-sans text-sm font-semibold "
          title={folder.name}
        >
          {folder.name}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <span
          className="rounded-xs border px-1.5 py-0.5 font-sans text-xs tabular-nums "
          style={{
            borderColor: active
              ? "rgba(0,0,0,0.22)"
              : "var(--border-subtle)",
            backgroundColor: active
              ? "rgba(0,0,0,0.12)"
              : "var(--bg-elevated)",
            color: active ? "var(--accent-contrast)" : "var(--text-secondary)",
          }}
        >
          {countParts.join(" · ")}
        </span>

        {isAdmin && (
        <div
          ref={menuRef}
          className="relative"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={`Folder actions for ${folder.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex h-6 w-6 items-center justify-center rounded-xs transition-colors"
            style={{
              color: active
                ? "var(--accent-contrast)"
                : "var(--text-secondary)",
              backgroundColor: menuOpen ? "var(--bg-elevated)" : "transparent",
            }}
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-7 z-30 w-48 overflow-hidden rounded-xl border p-1 shadow-xl"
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
                  onEdit(folder);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                style={{ color: "var(--text-primary)" }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Rename or recolor
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(folder);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left font-sans text-sm text-red-500 transition-colors hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}

export const FolderCard = memo(FolderCardImpl);
