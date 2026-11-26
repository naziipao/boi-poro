import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!supabaseUrl || !supabaseAnonKey || !clientId || !clientSecret) {
    return NextResponse.json(
      { error: "SERVER_ENV_MISSING" },
      { status: 500 }
    );
  }

  // Scoped client using the user's JWT so RLS enforces user_id = auth.uid()
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: authHeader },
    },
  });

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { data: tokenRow, error: dbError } = await supabase
    .from("user_drive_tokens")
    .select("refresh_token")
    .eq("user_id", user.id)
    .maybeSingle();

  if (dbError || !tokenRow?.refresh_token) {
    return NextResponse.json({ error: "REAUTH_REQUIRED" }, { status: 401 });
  }

  const googleRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokenRow.refresh_token,
      grant_type: "refresh_token",
    }),
  });

  const googleData = (await googleRes.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };

  if (!googleRes.ok || !googleData.access_token) {
    return NextResponse.json(
      { error: "REAUTH_REQUIRED", detail: googleData.error ?? "token_failed" },
      { status: 401 }
    );
  }

  return NextResponse.json({
    accessToken: googleData.access_token,
    expiresIn: googleData.expires_in ?? 3600,
  });
}