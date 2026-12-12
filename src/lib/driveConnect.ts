import { supabase } from "./supabase";

/**
 * Admin only: sends the browser to Google to link the library's Drive.
 * Google then returns to /api/admin/drive/callback, which saves the connection.
 */
export async function startDriveConnect(): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    window.location.href = "/admin/login";
    return;
  }
  const res = await fetch("/api/admin/drive/connect", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(
      data.error === "SERVER_ENV_MISSING"
        ? "The server is missing its Google or Supabase keys (check the Vercel environment variables)."
        : data.error === "FORBIDDEN"
          ? "Only the admin can connect Google Drive."
          : "Could not start the Google Drive connection."
    );
  }
  window.location.href = data.url;
}
