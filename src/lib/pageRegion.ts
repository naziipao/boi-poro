/**
 * Helpers shared by the reader layers that paint onto canvases (PDF pages and pen
 * strokes). At high zoom a page can be thousands of pixels wide, so instead of
 * painting the whole page these layers paint only the part that is on screen,
 * plus a little padding, and repaint when the user scrolls past it.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderBudget {
  /** Largest backing store (in pixels) painted for a whole page. */
  fullPixels: number;
  /** Largest backing store (in pixels) painted for a windowed tile. */
  tilePixels: number;
  maxDpr: number;
  maxDim: number;
}

/** Fractions of the viewport painted beyond the visible edge (tried in order until it fits). */
export const TILE_PADDINGS = [0.35, 0.2, 0.1, 0];

/** A new tile is requested once the screen gets within this fraction of the tile edge. */
export const SAFETY_MARGIN = 0.08;

export const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

export function getRenderBudget(): RenderBudget {
  const coarse =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(pointer: coarse)").matches ||
      window.innerWidth < 768);
  return coarse
    ? { fullPixels: 2_500_000, tilePixels: 4_000_000, maxDpr: 2, maxDim: 4096 }
    : {
        fullPixels: 5_000_000,
        tilePixels: 8_000_000,
        maxDpr: 2.5,
        maxDim: 8192,
      };
}

export function covers(outer: Rect, inner: Rect): boolean {
  return (
    outer.x <= inner.x + 1 &&
    outer.y <= inner.y + 1 &&
    outer.x + outer.w >= inner.x + inner.w - 1 &&
    outer.y + outer.h >= inner.y + inner.h - 1
  );
}

/** The element that scrolls the pages (marked with data-reader-scroll), if any. */
export function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    if (node.hasAttribute("data-reader-scroll")) return node;
    node = node.parentElement;
  }
  node = el?.parentElement ?? null;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}

/** True while a pinch / wheel zoom gesture is scaling the page stage with a CSS transform. */
export function isLiveZooming(el: HTMLElement): boolean {
  return el.closest('[data-live-zoom="true"]') !== null;
}

interface ViewBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function getViewBox(scroller: HTMLElement | null): ViewBox {
  if (scroller) return scroller.getBoundingClientRect();
  return {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

/**
 * The part of a page (in page css px at the current zoom) that sits inside the
 * screen grown by `grow` viewports. Works while a live-zoom transform is applied
 * because it compares ratios, not absolute sizes.
 */
export function visibleRegion(
  host: HTMLElement,
  scroller: HTMLElement | null,
  pageW: number,
  pageH: number,
  grow: number
): Rect | null {
  if (pageW <= 0 || pageH <= 0) return null;
  const hostRect = host.getBoundingClientRect();
  if (hostRect.width <= 0 || hostRect.height <= 0) return null;
  const view = getViewBox(scroller);
  const kx = pageW / hostRect.width;
  const ky = pageH / hostRect.height;
  const growX = view.width * grow;
  const growY = view.height * grow;
  const x0 = clamp((view.left - growX - hostRect.left) * kx, 0, pageW);
  const x1 = clamp((view.right + growX - hostRect.left) * kx, 0, pageW);
  const y0 = clamp((view.top - growY - hostRect.top) * ky, 0, pageH);
  const y1 = clamp((view.bottom + growY - hostRect.top) * ky, 0, pageH);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Pick the largest padded visible region whose pixel count fits the budget. */
export function planTile(
  host: HTMLElement,
  scroller: HTMLElement | null,
  pageW: number,
  pageH: number,
  dpr: number,
  budget: RenderBudget
): { region: Rect; dpr: number } | null {
  let chosen: Rect | null = null;
  for (const pad of TILE_PADDINGS) {
    const r = visibleRegion(host, scroller, pageW, pageH, pad);
    if (!r) continue;
    const x0 = Math.floor(r.x);
    const y0 = Math.floor(r.y);
    const region = {
      x: x0,
      y: y0,
      w: Math.min(pageW, Math.ceil(r.x + r.w)) - x0,
      h: Math.min(pageH, Math.ceil(r.y + r.h)) - y0,
    };
    chosen = region;
    if (region.w * region.h * dpr * dpr <= budget.tilePixels) break;
  }
  if (!chosen) return null;
  let outDpr = dpr;
  if (chosen.w * chosen.h * outDpr * outDpr > budget.tilePixels) {
    outDpr = Math.sqrt(budget.tilePixels / (chosen.w * chosen.h));
  }
  outDpr = Math.min(outDpr, budget.maxDim / chosen.w, budget.maxDim / chosen.h);
  return { region: chosen, dpr: Math.max(0.5, outDpr) };
}
