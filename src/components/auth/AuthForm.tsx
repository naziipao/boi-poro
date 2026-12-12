"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Lock, Mail } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { AdminBadge } from "@/components/ui/AdminBadge";
import { supabase } from "@/lib/supabase";
import { clearStoredRole, fetchIsAdmin } from "@/lib/roles";

type Mode = "signin" | "signup" | "forgot";

const inputStyle = {
  backgroundColor: "var(--bg-app)",
  borderColor: "var(--border-subtle)",
  color: "var(--text-primary)",
} as const;

function friendlyError(message: string, admin: boolean): string {
  // One message for "no such account" and "wrong password" on purpose, so nobody can test which emails are registered
  if (/invalid login credentials/i.test(message)) {
    return admin
      ? "Wrong email or password."
      : "Wrong email or password. If you haven't registered yet, choose “Create an account” below.";
  }
  if (/email not confirmed/i.test(message)) return "Please confirm your email first (check your inbox).";
  if (/already registered|already been registered/i.test(message))
    return "An account with this email already exists. Try signing in.";
  if (/rate limit/i.test(message)) return "Too many attempts. Please wait a few minutes and try again.";
  return message;
}

/**
 * Email + password sign in for readers (with sign up and password reset) and for the admin
 * (sign in only, and the account must be on the admins list).
 */
export function AuthForm({ admin = false }: { admin?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) router.replace("/");
    });
  }, [router]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) return setError("Enter your email.");
    if (mode !== "forgot" && password.length < 6) {
      return setError("Your password needs at least 6 characters.");
    }

    setLoading(true);
    try {
      if (mode === "forgot") {
        const { error: err } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (err) throw err;
        setNotice("If an account exists for this email, a reset link is on its way.");
      } else if (mode === "signup") {
        const { data, error: err } = await supabase.auth.signUp({ email: cleanEmail, password });
        if (err) throw err;
        if (data.session) {
          router.replace("/");
          return;
        }
        setNotice("Account created. Check your email and confirm it, then sign in.");
        setMode("signin");
      } else {
        const { data, error: err } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (err) throw err;
        if (admin) {
          const isAdmin = data.user ? await fetchIsAdmin(data.user.id) : false;
          if (!isAdmin) {
            await supabase.auth.signOut();
            clearStoredRole();
            setError("This account is not an admin account.");
            return;
          }
        }
        router.replace("/");
        return;
      }
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : "Something went wrong.", admin));
    } finally {
      setLoading(false);
    }
  };

  const title =
    mode === "signup" ? "Create your account" : mode === "forgot" ? "Reset your password" : "Welcome back";
  const subtitle = admin
    ? "Sign in to manage the library."
    : mode === "signup"
      ? "Read the library and keep your own highlights and notes."
      : mode === "forgot"
        ? "We'll email you a link to choose a new password."
        : "Sign in to read the library.";
  const cta = mode === "signup" ? "Create account" : mode === "forgot" ? "Send reset link" : "Sign in";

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
          <Logo size={64} className="mx-auto drop-shadow-md" />
          <div className="flex items-center justify-center gap-2.5">
            <h1 className="font-serif text-3xl font-semibold tracking-tight">Boi Pori</h1>
            {admin && <AdminBadge />}
          </div>
          <p className="text-sm font-medium">{admin ? "Admin sign in" : title}</p>
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            {subtitle}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <label className="relative block">
            <span className="sr-only">Email</span>
            <Mail
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: "var(--text-secondary)" }}
            />
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border py-3 pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]"
              style={inputStyle}
            />
          </label>

          {mode !== "forgot" && (
            <label className="relative block">
              <span className="sr-only">Password</span>
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--text-secondary)" }}
              />
              <input
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border py-3 pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]"
                style={inputStyle}
              />
            </label>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
              {error}
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="rounded-xl border p-3 text-xs"
              style={{
                borderColor: "color-mix(in srgb, var(--accent) 35%, transparent)",
                backgroundColor: "color-mix(in srgb, var(--accent) 10%, transparent)",
                color: "var(--text-primary)",
              }}
            >
              {notice}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {cta}
          </button>
        </form>

        <div className="space-y-2 text-center text-xs" style={{ color: "var(--text-secondary)" }}>
          {!admin && mode === "signin" && (
            <>
              <p>
                New here?{" "}
                <button type="button" onClick={() => switchMode("signup")} className="font-semibold underline" style={{ color: "var(--accent)" }}>
                  Create an account
                </button>
              </p>
              <p>
                <button type="button" onClick={() => switchMode("forgot")} className="underline">
                  Forgot password?
                </button>
              </p>
            </>
          )}
          {!admin && mode !== "signin" && (
            <p>
              <button type="button" onClick={() => switchMode("signin")} className="font-semibold underline" style={{ color: "var(--accent)" }}>
                Back to sign in
              </button>
            </p>
          )}
          {admin && mode === "signin" && (
            <p>
              <button type="button" onClick={() => switchMode("forgot")} className="underline">
                Forgot password?
              </button>
            </p>
          )}
          {admin && mode === "forgot" && (
            <p>
              <button type="button" onClick={() => switchMode("signin")} className="font-semibold underline" style={{ color: "var(--accent)" }}>
                Back to sign in
              </button>
            </p>
          )}
          <p className="pt-1">
            {admin ? (
              <Link href="/login" className="underline">
                Reader sign in
              </Link>
            ) : (
              <Link href="/admin/login" className="underline">
                Admin sign in
              </Link>
            )}
          </p>
        </div>
      </div>
    </main>
  );
}
