import { NextRequest, NextResponse } from "next/server";
import { forgetLibraryDriveToken, readState, serviceClient } from "@/lib/serverDrive";

export const dynamic = "force-dynamic";

/** Google sends the admin back here. The refresh token is saved for the admin's account. */
export async function GET(request: NextRequest) {
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin).replace(/\/$/, "");
  // The reason is shown to the admin on the library page so a failed connection can be fixed
  const done = (status: string, reason?: string) =>
    NextResponse.redirect(
      `${origin}/?drive=${status}${reason ? `&reason=${encodeURIComponent(reason.slice(0, 120))}` : ""}`
    );

  const code = request.nextUrl.searchParams.get("code");
  const adminId = readState(request.nextUrl.searchParams.get("state"));
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const admin = serviceClient();

  const googleError = request.nextUrl.searchParams.get("error");
  if (googleError) return done("error", `Google said: ${googleError}`);
  if (!code) return done("error", "No code came back from Google");
  if (!adminId) return done("error", "The sign-in link expired. Press Connect Drive again");
  if (!clientId || !clientSecret) return done("error", "GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing on the server");
  if (!admin) return done("error", "SUPABASE_SERVICE_ROLE_KEY is missing on the server");

  // The state proves who started this, but re-check that they are still an admin
  const { data: row, error: adminErr } = await admin
    .from("admins")
    .select("user_id")
    .eq("user_id", adminId)
    .maybeSingle();
  if (adminErr) return done("error", `Database said: ${adminErr.message}`);
  if (!row) return done("error", "This account is not on the admins list");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${origin}/api/admin/drive/callback`,
      grant_type: "authorization_code",
    }),
  });
  const data = (await res.json()) as {
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok) return done("error", `Google said: ${data.error ?? res.status} ${data.error_description ?? ""}`.trim());
  if (!data.refresh_token) return done("error", "Google did not return a long-lived connection. Remove Boi Pori at myaccount.google.com/permissions and try again");

  const { error } = await admin.from("user_drive_tokens").upsert(
    {
      user_id: adminId,
      refresh_token: data.refresh_token,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (error) return done("error", `Database said: ${error.message}`);

  forgetLibraryDriveToken();
  return done("connected");
}
