"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, HardDrive, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        router.replace("/");
      }
    });
  }, [router]);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);

    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        scopes: "https://www.googleapis.com/auth/drive.file",
        queryParams: {
          access_type: "offline",
          prompt: "consent",
        },
        redirectTo: `${window.location.origin}/`,
      },
    });

    if (authError) {
      setError(authError.message);
      setLoading(false);
    }
  };

  return (
    <main
      className="flex min-h-screen items-center justify-center p-6"
      style={{
        backgroundColor: "var(--bg-app)",
        color: "var(--text-primary)",
        backgroundImage:
          "radial-gradient(60rem 30rem at 50% -10%, var(--accent-soft), transparent 70%)",
      }}
    >
      <div
        className="w-full max-w-sm space-y-6 rounded-3xl border p-8"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          boxShadow: "var(--shadow-card-hover)",
        }}
      >
        <div className="space-y-3 text-center">
          <div
            className="inline-flex h-14 w-14 items-center justify-center rounded-2xl shadow-md"
            style={{
              backgroundColor: "var(--accent)",
              color: "var(--accent-contrast)",
            }}
          >
            <BookOpen className="h-7 w-7" />
          </div>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">
            Boi Pori
          </h1>
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            Your personal PDF library, synced with your Google Drive.
          </p>
        </div>

        <div
          className="flex items-start gap-3 rounded-xl border p-3.5 text-xs leading-relaxed"
          style={{
            backgroundColor: "var(--bg-app)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <HardDrive
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: "var(--accent)" }}
          />
          <p>
            PDFs are stored privately in a{" "}
            <strong style={{ color: "var(--text-primary)" }}>
              Boi Pori Books
            </strong>{" "}
            folder on your Google Drive. Boi Pori only accesses files it
            creates.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
            {error}
          </div>
        )}

        <button
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
          style={{
            backgroundColor: "var(--accent)",
            color: "var(--accent-contrast)",
          }}
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Connecting to Google...
            </>
          ) : (
            <>
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.15 12.17 3.15 7.21 3.15 3.2 7.16 3.2 12.12s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.22Z"
                />
              </svg>
              Sign in with Google
            </>
          )}
        </button>
      </div>
    </main>
  );
}
