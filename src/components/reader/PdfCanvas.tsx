"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { AppTheme } from "@/store/readerStore";
import {
  SAFETY_MARGIN,
  covers,
  findScrollParent,
  getRenderBudget,
  getViewBox,
  isLiveZooming,
  planTile,
  visibleRegion,
  type Rect,
} from "@/lib/pageRegion";

interface PdfCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  effectivePdfTheme: AppTheme;
  onPageDimensions?: (dims: { width: number; height: number }) => void;
}

/*
 * A page is drawn in one of two ways:
 *
 *  - "full":     the whole page is rasterised once (cheap at normal zoom).
 *  - "windowed": only the part of the page that is on screen (plus a little
 *                padding) is rasterised, at full sharpness. A tiny low-res copy
 *                of the whole page sits underneath so fast scrolling never
 *                shows blank paper. This keeps canvases small at 400-800% zoom,
 *                which is what removes the multi-second main-thread stalls.
 */

/** Pixel budget of the low-res backdrop that sits under windowed tiles. */
const BACKDROP_PIXELS = 1_400_000;

/* -------------------------------------------------------------------------- */
/*  Shared render queue                                                        */
/* -------------------------------------------------------------------------- */
/*
 * pdf.js paints on the main thread. Letting every visible page paint at once
 * (as happens after each zoom commit) freezes input, so jobs run a couple at a
 * time, the page closest to the middle of the screen first.
 */

interface RenderJob {
  run: () => Promise<void>;
  priority: () => number;
  cancelled: boolean;
  /** Draw at reduced sharpness (used while scrolling; a crisp pass follows when scrolling stops). */
  fast: boolean;
}

const MAX_PARALLEL_RENDERS = 2;
const waitingJobs: RenderJob[] = [];
let runningJobs = 0;

function pumpRenderQueue() {
  while (runningJobs < MAX_PARALLEL_RENDERS && waitingJobs.length > 0) {
    let bestIndex = 0;
    let best = Infinity;
    for (let i = 0; i < waitingJobs.length; i++) {
      const p = waitingJobs[i].priority();
      if (p < best) {
        best = p;
        bestIndex = i;
      }
    }
    const [job] = waitingJobs.splice(bestIndex, 1);
    if (job.cancelled) continue;
    runningJobs++;
    job
      .run()
      .catch(() => {})
      .finally(() => {
        runningJobs--;
        pumpRenderQueue();
      });
  }
}

function enqueueRender(job: RenderJob): () => void {
  waitingJobs.push(job);
  pumpRenderQueue();
  return () => {
    job.cancelled = true;
    const idx = waitingJobs.indexOf(job);
    if (idx >= 0) waitingJobs.splice(idx, 1);
  };
}

/* -------------------------------------------------------------------------- */
/*  Per-page bookkeeping                                                       */
/* -------------------------------------------------------------------------- */

/** How many mounted PdfCanvas instances use (doc, page); used to free pdf.js caches. */
const mountedPages = new WeakMap<PDFDocumentProxy, Map<number, number>>();

function retainPage(doc: PDFDocumentProxy, page: number) {
  let map = mountedPages.get(doc);
  if (!map) {
    map = new Map();
    mountedPages.set(doc, map);
  }
  map.set(page, (map.get(page) ?? 0) + 1);
}

function releasePage(doc: PDFDocumentProxy, page: number) {
  const map = mountedPages.get(doc);
  if (!map) return;
  const next = (map.get(page) ?? 1) - 1;
  if (next > 0) {
    map.set(page, next);
    return;
  }
  map.delete(page);
  // Let pdf.js drop the cached operator list of pages that left the screen.
  window.setTimeout(() => {
    if (mountedPages.get(doc)?.has(page)) return;
    doc
      .getPage(page)
      .then((p) => p.cleanup())
      .catch(() => {});
  }, 2500);
}

interface TileState {
  doc: PDFDocumentProxy;
  pageNumber: number;
  /** Tile rectangle in 1x page units, so it can be re-scaled instantly on zoom. */
  region1x: Rect;
  /** Whole page covered by this tile. */
  full: boolean;
  /** Painted below device resolution while scrolling; a crisp repaint is due. */
  fast: boolean;
}

interface BackdropState {
  doc: PDFDocumentProxy;
  pageNumber: number;
  width1x: number;
  height1x: number;
}

export function PdfCanvas({
  pdfDoc,
  pageNumber,
  scale,
  effectivePdfTheme,
  onPageDimensions,
}: PdfCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLCanvasElement>(null);
  // Two tile canvases take turns: one is shown while the other is painted off-screen,
  // then they swap. Nothing is ever copied and the page never blanks out.
  const tileARef = useRef<HTMLCanvasElement>(null);
  const tileBRef = useRef<HTMLCanvasElement>(null);
  const frontTileRef = useRef<0 | 1>(0);
  const bufferOwnerRef = useRef<object | null>(null);
  const getTiles = () => [tileARef.current, tileBRef.current] as const;

  const onPageDimensionsRef = useRef(onPageDimensions);
  onPageDimensionsRef.current = onPageDimensions;
  const lastNotifiedDimsRef = useRef<{ width: number; height: number } | null>(
    null
  );

  const tileStateRef = useRef<TileState | null>(null);
  const backdropStateRef = useRef<BackdropState | null>(null);
  /** Lets the scroll listener ask the active render effect to re-check coverage. */
  const checkCoverageRef = useRef<(() => void) | null>(null);

  /* Keep pdf.js caches alive only while the page is on screen. */
  useEffect(() => {
    retainPage(pdfDoc, pageNumber);
    return () => releasePage(pdfDoc, pageNumber);
  }, [pdfDoc, pageNumber]);

  /* Give canvas memory back right away when the page leaves the screen (Safari keeps it otherwise). */
  useEffect(() => {
    const tiles = [tileARef.current, tileBRef.current, backdropRef.current];
    return () => {
      for (const canvas of tiles) {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
  }, []);

  /* Stretch whatever is already painted the moment zoom changes (no white flash). */
  useLayoutEffect(() => {
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const tile = getTiles()[frontTileRef.current];
    const state = tileStateRef.current;
    if (tile && state && state.doc === pdfDoc && state.pageNumber === pageNumber) {
      tile.style.left = `${Math.round(state.region1x.x * safeScale)}px`;
      tile.style.top = `${Math.round(state.region1x.y * safeScale)}px`;
      tile.style.width = `${Math.max(1, Math.round(state.region1x.w * safeScale))}px`;
      tile.style.height = `${Math.max(1, Math.round(state.region1x.h * safeScale))}px`;
    }
    const backdrop = backdropRef.current;
    const bd = backdropStateRef.current;
    if (backdrop && bd && bd.doc === pdfDoc && bd.pageNumber === pageNumber) {
      backdrop.style.width = `${Math.max(1, Math.floor(bd.width1x * safeScale))}px`;
      backdrop.style.height = `${Math.max(1, Math.floor(bd.height1x * safeScale))}px`;
    }
  }, [pdfDoc, pageNumber, scale]);

  /* Scrolling at high zoom: ask the render effect whether the tile still covers the screen. */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scroller = findScrollParent(host);
    const target: HTMLElement | Window = scroller ?? window;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        checkCoverageRef.current?.();
      });
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [pdfDoc, pageNumber]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const hostEl: HTMLElement = host;
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const scroller = findScrollParent(host);
    let cancelled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelQueued: (() => void) | null = null;
    let activeTask: { cancel: () => void; promise: Promise<void> } | null =
      null;
    let activeJob: RenderJob | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let nextJobFast = false;
    let pageCss = { w: 0, h: 0 };

    const notifyDimensions = (width: number, height: number) => {
      const prev = lastNotifiedDimsRef.current;
      if (!prev || prev.width !== width || prev.height !== height) {
        lastNotifiedDimsRef.current = { width, height };
        onPageDimensionsRef.current?.({ width, height });
      }
    };

    /** Part of this page (css px at the current zoom) inside the screen grown by `grow` viewports. */
    const visibleRect = (grow: number): Rect | null =>
      visibleRegion(host, scroller, pageCss.w, pageCss.h, grow);

    const currentTileRect = (): Rect | null => {
      const st = tileStateRef.current;
      if (!st || st.doc !== pdfDoc || st.pageNumber !== pageNumber) return null;
      return {
        x: st.region1x.x * safeScale,
        y: st.region1x.y * safeScale,
        w: st.region1x.w * safeScale,
        h: st.region1x.h * safeScale,
      };
    };

    const priority = () => {
      const rect = host.getBoundingClientRect();
      const view = getViewBox(scroller);
      const mid = rect.top + rect.height / 2;
      const viewMid = view.top + view.height / 2;
      // pages overlapping the screen win outright; others by distance
      if (rect.bottom >= view.top && rect.top <= view.bottom) {
        return Math.abs(Math.max(rect.top, view.top) - viewMid) * 0.01;
      }
      return Math.abs(mid - viewMid) + 1;
    };

    const abortActive = () => {
      if (cancelQueued) {
        cancelQueued();
        cancelQueued = null;
      }
      if (activeJob) activeJob.cancelled = true;
      if (activeTask) {
        try {
          activeTask.cancel();
        } catch {
          // already finished
        }
        activeTask = null;
      }
      activeJob = null;
    };

    async function drawRegion(job: RenderJob) {
      if (cancelled || job.cancelled) return;

      let backCanvas: HTMLCanvasElement | null = null;
      let committed = false;
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || job.cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: safeScale });
        const cssW = Math.max(1, Math.floor(viewport.width));
        const cssH = Math.max(1, Math.floor(viewport.height));
        pageCss = { w: cssW, h: cssH };
        notifyDimensions(cssW, cssH);

        const budget = getRenderBudget();
        let dpr = Math.min(window.devicePixelRatio || 1, budget.maxDpr);

        // ---- choose full-page or windowed ----
        let region: Rect = { x: 0, y: 0, w: cssW, h: cssH };
        let full =
          cssW * cssH * dpr * dpr <= budget.fullPixels &&
          cssW * dpr <= budget.maxDim &&
          cssH * dpr <= budget.maxDim;

        const deviceDpr = dpr;
        if (!full) {
          // While scrolling, paint at 1 device px per css px over a wider area; sharpen afterwards.
          const planDpr = job.fast ? Math.min(dpr, 1) : dpr;
          const plan = planTile(hostEl, scroller, cssW, cssH, planDpr, budget);
          if (!plan) {
            // Page is not near the screen right now; nothing to paint.
            return;
          }
          region = plan.region;
          dpr = plan.dpr;
          // A region that covers the whole page after clamping is just a full render.
          if (region.w >= cssW && region.h >= cssH) full = true;
        } else {
          dpr = Math.max(0.5, dpr);
        }

        const pixelW = Math.max(1, Math.ceil(region.w * dpr));
        const pixelH = Math.max(1, Math.ceil(region.h * dpr));

        // Paint into the hidden canvas of the pair.
        const front = frontTileRef.current;
        const tiles = getTiles();
        backCanvas = tiles[front === 0 ? 1 : 0];
        const frontCanvas = tiles[front];
        if (!backCanvas || !frontCanvas) return;
        bufferOwnerRef.current = job;

        backCanvas.width = pixelW; // also clears the previous bitmap
        backCanvas.height = pixelH;
        backCanvas.style.left = `${region.x}px`;
        backCanvas.style.top = `${region.y}px`;
        backCanvas.style.width = `${region.w}px`;
        backCanvas.style.height = `${region.h}px`;
        const ctx = backCanvas.getContext("2d", { alpha: false });
        if (!ctx) return;

        // pdf.js paints the white paper itself, so no extra fill is needed here.
        const tileViewport = page.getViewport({
          scale: safeScale,
          offsetX: -region.x,
          offsetY: -region.y,
        });
        const renderParams = {
          // No canvasContext on purpose: with only `canvas`, pdf.js can draw the page in a
          // background thread and just paste the finished picture in.
          canvas: backCanvas,
          viewport: tileViewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        } as unknown as Parameters<typeof page.render>[0];

        const task = page.render(renderParams);
        activeTask = task;
        await task.promise;
        activeTask = null;
        if (cancelled || job.cancelled) return;

        // Swap: show the freshly painted canvas, release the old one.
        backCanvas.style.display = "block";
        frontCanvas.style.display = "none";
        frontCanvas.width = 0;
        frontCanvas.height = 0;
        frontTileRef.current = front === 0 ? 1 : 0;
        committed = true;

        tileStateRef.current = {
          doc: pdfDoc,
          pageNumber,
          full,
          fast: !full && job.fast && dpr < deviceDpr - 0.05,
          region1x: {
            x: region.x / safeScale,
            y: region.y / safeScale,
            w: region.w / safeScale,
            h: region.h / safeScale,
          },
        };

        // Low-res copy of the whole page under windowed tiles (and gone when not needed).
        const backdrop = backdropRef.current;
        if (backdrop) {
          if (full) {
            if (backdrop.width > 0) {
              backdrop.width = 0;
              backdrop.height = 0;
            }
            backdropStateRef.current = null;
          } else {
            const cached = backdropStateRef.current;
            if (
              !cached ||
              cached.doc !== pdfDoc ||
              cached.pageNumber !== pageNumber
            ) {
              const bScale = Math.min(
                safeScale,
                Math.sqrt(BACKDROP_PIXELS / (baseVp.width * baseVp.height))
              );
              const bViewport = page.getViewport({ scale: bScale });
              backdrop.width = Math.max(1, Math.floor(bViewport.width));
              backdrop.height = Math.max(1, Math.floor(bViewport.height));
              backdrop.style.width = `${cssW}px`;
              backdrop.style.height = `${cssH}px`;
              const bCtx = backdrop.getContext("2d", { alpha: false });
              if (bCtx) {
                const bTask = page.render({
                  canvas: backdrop,
                  viewport: bViewport,
                } as unknown as Parameters<typeof page.render>[0]);
                activeTask = bTask;
                await bTask.promise;
                activeTask = null;
                if (!cancelled && !job.cancelled) {
                  backdropStateRef.current = {
                    doc: pdfDoc,
                    pageNumber,
                    width1x: baseVp.width,
                    height1x: baseVp.height,
                  };
                }
              }
            }
          }
        }
      } catch (err) {
        const name =
          typeof err === "object" && err !== null && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (!cancelled && name !== "RenderingCancelledException") {
          console.warn(`Error rendering page ${pageNumber}:`, err);
        }
      } finally {
        activeTask = null;
        const finishedNormally = !cancelled && !job.cancelled;
        if (activeJob === job) activeJob = null;
        // A half-painted hidden canvas is useless: release it (unless a newer job took it over).
        if (!committed && backCanvas && bufferOwnerRef.current === job) {
          backCanvas.width = 0;
          backCanvas.height = 0;
        }
        if (finishedNormally) {
          // The screen may have moved on while this tile was drawing.
          window.setTimeout(() => checkCoverageRef.current?.(), 0);
        }
      }
    }

    const startRender = () => {
      if (cancelled) return;
      abortActive();
      const job: RenderJob = {
        cancelled: false,
        fast: nextJobFast,
        priority,
        run: () => drawRegion(job),
      };
      nextJobFast = false;
      activeJob = job;
      cancelQueued = enqueueRender(job);
    };

    const scheduleRender = (delay: number, fast = false) => {
      nextJobFast = fast;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (delay <= 0) {
        debounceTimer = null;
        startRender();
        return;
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        startRender();
      }, delay);
    };

    // Called while scrolling: only repaint when the tile no longer covers the screen.
    checkCoverageRef.current = () => {
      // A render is already on its way; it re-checks when it finishes.
      if (cancelled || debounceTimer || activeJob) return;
      // Skip while a pinch / wheel zoom gesture is mid-flight.
      if (isLiveZooming(hostEl)) return;
      const tile = currentTileRect();
      const st = tileStateRef.current;
      if (!tile || !st || st.full) return;
      const need = visibleRect(SAFETY_MARGIN);
      if (need && !covers(tile, need)) {
        scheduleRender(40, true);
        return;
      }
      if (st.fast) {
        // Scrolling paused: repaint this tile at full sharpness.
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (cancelled || activeJob || debounceTimer) return;
          if (tileStateRef.current?.fast) scheduleRender(0, false);
        }, 220);
      }
    };

    const hasPainted =
      tileStateRef.current?.doc === pdfDoc &&
      tileStateRef.current?.pageNumber === pageNumber;

    // First paint / page turn starts immediately; rapid zoom changes settle briefly first.
    scheduleRender(hasPainted ? 90 : 0);

    return () => {
      cancelled = true;
      checkCoverageRef.current = null;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (settleTimer) clearTimeout(settleTimer);
      abortActive();
    };
  }, [pdfDoc, pageNumber, scale]);

  const themeClass = `pdf-page-${effectivePdfTheme}`;

  return (
    <div
      ref={hostRef}
      className="pointer-events-none absolute inset-0 select-none"
      aria-hidden="true"
    >
      <canvas
        ref={backdropRef}
        className={`absolute left-0 top-0 block transition-[filter] duration-200 ${themeClass}`}
        width={0}
        height={0}
      />
      <canvas
        ref={tileARef}
        className={`absolute block transition-[filter] duration-200 ${themeClass}`}
        width={0}
        height={0}
        style={{ left: 0, top: 0, width: 0, height: 0, backgroundColor: "#ffffff" }}
      />
      <canvas
        ref={tileBRef}
        className={`absolute block transition-[filter] duration-200 ${themeClass}`}
        width={0}
        height={0}
        style={{
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          display: "none",
          backgroundColor: "#ffffff",
        }}
      />
    </div>
  );
}
