"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { supabase } from "@/lib/supabase";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Opening the emailed link signs the person in just long enough to choose a new password
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setReady(Boolean(data.session)));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) return setError("Your password needs at least 6 characters.");
    setLoading(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (err) return setError(err.message);
    router.replace("/");
  };

  return (
    <main
      className="app-backdrop flex min-h-screen items-center justify-center p-6"
      style={{ backgroundColor: "var(--bg-app)", color: "var(--text-primary)" }}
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
          <Logo size={56} className="mx-auto drop-shadow-md" />
          <h1 className="font-serif text-2xl font-semibold tracking-tight">Choose a new password</h1>
        </div>
        {ready ? (
          <form onSubmit={submit} className="space-y-3">
            <label className="relative block">
              <span className="sr-only">New password</span>
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--text-secondary)" }} />
              <input
                type="password"
                autoComplete="new-password"
                placeholder="New password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border py-3 pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]"
                style={{ backgroundColor: "var(--bg-app)", borderColor: "var(--border-subtle)", color: "var(--text-primary)" }}
              />
            </label>
            {error && (
              <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition hover:brightness-110 disabled:opacity-60"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Save password
            </button>
          </form>
        ) : (
          <p className="text-center text-sm" style={{ color: "var(--text-secondary)" }}>
            Open the reset link from your email on this device to continue.
          </p>
        )}
      </div>
    </main>
  );
}
