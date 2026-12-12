import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";

/**
 * Server-only helpers. They use the service-role key, which must never reach the browser.
 */

export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/** A client that acts as the signed-in person who made this request (RLS applies). */
export function userClient(authHeader: string): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
}

let cachedToken: { token: string; expiresAt: number } | null = null;

/**
 * A Google Drive access token for the library owner's Drive, made from the refresh token
 * the admin saved when they connected Drive. Readers never see this token.
 */
export async function getLibraryDriveToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }

  const admin = serviceClient();
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!admin || !clientId || !clientSecret) throw new Error("SERVER_ENV_MISSING");

  const { data: admins } = await admin.from("admins").select("user_id");
  const ids = (admins ?? []).map((a) => a.user_id as string);
  if (ids.length === 0) throw new Error("NO_ADMIN");

  const { data: rows } = await admin
    .from("user_drive_tokens")
    .select("refresh_token")
    .in("user_id", ids);
  const refresh = (rows ?? []).map((r) => r.refresh_token as string | null).find(Boolean);
  if (!refresh) throw new Error("DRIVE_NOT_CONNECTED");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!res.ok || !data.access_token) throw new Error("DRIVE_TOKEN_REFUSED");

  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return cachedToken.token;
}

export function forgetLibraryDriveToken() {
  cachedToken = null;
}

// ---- signed "state" for the admin's Google connect flow (no cookies needed) ----

function sign(payload: string): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function makeState(userId: string): string {
  const payload = `${userId}.${Date.now() + 10 * 60_000}`;
  return `${payload}.${sign(payload)}`;
}

/** Returns the admin's user id when the state is genuine and fresh. */
export function readState(state: string | null): string | null {
  if (!state) return null;
  const parts = state.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  const expected = sign(`${userId}.${exp}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!Number(exp) || Date.now() > Number(exp)) return null;
  return userId;
}
