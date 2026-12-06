"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { supabase, type Book } from "@/lib/supabase";
import { DriveAuthError, uploadPdfToDrive } from "@/lib/storage";
import { extractPdfMetadata } from "@/lib/pdfHelper";

export interface FolderOption {
  id: string;
  label: string;
}

interface UploadModalProps {
  userId: string;
  currentFolderId: string | null;
  folderOptions: FolderOption[];
  onClose: () => void;
  onUploaded: (newBooks: Book[]) => void;
  onReconnectDrive: () => void;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) return msg;
  }
  return fallback;
}

export function UploadModal({
  userId,
  currentFolderId,
  folderOptions,
  onClose,
  onUploaded,
  onReconnectDrive,
}: UploadModalProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [customTitle, setCustomTitle] = useState("");
  const [targetFolderId, setTargetFolderId] = useState<string>(
    currentFolderId ?? ""
  );
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const addFiles = (incoming: FileList | File[]) => {
    const pdfs = Array.from(incoming).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    if (pdfs.length === 0) {
      setError("Please choose PDF (.pdf) files only.");
      return;
    }
    setError(null);
    setFiles((prev) => {
      const merged = [...prev, ...pdfs];
      if (merged.length === 1 && !customTitle) {
        setCustomTitle(merged[0].name.replace(/\.pdf$/i, ""));
      }
      return merged;
    });
  };

  const removeFile = (index: number) => {
    setFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 1) {
        setCustomTitle(next[0].name.replace(/\.pdf$/i, ""));
      } else if (next.length === 0) {
        setCustomTitle("");
      }
      return next;
    });
  };

  const handleUpload = async () => {
    if (files.length === 0 || uploading) return;

    setUploading(true);
    setError(null);
    setNeedsReconnect(false);

    const createdBooks: Book[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const prefix = files.length > 1 ? `[${i + 1}/${files.length}] ` : "";
        const title =
          files.length === 1 && customTitle.trim()
            ? customTitle.trim()
            : file.name.replace(/\.pdf$/i, "");

        setProgressText(`${prefix}Rendering cover & counting pages...`);
        const { totalPages, coverDataUrl } = await extractPdfMetadata(file);

        const renamedFile = new File([file], `${title}.pdf`, {
          type: "application/pdf",
        });

        setProgressText(`${prefix}Uploading "${title}" to Google Drive... 0%`);
        const uploaded = await uploadPdfToDrive(renamedFile, (pct) => {
          setProgressText(
            `${prefix}Uploading "${title}" to Google Drive... ${pct}%`
          );
        });

        setProgressText(`${prefix}Saving to your library...`);
        const { data, error: insertError } = await supabase
          .from("books")
          .insert({
            user_id: userId,
            folder_id: targetFolderId || null,
            title,
            drive_file_id: uploaded.driveFileId,
            file_size: uploaded.fileSize,
            total_pages: totalPages,
            last_page: 1,
            cover_data_url: coverDataUrl,
          })
          .select("*")
          .single();

        if (insertError) throw insertError;

        createdBooks.push(data as Book);
      }

      onUploaded(createdBooks);
      onClose();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setNeedsReconnect(true);
        setError(err.message);
      } else {
        setError(getErrorMessage(err, "Upload failed."));
      }
      if (createdBooks.length > 0) {
        onUploaded(createdBooks);
      }
    } finally {
      setUploading(false);
      setProgressText("");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={() => {
        if (!uploading) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-5 shadow-2xl sm:p-6"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2
              className="text-lg font-bold"
              style={{ color: "var(--text-primary)" }}
            >
              Upload PDF Books
            </h2>
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              Stored privately in your Google Drive&apos;s Boi Pori folder
            </p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-40"
            style={{ color: "var(--text-secondary)" }}
            aria-label="Close upload modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!uploading && e.dataTransfer.files) {
              addFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => {
            if (!uploading) fileInputRef.current?.click();
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors"
          style={{
            borderColor: isDragging ? "var(--accent)" : "var(--border-subtle)",
            backgroundColor: isDragging
              ? "var(--accent-soft)"
              : "var(--bg-elevated)",
          }}
        >
          <UploadCloud
            className="mb-2 h-8 w-8"
            style={{ color: "var(--accent)" }}
          />
          <p
            className="text-sm font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            Tap to browse or drop PDFs here
          </p>
          <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
            Supports single or multiple PDF files
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {/* Selected Files */}
        {files.length > 0 && (
          <div className="mt-4 max-h-36 space-y-2 overflow-y-auto pr-1">
            {files.map((file, idx) => (
              <div
                key={`${file.name}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--accent)" }}
                  />
                  <div className="min-w-0">
                    <p
                      className="truncate text-xs font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {file.name}
                    </p>
                    <p
                      className="text-xs"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {(file.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                </div>
                {!uploading && (
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    className="rounded-lg p-1 text-red-500 hover:bg-red-500/10"
                    aria-label={`Remove ${file.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Custom Title (single file only) */}
        {files.length === 1 && (
          <div className="mt-4">
            <label
              className="mb-1 block text-xs font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Book Title
            </label>
            <input
              type="text"
              value={customTitle}
              disabled={uploading}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Enter book title"
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2"
              style={{
                backgroundColor: "var(--bg-app)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </div>
        )}

        {/* Destination Folder */}
        <div className="mt-4">
          <label
            className="mb-1 block text-xs font-medium"
            style={{ color: "var(--text-secondary)" }}
          >
            Save to Folder
          </label>
          <select
            value={targetFolderId}
            disabled={uploading}
            onChange={(e) => setTargetFolderId(e.target.value)}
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
        </div>

        {/* Status / Error */}
        {uploading && progressText && (
          <div
            className="mt-4 flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span>{progressText}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-500">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="flex-1">
                <p>{error}</p>
                {needsReconnect && (
                  <button
                    type="button"
                    onClick={onReconnectDrive}
                    className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
                  >
                    Reconnect Google Drive
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="rounded-xl border px-4 py-2 text-sm font-medium transition-opacity disabled:opacity-40"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={files.length === 0 || uploading}
            onClick={handleUpload}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] transition-opacity disabled:opacity-45"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Uploading...
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" />
                Upload {files.length > 1 ? `${files.length} PDFs` : "PDF"}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}