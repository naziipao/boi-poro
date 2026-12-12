"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  Home,
  Loader2,
  LogOut,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
  Upload,
  HardDrive,
  X,
} from "lucide-react";
import {
  BOOK_LIST_COLUMNS,
  supabase,
  type Book,
  type Folder,
} from "@/lib/supabase";
import { getCachedCovers, pruneCovers, putCovers } from "@/lib/coverCache";
import { getSessionOrStored } from "@/lib/offlineAuth";
import { clearOfflineUserData } from "@/lib/offlineCache";
import { useStableCallback } from "@/lib/useStableCallback";
import {
  clearCachedDriveToken,
  deletePdfFromDrive,
  DriveAuthError,
  syncDriveTokensFromSession,
} from "@/lib/storage";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { FolderCard } from "@/components/library/FolderCard";
import { BookCard } from "@/components/library/BookCard";
import { Logo } from "@/components/ui/Logo";
import { AdminBadge } from "@/components/ui/AdminBadge";
import { clearStoredRole, fetchIsAdmin, getStoredIsAdmin } from "@/lib/roles";
import { loadProgress, withProgress } from "@/lib/readingProgress";
import { startDriveConnect } from "@/lib/driveConnect";
import { LibraryTickerBar } from "@/components/library/LibraryTickerBar";
import type { FolderOption } from "@/components/library/UploadModal";
import {
  MobileContinueReading,
  MobileFilterDrawer,
  MobileTopNav,
  type ScopeFilter,
  type SortMode,
  type StatusFilter,
} from "@/components/mobile";

// Only needed once the person opens the upload dialog
const UploadModal = dynamic(
  () => import("@/components/library/UploadModal").then((m) => m.UploadModal),
  { ssr: false }
);

const FOLDER_COLORS = [
  "#1f7a5c",
  "#d9822b",
  "#10b981",
  "#0ea5e9",
  "#8b5cf6",
  "#f43f5e",
  "#78716c",
];

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) return msg;
  }
  return fallback;
}

function buildFolderOptions(folders: Folder[]): FolderOption[] {
  const byParent = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const key = f.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    list.push(f);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const options: FolderOption[] = [];
  const visit = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) ?? [];
    for (const folder of children) {
      const prefix = depth > 0 ? `${"— ".repeat(depth)}` : "";
      options.push({ id: folder.id, label: `${prefix}${folder.name}` });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return options;
}

function isBookCompleted(book: Book): boolean {
  const total = Math.max(1, book.total_pages || 1);
  const last = Math.max(1, book.last_page || 1);
  return (
    (total > 1 && last >= total) ||
    (total === 1 && Boolean(book.last_opened_at))
  );
}

function isBookInProgress(book: Book): boolean {
  if (isBookCompleted(book)) return false;
  return (book.last_page || 1) > 1;
}

export default function LibraryPage() {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sidebarMenuRef = useRef<HTMLDivElement>(null);

  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string>("");
  // Admins manage the library; everyone else reads it. Starts from what this device last knew.
  const [isAdmin, setIsAdmin] = useState(false);
  const [driveNotice, setDriveNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("recent_opened");
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [sidebarMenuFolderId, setSidebarMenuFolderId] = useState<string | null>(
    null
  );

  // Modals
  const [uploadOpen, setUploadOpen] = useState(false);

  const [folderModalMode, setFolderModalMode] = useState<
    "create" | "edit" | null
  >(null);
  const [editingFolder, setEditingFolder] = useState<Folder | null>(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderColorInput, setFolderColorInput] = useState(FOLDER_COLORS[0]);
  const [savingFolder, setSavingFolder] = useState(false);

  const [renamingBook, setRenamingBook] = useState<Book | null>(null);
  const [bookTitleInput, setBookTitleInput] = useState("");
  const [savingBook, setSavingBook] = useState(false);

  const [movingBook, setMovingBook] = useState<Book | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>("");

  // Covers are heavy base64 images, so books load without them first and the covers
  // are filled in from a local cache and, for anything new, a follow-up request.
  const hydrateCovers = useCallback(async (list: Book[]) => {
    const ids = list.map((b) => b.id);
    void pruneCovers(ids);

    const cached = await getCachedCovers(ids);
    if (cached.size > 0) {
      setBooks((prev) =>
        prev.map((b) =>
          cached.has(b.id) && b.cover_data_url == null
            ? { ...b, cover_data_url: cached.get(b.id) ?? null }
            : b
        )
      );
    }

    const missing = ids.filter((id) => !cached.has(id));
    const CHUNK = 8;
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      const { data, error } = await supabase
        .from("books")
        .select("id,cover_data_url")
        .in("id", chunk);
      if (error || !data) continue;

      const fetched = new Map<string, string | null>();
      for (const id of chunk) fetched.set(id, null);
      for (const row of data as Array<{
        id: string;
        cover_data_url: string | null;
      }>) {
        fetched.set(row.id, row.cover_data_url ?? null);
      }
      setBooks((prev) =>
        prev.map((b) =>
          fetched.has(b.id) ? { ...b, cover_data_url: fetched.get(b.id) ?? null } : b
        )
      );
      void putCovers(
        Array.from(fetched, ([id, dataUrl]) => ({ id, dataUrl }))
      );
    }
  }, []);

  const loadLibrary = useCallback(async (uid: string) => {
    const booksQuery = supabase
      .from("books")
      .select(BOOK_LIST_COLUMNS)
      .order("created_at", { ascending: false });

    const [foldersRes, listRes] = await Promise.all([
      supabase.from("folders").select("*").order("name", { ascending: true }),
      booksQuery,
    ]);
    if (foldersRes.error) throw foldersRes.error;

    let loaded: Book[];
    let coversIncluded = false;
    if (listRes.error) {
      // Unknown column set (older schema)? Fall back to the full row so the library still loads.
      const full = await supabase
        .from("books")
        .select("*")
        .order("created_at", { ascending: false });
      if (full.error) throw full.error;
      loaded = (full.data ?? []) as Book[];
      coversIncluded = true;
    } else {
      loaded = ((listRes.data ?? []) as unknown as Book[]).map((b) => ({
        ...b,
        cover_data_url: null,
      }));
    }

    // Reading progress belongs to each person, not to the shared book
    loaded = withProgress(loaded, await loadProgress(uid));

    setFolders((foldersRes.data ?? []) as Folder[]);
    setBooks(loaded);
    if (!coversIncluded) void hydrateCovers(loaded);
  }, [hydrateCovers]);

  useEffect(() => {
    let active = true;

    async function init() {
      const session = await getSessionOrStored();

      if (!session) {
        router.replace("/login");
        return;
      }

      if (!active) return;
      setUserId(session.user.id);
      setUserEmail(session.user.email ?? "");
      setIsAdmin(getStoredIsAdmin(session.user.id) === true);

      // Coming back from the Google Drive connection screen
      const query = new URLSearchParams(window.location.search);
      const driveResult = query.get("drive");
      const driveReason = query.get("reason");
      if (driveResult) {
        window.history.replaceState(null, "", window.location.pathname);
        if (driveResult === "connected") setDriveNotice("Google Drive connected. Uploads and reading are ready.");
        else {
          setBannerError(
            `Could not connect Google Drive${driveReason ? `: ${driveReason}` : ""}. Try 'Connect Drive' again.`
          );
        }
      }

      try {
        const admin = await fetchIsAdmin(session.user.id);
        if (!active) return;
        setIsAdmin(admin);
        // Offline there is nothing to sync; the library opens from the saved copy
        if (navigator.onLine !== false) {
          await syncDriveTokensFromSession(session);
        }
        await loadLibrary(session.user.id);
      } catch (err) {
        if (active) {
          setBannerError(getErrorMessage(err, "Failed to load library."));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace("/login");
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router, loadLibrary]);

  // Close sidebar folder three-dot menu when clicking anywhere outside or pressing Escape
  useEffect(() => {
    if (!sidebarMenuFolderId) return;

    const handleOutside = (e: PointerEvent) => {
      if (
        sidebarMenuRef.current &&
        !sidebarMenuRef.current.contains(e.target as Node)
      ) {
        setSidebarMenuFolderId(null);
      }
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSidebarMenuFolderId(null);
      }
    };

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [sidebarMenuFolderId]);

  // Keyboard shortcuts: "/" or Ctrl/Cmd+K focuses the archive search bar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (!isTyping && e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const currentFolder = useMemo(
    () => (currentFolderId ? folderMap.get(currentFolderId) ?? null : null),
    [currentFolderId, folderMap]
  );

  const folderOptions = useMemo(() => buildFolderOptions(folders), [folders]);

  const breadcrumbs = useMemo(() => {
    const trail: Folder[] = [];
    let cursor = currentFolderId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const found = folderMap.get(cursor);
      if (!found) break;
      trail.unshift(found);
      cursor = found.parent_id;
    }
    return trail;
  }, [currentFolderId, folderMap]);

  const folderCounts = useMemo(() => {
    const subCount = new Map<string, number>();
    const bookCount = new Map<string, number>();

    for (const f of folders) {
      if (f.parent_id) {
        subCount.set(f.parent_id, (subCount.get(f.parent_id) ?? 0) + 1);
      }
    }
    for (const b of books) {
      if (b.folder_id) {
        bookCount.set(b.folder_id, (bookCount.get(b.folder_id) ?? 0) + 1);
      }
    }
    return { subCount, bookCount };
  }, [folders, books]);

  const unfiledCount = useMemo(
    () => books.filter((b) => !b.folder_id).length,
    [books]
  );

  const statusCounts = useMemo(() => {
    let inProgress = 0;
    let completed = 0;
    let unread = 0;
    for (const b of books) {
      if (isBookCompleted(b)) completed++;
      else if (isBookInProgress(b)) inProgress++;
      else unread++;
    }
    return { inProgress, completed, unread };
  }, [books]);

  const isSearching = searchQuery.trim().length > 0;

  // Sidebar folder rail items: root folders when at root, or sibling/child folders when nested
  const sidebarFolders = useMemo(() => {
    const parentTarget = currentFolder ? currentFolder.parent_id ?? null : null;
    return folders
      .filter((f) => (f.parent_id ?? null) === parentTarget)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, currentFolder]);

  const visibleFolders = useMemo(() => {
    if (scopeFilter === "unfiled") return [];
    const q = searchQuery.trim().toLowerCase();
    const list = isSearching
      ? folders.filter((f) => f.name.toLowerCase().includes(q))
      : folders.filter((f) => (f.parent_id ?? null) === currentFolderId);

    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, currentFolderId, isSearching, searchQuery, scopeFilter]);

  const visibleBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: Book[];

    if (isSearching) {
      list = books.filter((b) => b.title.toLowerCase().includes(q));
    } else if (currentFolderId !== null) {
      list = books.filter((b) => (b.folder_id ?? null) === currentFolderId);
    } else if (scopeFilter === "unfiled") {
      list = books.filter((b) => !b.folder_id);
    } else {
      // ALL BOOKS view: show every volume across all folders and root
      list = books;
    }

    if (statusFilter === "in_progress") {
      list = list.filter((b) => isBookInProgress(b));
    } else if (statusFilter === "completed") {
      list = list.filter((b) => isBookCompleted(b));
    } else if (statusFilter === "unread") {
      list = list.filter((b) => !isBookCompleted(b) && !isBookInProgress(b));
    }

    if (hideCompleted && statusFilter !== "completed") {
      list = list.filter((b) => !isBookCompleted(b));
    }

    return [...list].sort((a, b) => {
      if (sortMode === "title_asc") return a.title.localeCompare(b.title);
      if (sortMode === "recent_added") {
        return (
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
      }
      const aTime = new Date(a.last_opened_at ?? a.created_at).getTime();
      const bTime = new Date(b.last_opened_at ?? b.created_at).getTime();
      return bTime - aTime;
    });
  }, [
    books,
    currentFolderId,
    isSearching,
    searchQuery,
    scopeFilter,
    statusFilter,
    hideCompleted,
    sortMode,
  ]);

  const tickerBooks = useMemo(() => {
    let scopedBooks: Book[];

    if (currentFolderId === null) {
      scopedBooks = books;
    } else {
      const allowedFolderIds = new Set<string>([currentFolderId]);
      let added = true;
      while (added) {
        added = false;
        for (const f of folders) {
          if (
            f.parent_id &&
            allowedFolderIds.has(f.parent_id) &&
            !allowedFolderIds.has(f.id)
          ) {
            allowedFolderIds.add(f.id);
            added = true;
          }
        }
      }
      scopedBooks = books.filter((b) =>
        Boolean(b.folder_id && allowedFolderIds.has(b.folder_id))
      );
    }

    // Keep ticker order stable and independent of the catalog Sort dropdown
    return [...scopedBooks].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [books, folders, currentFolderId]);

  const continueReadingBooks = useMemo(() => {
    return books
      .filter((b) => isBookInProgress(b))
      .sort(
        (a, b) =>
          new Date(b.last_opened_at ?? b.created_at).getTime() -
          new Date(a.last_opened_at ?? a.created_at).getTime()
      )
      .slice(0, 3);
  }, [books]);

  // Admin only: links the library's Google Drive again (readers never need Google)
  const handleReconnectDrive = async () => {
    try {
      await startDriveConnect();
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not start the Google Drive connection."));
    }
  };

  const handleSignOut = async () => {
    clearCachedDriveToken();
    clearStoredRole();
    await supabase.auth.signOut();
    // Don't leave this account's book list and notes readable for the next person
    await clearOfflineUserData();
    router.replace("/login");
  };

  const resetToRoot = () => {
    setCurrentFolderId(null);
    setScopeFilter("all");
    setStatusFilter("all");
    setSearchQuery("");
  };

  const openCreateFolder = () => {
    setEditingFolder(null);
    setFolderNameInput("");
    setFolderColorInput(FOLDER_COLORS[0]);
    setFolderModalMode("create");
  };

  const openEditFolder = (folder: Folder) => {
    setEditingFolder(folder);
    setFolderNameInput(folder.name);
    setFolderColorInput(folder.color || FOLDER_COLORS[0]);
    setFolderModalMode("edit");
  };

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = folderNameInput.trim();
    if (!trimmed || !userId || savingFolder) return;

    setSavingFolder(true);
    setBannerError(null);
    try {
      if (folderModalMode === "create") {
        const { data, error } = await supabase
          .from("folders")
          .insert({
            user_id: userId,
            parent_id: currentFolderId,
            name: trimmed,
            color: folderColorInput,
          })
          .select("*")
          .single();

        if (error) throw error;
        setFolders((prev) => [...prev, data as Folder]);
      } else if (folderModalMode === "edit" && editingFolder) {
        const { data, error } = await supabase
          .from("folders")
          .update({ name: trimmed, color: folderColorInput })
          .eq("id", editingFolder.id)
          .select("*")
          .single();

        if (error) throw error;
        setFolders((prev) =>
          prev.map((f) => (f.id === editingFolder.id ? (data as Folder) : f))
        );
      }
      setFolderModalMode(null);
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not save folder."));
    } finally {
      setSavingFolder(false);
    }
  };

  const handleDeleteFolder = async (folder: Folder) => {
    const confirmed = window.confirm(
      `Delete folder "${folder.name}"?\n\nSubfolders inside it will be removed, and any books inside will safely move back to Library Root (nothing is lost).`
    );
    if (!confirmed) return;

    setBannerError(null);
    try {
      const { error } = await supabase
        .from("folders")
        .delete()
        .eq("id", folder.id);
      if (error) throw error;

      if (currentFolderId === folder.id) {
        setCurrentFolderId(folder.parent_id ?? null);
      }
      if (userId) await loadLibrary(userId);
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not delete folder."));
    }
  };

  const handleRenameBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingBook || !bookTitleInput.trim() || savingBook) return;

    setSavingBook(true);
    setBannerError(null);
    try {
      const { data, error } = await supabase
        .from("books")
        .update({ title: bookTitleInput.trim() })
        .eq("id", renamingBook.id)
        .select("*")
        .single();

      if (error) throw error;
      setBooks((prev) =>
        prev.map((b) => (b.id === renamingBook.id ? (data as Book) : b))
      );
      setRenamingBook(null);
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not rename book."));
    } finally {
      setSavingBook(false);
    }
  };

  const handleMoveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingBook || savingBook) return;

    setSavingBook(true);
    setBannerError(null);
    try {
      const nextFolderId = moveTargetFolderId || null;
      const { data, error } = await supabase
        .from("books")
        .update({ folder_id: nextFolderId })
        .eq("id", movingBook.id)
        .select("*")
        .single();

      if (error) throw error;
      setBooks((prev) =>
        prev.map((b) => (b.id === movingBook.id ? (data as Book) : b))
      );
      setMovingBook(null);
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not move book."));
    } finally {
      setSavingBook(false);
    }
  };

  const handleDeleteBook = async (book: Book) => {
    const confirmed = window.confirm(
      `Delete "${book.title}"?\n\nThis removes the PDF from your Google Drive and deletes its bookmarks, highlights, and notes.`
    );
    if (!confirmed) return;

    setBannerError(null);
    try {
      try {
        await deletePdfFromDrive(book.drive_file_id);
      } catch (driveErr) {
        if (driveErr instanceof DriveAuthError) {
          setBannerError(
            "Google Drive session expired. Reconnect Drive to delete the file cleanly."
          );
          return;
        }
        console.warn(
          "Drive delete warning (proceeding with DB delete):",
          driveErr
        );
      }

      const { error } = await supabase.from("books").delete().eq("id", book.id);
      if (error) throw error;

      setBooks((prev) => prev.filter((b) => b.id !== book.id));
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not delete book."));
    }
  };

  // Stable handler identities keep the memoized cards from re-rendering on every keystroke
  const onRenameBook = useStableCallback((b: Book) => {
    setRenamingBook(b);
    setBookTitleInput(b.title);
  });
  const onMoveBook = useStableCallback((b: Book) => {
    setMovingBook(b);
    setMoveTargetFolderId(b.folder_id ?? "");
  });
  const onDeleteBook = useStableCallback((b: Book) => handleDeleteBook(b));
  const onOpenFolder = useStableCallback((f: Folder) => {
    setCurrentFolderId(f.id);
    setScopeFilter("all");
    setSearchQuery("");
  });
  const onEditFolder = useStableCallback((f: Folder) => openEditFolder(f));
  const onDeleteFolder = useStableCallback((f: Folder) =>
    handleDeleteFolder(f)
  );

  if (loading) {
    return (
      <div
        className="app-backdrop flex min-h-screen items-center justify-center"
        style={{ backgroundColor: "var(--bg-app)" }}
      >
        <div className="flex items-center gap-3">
          <Loader2
            className="h-5 w-5 animate-spin"
            style={{ color: "var(--accent)" }}
          />
          <span
            className="font-sans text-xs "
            style={{ color: "var(--text-secondary)" }}
          >
            Loading your library…
          </span>
        </div>
      </div>
    );
  }

  const activeScopeTitle = isSearching
    ? `Results for “${searchQuery.trim()}”`
    : currentFolder
      ? currentFolder.name
      : scopeFilter === "unfiled"
        ? "Unfiled books"
        : statusFilter === "in_progress"
          ? "Currently reading"
          : statusFilter === "completed"
            ? "Finished books"
            : statusFilter === "unread"
              ? "Unread books"
              : "All books";

  const showContinueReading =
    !isSearching &&
    currentFolderId === null &&
    scopeFilter === "all" &&
    statusFilter === "all" &&
    continueReadingBooks.length > 0;

  return (
    <div
      className="app-backdrop min-h-screen pb-20 transition-colors"
      style={{
        backgroundColor: "var(--bg-app)",
        color: "var(--text-primary)",
      }}
    >
      {/* Dedicated Mobile Top Bar & Horizontal Section Navigation (< lg) */}
      <MobileTopNav
        totalBooksCount={books.length}
        userEmail={userEmail}
        isArchiveActive={
          currentFolderId === null &&
          scopeFilter === "all" &&
          statusFilter === "all"
        }
        isReadingActive={statusFilter === "in_progress"}
        isUnfiledActive={scopeFilter === "unfiled"}
        onSelectArchive={resetToRoot}
        onSelectReading={() => {
          setCurrentFolderId(null);
          setScopeFilter("all");
          setStatusFilter("in_progress");
        }}
        onSelectUnfiled={() => {
          setCurrentFolderId(null);
          setScopeFilter("unfiled");
          setStatusFilter("all");
        }}
        onCreateFolder={openCreateFolder}
        onUpload={() => setUploadOpen(true)}
        onSignOut={handleSignOut}
        isAdmin={isAdmin}
      />

      {/* Desktop Editorial Top Bar (lg+) */}
      <header
        className="sticky top-0 z-30 hidden border-b backdrop-blur-md lg:block"
        style={{
          backgroundColor:
            "color-mix(in srgb, var(--bg-app) 90%, transparent)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          {/* Brand Masthead */}
          <button
            type="button"
            onClick={resetToRoot}
            className="boi-pori-logo flex items-center gap-3 text-left"
          >
            <Logo size={36} className="shrink-0 drop-shadow-sm" />
            <div>
              <span className="flex items-center gap-2 font-serif text-lg font-semibold leading-none tracking-tight">
                Boi Pori
                {isAdmin && <AdminBadge />}
              </span>
              <span
                className="mt-1 block font-sans text-xs "
                style={{ color: "var(--text-secondary)" }}
              >
                Your PDF library
              </span>
            </div>
          </button>

          {/* Center Editorial Nav Links */}
          <nav
            aria-label="Primary archive sections"
            className="flex items-center gap-6"
          >
            <button
              type="button"
              onClick={resetToRoot}
              className="rounded-full px-3 py-1.5 font-sans text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                color:
                  currentFolderId === null &&
                  scopeFilter === "all" &&
                  statusFilter === "all"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              Library
            </button>
            <button
              type="button"
              onClick={() => {
                setCurrentFolderId(null);
                setScopeFilter("all");
                setStatusFilter("in_progress");
              }}
              className="rounded-full px-3 py-1.5 font-sans text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                color:
                  statusFilter === "in_progress"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              Reading
            </button>
            <button
              type="button"
              onClick={() => {
                setCurrentFolderId(null);
                setScopeFilter("unfiled");
                setStatusFilter("all");
              }}
              className="rounded-full px-3 py-1.5 font-sans text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                color:
                  scopeFilter === "unfiled"
                    ? "var(--accent)"
                    : "var(--text-secondary)",
              }}
            >
              Unfiled
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={openCreateFolder}
                  className="rounded-full px-3 py-1.5 font-sans text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  + Folder
                </button>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="rounded-full px-3 py-1.5 font-sans text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  + Upload
                </button>
              </>
            )}
          </nav>

          {/* Right Status + Theme + Sign Out */}
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex items-center gap-1.5 font-sans text-xs "
              style={{ color: "var(--text-secondary)" }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--accent)" }}
              />
              {books.length} {books.length === 1 ? "book" : "books"}
            </span>

            <ThemeSwitcher />

            <button
              type="button"
              onClick={handleSignOut}
              title={`Sign out (${userEmail})`}
              className="flex h-9 items-center gap-1.5 rounded-sm border px-2.5 font-sans text-xs transition-opacity hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Editorial Display Masthead ("The Library") */}
      <section
        className="border-b"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="mx-auto max-w-7xl px-4 pb-5 pt-5 sm:px-6 sm:pb-7 sm:pt-9">
          <p
            className="font-sans text-xs font-semibold sm:text-xs sm:"
            style={{ color: "var(--accent)" }}
          >
            {currentFolder
              ? breadcrumbs.map((b) => b.name).join(" / ")
              : isAdmin
                ? "Library admin"
                : "Your reading library"}
          </p>

          <div className="mt-1.5 flex flex-col justify-between gap-3.5 sm:mt-2 lg:flex-row lg:items-end lg:gap-4">
            <div className="min-w-0">
              <h1 className="truncate pb-1.5 font-serif text-3xl font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                {currentFolder ? currentFolder.name : "Your Library"}
              </h1>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 lg:justify-end">
              <span
                className="font-sans text-xs sm:text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                Showing {visibleBooks.length} of {books.length} books
                {isAdmin ? " · synced with Drive" : ""}
              </span>

              {isAdmin && (
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                <button
                  type="button"
                  onClick={handleReconnectDrive}
                  className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 font-sans text-sm font-semibold transition-colors hover:opacity-85 sm:col-span-1 sm:min-h-0"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  Connect Drive
                </button>

                <button
                  type="button"
                  onClick={openCreateFolder}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 font-sans text-sm font-semibold transition-colors hover:opacity-85 sm:min-h-0"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  New Folder
                </button>

                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-4 py-2 font-sans text-sm font-semibold shadow-xs transition-opacity hover:opacity-90 sm:min-h-0"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-contrast)",
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload PDF
                </button>
              </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Available Items Ticker Bar (Main page & inside folders only) */}
      <LibraryTickerBar
        books={tickerBooks}
        folderName={currentFolder?.name ?? null}
      />

      {/* Full-Width Archive Search Bar */}
      <div className="mx-auto max-w-7xl px-4 pt-2.5 sm:px-6">
        <div
          className="field-wrap relative flex items-center rounded-xl border shadow-xs transition-colors"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <Search
            className="pointer-events-none ml-3.5 h-4 w-4 shrink-0"
            style={{ color: "var(--text-secondary)" }}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search books, folders, notes…"
            className="w-full bg-transparent px-3 py-3 font-sans text-base outline-none placeholder:opacity-70 sm:text-sm"
            style={{ color: "var(--text-primary)" }}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="mr-2.5 rounded-xs p-1.5 transition-opacity hover:opacity-75"
              style={{ color: "var(--text-secondary)" }}
            >
              <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            </button>
          ) : (
            <div
              className="mr-3 hidden shrink-0 items-center gap-1 font-sans text-xs sm:flex"
              style={{ color: "var(--text-secondary)" }}
            >
              <kbd
                className="rounded-xs border px-1.5 py-0.5"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                /
              </kbd>
              <span>or</span>
              <kbd
                className="rounded-xs border px-1.5 py-0.5"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                Ctrl K
              </kbd>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <main className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 sm:pt-6">
        {driveNotice && (
          <div
            role="status"
            className="mb-5 flex items-center justify-between gap-2 rounded-sm border px-4 py-3 font-sans text-xs"
            style={{
              borderColor: "color-mix(in srgb, var(--accent) 40%, transparent)",
              backgroundColor: "color-mix(in srgb, var(--accent) 10%, transparent)",
              color: "var(--text-primary)",
            }}
          >
            <span>{driveNotice}</span>
            <button type="button" onClick={() => setDriveNotice(null)} aria-label="Dismiss">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {/* Error Banner */}
        {bannerError && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-sm border border-red-500/40 bg-red-500/10 px-4 py-3 font-sans text-xs text-red-500">
            <span>{bannerError}</span>
            <div className="flex items-center gap-2">
              {isAdmin && bannerError.toLowerCase().includes("drive") && (
                <button
                  type="button"
                  onClick={handleReconnectDrive}
                  className="rounded-xs bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Reconnect Drive
                </button>
              )}
              <button
                type="button"
                onClick={() => setBannerError(null)}
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Breadcrumbs Strip when inside a folder */}
        {!isSearching && currentFolderId !== null && (
          <div
            className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <nav
              aria-label="Folder breadcrumbs"
              className="flex flex-wrap items-center gap-1 font-sans text-xs "
            >
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className="inline-flex items-center gap-1.5 rounded-xs px-2 py-1 transition-colors hover:opacity-80"
                style={{ color: "var(--text-secondary)" }}
              >
                <Home className="h-3.5 w-3.5" />
                Library
              </button>

              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <div key={crumb.id} className="flex items-center gap-1">
                    <ChevronRight
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--text-secondary)" }}
                    />
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(crumb.id)}
                      className="max-w-[160px] truncate rounded-xs px-2 py-1 font-semibold transition-colors sm:max-w-[180px]"
                      style={{
                        color: isLast
                          ? "var(--accent)"
                          : "var(--text-secondary)",
                      }}
                    >
                      {crumb.name}
                    </button>
                  </div>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() =>
                setCurrentFolderId(currentFolder?.parent_id ?? null)
              }
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xs border px-2.5 py-1 font-sans text-xs transition-colors hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <ArrowLeft className="h-3 w-3" />
              Back
            </button>
          </div>
        )}

        {/* Dedicated Mobile Horizontal Shelves & Collapsible Status Filters (< lg) */}
        <MobileFilterDrawer
          isAdmin={isAdmin}
          totalBooksCount={books.length}
          unfiledCount={unfiledCount}
          currentFolder={currentFolder}
          currentFolderId={currentFolderId}
          sidebarFolders={sidebarFolders}
          folderBookCounts={folderCounts.bookCount}
          scopeFilter={scopeFilter}
          statusFilter={statusFilter}
          statusCounts={statusCounts}
          hideCompleted={hideCompleted}
          onSelectAllBooks={() => {
            setCurrentFolderId(null);
            setScopeFilter("all");
            setSearchQuery("");
          }}
          onSelectUnfiled={() => {
            setCurrentFolderId(null);
            setScopeFilter("unfiled");
            setSearchQuery("");
          }}
          onSelectFolder={(folderId) => {
            setCurrentFolderId(folderId);
            setScopeFilter("all");
            setSearchQuery("");
          }}
          onCreateFolder={openCreateFolder}
          onEditFolder={openEditFolder}
          onDeleteFolder={handleDeleteFolder}
          onChangeStatus={setStatusFilter}
          onToggleHideCompleted={() => setHideCompleted((prev) => !prev)}
        />

        {/* Two-Column Editorial Archive Grid: Left Filter Rail (Desktop) + Right Catalog */}
        <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
          {/* Desktop Left Sidebar Rail (lg+) */}
          <aside className="hidden w-64 shrink-0 space-y-6 lg:block xl:w-72">
            {/* Folder Index Box */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span
                  className="eyebrow "
                  
                >
                  {currentFolder ? "Subfolders" : "Folders"}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openCreateFolder}
                    className="font-sans text-xs transition-opacity hover:opacity-75"
                    style={{ color: "var(--accent)" }}
                  >
                    + New
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {/* All Books */}
                <button
                  type="button"
                  onClick={() => {
                    setCurrentFolderId(null);
                    setScopeFilter("all");
                    setSearchQuery("");
                  }}
                  className="flex items-center justify-between gap-2 rounded-sm border px-2.5 py-2 text-left font-sans text-xs transition-colors"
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
                  <span className="truncate font-semibold">All books</span>
                  <span className="shrink-0 text-xs opacity-80 tabular-nums">
                    {books.length}
                  </span>
                </button>

                {/* Unfiled Root Books */}
                <button
                  type="button"
                  onClick={() => {
                    setCurrentFolderId(null);
                    setScopeFilter("unfiled");
                    setSearchQuery("");
                  }}
                  className="flex items-center justify-between gap-2 rounded-sm border px-2.5 py-2 text-left font-sans text-xs transition-colors"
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
                  <span className="truncate font-semibold">Unfiled</span>
                  <span className="shrink-0 text-xs opacity-80 tabular-nums">
                    {unfiledCount}
                  </span>
                </button>

                {/* Dynamic Folders */}
                {sidebarFolders.map((folder) => {
                  const isActive = currentFolderId === folder.id;
                  const count = folderCounts.bookCount.get(folder.id) ?? 0;
                  const menuOpen = sidebarMenuFolderId === folder.id;

                  return (
                    <div
                      key={folder.id}
                      ref={menuOpen ? sidebarMenuRef : null}
                      className="group relative"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentFolderId(folder.id);
                          setScopeFilter("all");
                          setSearchQuery("");
                          setSidebarMenuFolderId(null);
                        }}
                        title={folder.name}
                        className="flex w-full items-center justify-between gap-1.5 rounded-sm border px-2.5 py-2 text-left font-sans text-xs transition-colors"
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
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FolderIcon
                            className="h-3 w-3 shrink-0"
                            style={{
                              color: isActive
                                ? "var(--accent-contrast)"
                                : folder.color || "var(--accent)",
                            }}
                          />
                          <span className="truncate font-semibold">
                            {folder.name}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs opacity-80 tabular-nums">
                          {count}
                        </span>
                      </button>

                      {/* Small folder quick-edit trigger (admin only) */}
                      {isAdmin && (<button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSidebarMenuFolderId(menuOpen ? null : folder.id);
                        }}
                        aria-label={`Manage ${folder.name}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-xs border"
                        style={{
                          backgroundColor: "var(--bg-elevated)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <MoreHorizontal className="h-2.5 w-2.5" />
                      </button>)}

                      {isAdmin && menuOpen && (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute left-0 top-9 z-30 w-36 overflow-hidden rounded-sm border py-1 shadow-xl"
                          style={{
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setSidebarMenuFolderId(null);
                              openEditFolder(folder);
                            }}
                            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left font-sans text-xs "
                            style={{ color: "var(--text-primary)" }}
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setSidebarMenuFolderId(null);
                              handleDeleteFolder(folder);
                            }}
                            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left font-sans text-xs text-red-500"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Reading Status Box */}
            <div>
              <span
                className="eyebrow mb-2.5 block "
                
              >
                Reading status
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "all", label: "All", count: books.length },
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
                      onClick={() => setStatusFilter(item.id)}
                      className="flex items-center justify-between rounded-sm border px-2.5 py-1.5 font-sans text-xs transition-colors"
                      style={{
                        backgroundColor: active
                          ? "var(--accent)"
                          : "var(--bg-surface)",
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

            {/* Hide Completed Toggle */}
            <div
              className="border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <span
                className="eyebrow mb-2.5 block "
                
              >
                Visibility
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={hideCompleted}
                onClick={() => setHideCompleted((prev) => !prev)}
                className="flex w-full items-center gap-3 rounded-sm border px-3 py-2 text-left transition-colors"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <span
                  className="relative inline-flex h-4 w-8 shrink-0 items-center rounded-full transition-colors"
                  style={{
                    backgroundColor: hideCompleted
                      ? "var(--accent)"
                      : "var(--bg-elevated)",
                  }}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      hideCompleted ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </span>
                <span
                  className="font-sans text-xs font-semibold "
                  style={{ color: "var(--text-primary)" }}
                >
                  Hide finished books
                </span>
              </button>
            </div>
          </aside>

          {/* Right Main Catalog Column */}
          <div className="min-w-0 flex-1">
            {/* Mobile Horizontal Swipeable Continue Reading Strip (< lg) */}
            {showContinueReading && (
              <MobileContinueReading books={continueReadingBooks} />
            )}

            {/* Desktop Continue Reading Grid (lg+) */}
            {showContinueReading && (
              <section className="mb-7 hidden lg:block">
                <div className="mb-2.5 flex items-center justify-between">
                  <h2
                    className="eyebrow "
                    
                  >
                    Continue reading
                  </h2>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {continueReadingBooks.map((book) => {
                    const pct = Math.min(
                      100,
                      Math.round(
                        (Math.max(1, book.last_page) /
                          Math.max(1, book.total_pages)) *
                          100
                      )
                    );
                    return (
                      <Link
                        key={book.id}
                        href={`/read/${book.id}`}
                        className="flex items-center gap-3 rounded-sm border p-2.5 transition-colors hover:opacity-90"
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
                            className="mt-0.5 font-sans text-xs "
                            style={{ color: "var(--text-secondary)" }}
                          >
                            Page {book.last_page} of {book.total_pages} · {pct}%
                          </p>
                          <div
                            className="mt-1.5 h-1 w-full overflow-hidden"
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
            )}

            {/* Catalog Section Bar + Sort Dropdown */}
            <div
              className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b pb-3 sm:mb-5 sm:gap-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <span
                className="font-sans text-xs font-semibold sm:"
                style={{ color: "var(--text-secondary)" }}
              >
                {activeScopeTitle}
              </span>

              <div className="flex items-center gap-2">
                <span
                  className="hidden font-sans text-xs sm:inline"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Sort by
                </span>
                <div
                  className="flex min-h-[36px] items-center gap-1.5 rounded-sm border px-2.5 py-1.5 sm:min-h-0"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <ArrowUpDown className="h-3 w-3 shrink-0" />
                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    aria-label="Sort books"
                    className="bg-transparent font-sans text-xs font-medium outline-none sm:text-xs"
                    style={{ color: "var(--text-primary)" }}
                  >
                    <option value="recent_opened">Recently Opened</option>
                    <option value="recent_added">Recently Added</option>
                    <option value="title_asc">Title A–Z</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Subfolders Grid (shown when inside a folder with subfolders or when searching) */}
            {(currentFolderId !== null || isSearching) &&
              visibleFolders.length > 0 && (
                <section className="mb-6 sm:mb-7">
                  <h2
                    className="eyebrow mb-3 "
                    
                  >
                    {isSearching ? "Matching folders" : "Subfolders"}
                  </h2>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    {visibleFolders.map((folder) => (
                      <FolderCard
                        key={folder.id}
                        folder={folder}
                        subfolderCount={
                          folderCounts.subCount.get(folder.id) ?? 0
                        }
                        bookCount={folderCounts.bookCount.get(folder.id) ?? 0}
                        onOpen={onOpenFolder}
                        onEdit={onEditFolder}
                        onDelete={onDeleteFolder}
                        isAdmin={isAdmin}
                      />
                    ))}
                  </div>
                </section>
              )}

            {/* Books Grid */}
            {visibleBooks.length > 0 ? (
              <section>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
                  {visibleBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      folderLabel={
                        (isSearching ||
                          (currentFolderId === null &&
                            scopeFilter === "all")) &&
                        book.folder_id
                          ? folderMap.get(book.folder_id)?.name ?? null
                          : null
                      }
                      onRename={onRenameBook}
                      onMove={onMoveBook}
                      onDelete={onDeleteBook}
                      isAdmin={isAdmin}
                    />
                  ))}
                </div>
              </section>
            ) : (
              !(
                (currentFolderId !== null || isSearching) &&
                visibleFolders.length > 0
              ) && (
                <div
                  className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center sm:py-16"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div
                    className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      color: "var(--accent)",
                    }}
                  >
                    <BookOpen className="h-6 w-6" />
                  </div>
                  <h3 className="font-serif text-lg font-semibold">
                    {isSearching
                      ? "No matching books found."
                      : currentFolderId
                        ? "This folder is empty."
                        : scopeFilter === "unfiled"
                          ? "No unfiled books."
                          : statusFilter !== "all" || hideCompleted
                            ? "No books match this filter."
                            : "Your library is ready."}
                  </h3>
                  <p
                    className="mt-1.5 max-w-sm font-sans text-xs"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {isSearching ||
                    scopeFilter === "unfiled" ||
                    statusFilter !== "all" ||
                    hideCompleted
                      ? "Try a different search or clear your filters."
                      : isAdmin
                        ? "Upload a PDF to start reading, or create a folder to organise your books."
                        : "No books have been added yet. Check back soon."}
                  </p>
                  {isAdmin &&
                    !isSearching &&
                    scopeFilter !== "unfiled" &&
                    statusFilter === "all" &&
                    !hideCompleted && (
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setUploadOpen(true)}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-sm px-4 py-2 font-sans text-sm font-semibold "
                          style={{
                            backgroundColor: "var(--accent)",
                            color: "var(--accent-contrast)",
                          }}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Upload PDF
                        </button>
                        <button
                          type="button"
                          onClick={openCreateFolder}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border px-4 py-2 font-sans text-sm font-semibold "
                          style={{
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-primary)",
                          }}
                        >
                          <FolderPlus className="h-3.5 w-3.5" />
                          New Folder
                        </button>
                      </div>
                    )}
                </div>
              )
            )}
          </div>
        </div>
      </main>

      {/* Upload PDF Modal */}
      {isAdmin && uploadOpen && userId && (
        <UploadModal
          userId={userId}
          currentFolderId={currentFolderId}
          folderOptions={folderOptions}
          onClose={() => setUploadOpen(false)}
          onUploaded={(newBooks) => {
            setBooks((prev) => [
              ...newBooks.map((b) => ({ ...b, last_page: 1, last_opened_at: null })),
              ...prev,
            ]);
            void putCovers(
              newBooks.map((b) => ({ id: b.id, dataUrl: b.cover_data_url ?? null }))
            );
          }}
          onReconnectDrive={handleReconnectDrive}
        />
      )}

      {/* Create / Edit Folder Modal */}
      {folderModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => !savingFolder && setFolderModalMode(null)}
        >
          <form
            onSubmit={handleSaveFolder}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-4 font-serif text-lg font-semibold">
              {folderModalMode === "create"
                ? "New folder"
                : "Edit Folder"}
            </h2>
            <label
              className="mb-1.5 block text-sm font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Folder name
            </label>
            <input
              type="text"
              autoFocus
              required
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder="e.g. Computer Science"
              className="w-full rounded-lg border px-3 py-2.5 text-base outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:text-sm"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />

            <label
              className="mb-2 mt-4 block text-sm font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Color
            </label>
            <div className="flex items-center gap-3">
              {FOLDER_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setFolderColorInput(hex)}
                  aria-label={`Select color ${hex}`}
                  className="h-7 w-7 rounded-xs transition-transform hover:scale-110 sm:h-6 sm:w-6"
                  style={{
                    backgroundColor: hex,
                    outline:
                      folderColorInput === hex ? `2px solid ${hex}` : "none",
                    outlineOffset: "2px",
                  }}
                />
              ))}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingFolder}
                onClick={() => setFolderModalMode(null)}
                className="min-h-[40px] rounded-sm border px-3.5 py-2 font-sans text-sm sm:min-h-0"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFolder || !folderNameInput.trim()}
                className="min-h-[40px] rounded-sm px-4 py-2 font-sans text-sm font-semibold disabled:opacity-50 sm:min-h-0"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-contrast)",
                }}
              >
                {savingFolder ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Book Modal */}
      {renamingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => !savingBook && setRenamingBook(null)}
        >
          <form
            onSubmit={handleRenameBook}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-4 font-serif text-lg font-semibold">Rename book</h2>
            <input
              type="text"
              autoFocus
              required
              value={bookTitleInput}
              onChange={(e) => setBookTitleInput(e.target.value)}
              className="w-full rounded-lg border px-3 py-2.5 text-base outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:text-sm"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingBook}
                onClick={() => setRenamingBook(null)}
                className="min-h-[40px] rounded-sm border px-3.5 py-2 font-sans text-sm sm:min-h-0"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBook || !bookTitleInput.trim()}
                className="min-h-[40px] rounded-sm px-4 py-2 font-sans text-sm font-semibold disabled:opacity-50 sm:min-h-0"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-contrast)",
                }}
              >
                {savingBook ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Book Modal */}
      {movingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => !savingBook && setMovingBook(null)}
        >
          <form
            onSubmit={handleMoveBook}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-1 font-serif text-lg font-semibold">Move book</h2>
            <p
              className="mb-4 truncate font-sans text-xs"
              style={{ color: "var(--text-secondary)" }}
            >
              {movingBook.title}
            </p>
            <select
              value={moveTargetFolderId}
              onChange={(e) => setMoveTargetFolderId(e.target.value)}
              className="w-full rounded-lg border px-3 py-2.5 font-sans text-base outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:text-sm"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <option value="">Library Root (No Folder)</option>
              {folderOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingBook}
                onClick={() => setMovingBook(null)}
                className="min-h-[40px] rounded-sm border px-3.5 py-2 font-sans text-sm sm:min-h-0"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBook}
                className="min-h-[40px] rounded-sm px-4 py-2 font-sans text-sm font-semibold disabled:opacity-50 sm:min-h-0"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-contrast)",
                }}
              >
                {savingBook ? "Moving..." : "Move"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}