import type { PDFDocumentProxy } from "pdfjs-dist";

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export async function getPdfJs() {
  if (typeof window === "undefined") {
    throw new Error("PDF.js can only run in the browser.");
  }

  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      // Versioned URL: the worker file can be cached forever and still updates with the library
      pdfjs.GlobalWorkerOptions.workerSrc = `/pdf.worker.min.mjs?v=${pdfjs.version}`;
      // Draw pages in a background thread (OffscreenCanvas) so scrolling and zooming
      // stay smooth. pdf.js quietly falls back to the old main-thread drawing if the
      // browser can't do it.
      pdfjs.GlobalWorkerOptions.rendererSrc = `/pdf.renderer.min.mjs?v=${pdfjs.version}`;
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

/* =========================================
   PREMADE PDF CHAPTERS / OUTLINE EXTRACTOR
   ========================================= */

export interface PdfOutlineNode {
  id: string;
  title: string;
  pageNumber: number | null; // 1-based page number
  children: PdfOutlineNode[];
}

interface RawOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items?: RawOutlineItem[];
}

async function resolveDestToPage(
  pdfDoc: PDFDocumentProxy,
  dest: string | unknown[] | null
): Promise<number | null> {
  if (!dest) return null;

  try {
    const resolvedDest =
      typeof dest === "string" ? await pdfDoc.getDestination(dest) : dest;

    if (!Array.isArray(resolvedDest) || resolvedDest.length === 0) {
      return null;
    }

    const pageRef = resolvedDest[0];

    if (typeof pageRef === "number") {
      return pageRef + 1;
    }

    if (pageRef && typeof pageRef === "object") {
      const zeroBasedIndex = await pdfDoc.getPageIndex(
        pageRef as Parameters<PDFDocumentProxy["getPageIndex"]>[0]
      );
      return zeroBasedIndex + 1;
    }
  } catch {
    // Skip broken or external destinations safely
  }

  return null;
}

export async function extractPdfOutline(
  pdfDoc: PDFDocumentProxy | null
): Promise<PdfOutlineNode[]> {
  if (!pdfDoc) return [];

  try {
    const rawOutline = (await pdfDoc.getOutline()) as RawOutlineItem[] | null;
    if (!rawOutline || rawOutline.length === 0) return [];

    const convertItems = async (
      items: RawOutlineItem[],
      prefix: string
    ): Promise<PdfOutlineNode[]> => {
      return Promise.all(
        items.map(async (item, index) => {
          const id = `${prefix}-${index}`;
          const [pageNumber, children] = await Promise.all([
            resolveDestToPage(pdfDoc, item.dest),
            item.items?.length
              ? convertItems(item.items, id)
              : Promise.resolve([]),
          ]);

          return {
            id,
            title: item.title?.trim() || "Untitled Section",
            pageNumber,
            children,
          };
        })
      );
    };

    return convertItems(rawOutline, "outline");
  } catch {
    return [];
  }
}

/**
 * Finds the deepest outline node whose pageNumber <= currentPage
 * so the active chapter stays highlighted while scrolling.
 */
export function findActiveOutlineId(
  nodes: PdfOutlineNode[],
  currentPage: number
): string | null {
  let activeId: string | null = null;
  let bestPage = -1;

  const walk = (list: PdfOutlineNode[]) => {
    for (const node of list) {
      if (
        node.pageNumber !== null &&
        node.pageNumber <= currentPage &&
        node.pageNumber >= bestPage
      ) {
        bestPage = node.pageNumber;
        activeId = node.id;
      }
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };

  walk(nodes);
  return activeId;
}