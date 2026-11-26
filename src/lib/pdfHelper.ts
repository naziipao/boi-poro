let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export async function getPdfJs() {
  if (typeof window === "undefined") {
    throw new Error("PDF.js can only run in the browser.");
  }

  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
  }

  return pdfjsPromise;
}

export interface PdfMetadata {
  totalPages: number;
  coverDataUrl: string | null;
}

/**
 * Extracts total page count and renders Page 1 as a compressed JPEG data URL (~15–35 KB).
 */
export async function extractPdfMetadata(
  file: File | Blob,
  targetWidth = 320
): Promise<PdfMetadata> {
  const pdfjs = await getPdfJs();
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });

  try {
    const pdf = await loadingTask.promise;
    const totalPages = Math.max(1, pdf.numPages || 1);
    let coverDataUrl: string | null = null;

    try {
      const page = await pdf.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, Math.max(0.2, targetWidth / baseViewport.width));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const renderParams = {
          canvas,
          canvasContext: ctx,
          viewport,
        } as unknown as Parameters<typeof page.render>[0];

        await page.render(renderParams).promise;
        coverDataUrl = canvas.toDataURL("image/jpeg", 0.78);
      }

      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    } catch (coverErr) {
      console.warn("Cover thumbnail generation failed, using fallback:", coverErr);
    }

    return { totalPages, coverDataUrl };
  } catch (err) {
    console.warn("Could not inspect PDF metadata:", err);
    return { totalPages: 1, coverDataUrl: null };
  } finally {
    await loadingTask.destroy();
  }
}