import { supabase } from "./supabase";

const ROLE_KEY = "boi_pori_role";

interface StoredRole {
  uid: string;
  admin: boolean;
}

function readStored(): StoredRole | null {
  try {
    const raw = window.localStorage.getItem(ROLE_KEY);
    return raw ? (JSON.parse(raw) as StoredRole) : null;
  } catch {
    return null;
  }
}

/** The role last seen for this person on this device (works offline). null = unknown. */
export function getStoredIsAdmin(userId: string): boolean | null {
  if (typeof window === "undefined") return null;
  const stored = readStored();
  return stored && stored.uid === userId ? stored.admin : null;
}

export function clearStoredRole() {
  try {
    window.localStorage.removeItem(ROLE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Asks the database whether this account is an admin. When the network is down the answer
 * last saved on this device is used, so the admin keeps their tools offline.
 */
export async function fetchIsAdmin(userId: string): Promise<boolean> {
  const stored = getStoredIsAdmin(userId);
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return stored ?? false;
  }
  try {
    const { data, error } = await supabase
      .from("admins")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return stored ?? false;
    const admin = Boolean(data);
    window.localStorage.setItem(ROLE_KEY, JSON.stringify({ uid: userId, admin }));
    return admin;
  } catch {
    return stored ?? false;
  }
}
