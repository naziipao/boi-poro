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

export function PdfCanvas({
  pdfDoc,
  pageNumber,
  scale,
  effectivePdfTheme,
  onPageDimensions,
}: PdfCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function renderPage() {
      const canvas = canvasRef.current;
      if (!canvas) return;

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);

        onPageDimensions?.({ width: cssWidth, height: cssHeight });

        // Crisp HiDPI rendering capped at 2.5x to keep mobile memory safe
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
        canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, cssWidth, cssHeight);

        const renderParams = {
          canvas,
          canvasContext: ctx,
          viewport,
        } as unknown as Parameters<typeof page.render>[0];

        renderTask = page.render(renderParams);
        await renderTask.promise;
        page.cleanup();
      } catch (err) {
        const name =
          typeof err === "object" && err !== null && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (!cancelled && name !== "RenderingCancelledException") {
          console.warn(`Error rendering page ${pageNumber}:`, err);
        }
      }
    }

    renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancellation error
        }
      }
    };
  }, [pdfDoc, pageNumber, scale, onPageDimensions]);

  return (
    <canvas
      ref={canvasRef}
      className={`block select-none transition-[filter] duration-200 pdf-page-${effectivePdfTheme}`}
    />
  );
}