// The report preview: a full-screen look at a report's pages before it is
// shared. Scroll down through the pages; "Zoom in" enlarges them (then the
// view scrolls sideways as well) for reading the small print.
//
//  - A PDF report is shown exactly: each page is drawn by PDF.js, the same
//    engine that draws the plans.
//  - A Word report is shown as a close likeness (see report/wordPreview.ts).

import { el } from '../util/dom';
import { canvasToJpeg, freeCanvas } from '../util/canvas';
import { plural } from '../util/text';
import { openDialog } from '../ui/dialogs';
import { closePdf, drawPagePart, openPdf } from '../viewer/pdfRender';
import { wordPreviewSheets } from '../report/wordPreview';
import type { WordPhotoGroup, WordPicture, WordPlan } from '../report/wordXml';

/** How much "Zoom in" enlarges the pages, compared with fitting the screen's width. */
const ZOOM_FACTOR = 2.5;
/** PDF pages are drawn this many pixels along their longer side: sharp enough to read when zoomed in. */
const PAGE_PICTURE_SIDE = 1600;

/** One page of a preview. */
interface PreviewPage {
  element: HTMLElement;
  /** Its width at full size, in pixels. Used to fit it to the screen. */
  width: number;
  /**
   * Optional: draws the page's contents. It is called the first time the
   * page comes near the screen, so a long report is not all drawn at once.
   */
  fill?: () => Promise<void>;
}

/** Show the pages full screen and wait until the preview is closed. */
async function openPreview(title: string, note: string, pages: PreviewPage[]): Promise<void> {
  await openDialog<true>((close) => {
    let zoomedIn = false;
    const scroller = el(
      'div',
      { class: 'preview-scroll' },
      el('p', { class: 'preview-note' }, note),
      ...pages.map((page) => page.element),
    );
    const zoomButton = el('button', { class: 'photo-btn', type: 'button', onclick: () => toggleZoom() }, 'Zoom in');

    /** Size every page: as wide as the screen, or ZOOM_FACTOR times that. */
    function layOut(): void {
      const room = scroller.clientWidth - 16;
      if (room <= 0) return;
      for (const page of pages) {
        // "zoom" scales a whole element, contents and all, like a photocopier.
        page.element.style.zoom = String((room / page.width) * (zoomedIn ? ZOOM_FACTOR : 1));
      }
    }

    function toggleZoom(): void {
      // Remember how far down the report we are, to stay there after resizing.
      const progress = scroller.scrollTop / Math.max(scroller.scrollHeight, 1);
      zoomedIn = !zoomedIn;
      zoomButton.textContent = zoomedIn ? 'Zoom out' : 'Zoom in';
      layOut();
      scroller.scrollTop = progress * scroller.scrollHeight;
      scroller.scrollLeft = zoomedIn ? (scroller.scrollWidth - scroller.clientWidth) / 2 : 0;
    }

    // Lay the pages out once the preview is on screen, and again if its size
    // changes (e.g. the phone is rotated).
    new ResizeObserver(layOut).observe(scroller);

    // Draw each page when it first comes within a screen or so of being seen,
    // one page at a time.
    let drawing: Promise<void> = Promise.resolve();
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          watcher.unobserve(entry.target);
          const fill = pages.find((page) => page.element === entry.target)?.fill;
          if (fill) drawing = drawing.then(fill).catch(() => {});
        }
      },
      { root: scroller, rootMargin: '1000px 0px' },
    );
    for (const page of pages) if (page.fill) watcher.observe(page.element);

    return [
      el(
        'div',
        { class: 'photo-bar photo-bar-top' },
        el('button', { class: 'photo-btn', type: 'button', onclick: () => close(true) }, '‹ Back'),
        el('p', { class: 'preview-title' }, title),
        zoomButton,
      ),
      scroller,
    ];
  }, 'photo-viewer report-preview');
}

/** Preview a PDF report: every page exactly as it will print. */
export async function previewPdfReport(file: File): Promise<void> {
  const pdf = await openPdf(await file.arrayBuffer());
  const addresses: string[] = []; // temporary addresses of the page pictures, released at the end
  try {
    const pages: PreviewPage[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      // The page's size in points (1/72 inch); on screen 96 pixels make an inch.
      const points = page.getViewport({ scale: 1 });
      const sheet = el('div', { class: 'preview-sheet preview-sheet-picture' });
      sheet.style.width = `${(points.width * 96) / 72}px`;
      sheet.style.height = `${(points.height * 96) / 72}px`;

      pages.push({
        element: sheet,
        width: (points.width * 96) / 72,
        // Draw the page to a picture, and show that.
        fill: async () => {
          const pixelsPerPoint = PAGE_PICTURE_SIDE / Math.max(points.width, points.height);
          const picture = drawPagePart(
            page,
            pixelsPerPoint,
            0,
            0,
            Math.round(points.width * pixelsPerPoint),
            Math.round(points.height * pixelsPerPoint),
          );
          if (!(await picture.done)) return;
          const jpeg = await canvasToJpeg(picture.canvas, 0.85);
          freeCanvas(picture.canvas);
          const address = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }));
          addresses.push(address);
          sheet.append(el('img', { src: address, alt: `Page ${number}` }));
        },
      });
    }
    await openPreview('PDF preview', `${plural(pages.length, 'page')}, exactly as they will print.`, pages);
  } finally {
    for (const address of addresses) URL.revokeObjectURL(address);
    await closePdf(pdf);
  }
}

/** Preview a Word report: a likeness of its plans and photograph tables. */
export async function previewWordReport(plans: WordPlan[], groups: WordPhotoGroup[]): Promise<void> {
  const addresses: string[] = [];
  const pictureAddress = (picture: WordPicture) => {
    const address = URL.createObjectURL(new Blob([picture.jpeg as BlobPart], { type: 'image/jpeg' }));
    addresses.push(address);
    return address;
  };
  try {
    await openPreview(
      'Word preview',
      'A likeness of the Word file. Word decides the exact page breaks.',
      wordPreviewSheets(plans, groups, pictureAddress),
    );
  } finally {
    for (const address of addresses) URL.revokeObjectURL(address);
  }
}
