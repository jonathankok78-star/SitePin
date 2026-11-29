// Builds the PDF report for one project.
//
// The report is made with pdf-lib, a library that writes PDF files. For each
// plan that has pins it contains:
//   1. one A4 landscape page showing the plan with its numbered pins;
//   2. A4 portrait photo pages: for each pin its number, level, date and
//      time, note and photos - two photos to a row, two rows to a page.
//
// The plan is placed in the report as the original drawing, not as a picture
// of it, so it stays perfectly sharp when zoomed or printed. A picture of the
// plan (as the plan viewer shows it) is used instead in two cases:
//   - the PDF cannot be reused that way, e.g. because it is protected;
//   - the page has markups added on top of the drawing (clouds, text boxes
//     and stamps from Bluebeam, Acrobat and the like) or layers that are
//     switched off. pdf-lib only copies the drawing itself, so markups would
//     be missing from the report and hidden layers would show.
//
// PDF pages are measured in "points" (1/72 inch) from the BOTTOM-left corner,
// so "y" grows upwards here - the opposite of the screen.

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  StandardFonts,
  rgb,
  type PDFEmbeddedPage,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import type { Photo, Pin, Plan } from '../db/schema';
import { getPlanPdf, getProject, listPhotos, listPins, listPlans } from '../db/repo';
import { formatDateTime, formatIsoDate } from '../util/dates';
import { pinCaption } from '../util/labels';
import { shrinkJpeg } from '../util/photos';
import { plural, safeFileName } from '../util/text';
import { pictureOfPlan } from './planPicture';

// ---- Page layout, in points ---------------------------------------------------

/** A4 paper: 210 x 297 mm. */
const A4_SHORT = 595.28;
const A4_LONG = 841.89;
/** Blank border kept around every page (about 14 mm). */
const MARGIN = 40;
/** Width available for text and photos on a portrait page. */
const CONTENT_WIDTH = A4_SHORT - 2 * MARGIN;

/** Photo pages: where the content starts (below the page header) and must end (above the footer). */
const PHOTOS_TOP = A4_LONG - 58;
const PHOTOS_BOTTOM = 52;
/** Each row of photos gets this much height for the pictures themselves... */
const PHOTO_HEIGHT = 262;
/** ...and this much in total, including the caption and the gap below. */
const PHOTO_ROW_HEIGHT = PHOTO_HEIGHT + 26;
/** Gap between two photos side by side. */
const PHOTO_GAP = 15;

/** Photos are put in the report at this size (longest side, in pixels) to keep the file small enough to email. */
const REPORT_PHOTO_SIDE = 1280;
const REPORT_PHOTO_QUALITY = 0.75;

/** Size of a pin marker on the plan page: radius of its round head. */
const PIN_RADIUS = 8.5;

// Colours (red, green, blue - each from 0 to 1), matching the app.
const ORANGE = rgb(0.957, 0.451, 0.11);
const NAVY = rgb(0.086, 0.196, 0.31);
const BLACK = rgb(0.09, 0.13, 0.17);
const GREY = rgb(0.36, 0.41, 0.46);
const LIGHT_GREY = rgb(0.8, 0.82, 0.85);
const WHITE = rgb(1, 1, 1);

export interface Report {
  /** The finished PDF file. */
  bytes: Uint8Array;
  pageCount: number;
  /** A suitable file name, e.g. "Block A canopy - SitePin report 2026-11-28.pdf". */
  fileName: string;
}

/**
 * Build the report for a project. onProgress is called with a short message
 * as each step starts, so the screen can show what is happening.
 */
export async function buildReport(
  projectId: number,
  onProgress: (message: string) => void,
): Promise<Report> {
  // Plans whose original PDF page turned out not to be reusable, and which
  // therefore go into the report as a picture. When one is discovered the
  // half-made report is thrown away and started again with that plan on this
  // list (pdf-lib has no way to take a failed page back out of a document).
  // This is rare, so the repeated work does not matter.
  const asPicture = new Set<number>();
  for (;;) {
    try {
      return await assembleReport(projectId, onProgress, asPicture);
    } catch (error) {
      if (!(error instanceof PlanNotReusable) || asPicture.has(error.planId)) throw error;
      asPicture.add(error.planId);
    }
  }
}

/** Raised when a plan's original PDF page cannot be placed in the report directly. */
class PlanNotReusable extends Error {
  constructor(readonly planId: number) {
    super('This plan must be added to the report as a picture.');
  }
}

async function assembleReport(
  projectId: number,
  onProgress: (message: string) => void,
  asPicture: Set<number>,
): Promise<Report> {
  const project = await getProject(projectId);
  if (!project) throw new Error('This project no longer exists.');
  const madeAt = Date.now();

  const report = await PDFDocument.create();
  report.setTitle(`${project.name} - site inspection report`);
  report.setCreator('SitePin');
  report.setCreationDate(new Date(madeAt));

  // The report uses Helvetica, one of the fonts every PDF reader has built
  // in, so no font file needs to be shipped with the app.
  const font = await report.embedFont(StandardFonts.Helvetica);
  const bold = await report.embedFont(StandardFonts.HelveticaBold);

  // Built-in fonts only know Western European characters. Anything else
  // (e.g. Chinese text or emoji in a note) would stop the report being
  // made, so such characters are replaced by "?".
  const knownCharacters = new Set(font.getCharacterSet());
  const clean = (text: string) =>
    Array.from(text.replace(/\s+/g, ' ').trim(), (character) =>
      knownCharacters.has(character.codePointAt(0)!) ? character : '?',
    ).join('');

  // Every page made, with the label for the right-hand side of its header.
  // Headers and footers are added at the very end, once the number of pages is known.
  const pages: Array<{ page: PDFPage; label: string }> = [];

  // ---- Plan pages -------------------------------------------------------------

  // The imported PDF most recently opened with pdf-lib. Pages of the same
  // PDF usually follow one another, so keeping one open avoids re-reading it.
  let openSource: { planFileId: number; document: Promise<PDFDocument> } | null = null;

  /** Get one page of an imported PDF ready to be drawn, upright, in the report. */
  async function embedPlan(
    plan: Plan,
  ): Promise<{ page: PDFEmbeddedPage; width: number; height: number } | 'use a picture'> {
    if (openSource?.planFileId !== plan.planFileId) {
      const loading = getPlanPdf(plan).then((data) => {
        if (!data) throw new Error('The PDF for this plan is missing from the phone.');
        return PDFDocument.load(data, { updateMetadata: false });
      });
      loading.catch(() => {}); // a failure is dealt with by whoever awaits it below
      openSource = { planFileId: plan.planFileId, document: loading };
    }
    const source = await openSource.document;
    const sourcePage = source.getPage(plan.pageIndex);
    if (hasHiddenLayers(source) || hasMarkups(sourcePage)) return 'use a picture';

    // The visible part of the page is where its "media box" (the paper) and
    // "crop box" (the part meant to be shown) overlap.
    const media = sourcePage.getMediaBox();
    const crop = sourcePage.getCropBox();
    const left = Math.max(media.x, crop.x);
    const bottom = Math.max(media.y, crop.y);
    const right = Math.min(media.x + media.width, crop.x + crop.width);
    const top = Math.min(media.y + media.height, crop.y + crop.height);

    // A page can be stored sideways with a note saying "show me turned by
    // 90 / 180 / 270 degrees". Each list of six numbers below is the standard
    // PDF way of writing that turn (plus a shift so the page's corner ends up at 0,0).
    const turn = ((sourcePage.getRotation().angle % 360) + 360) % 360;
    const sideways = turn === 90 || turn === 270;
    const uprightMatrix: [number, number, number, number, number, number] =
      turn === 90
        ? [0, -1, 1, 0, -bottom, right]
        : turn === 180
          ? [-1, 0, 0, -1, right, top]
          : turn === 270
            ? [0, 1, -1, 0, top, -left]
            : [1, 0, 0, 1, -left, -bottom];

    const page = await report.embedPage(sourcePage, { left, bottom, right, top }, uprightMatrix);
    // Copy the page's drawing into the report now, so that a page which
    // cannot be copied is found out here rather than when the file is saved.
    await page.embed();

    return {
      page,
      width: sideways ? top - bottom : right - left,
      height: sideways ? right - left : top - bottom,
    };
  }

  /** A picture of the plan as the plan viewer shows it, ready to place in the report. */
  const planImage = async (plan: Plan) => report.embedJpg((await pictureOfPlan(plan, 3000, 0.85)).jpeg);

  /** Add the A4 landscape page showing a plan with its pins. */
  async function addPlanPage(plan: Plan, pins: Pin[]): Promise<void> {
    const page = report.addPage([A4_LONG, A4_SHORT]);
    pages.push({ page, label: clean(plan.name) });

    // Title, and where the plan came from.
    page.drawText(fitText(clean(plan.name), bold, 14, A4_LONG - 2 * MARGIN), {
      x: MARGIN,
      y: A4_SHORT - 68,
      size: 14,
      font: bold,
      color: BLACK,
    });
    const source = `${plural(pins.length, 'pin')} · ${plan.fileName}, page ${plan.pageIndex + 1}`;
    page.drawText(fitText(clean(source), font, 9, A4_LONG - 2 * MARGIN), {
      x: MARGIN,
      y: A4_SHORT - 82,
      size: 9,
      font,
      color: GREY,
    });

    // Fit the plan into the space left, keeping its proportions, and centre it.
    const areaBottom = 48;
    const areaWidth = A4_LONG - 2 * MARGIN;
    // (The gap above the plan leaves room for a pin standing on its top edge.)
    const areaHeight = A4_SHORT - 108 - areaBottom;
    const scale = Math.min(areaWidth / plan.widthPt, areaHeight / plan.heightPt);
    const width = plan.widthPt * scale;
    const height = plan.heightPt * scale;
    const left = MARGIN + (areaWidth - width) / 2;
    const bottom = areaBottom + (areaHeight - height) / 2;

    if (asPicture.has(plan.id)) {
      page.drawImage(await planImage(plan), { x: left, y: bottom, width, height });
    } else {
      let original;
      try {
        original = await embedPlan(plan);
      } catch {
        // The original cannot be reused (e.g. a protected PDF). Start the
        // report again with a picture of this plan instead - see buildReport().
        throw new PlanNotReusable(plan.id);
      }
      if (original === 'use a picture') {
        page.drawImage(await planImage(plan), { x: left, y: bottom, width, height });
      } else {
        page.drawPage(original.page, {
          x: left,
          y: bottom,
          xScale: width / original.width,
          yScale: height / original.height,
        });
      }
    }
    page.drawRectangle({ x: left, y: bottom, width, height, borderColor: LIGHT_GREY, borderWidth: 0.5 });

    // The pins. A pin's x/y are fractions of the page measured from the
    // top-left corner, so "y" has to be flipped for the PDF's bottom-up counting.
    for (const pin of pins) {
      drawMarker(page, left + pin.x * width, bottom + (1 - pin.y) * height, clean(pinCaption(pin)));
    }
  }

  /**
   * Draw a pin marker whose tip is at (x, y), like the pins on screen: an
   * orange teardrop for a short caption (a pin number), or a tag - a box with
   * a pointer - for a longer one (photo labels such as "1.5-1.7").
   */
  function drawMarker(page: PDFPage, x: number, y: number, label: string): void {
    if (label.length > 3) {
      const size = 8;
      const tagWidth = bold.widthOfTextAtSize(label, size) + 8;
      const tagHeight = 13;
      // The pointer: a small triangle from the spot up to the box. (An "SVG
      // path" is a list of drawing moves; here y counts downwards.)
      page.drawSvgPath('M 0 0 L -4 -6 L 4 -6 Z', { x, y, color: ORANGE });
      page.drawRectangle({
        x: x - tagWidth / 2,
        y: y + 5.5,
        width: tagWidth,
        height: tagHeight,
        color: ORANGE,
        borderColor: WHITE,
        borderWidth: 0.8,
      });
      page.drawText(label, { x: x - tagWidth / 2 + 4, y: y + 5.5 + 3.6, size, font: bold, color: WHITE });
      return;
    }

    // The outline is written as an "SVG path": start at the tip (0,0), a
    // straight line up to the left of the head, an arc over the top, and close.
    page.drawSvgPath('M 0 0 L -5 -5.1 A 7 7 0 1 1 5 -5.1 Z', {
      x,
      y,
      scale: PIN_RADIUS / 7,
      color: ORANGE,
      borderColor: WHITE,
      borderWidth: 0.8,
    });
    const size = PIN_RADIUS * (label.length > 2 ? 0.8 : 1.1);
    page.drawText(label, {
      x: x - bold.widthOfTextAtSize(label, size) / 2,
      y: y + PIN_RADIUS * (10 / 7) - size * 0.36, // centred on the middle of the head
      size,
      font: bold,
      color: WHITE,
    });
  }

  // ---- Photo pages --------------------------------------------------------------

  // The photo page being filled, and how far down it we have got.
  let photoPage: PDFPage | null = null;
  let cursor = 0;

  /** Make sure there is room for something this tall, starting a new page if not. */
  function makeRoom(height: number, label: string): PDFPage {
    if (!photoPage || cursor - height < PHOTOS_BOTTOM) {
      photoPage = report.addPage([A4_SHORT, A4_LONG]);
      pages.push({ page: photoPage, label });
      cursor = PHOTOS_TOP;
    }
    return photoPage;
  }

  /** Add one pin to the photo pages: its heading, note, and photos two to a row. */
  async function addPin(plan: Plan, pin: Pin, photos: Photo[]): Promise<void> {
    const label = clean(`${plan.name} - photos`);
    const noteLines = pin.note ? wrapText(clean(pin.note), font, 10, CONTENT_WIDTH) : [];
    const headingHeight = 20 + noteLines.length * 13 + 6;

    // Photos two to a row.
    const rows: Photo[][] = [];
    for (let index = 0; index < photos.length; index += 2) rows.push(photos.slice(index, index + 2));

    // The heading is kept together with the first row of photos (or with the
    // "No photos" line), never left alone at the bottom of a page.
    let page = makeRoom(18 + headingHeight + (rows.length > 0 ? PHOTO_ROW_HEIGHT : 18), label);

    // A thin line separates this pin from the one above it on the same page.
    if (cursor < PHOTOS_TOP) {
      cursor -= 6;
      page.drawLine({
        start: { x: MARGIN, y: cursor },
        end: { x: A4_SHORT - MARGIN, y: cursor },
        thickness: 0.5,
        color: LIGHT_GREY,
      });
      cursor -= 12;
    }

    // Heading: "Photo 1.5-1.7" if the pin's photos are labelled, otherwise a
    // pin marker and "Pin 3"; then the level and date/time.
    const labelled = pin.photoLabels.length > 0;
    const drawHeading = (suffix: string) => {
      const baseline = cursor - 14;
      if (!labelled) drawMarker(page, MARGIN + PIN_RADIUS, baseline - 4, String(pin.number));
      const title = clean(labelled ? `Photo ${pinCaption(pin)}${suffix}` : `Pin ${pin.number}${suffix}`);
      const titleLeft = labelled ? MARGIN : MARGIN + 22;
      page.drawText(title, { x: titleLeft, y: baseline, size: 13, font: bold, color: NAVY });
      const detailsLeft = titleLeft + bold.widthOfTextAtSize(title, 13) + 10;
      const details = clean(`${plan.name} · ${formatDateTime(pin.createdAt)}`);
      page.drawText(fitText(details, font, 10, A4_SHORT - MARGIN - detailsLeft), {
        x: detailsLeft,
        y: baseline,
        size: 10,
        font,
        color: GREY,
      });
      cursor -= 20;
    };

    drawHeading('');
    for (const line of noteLines) {
      page.drawText(line, { x: MARGIN, y: cursor - 10, size: 10, font, color: BLACK });
      cursor -= 13;
    }
    cursor -= 6;

    if (rows.length === 0) {
      page.drawText('No photos', { x: MARGIN, y: cursor - 10, size: 10, font, color: GREY });
      cursor -= 18;
      return;
    }

    let photoNumber = 0;
    for (const [rowIndex, row] of rows.entries()) {
      // Later rows may need a new page, which then repeats the pin's heading.
      if (rowIndex > 0 && cursor - PHOTO_ROW_HEIGHT < PHOTOS_BOTTOM) {
        page = makeRoom(26 + PHOTO_ROW_HEIGHT, label);
        drawHeading(' (continued)');
        cursor -= 6;
      }

      // One photo in the row may use the full width; two share it.
      const boxWidth = row.length === 1 ? CONTENT_WIDTH : (CONTENT_WIDTH - PHOTO_GAP) / 2;
      for (const [column, photo] of row.entries()) {
        photoNumber++;
        // Shrink the photo for the report, then place it in its box.
        const small = await shrinkJpeg(photo.data, REPORT_PHOTO_SIDE, REPORT_PHOTO_QUALITY);
        const image = await report.embedJpg(small.data);
        const scale = Math.min(boxWidth / small.width, PHOTO_HEIGHT / small.height);
        const width = small.width * scale;
        const height = small.height * scale;
        const left = MARGIN + column * (boxWidth + PHOTO_GAP) + (boxWidth - width) / 2;
        page.drawImage(image, { x: left, y: cursor - height, width, height });

        const caption = clean(
          photo.label
            ? `Photograph ${photo.label} · ${formatDateTime(photo.takenAt)}`
            : `Photo ${photoNumber} of ${photos.length} · ${formatDateTime(photo.takenAt)}`,
        );
        page.drawText(caption, {
          x: left + (width - font.widthOfTextAtSize(caption, 8)) / 2,
          y: cursor - height - 11,
          size: 8,
          font,
          color: GREY,
        });
      }
      cursor -= PHOTO_ROW_HEIGHT;
    }
  }

  // ---- Put the report together ----------------------------------------------------

  for (const plan of await listPlans(projectId)) {
    const pins = await listPins(plan.id);
    if (pins.length === 0) continue; // plans without pins are left out

    onProgress(`Drawing plan "${plan.name}"…`);
    await addPlanPage(plan, pins);

    photoPage = null; // each plan's photos start on a fresh page
    for (const [index, pin] of pins.entries()) {
      onProgress(`"${plan.name}": photos for pin ${index + 1} of ${pins.length}…`);
      await addPin(plan, pin, await listPhotos(pin.id));
    }
  }
  if (pages.length === 0) throw new Error('There are no pins in this project yet.');

  // Header and footer on every page.
  onProgress('Finishing the report…');
  const projectName = clean(project.name);
  const footer = clean(`SitePin report · made ${formatDateTime(madeAt)}`);
  for (const [index, { page, label }] of pages.entries()) {
    const { width, height } = page.getSize();
    const right = width - MARGIN;
    const half = (width - 2 * MARGIN) / 2 - 10;

    page.drawText(fitText(projectName, bold, 9, half), { x: MARGIN, y: height - 40, size: 9, font: bold, color: GREY });
    const shownLabel = fitText(label, font, 9, half);
    page.drawText(shownLabel, {
      x: right - font.widthOfTextAtSize(shownLabel, 9),
      y: height - 40,
      size: 9,
      font,
      color: GREY,
    });
    page.drawLine({
      start: { x: MARGIN, y: height - 46 },
      end: { x: right, y: height - 46 },
      thickness: 0.5,
      color: LIGHT_GREY,
    });

    page.drawText(footer, { x: MARGIN, y: 28, size: 8, font, color: GREY });
    const pageNumber = `Page ${index + 1} of ${pages.length}`;
    page.drawText(pageNumber, {
      x: right - font.widthOfTextAtSize(pageNumber, 8),
      y: 28,
      size: 8,
      font,
      color: GREY,
    });
  }

  return {
    bytes: await report.save(),
    pageCount: pages.length,
    fileName: `${safeFileName(project.name)} - SitePin report ${formatIsoDate(madeAt)}.pdf`,
  };
}

// ---- Checks on an imported PDF --------------------------------------------------------
// These look inside the PDF's own data structure ("dictionaries" of named
// entries). If anything about it is unexpected they answer "yes", because a
// picture of the plan is always a safe choice.

/** Does the page have markups drawn on top of it (anything but web links)? */
function hasMarkups(page: PDFPage): boolean {
  try {
    const markups = page.node.Annots();
    if (!markups) return false;
    for (let index = 0; index < markups.size(); index++) {
      const markup = markups.lookupMaybe(index, PDFDict);
      if (!markup) continue;
      const kind = markup.lookupMaybe(PDFName.of('Subtype'), PDFName);
      if (kind === PDFName.of('Link') || kind === PDFName.of('Popup')) continue;
      // Flags 2 ("hidden") and 32 ("not for viewing") mean it is not shown on screen.
      const flags = markup.lookupMaybe(PDFName.of('F'), PDFNumber)?.asNumber() ?? 0;
      if ((flags & 2) !== 0 || (flags & 32) !== 0) continue;
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Does the PDF have layers that are switched off by default? */
function hasHiddenLayers(source: PDFDocument): boolean {
  try {
    const layers = source.catalog.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
    const settings = layers?.lookupMaybe(PDFName.of('D'), PDFDict);
    if (!settings) return false;
    const switchedOff = settings.lookupMaybe(PDFName.of('OFF'), PDFArray);
    const startingState = settings.lookupMaybe(PDFName.of('BaseState'), PDFName);
    return (switchedOff?.size() ?? 0) > 0 || startingState === PDFName.of('OFF');
  } catch {
    return true;
  }
}

// ---- Small text helpers -------------------------------------------------------------

/** Shorten text with "..." if it is wider than maxWidth at the given size. */
function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let shortened = text;
  while (shortened.length > 1 && font.widthOfTextAtSize(`${shortened}...`, size) > maxWidth) {
    shortened = shortened.slice(0, -1);
  }
  return `${shortened.trimEnd()}...`;
}

/** Break text into lines no wider than maxWidth, at spaces where possible. */
function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(longer, size) <= maxWidth) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    // A single word wider than the line (e.g. a long code) is cut to fit.
    line = fitText(word, font, size, maxWidth);
  }
  if (line) lines.push(line);
  return lines;
}
