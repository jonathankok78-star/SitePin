// Reading PDFs with PDF.js (Mozilla's PDF engine, the one inside Firefox).
//
// We use the "legacy" build of PDF.js. It is the same engine, packaged to also
// run on iPhones that are a few iOS versions behind.

import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
// "?url" asks Vite for the web address of this file instead of its contents.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// PDF.js does its heavy work in a "worker" (a background thread) so the
// screen stays responsive while a big drawing is being read.
GlobalWorkerOptions.workerSrc = workerUrl;

// Extra data files PDF.js sometimes needs: fonts for PDFs that do not embed
// their own, character maps for Chinese/Japanese/Korean text, and decoders for
// scanned drawings. vite.config.ts copies them into the app so they work offline.
const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

/** Longest side of a plan's preview picture, in pixels. */
const THUMB_SIZE = 480;

/** Open a PDF from its raw bytes. Call closePdf() on it when finished. */
export function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  return getDocument({
    // PDF.js takes ownership of the bytes it is given, so hand it a copy
    // and keep the original for saving in the database.
    data: new Uint8Array(data.slice(0)),
    cMapUrl: `${PDFJS_ASSETS}cmaps/`,
    standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
    wasmUrl: `${PDFJS_ASSETS}wasm/`,
    iccUrl: `${PDFJS_ASSETS}iccs/`,
  }).promise;
}

/** Close a PDF opened with openPdf(), stopping its worker and freeing its memory. */
export async function closePdf(pdf: PDFDocumentProxy): Promise<void> {
  await pdf.loadingTask.destroy();
}

/** What we learn about each page when a PDF is imported. */
export interface PlanPageInfo {
  /** Page size in PDF points, as it appears upright on screen. */
  widthPt: number;
  heightPt: number;
  /** Small JPEG preview. */
  thumb: ArrayBuffer;
}

/**
 * Read every page of a PDF: its size and a small preview picture.
 * onProgress is called after each page so the screen can show "page 3 of 12".
 */
export async function readPlanPages(
  data: ArrayBuffer,
  onProgress?: (pagesDone: number, pageCount: number) => void,
): Promise<PlanPageInfo[]> {
  const pdf = await openPdf(data);
  try {
    const pages: PlanPageInfo[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);

      // A "viewport" describes the page at a given zoom. At scale 1 its width
      // and height are the page size in points, with any page rotation applied.
      const fullSize = page.getViewport({ scale: 1 });
      const scale = THUMB_SIZE / Math.max(fullSize.width, fullSize.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;

      pages.push({
        widthPt: fullSize.width,
        heightPt: fullSize.height,
        thumb: await canvasToJpeg(canvas, 0.8),
      });

      // Free the memory used by this page before moving to the next one.
      freeCanvas(canvas);
      page.cleanup();

      onProgress?.(pageNumber, pdf.numPages);
    }
    return pages;
  } finally {
    await closePdf(pdf);
  }
}

/** A picture of (part of) a page that is being drawn in the background. */
export interface PageDrawing {
  /** The picture. Only complete once "done" has answered true. */
  canvas: HTMLCanvasElement;
  /** Answers true when the drawing finished, false if it was cancelled or failed. */
  done: Promise<boolean>;
  /** Stop drawing, e.g. because the user has started zooming again. */
  cancel(): void;
}

/**
 * Draw a rectangular part of a page onto a new canvas (a "canvas" is a
 * picture the app can draw on).
 *
 * pixelsPerPoint sets the sharpness: how many canvas pixels each PDF point
 * (1/72 inch on paper) gets. left/top/width/height say which rectangle of the
 * page - as it would be at that sharpness - to draw, in pixels.
 */
export function drawPagePart(
  page: PDFPageProxy,
  pixelsPerPoint: number,
  left: number,
  top: number,
  width: number,
  height: number,
): PageDrawing {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  // offsetX/offsetY slide the page so the point (left, top) lands on the
  // canvas's top-left corner; whatever falls outside the canvas is not kept.
  const viewport = page.getViewport({ scale: pixelsPerPoint, offsetX: -left, offsetY: -top });
  const task = page.render({ canvas, viewport });

  const done = task.promise.then(
    () => true,
    (error: unknown) => {
      freeCanvas(canvas);
      // Being cancelled is normal; anything else is worth a note for debugging.
      if (!(error instanceof Error && error.name === 'RenderingCancelledException')) {
        console.warn('Could not draw the plan:', error);
      }
      return false;
    },
  );

  return { canvas, done, cancel: () => task.cancel() };
}

/**
 * Give back the memory a canvas uses. iPhones have a strict limit on the
 * total size of all canvases, so every one is freed as soon as it is replaced.
 */
export function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Turn a PDF.js error into a sentence a person can act on. */
export function describePdfError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'PasswordException') {
    return 'This PDF is password-protected. Remove the password, then import it again.';
  }
  if (name === 'InvalidPDFException') {
    return 'This file is not a valid PDF, or it is damaged.';
  }
  if (name === 'QuotaExceededError') {
    return 'The phone is out of storage space for SitePin.';
  }
  return error instanceof Error ? error.message : String(error);
}

/** Save what is drawn on a canvas as JPEG bytes. quality: 0 (worst) to 1 (best). */
function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob.arrayBuffer());
        else reject(new Error('Could not create the preview picture.'));
      },
      'image/jpeg',
      quality,
    );
  });
}
