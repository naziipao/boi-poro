"use client";

import { useEffect, useState } from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { onQueueChange, startOfflineSync } from "@/lib/offlineQueue";
import { useOfflineState, warmAppShell } from "@/lib/offlineBooks";

/**
 * Registers the app-cache worker, sends offline edits once the connection returns,
 * and shows a small notice while offline or syncing.
 */
export function OfflineProvider() {
  const { online } = useOfflineState();
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then(() => navigator.serviceWorker.ready)
        .then(() => warmAppShell())
        .catch(() => {});
    }
    const stopSync = startOfflineSync();
    const stopCount = onQueueChange(setPending);
    return () => {
      stopSync();
      stopCount();
    };
  }, []);

  if (online && pending === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-3"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)" }}
    >
      <div
        className="flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-sans text-xs font-semibold shadow-lg"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        {online ? (
          <>
            <RefreshCw className="h-3.5 w-3.5 animate-spin" style={{ color: "var(--accent)" }} />
            Syncing {pending} {pending === 1 ? "change" : "changes"}…
          </>
        ) : (
          <>
            <CloudOff className="h-3.5 w-3.5" style={{ color: "var(--text-secondary)" }} />
            Offline — saved books still work
            {pending > 0 && (
              <span style={{ color: "var(--text-secondary)" }}>
                · {pending} {pending === 1 ? "change" : "changes"} waiting
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}
