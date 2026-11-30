"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowUpDown,
  BookOpen,
  ChevronRight,
  FolderPlus,
  Home,
  Loader2,
  LogOut,
  Search,
  Upload,
  X,
} from "lucide-react";
import { supabase, type Book, type Folder } from "@/lib/supabase";
import {
  clearCachedDriveToken,
  deletePdfFromDrive,
  DriveAuthError,
  syncDriveTokensFromSession,
} from "@/lib/storage";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { FolderCard } from "@/components/library/FolderCard";
import { BookCard } from "@/components/library/BookCard";
import { LibraryTickerBar } from "@/components/library/LibraryTickerBar";
import {
  UploadModal,
  type FolderOption,
} from "@/components/library/UploadModal";

type SortMode = "recent_opened" | "recent_added" | "title_asc";

const FOLDER_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#f43f5e",
  "#8b5cf6",
  "#64748b",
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

export default function LibraryPage() {
  const router = useRouter();

  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("recent_opened");
  const [bannerError, setBannerError] = useState<string | null>(null);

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

  const loadLibrary = useCallback(async () => {
    const [foldersRes, booksRes] = await Promise.all([
      supabase.from("folders").select("*").order("name", { ascending: true }),
      supabase.from("books").select("*").order("created_at", { ascending: false }),
    ]);

    if (foldersRes.error) throw foldersRes.error;
    if (booksRes.error) throw booksRes.error;

    setFolders((foldersRes.data ?? []) as Folder[]);
    setBooks((booksRes.data ?? []) as Book[]);
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        router.replace("/login");
        return;
      }

      if (!active) return;
      setUserId(session.user.id);
      setUserEmail(session.user.email ?? "");

      try {
        await syncDriveTokensFromSession(session);
        await loadLibrary();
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

  const isSearching = searchQuery.trim().length > 0;

  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = isSearching
      ? folders.filter((f) => f.name.toLowerCase().includes(q))
      : folders.filter((f) => (f.parent_id ?? null) === currentFolderId);

    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, currentFolderId, isSearching, searchQuery]);

  const visibleBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = isSearching
      ? books.filter((b) => b.title.toLowerCase().includes(q))
      : books.filter((b) => (b.folder_id ?? null) === currentFolderId);

    return [...list].sort((a, b) => {
      if (sortMode === "title_asc") return a.title.localeCompare(b.title);
      if (sortMode === "recent_added") {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      const aTime = new Date(a.last_opened_at ?? a.created_at).getTime();
      const bTime = new Date(b.last_opened_at ?? b.created_at).getTime();
      return bTime - aTime;
    });
  }, [books, currentFolderId, isSearching, searchQuery, sortMode]);

  const tickerBooks = useMemo(() => {
    let scopedBooks: Book[];

    if (currentFolderId === null) {
      // Main page: cycle through all books available in the library
      scopedBooks = books;
    } else {
      // Folder view: include books in this folder and any nested subfolders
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

    return [...scopedBooks].sort((a, b) => {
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
  }, [books, folders, currentFolderId, sortMode]);

  const continueReadingBooks = useMemo(() => {
    return books
      .filter((b) => Boolean(b.last_opened_at))
      .sort(
        (a, b) =>
          new Date(b.last_opened_at).getTime() -
          new Date(a.last_opened_at).getTime()
      )
      .slice(0, 4);
  }, [books]);

  const handleReconnectDrive = async () => {
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
        scopes: "https://www.googleapis.com/auth/drive.file",
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
  };

  const handleSignOut = async () => {
    clearCachedDriveToken();
    await supabase.auth.signOut();
    router.replace("/login");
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
      await loadLibrary();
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
        console.warn("Drive delete warning (proceeding with DB delete):", driveErr);
      }

      const { error } = await supabase.from("books").delete().eq("id", book.id);
      if (error) throw error;

      setBooks((prev) => prev.filter((b) => b.id !== book.id));
    } catch (err) {
      setBannerError(getErrorMessage(err, "Could not delete book."));
    }
  };

  if (loading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        style={{ backgroundColor: "var(--bg-app)" }}
      >
        <div className="flex items-center gap-3">
          <Loader2
            className="h-5 w-5 animate-spin"
            style={{ color: "var(--accent)" }}
          />
          <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
            Loading your library...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen pb-16 transition-colors"
      style={{ backgroundColor: "var(--bg-app)", color: "var(--text-primary)" }}
    >
      {/* Top Navbar */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 88%, transparent)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => {
              setCurrentFolderId(null);
              setSearchQuery("");
            }}
            className="boi-pori-logo flex items-center gap-2.5 text-left"
          >
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-xs"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-base font-bold leading-tight">
                Boi Pori
              </span>
              <span
                className="hidden text-[11px] sm:block"
                style={{ color: "var(--text-secondary)" }}
              >
                {books.length} {books.length === 1 ? "book" : "books"}
              </span>
            </div>
          </button>

          {/* Search */}
          <div className="order-3 w-full sm:order-2 sm:max-w-md sm:flex-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--text-secondary)" }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search all books & folders..."
                className="w-full rounded-xl border py-2 pl-9 pr-9 text-sm outline-none transition-colors focus:ring-2"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Right Controls */}
          <div className="order-2 flex items-center gap-2 sm:order-3">
            <ThemeSwitcher />
            <button
              type="button"
              onClick={handleSignOut}
              title={`Sign out (${userEmail})`}
              className="flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-opacity hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden md:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Available Items Ticker Bar (Main page & inside folders only) */}
      <LibraryTickerBar
        books={tickerBooks}
        folderName={currentFolder?.name ?? null}
      />

      <main className="mx-auto max-w-7xl px-4 pt-5 sm:px-6">
        {/* Error Banner */}
        {bannerError && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">
            <span>{bannerError}</span>
            <div className="flex items-center gap-2">
              {bannerError.toLowerCase().includes("drive") && (
                <button
                  type="button"
                  onClick={handleReconnectDrive}
                  className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white"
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

        {/* Continue Reading Strip */}
        {!isSearching &&
          currentFolderId === null &&
          continueReadingBooks.length > 0 && (
            <section className="mb-8">
              <h2
                className="mb-3 text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-secondary)" }}
              >
                Continue Reading
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                      className="flex items-center gap-3 rounded-xl border p-2.5 transition-all hover:shadow-md"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <div
                        className="h-14 w-11 shrink-0 overflow-hidden rounded-lg"
                        style={{ backgroundColor: "var(--bg-elevated)" }}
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
                        <p className="truncate text-sm font-semibold">
                          {book.title}
                        </p>
                        <p
                          className="mt-0.5 text-xs"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          Page {book.last_page} of {book.total_pages} · {pct}%
                        </p>
                        <div
                          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: "var(--bg-elevated)" }}
                        >
                          <div
                            className="h-full rounded-full"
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

        {/* Toolbar: Breadcrumbs + Actions */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          {isSearching ? (
            <div className="flex items-center gap-2 text-sm">
              <span style={{ color: "var(--text-secondary)" }}>
                Search results for
              </span>
              <span className="font-semibold">&ldquo;{searchQuery}&rdquo;</span>
            </div>
          ) : (
            <nav
              aria-label="Folder breadcrumbs"
              className="flex flex-wrap items-center gap-1 text-sm"
            >
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium transition-colors"
                style={{
                  color:
                    currentFolderId === null
                      ? "var(--text-primary)"
                      : "var(--text-secondary)",
                  backgroundColor:
                    currentFolderId === null
                      ? "var(--bg-elevated)"
                      : "transparent",
                }}
              >
                <Home className="h-4 w-4" />
                Library
              </button>

              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <div key={crumb.id} className="flex items-center gap-1">
                    <ChevronRight
                      className="h-4 w-4"
                      style={{ color: "var(--text-secondary)" }}
                    />
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(crumb.id)}
                      className="max-w-[160px] truncate rounded-lg px-2 py-1 font-medium transition-colors"
                      style={{
                        color: isLast
                          ? "var(--text-primary)"
                          : "var(--text-secondary)",
                        backgroundColor: isLast
                          ? "var(--bg-elevated)"
                          : "transparent",
                      }}
                    >
                      {crumb.name}
                    </button>
                  </div>
                );
              })}
            </nav>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="Sort books"
                className="bg-transparent text-xs font-medium outline-none"
                style={{ color: "var(--text-primary)" }}
              >
                <option value="recent_opened">Recently Opened</option>
                <option value="recent_added">Recently Added</option>
                <option value="title_asc">Title A–Z</option>
              </select>
            </div>

            <button
              type="button"
              onClick={openCreateFolder}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-85"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <FolderPlus className="h-4 w-4" />
              New Folder
            </button>

            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Upload className="h-4 w-4" />
              Upload PDF
            </button>
          </div>
        </div>

        {/* Folders Section */}
        {visibleFolders.length > 0 && (
          <section className="mb-8">
            <h2
              className="mb-3 text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-secondary)" }}
            >
              Folders
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleFolders.map((folder) => (
                <FolderCard
                  key={folder.id}
                  folder={folder}
                  subfolderCount={folderCounts.subCount.get(folder.id) ?? 0}
                  bookCount={folderCounts.bookCount.get(folder.id) ?? 0}
                  onOpen={(f) => {
                    setCurrentFolderId(f.id);
                    setSearchQuery("");
                  }}
                  onEdit={openEditFolder}
                  onDelete={handleDeleteFolder}
                />
              ))}
            </div>
          </section>
        )}

        {/* Books Section */}
        {visibleBooks.length > 0 && (
          <section>
            <h2
              className="mb-3 text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-secondary)" }}
            >
              {currentFolderId && !isSearching ? "Books in this Folder" : "Books"}
            </h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {visibleBooks.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  folderLabel={
                    isSearching && book.folder_id
                      ? folderMap.get(book.folder_id)?.name ?? null
                      : null
                  }
                  onRename={(b) => {
                    setRenamingBook(b);
                    setBookTitleInput(b.title);
                  }}
                  onMove={(b) => {
                    setMovingBook(b);
                    setMoveTargetFolderId(b.folder_id ?? "");
                  }}
                  onDelete={handleDeleteBook}
                />
              ))}
            </div>
          </section>
        )}

        {/* Empty State */}
        {visibleFolders.length === 0 && visibleBooks.length === 0 && (
          <div
            className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-16 text-center"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div
              className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent)",
              }}
            >
              <BookOpen className="h-7 w-7" />
            </div>
            <h3 className="text-base font-semibold">
              {isSearching
                ? "No matching books or folders"
                : currentFolderId
                  ? "This folder is empty"
                  : "Your bookshelf is ready"}
            </h3>
            <p
              className="mt-1.5 max-w-sm text-sm"
              style={{ color: "var(--text-secondary)" }}
            >
              {isSearching
                ? "Try a different keyword or clear the search bar."
                : "Upload a PDF to start reading, or create a folder to organize your books."}
            </p>
            {!isSearching && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Upload className="h-4 w-4" />
                  Upload Your First PDF
                </button>
                <button
                  type="button"
                  onClick={openCreateFolder}
                  className="inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium"
                  style={{
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <FolderPlus className="h-4 w-4" />
                  New Folder
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Upload PDF Modal */}
      {uploadOpen && userId && (
        <UploadModal
          userId={userId}
          currentFolderId={currentFolderId}
          folderOptions={folderOptions}
          onClose={() => setUploadOpen(false)}
          onUploaded={(newBooks) => {
            setBooks((prev) => [...newBooks, ...prev]);
          }}
          onReconnectDrive={handleReconnectDrive}
        />
      )}

      {/* Create / Edit Folder Modal */}
      {folderModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => !savingFolder && setFolderModalMode(null)}
        >
          <form
            onSubmit={handleSaveFolder}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-4 text-base font-bold">
              {folderModalMode === "create" ? "New Folder" : "Edit Folder"}
            </h2>
            <label
              className="mb-1 block text-xs font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Folder Name
            </label>
            <input
              type="text"
              autoFocus
              required
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder="e.g. Computer Science"
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />

            <label
              className="mb-2 mt-4 block text-xs font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Color
            </label>
            <div className="flex items-center gap-2.5">
              {FOLDER_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setFolderColorInput(hex)}
                  aria-label={`Select color ${hex}`}
                  className="h-7 w-7 rounded-full transition-transform hover:scale-110"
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
                className="rounded-xl border px-3.5 py-2 text-xs font-medium"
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
                className="rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => !savingBook && setRenamingBook(null)}
        >
          <form
            onSubmit={handleRenameBook}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-4 text-base font-bold">Rename Book</h2>
            <input
              type="text"
              autoFocus
              required
              value={bookTitleInput}
              onChange={(e) => setBookTitleInput(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2"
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
                className="rounded-xl border px-3.5 py-2 text-xs font-medium"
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
                className="rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => !savingBook && setMovingBook(null)}
        >
          <form
            onSubmit={handleMoveBook}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="mb-1 text-base font-bold">Move Book</h2>
            <p
              className="mb-4 truncate text-xs"
              style={{ color: "var(--text-secondary)" }}
            >
              {movingBook.title}
            </p>
            <select
              value={moveTargetFolderId}
              onChange={(e) => setMoveTargetFolderId(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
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
                className="rounded-xl border px-3.5 py-2 text-xs font-medium"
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
                className="rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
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