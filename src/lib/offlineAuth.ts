import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

/** The signed-in session saved by the auth library in this browser, if any. */
function readStoredSession(): Session | null {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? "null");
      if (parsed?.user?.id) return parsed as Session;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Same as supabase.auth.getSession(), but offline it uses the saved sign-in right away.
 * (Asking the auth library offline can hang for ~30 s while it retries a token refresh.)
 */
export async function getSessionOrStored(): Promise<Session | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return readStoredSession();
  }
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session;
}
