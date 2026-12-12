"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Folder as FolderIcon,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { Folder } from "@/lib/supabase";
import type { ScopeFilter, StatusFilter } from "./types";

interface MobileFilterDrawerProps {
  totalBooksCount: number;
  unfiledCount: number;
  currentFolder: Folder | null;
  currentFolderId: string | null;
  sidebarFolders: Folder[];
  folderBookCounts: Map<string, number>;
  scopeFilter: ScopeFilter;
  statusFilter: StatusFilter;
  statusCounts: {
    inProgress: number;
    unread: number;
    completed: number;
  };
  hideCompleted: boolean;
  onSelectAllBooks: () => void;
  onSelectUnfiled: () => void;
  onSelectFolder: (folderId: string) => void;
  onCreateFolder: () => void;
  onEditFolder: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
  isAdmin?: boolean;
  onChangeStatus: (status: StatusFilter) => void;
  onToggleHideCompleted: () => void;
}

const STATUS_LABELS: Record<StatusFilter, string> = {
  all: "All",
  in_progress: "Reading",
  unread: "Unread",
  completed: "Finished",
};

export function MobileFilterDrawer({
  totalBooksCount,
  unfiledCount,
  currentFolder,
  currentFolderId,
  sidebarFolders,
  folderBookCounts,
  scopeFilter,
  statusFilter,
  statusCounts,
  hideCompleted,
  onSelectAllBooks,
  onSelectUnfiled,
  onSelectFolder,
  onCreateFolder,
  onEditFolder,
  onDeleteFolder,
  isAdmin = false,
  onChangeStatus,
  onToggleHideCompleted,
}: MobileFilterDrawerProps) {
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [folderMenuId, setFolderMenuId] = useState<string | null>(null);
  const folderMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!folderMenuId) return;

    const handleOutside = (e: PointerEvent) => {
      if (
        folderMenuRef.current &&
        !folderMenuRef.current.contains(e.target as Node)
      ) {
        setFolderMenuId(null);
      }
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFolderMenuId(null);
    };

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [folderMenuId]);

  const activeFilterCount =
    (statusFilter !== "all" ? 1 : 0) + (hideCompleted ? 1 : 0);

  return (
    <section
      aria-label="Mobile shelves and reading filters"
      className="mb-5 space-y-2.5 lg:hidden"
    >
      {/* Header Row: Shelf Label + New Folder + Expandable Status Filter Pill */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className="eyebrow "
            
          >
            {currentFolder ? "Subfolders" : "Folders"}
          </span>
          {isAdmin && (
            <button
              type="button"
              onClick={onCreateFolder}
              className="font-sans text-xs font-semibold "
              style={{ color: "var(--accent)" }}
            >
              + New
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFiltersExpanded((prev) => !prev)}
          aria-expanded={filtersExpanded}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border px-2.5 py-1 font-sans text-xs font-semibold transition-colors"
          style={{
            backgroundColor:
              filtersExpanded || activeFilterCount > 0
                ? "var(--bg-elevated)"
                : "var(--bg-surface)",
            borderColor:
              activeFilterCount > 0 ? "var(--accent)" : "var(--border-subtle)",
            color:
              activeFilterCount > 0 ? "var(--accent)" : "var(--text-primary)",
          }}
        >
          <SlidersHorizontal className="h-3 w-3" />
          <span>Status: {STATUS_LABELS[statusFilter]}</span>
          {activeFilterCount > 0 && (
            <span
              className="rounded-xs px-1 text-xs"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-contrast)",
              }}
            >
              {activeFilterCount}
            </span>
          )}
          <ChevronDown
            className={`h-3 w-3 transition-transform ${
              filtersExpanded ? "rotate-180" : ""
            }`}
          />
        </button>
      </div>

      {/* Horizontal Swipeable Folder Pills (Keeps Book Grid Above the Fold) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={onSelectAllBooks}
          className="flex min-h-[38px] shrink-0 items-center gap-2 rounded-sm border px-3 py-1.5 font-sans text-xs transition-colors"
          style={{
            backgroundColor:
              currentFolderId === null && scopeFilter === "all"
                ? "var(--accent)"
                : "var(--bg-surface)",
            borderColor:
              currentFolderId === null && scopeFilter === "all"
                ? "var(--accent)"
                : "var(--border-subtle)",
            color:
              currentFolderId === null && scopeFilter === "all"
                ? "var(--accent-contrast)"
                : "var(--text-primary)",
          }}
        >
          <span className="font-semibold">All books</span>
          <span className="text-xs opacity-80 tabular-nums">
            {totalBooksCount}
          </span>
        </button>

        <button
          type="button"
          onClick={onSelectUnfiled}
          className="flex min-h-[38px] shrink-0 items-center gap-2 rounded-sm border px-3 py-1.5 font-sans text-xs transition-colors"
          style={{
            backgroundColor:
              currentFolderId === null && scopeFilter === "unfiled"
                ? "var(--accent)"
                : "var(--bg-surface)",
            borderColor:
              currentFolderId === null && scopeFilter === "unfiled"
                ? "var(--accent)"
                : "var(--border-subtle)",
            color:
              currentFolderId === null && scopeFilter === "unfiled"
                ? "var(--accent-contrast)"
                : "var(--text-primary)",
          }}
        >
          <span className="font-semibold">Unfiled</span>
          <span className="text-xs opacity-80 tabular-nums">
            {unfiledCount}
          </span>
        </button>

        {sidebarFolders.map((folder) => {
          const isActive = currentFolderId === folder.id;
          const count = folderBookCounts.get(folder.id) ?? 0;
          const menuOpen = folderMenuId === folder.id;

          return (
            <div
              key={folder.id}
              ref={menuOpen ? folderMenuRef : null}
              className="relative flex shrink-0 items-center"
            >
              <button
                type="button"
                onClick={() => {
                  setFolderMenuId(null);
                  onSelectFolder(folder.id);
                }}
                className="flex min-h-[38px] items-center gap-1.5 rounded-l-sm border-y border-l px-3 py-1.5 font-sans text-xs transition-colors"
                style={{
                  backgroundColor: isActive
                    ? "var(--accent)"
                    : "var(--bg-surface)",
                  borderColor: isActive
                    ? "var(--accent)"
                    : "var(--border-subtle)",
                  color: isActive
                    ? "var(--accent-contrast)"
                    : "var(--text-primary)",
                }}
              >
                <FolderIcon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color: isActive
                      ? "var(--accent-contrast)"
                      : folder.color || "var(--accent)",
                  }}
                />
                <span className="max-w-[140px] truncate font-semibold">
                  {folder.name}
                </span>
                <span className="text-xs opacity-80 tabular-nums">
                  {count}
                </span>
              </button>

              {/* Touch-Visible Folder Action Button (admin only) */}
              {isAdmin && (<button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFolderMenuId(menuOpen ? null : folder.id);
                }}
                aria-label={`Manage ${folder.name}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex min-h-[38px] items-center justify-center rounded-r-sm border px-2 transition-colors"
                style={{
                  backgroundColor: isActive
                    ? "var(--accent)"
                    : "var(--bg-surface)",
                  borderColor: isActive
                    ? "var(--accent)"
                    : "var(--border-subtle)",
                  color: isActive
                    ? "var(--accent-contrast)"
                    : "var(--text-secondary)",
                }}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>)}

              {isAdmin && menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-11 z-40 w-36 overflow-hidden rounded-sm border py-1 shadow-xl"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFolderMenuId(null);
                      onEditFolder(folder);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left font-sans text-xs "
                    style={{ color: "var(--text-primary)" }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFolderMenuId(null);
                      onDeleteFolder(folder);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left font-sans text-xs text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible Reading Status + Visibility Drawer */}
      {filtersExpanded && (
        <div
          className="space-y-3 rounded-sm border p-3"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div>
            <span
              className="eyebrow mb-2 block "
              
            >
              Reading status
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(
                [
                  { id: "all", label: "All", count: totalBooksCount },
                  {
                    id: "in_progress",
                    label: "Reading",
                    count: statusCounts.inProgress,
                  },
                  {
                    id: "unread",
                    label: "Unread",
                    count: statusCounts.unread,
                  },
                  {
                    id: "completed",
                    label: "Finished",
                    count: statusCounts.completed,
                  },
                ] as const
              ).map((item) => {
                const active = statusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeStatus(item.id)}
                    className="flex min-h-[38px] items-center justify-between rounded-sm border px-2.5 py-1.5 font-sans text-xs transition-colors"
                    style={{
                      backgroundColor: active
                        ? "var(--accent)"
                        : "var(--bg-app)",
                      borderColor: active
                        ? "var(--accent)"
                        : "var(--border-subtle)",
                      color: active
                        ? "var(--accent-contrast)"
                        : "var(--text-secondary)",
                    }}
                  >
                    <span className="font-semibold">{item.label}</span>
                    <span className="tabular-nums opacity-80">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="border-t pt-3"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <button
              type="button"
              role="switch"
              aria-checked={hideCompleted}
              onClick={onToggleHideCompleted}
              className="flex min-h-[40px] w-full items-center justify-between gap-3 rounded-sm border px-3 py-2 text-left transition-colors"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <span
                className="font-sans text-xs font-semibold "
                style={{ color: "var(--text-primary)" }}
              >
                Hide finished books
              </span>
              <span
                className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                style={{
                  backgroundColor: hideCompleted
                    ? "var(--accent)"
                    : "var(--bg-elevated)",
                }}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    hideCompleted ? "translate-x-4" : "translate-x-1"
                  }`}
                />
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}