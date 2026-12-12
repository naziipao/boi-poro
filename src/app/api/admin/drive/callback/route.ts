import { NextRequest, NextResponse } from "next/server";
import { forgetLibraryDriveToken, readState, serviceClient } from "@/lib/serverDrive";

export const dynamic = "force-dynamic";

/** Google sends the admin back here. The refresh token is saved for the admin's account. */
export async function GET(request: NextRequest) {
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin).replace(/\/$/, "");
  const done = (status: string) => NextResponse.redirect(`${origin}/?drive=${status}`);

  const code = request.nextUrl.searchParams.get("code");
  const adminId = readState(request.nextUrl.searchParams.get("state"));
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const admin = serviceClient();

  if (!code || !adminId || !clientId || !clientSecret || !admin) return done("error");

  // The state proves who started this, but re-check that they are still an admin
  const { data: row } = await admin.from("admins").select("user_id").eq("user_id", adminId).maybeSingle();
  if (!row) return done("error");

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
  const data = (await res.json()) as { refresh_token?: string };
  if (!res.ok || !data.refresh_token) return done("error");

  const { error } = await admin.from("user_drive_tokens").upsert(
    {
      user_id: adminId,
      refresh_token: data.refresh_token,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (error) return done("error");

  forgetLibraryDriveToken();
  return done("connected");
}
