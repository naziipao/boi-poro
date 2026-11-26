"use client";

import { useEffect, useRef, useState } from "react";
import { Folder as FolderIcon, MoreVertical, Pencil, Trash2 } from "lucide-react";
import type { Folder } from "@/lib/supabase";

interface FolderCardProps {
  folder: Folder;
  subfolderCount: number;
  bookCount: number;
  onOpen: (folder: Folder) => void;
  onEdit: (folder: Folder) => void;
  onDelete: (folder: Folder) => void;
}

export function FolderCard({
  folder,
  subfolderCount,
  bookCount,
  onOpen,
  onEdit,
  onDelete,
}: FolderCardProps) {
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

  const accentColor = folder.color || "#6366f1";

  const countParts: string[] = [];
  if (subfolderCount > 0) {
    countParts.push(`${subfolderCount} ${subfolderCount === 1 ? "folder" : "folders"}`);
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
      className="group relative flex items-center gap-3.5 rounded-xl border p-3.5 transition-all cursor-pointer select-none hover:shadow-md focus:outline-none focus:ring-2"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105"
        style={{
          backgroundColor: `${accentColor}1f`,
          color: accentColor,
        }}
      >
        <FolderIcon className="h-5 w-5" fill="currentColor" fillOpacity={0.22} />
      </div>

      <div className="min-w-0 flex-1">
        <p
          className="truncate text-sm font-semibold"
          style={{ color: "var(--text-primary)" }}
          title={folder.name}
        >
          {folder.name}
        </p>
        <p className="mt-0.5 truncate text-xs" style={{ color: "var(--text-secondary)" }}>
          {countParts.join(" · ")}
        </p>
      </div>

      <div
        ref={menuRef}
        className="relative shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label={`Folder actions for ${folder.name}`}
          className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:opacity-100"
          style={{
            color: "var(--text-secondary)",
            backgroundColor: menuOpen ? "var(--bg-elevated)" : "transparent",
          }}
        >
          <MoreVertical className="h-4 w-4" />
        </button>

        {menuOpen && (
          <div
            className="absolute right-0 top-9 z-30 w-40 overflow-hidden rounded-xl border py-1 shadow-xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onEdit(folder);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-80"
              style={{ color: "var(--text-primary)" }}
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename / Color
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onDelete(folder);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-red-500 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Folder
            </button>
          </div>
        )}
      </div>
    </div>
  );
}