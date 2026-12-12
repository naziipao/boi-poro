import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { cachePdf, getCachedPdf, removeCachedPdf } from "./offlineCache";
import { getStoredIsAdmin } from "./roles";

const TOKEN_STORAGE_KEY = "boi_pori_drive_token";
const APP_FOLDER_NAME = "Boi Pori Books";

interface CachedToken {
  token: string;
  expiresAt: number;
}

export class DriveAuthError extends Error {
  constructor(message = "Google Drive session expired. Please reconnect.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

function readCachedToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedToken;
    // 60-second safety buffer before expiry
    if (Date.now() < parsed.expiresAt - 60_000) {
      return parsed.token;
    }
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function writeCachedToken(token: string, expiresInSeconds = 3300) {
  if (typeof window === "undefined") return;
  const payload: CachedToken = {
    token,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };
  sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(payload));
}

export function clearCachedDriveToken() {
  if (typeof window !== "undefined") {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

/**
 * Call whenever Supabase auth session updates so Google's access & refresh
 * tokens from the OAuth redirect are immediately saved.
 */
export async function syncDriveTokensFromSession(session: Session | null) {
  if (!session) {
    clearCachedDriveToken();
    return;
  }

  if (session.provider_token) {
    writeCachedToken(session.provider_token, 3300);
  }

  if (session.provider_refresh_token) {
    await supabase.from("user_drive_tokens").upsert(
      {
        user_id: session.user.id,
        refresh_token: session.provider_refresh_token,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
  }
}

/**
 * Returns a valid Google Drive OAuth access token, silently refreshing via
 * /api/drive/token whenever the 1-hour access token expires.
 */
export async function getValidDriveToken(): Promise<string> {
  const cached = readCachedToken();
  if (cached) return cached;

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    throw new DriveAuthError("Not signed in.");
  }

  if (session.provider_token) {
    writeCachedToken(session.provider_token, 3300);
    return session.provider_token;
  }

  const res = await fetch("/api/drive/token", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  if (!res.ok) {
    throw new DriveAuthError(
      "Google Drive access expired. Please sign in with Google again."
    );
  }

  const data = (await res.json()) as {
    accessToken: string;
    expiresIn: number;
  };
  writeCachedToken(data.accessToken, data.expiresIn);
  return data.accessToken;
}

/**
 * Finds or creates the dedicated "Boi Pori Books" folder in the user's Drive.
 */
export async function getOrCreateAppFolder(
  accessToken: string
): Promise<string> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // 1. Check cached folder ID in Supabase first
  if (user) {
    const { data: row } = await supabase
      .from("user_drive_tokens")
      .select("drive_folder_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (row?.drive_folder_id) {
      const checkRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${row.drive_folder_id}?fields=id,trashed`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as { id: string; trashed?: boolean };
        if (!meta.trashed) return meta.id;
      }
    }
  }

  // 2. Search Google Drive for an existing "Boi Pori Books" folder
  const query = encodeURIComponent(
    `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (searchRes.status === 401) {
    clearCachedDriveToken();
    throw new DriveAuthError();
  }

  const searchData = (await searchRes.json()) as {
    files?: Array<{ id: string; name: string }>;
  };

  let folderId = searchData.files?.[0]?.id;

  // 3. Create the folder if it doesn't exist yet
  if (!folderId) {
    const createRes = await fetch("https://www.googleapis.com/drive/v3/files", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
      }),
    });

    if (!createRes.ok) {
      throw new Error("Could not create 'Boi Pori Books' folder in Google Drive.");
    }

    const created = (await createRes.json()) as { id: string };
    folderId = created.id;
  }

  // Save folder ID for faster future uploads
  if (user && folderId) {
    await supabase
      .from("user_drive_tokens")
      .update({ drive_folder_id: folderId, updated_at: new Date().toISOString() })
      .eq("user_id", user.id);
  }

  return folderId;
}

/**
 * Uploads any size PDF directly from the browser to Google Drive using a
 * resumable upload session with real-time progress reporting.
 */
export async function uploadPdfToDrive(
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ driveFileId: string; fileSize: number }> {
  const accessToken = await getValidDriveToken();
  const folderId = await getOrCreateAppFolder(accessToken);

  const mimeType = file.type || "application/pdf";

  // Step 1: Initiate resumable upload session
  const initRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(file.size),
      },
      body: JSON.stringify({
        name: file.name,
        mimeType,
        parents: [folderId],
      }),
    }
  );

  if (initRes.status === 401) {
    clearCachedDriveToken();
    throw new DriveAuthError();
  }

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`Drive upload init failed: ${errText}`);
  }

  const uploadUrl = initRes.headers.get("Location");
  if (!uploadUrl) {
    throw new Error("Google Drive did not return a resumable upload URL.");
  }

  // Step 2: Stream the file bytes with XHR for accurate progress %
  const uploaded = await new Promise<{ id: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", mimeType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        try {
          resolve(JSON.parse(xhr.responseText) as { id: string });
        } catch {
          reject(new Error("Invalid response from Google Drive."));
        }
      } else {
        reject(new Error(`Drive upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while uploading to Drive."));
    xhr.send(file);
  });

  // Pre-cache locally so opening the book right after upload is instant
  const buffer = await file.arrayBuffer();
  await cachePdf(uploaded.id, buffer);

  return {
    driveFileId: uploaded.id,
    fileSize: file.size,
  };
}

/**
 * Admins fetch straight from their own Drive. Readers ask the server, which fetches the
 * file with the library owner's Drive connection (readers never need a Google login).
 */
async function fetchPdfResponse(driveFileId: string): Promise<Response> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new DriveAuthError("Not signed in.");

  if (getStoredIsAdmin(session.user.id) === true) {
    const accessToken = await getValidDriveToken();
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${driveFileId}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (res.status === 401) {
      clearCachedDriveToken();
      throw new DriveAuthError();
    }
    if (!res.ok) {
      throw new Error(`Could not download PDF from Google Drive (${res.status}).`);
    }
    return res;
  }

  const res = await fetch(`/api/drive/file?id=${encodeURIComponent(driveFileId)}`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (res.status === 503) {
    throw new Error("The library is temporarily unavailable. Please try again a little later.");
  }
  if (res.status === 404) {
    throw new Error("This book is no longer available.");
  }
  if (!res.ok) {
    throw new Error(`Could not download this book (${res.status}).`);
  }
  return res;
}

/**
 * Downloads a PDF from IndexedDB cache if available, otherwise fetches from
 * Google Drive and caches it locally.
 */
export async function downloadPdfFromDrive(
  driveFileId: string,
  onProgress?: (percent: number) => void,
  options?: { mustSaveOffline?: boolean }
): Promise<ArrayBuffer> {
  const cached = await getCachedPdf(driveFileId);
  if (cached) {
    onProgress?.(100);
    return cached;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error(
      "This book isn't saved on this device. Connect to the internet to open it, or choose “Save for offline” on its card next time."
    );
  }

  const res = await fetchPdfResponse(driveFileId);

  const contentLength = Number(
    res.headers.get("content-length") ?? res.headers.get("x-file-size") ?? 0
  );

  let buffer: ArrayBuffer;
  if (res.body && contentLength > 0 && onProgress) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress(Math.min(99, Math.round((received / contentLength) * 100)));
    }

    const combined = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    buffer = combined.buffer;
    onProgress(100);
  } else {
    buffer = await res.arrayBuffer();
    onProgress?.(100);
  }

  // Save the offline copy in the background so opening the book never waits for IndexedDB.
  // The caller gets its own copy, so the worker transfer can never detach the cached buffer.
  if (options?.mustSaveOffline) {
    // "Save for offline" waits for the write and reports it if the device has no room
    const saved = await cachePdf(driveFileId, buffer);
    if (!saved) {
      throw new Error(
        "Couldn't store this book on your device. The browser may be out of storage space."
      );
    }
  } else {
    void cachePdf(driveFileId, buffer);
  }
  return buffer.slice(0);
}

/**
 * Deletes a PDF from Google Drive and clears it from the local IndexedDB cache.
 */
export async function deletePdfFromDrive(driveFileId: string): Promise<void> {
  await removeCachedPdf(driveFileId);
  const accessToken = await getValidDriveToken();

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${driveFileId}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  // Ignore 404 in case the file was already deleted directly inside Google Drive
  if (!res.ok && res.status !== 404) {
    throw new Error(`Could not delete file from Google Drive (${res.status}).`);
  }
}