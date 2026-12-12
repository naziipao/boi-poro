import { NextRequest, NextResponse } from "next/server";
import { makeState, userClient } from "@/lib/serverDrive";

export const dynamic = "force-dynamic";

function siteOrigin(request: NextRequest): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin).replace(/\/$/, "");
}

/** Admin only: returns the Google consent URL that links the library's Drive. */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const supabase = userClient(authHeader);
  if (!supabase || !clientId || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "SERVER_ENV_MISSING" }, { status: 500 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (isAdmin !== true) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${siteOrigin(request)}/api/admin/drive/callback`,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/drive.file",
    access_type: "offline",
    prompt: "consent",
    state: makeState(user.id),
  });
  return NextResponse.json({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
  });
}
