"use client";

import { useEffect, useRef } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { AppTheme } from "@/store/readerStore";

interface PdfCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  effectivePdfTheme: AppTheme;
  onPageDimensions?: (dims: { width: number; height: number }) => void;
}

function getSafeDpr(cssWidth: number, cssHeight: number): number {
  const isMobile =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(pointer: coarse)").matches ||
      window.innerWidth < 768);

  const maxDpr = isMobile ? 2 : 2.5;
  // Keep canvas backing store safely under iOS Safari / mobile Chrome GPU limits (~16.7MP)
  const maxPixels = isMobile ? 10_000_000 : 24_000_000;
  const maxDim = isMobile ? 4096 : 8192;

  let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const area = Math.max(1, cssWidth * cssHeight);

  if (area * dpr * dpr > maxPixels) {
    dpr = Math.sqrt(maxPixels / area);
  }
  if (cssWidth * dpr > maxDim) {
    dpr = Math.min(dpr, maxDim / cssWidth);
  }
  if (cssHeight * dpr > maxDim) {
    dpr = Math.min(dpr, maxDim / cssHeight);
  }

  return Math.max(0.5, dpr);
}

export function PdfCanvas({
  pdfDoc,
  pageNumber,
  scale,
  effectivePdfTheme,
  onPageDimensions,
}: PdfCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Keep latest callback without re-triggering render effect on parent re-renders
  const onPageDimensionsRef = useRef(onPageDimensions);
  onPageDimensionsRef.current = onPageDimensions;

  const lastNotifiedDimsRef = useRef<{ width: number; height: number } | null>(
    null
  );

  // Cache 1x base page dimensions so zoom changes resize smoothly in 1 frame
  const baseViewportRef = useRef<{
    doc: PDFDocumentProxy;
    pageNumber: number;
    width: number;
    height: number;
  } | null>(null);

  const renderedTargetRef = useRef<{
    doc: PDFDocumentProxy;
    pageNumber: number;
  } | null>(null);

  useEffect(() => {
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null =
      null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const notifyDimensions = (width: number, height: number) => {
      const prev = lastNotifiedDimsRef.current;
      if (!prev || prev.width !== width || prev.height !== height) {
        lastNotifiedDimsRef.current = { width, height };
        onPageDimensionsRef.current?.({ width, height });
      }
    };

    const isSamePageZoom =
      renderedTargetRef.current?.doc === pdfDoc &&
      renderedTargetRef.current?.pageNumber === pageNumber;

    // Immediately stretch existing canvas bitmap on zoom (zero white flash)
    const cachedBase = baseViewportRef.current;
    if (
      isSamePageZoom &&
      cachedBase &&
      cachedBase.doc === pdfDoc &&
      cachedBase.pageNumber === pageNumber &&
      canvasRef.current
    ) {
      const nextCssWidth = Math.max(1, Math.floor(cachedBase.width * safeScale));
      const nextCssHeight = Math.max(
        1,
        Math.floor(cachedBase.height * safeScale)
      );
      canvasRef.current.style.width = `${nextCssWidth}px`;
      canvasRef.current.style.height = `${nextCssHeight}px`;
      notifyDimensions(nextCssWidth, nextCssHeight);
    }

    async function renderPage() {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;

      let offscreen: HTMLCanvasElement | null = null;

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        if (
          !baseViewportRef.current ||
          baseViewportRef.current.doc !== pdfDoc ||
          baseViewportRef.current.pageNumber !== pageNumber
        ) {
          const baseVp = page.getViewport({ scale: 1 });
          baseViewportRef.current = {
            doc: pdfDoc,
            pageNumber,
            width: baseVp.width,
            height: baseVp.height,
          };
        }

        const viewport = page.getViewport({ scale: safeScale });
        const cssWidth = Math.max(1, Math.floor(viewport.width));
        const cssHeight = Math.max(1, Math.floor(viewport.height));

        notifyDimensions(cssWidth, cssHeight);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const dpr = getSafeDpr(cssWidth, cssHeight);
        const pixelWidth = Math.max(1, Math.floor(cssWidth * dpr));
        const pixelHeight = Math.max(1, Math.floor(cssHeight * dpr));

        // Render onto an isolated offscreen canvas so the visible page never blanks out
        offscreen = document.createElement("canvas");
        offscreen.width = pixelWidth;
        offscreen.height = pixelHeight;

        const offCtx = offscreen.getContext("2d", { alpha: false });
        if (!offCtx) return;

        offCtx.fillStyle = "#ffffff";
        offCtx.fillRect(0, 0, pixelWidth, pixelHeight);

        const renderParams = {
          canvas: offscreen,
          canvasContext: offCtx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        } as unknown as Parameters<typeof page.render>[0];

        renderTask = page.render(renderParams);
        await renderTask.promise;

        if (cancelled || !canvasRef.current) return;

        // Atomically swap finished offscreen bitmap onto the visible canvas
        const target = canvasRef.current;
        target.width = pixelWidth;
        target.height = pixelHeight;
        target.style.width = `${cssWidth}px`;
        target.style.height = `${cssHeight}px`;

        const targetCtx = target.getContext("2d", { alpha: false });
        if (targetCtx) {
          targetCtx.setTransform(1, 0, 0, 1, 0, 0);
          targetCtx.drawImage(offscreen, 0, 0);
        }

        renderedTargetRef.current = { doc: pdfDoc, pageNumber };
      } catch (err) {
        const name =
          typeof err === "object" && err !== null && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (!cancelled && name !== "RenderingCancelledException") {
          console.warn(`Error rendering page ${pageNumber}:`, err);
        }
      } finally {
        // Release offscreen GPU backing store immediately
        if (offscreen) {
          offscreen.width = 0;
          offscreen.height = 0;
        }
      }
    }

    // First paint / page turn renders immediately; rapid zoom changes debounce briefly
    if (isSamePageZoom) {
      debounceTimer = setTimeout(renderPage, 90);
    } else {
      renderPage();
    }

    return () => {
      cancelled = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancellation error
        }
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <canvas
      ref={canvasRef}
      style={{ backgroundColor: "#ffffff" }}
      className={`block select-none transition-[filter] duration-200 pdf-page-${effectivePdfTheme}`}
    />
  );
}