"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { refreshApp } from "@/lib/appRefresh";

type Phase = "idle" | "pull" | "ready" | "refreshing" | "offline";

const THRESHOLD = 84; // how far (px) to pull before letting go refreshes
const MAX_PULL = 130;
const RESISTANCE = 0.5; // the page follows the finger at half speed

const LABEL: Record<Phase, string> = {
  idle: "",
  pull: "Pull down to refresh",
  ready: "Release to refresh",
  refreshing: "Refreshing…",
  offline: "You're offline",
};

/**
 * Pull down from the top of the page to reload the app (like a phone's own
 * pull-to-refresh, which installed home-screen apps do not have).
 * Touch only. Not active in the reader, where dragging is for drawing and panning.
 */
export function PullToRefresh() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>("idle");
  const pillRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>("idle");

  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  useEffect(() => {
    if (pathname.startsWith("/read/")) return;

    let startY = 0;
    let startX = 0;
    let tracking = false;
    let pulling = false;
    let dist = 0;

    const atTop = () =>
      (window.scrollY || document.scrollingElement?.scrollTop || 0) <= 0;

    // True if the finger started inside something that can still scroll up
    const insideScrolledArea = (el: EventTarget | null) => {
      let node = el instanceof Element ? el : null;
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        const scrollable =
          /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
        if (scrollable && node.scrollTop > 0) return true;
        node = node.parentElement;
      }
      return false;
    };

    const paint = (d: number, animate: boolean) => {
      const pill = pillRef.current;
      const bar = barRef.current;
      const progress = Math.min(d / THRESHOLD, 1);
      if (pill) {
        pill.style.transition = animate ? "transform 0.22s ease, opacity 0.22s ease" : "none";
        pill.style.transform = `translate(-50%, ${Math.min(d, MAX_PULL) - 44}px)`;
        pill.style.opacity = String(Math.min(progress * 1.2, 1));
      }
      if (bar && phaseRef.current !== "refreshing") {
        bar.style.transition = animate ? "width 0.22s ease, opacity 0.22s ease" : "none";
        bar.style.width = `${progress * 100}%`;
        bar.style.opacity = d > 0 ? "1" : "0";
      }
    };

    const reset = () => {
      tracking = false;
      pulling = false;
      dist = 0;
      paint(0, true);
      if (phaseRef.current === "pull" || phaseRef.current === "ready") setPhaseBoth("idle");
    };

    const onStart = (e: TouchEvent) => {
      if (phaseRef.current === "refreshing") return;
      if (e.touches.length !== 1 || !atTop()) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const target = e.target as Element | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (insideScrolledArea(e.target)) return;
      tracking = true;
      pulling = false;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
    };

    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      if (e.touches.length !== 1) return reset();
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;

      if (!pulling) {
        // Wait to see which way the finger is going; sideways or upward is not a pull
        if (dy < 0 || Math.abs(dx) > Math.abs(dy)) {
          if (Math.abs(dx) > 10 || dy < -6) tracking = false;
          return;
        }
        if (dy < 10) return;
        if (!atTop()) {
          tracking = false;
          return;
        }
        pulling = true;
      }

      if (e.cancelable) e.preventDefault();
      dist = Math.min(dy * RESISTANCE, MAX_PULL);
      const next: Phase = dist >= THRESHOLD ? "ready" : "pull";
      if (next !== phaseRef.current) {
        setPhaseBoth(next);
        if (next === "ready") navigator.vibrate?.(8);
      }
      paint(dist, false);
    };

    const onEnd = () => {
      if (!tracking) return;
      const shouldRefresh = pulling && dist >= THRESHOLD;
      tracking = false;
      pulling = false;
      if (!shouldRefresh) return reset();

      if (navigator.onLine === false) {
        setPhaseBoth("offline");
        paint(THRESHOLD, true);
        window.setTimeout(() => {
          paint(0, true);
          setPhaseBoth("idle");
        }, 1600);
        return;
      }
      setPhaseBoth("refreshing");
      paint(THRESHOLD, true); // hold the label in view while reloading
      const bar = barRef.current;
      if (bar) {
        bar.style.transition = "none";
        bar.style.width = "100%";
        bar.style.opacity = "1";
      }
      void refreshApp();
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", reset, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", reset);
    };
  }, [pathname]);

  return (
    <>
      {/* Thin progress line along the very top edge */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-[3px]"
      >
        <div
          ref={barRef}
          className={phase === "refreshing" ? "ptr-bar-busy" : ""}
          style={{
            height: "100%",
            width: 0,
            opacity: 0,
            backgroundColor: "var(--accent)",
            borderRadius: "0 2px 2px 0",
          }}
        />
      </div>
      <div
        ref={pillRef}
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 z-[80] rounded-full border px-4 py-1.5 font-sans text-xs font-semibold shadow-lg"
        style={{
          top: "calc(env(safe-area-inset-top, 0px) + 6px)",
          transform: "translate(-50%, -44px)",
          opacity: 0,
          backgroundColor: "var(--bg-surface)",
          borderColor: phase === "ready" ? "var(--accent)" : "var(--border-subtle)",
          color: phase === "ready" ? "var(--accent)" : "var(--text-primary)",
        }}
      >
        {LABEL[phase]}
      </div>
    </>
  );
}
