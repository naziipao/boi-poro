import { NextRequest, NextResponse } from "next/server";
import {
  forgetLibraryDriveToken,
  getLibraryDriveToken,
  userClient,
} from "@/lib/serverDrive";

// Large PDFs are streamed straight through, so allow time for slow connections
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Lets any signed-in reader download a library PDF without ever touching the owner's
 * Google login. The server fetches the file with the owner's Drive connection and passes
 * the bytes along.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }

  const supabase = userClient(authHeader);
  if (!supabase) {
    return NextResponse.json({ error: "SERVER_ENV_MISSING" }, { status: 500 });
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  // Only files that are really in the library can be fetched
  const { data: book } = await supabase
    .from("books")
    .select("id")
    .eq("drive_file_id", id)
    .limit(1)
    .maybeSingle();
  if (!book) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const driveUrl = `https://www.googleapis.com/drive/v3/files/${id}?alt=media`;
  const fetchFile = async () => {
    const token = await getLibraryDriveToken();
    return fetch(driveUrl, {
      headers: { Authorization: `Bearer ${token}`, "Accept-Encoding": "identity" },
    });
  };

  let upstream: Response;
  try {
    upstream = await fetchFile();
    if (upstream.status === 401) {
      forgetLibraryDriveToken();
      upstream = await fetchFile();
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : "UNAVAILABLE";
    return NextResponse.json({ error: "LIBRARY_UNAVAILABLE", detail: code }, { status: 503 });
  }

  if (upstream.status === 404) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: "LIBRARY_UNAVAILABLE" }, { status: 503 });
  }

  const headers = new Headers({
    "Content-Type": upstream.headers.get("content-type") ?? "application/pdf",
    "Cache-Control": "private, no-store",
  });
  const length = upstream.headers.get("content-length");
  if (length && !upstream.headers.get("content-encoding")) {
    headers.set("Content-Length", length);
    // Some hosts turn the response into a stream and drop Content-Length; this keeps the % bar working
    headers.set("X-File-Size", length);
  }
  return new Response(upstream.body, { status: 200, headers });
}
