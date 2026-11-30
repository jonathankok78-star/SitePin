// Builds the PDF report for one project.
//
// The PDF report has the same layout as the Word report (wordXml.ts), and is
// built from the same content (reportContent.ts) and the same layout rules:
//   1. "Floor Plan/Site Layout": each plan on a page of its own, with a small
//      coloured box at every photo position showing the photo label ("1.5").
//   2. "Photographs": tables with two photos side by side, and under each one
//      the lines "Photograph 1.5", "Observation" and "Nature of defect:".
// The differences from the Word file are that a PDF cannot be edited
// afterwards, and that nothing in it can shift: what you see is what prints.
//
// It is made with pdf-lib, a library that writes PDF files. The plan is
// placed in the report as the original drawing, not as a picture of it, so
// it stays perfectly sharp when zoomed or printed. A picture of the plan (as
// the plan viewer shows it) is used instead in two cases:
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
  type RGB,
} from 'pdf-lib';
import type { Plan } from '../db/schema';
import { getPlanPdf } from '../db/repo';
import { formatIsoDate } from '../util/dates';
import { safeFileName } from '../util/text';
import { pictureOfPlan } from './planPicture';
import { gatherReportContent, type ReportContent } from './reportContent';
import {
  MARGIN,
  PAGE,
  PHOTO_MAX_CM,
  PLAN_HEADING_SPACE,
  TABLE_COLUMNS,
  createColourPicker,
  isSideways,
  labelBoxSizeCm,
  type WordPhoto,
} from './wordXml';

// ---- Page layout, in points ---------------------------------------------------
// The sizes come from the Word report's own layout rules, converted to
// points: Word measures in "twips" (20 to a point).

const POINTS_PER_CM = 72 / 2.54;
/** A4 paper. */
const SHORT_SIDE = PAGE.short / 20;
const LONG_SIDE = PAGE.long / 20;
const MARGINS = {
  top: MARGIN.top / 20,
  right: MARGIN.right / 20,
  bottom: MARGIN.bottom / 20,
  left: MARGIN.left / 20,
};
/** The photograph table's columns: the name ("Observation") and its value. */
const NAME_WIDTH = TABLE_COLUMNS.name / 20;
const VALUE_WIDTH = TABLE_COLUMNS.value / 20;
/** Space between a table cell's edge and its text. */
const CELL_PADDING = 5.4;
/** Text in the table is 8pt; each line of it takes this much height. */
const TABLE_TEXT = 8;
const TABLE_LINE = 9.2;
/** The least height of a row of text in the table (0.5 cm). */
const TEXT_ROW_HEIGHT = 14.15;

// Colours (red, green, blue - each from 0 to 1), as in the Word report.
const BLUE = rgb(0x44 / 255, 0x72 / 255, 0xc4 / 255);
const BLACK = rgb(0, 0, 0);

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
  const content = await gatherReportContent(projectId, onProgress);

  // Plans whose original PDF page turned out not to be reusable, and which
  // therefore go into the report as a picture. When one is discovered the
  // half-made report is thrown away and started again with that plan on this
  // list (pdf-lib has no way to take a failed page back out of a document).
  // This is rare, so the repeated work does not matter.
  const asPicture = new Set<number>();
  for (;;) {
    try {
      return await assembleReport(content, onProgress, asPicture);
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
  content: ReportContent,
  onProgress: (message: string) => void,
  asPicture: Set<number>,
): Promise<Report> {
  const madeAt = Date.now();

  const report = await PDFDocument.create();
  report.setTitle(`${content.project.name} - site inspection report`);
  report.setCreator('SitePin');
  report.setCreationDate(new Date(madeAt));

  // The report uses Helvetica, one of the fonts every PDF reader has built
  // in (and near enough identical to the Word report's Arial), so no font
  // file needs to be shipped with the app.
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

  // Every page made, in order. Page numbers are added at the very end.
  const pages: PDFPage[] = [];
  const newPage = (sideways: boolean): PDFPage => {
    const page = report.addPage(sideways ? [LONG_SIDE, SHORT_SIDE] : [SHORT_SIDE, LONG_SIDE]);
    pages.push(page);
    return page;
  };

  /**
   * Draw a bold heading with its top at "top", and answer where the next
   * thing below it starts. (6 points of space above and below, as in Word.)
   */
  function drawHeading(page: PDFPage, text: string, size: number, colour: RGB, top: number): number {
    const room = page.getWidth() - MARGINS.left - MARGINS.right;
    page.drawText(fitText(clean(text), bold, size, room), {
      x: MARGINS.left,
      y: top - 6 - size * 0.8,
      size,
      font: bold,
      color: colour,
    });
    return top - 6 - size * 1.15 - 6;
  }

  // ---- Part 1: the plans, one page each -----------------------------------------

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
  const planImage = async (plan: Plan) => report.embedJpg((await pictureOfPlan(plan, 3000, 0.9)).jpeg);

  // Which colours each label prefix gets: the same rule as the Word report.
  const colourFor = createColourPicker();
  const colour = (hex: string) =>
    rgb(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);

  for (const [index, { plan, boxes }] of content.plans.entries()) {
    onProgress(`Drawing plan "${plan.name}"…`);

    // A wide plan gets a page turned sideways, so it can be shown larger.
    const sideways = isSideways({ width: plan.widthPt, height: plan.heightPt });
    const page = newPage(sideways);
    const roomWidth = page.getWidth() - MARGINS.left - MARGINS.right;
    const roomHeight = page.getHeight() - MARGINS.top - MARGINS.bottom - PLAN_HEADING_SPACE / 20;

    let cursor = page.getHeight() - MARGINS.top; // how far down the page we have got
    if (index === 0) cursor = drawHeading(page, 'Floor Plan/Site Layout', 12, BLUE, cursor);
    cursor = drawHeading(page, plan.name, 12, BLUE, cursor);

    // Fit the plan into the room available, keeping its proportions, centred.
    const scale = Math.min(roomWidth / plan.widthPt, roomHeight / plan.heightPt);
    const width = plan.widthPt * scale;
    const height = plan.heightPt * scale;
    const left = MARGINS.left + (roomWidth - width) / 2;
    const bottom = cursor - height;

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

    // The label boxes, each with its middle on the photo's spot. A box's x/y
    // are fractions of the plan measured from its top-left corner, so "y" has
    // to be flipped for the PDF's bottom-up counting.
    for (const box of boxes) {
      const text = clean(box.text);
      const size = labelBoxSizeCm(box.text);
      const boxWidth = size.width * POINTS_PER_CM;
      const boxHeight = size.height * POINTS_PER_CM;
      const boxLeft = left + box.x * width - boxWidth / 2;
      const boxBottom = bottom + (1 - box.y) * height - boxHeight / 2;
      const colours = colourFor(box.group);

      page.drawRectangle({
        x: boxLeft,
        y: boxBottom,
        width: boxWidth,
        height: boxHeight,
        color: colour(colours.fill),
        borderColor: colour(colours.line),
        borderWidth: 0.75,
      });
      page.drawText(text, {
        x: boxLeft + (boxWidth - bold.widthOfTextAtSize(text, 9)) / 2,
        y: boxBottom + boxHeight / 2 - 9 * 0.35,
        size: 9,
        font: bold,
        color: colour(colours.text),
      });
    }
  }

  // ---- Part 2: the photographs -----------------------------------------------------
  // Two photos to a row. Each pair is a "block": a row holding the photos,
  // then three rows of text. A block is never split across two pages.

  const tableLeft = MARGINS.left;
  const halfWidth = NAME_WIDTH + VALUE_WIDTH; // the width one photo gets
  const pageTop = LONG_SIDE - MARGINS.top;

  /** Draw the outline of one table cell whose top-left corner is at (x, top). */
  const drawCell = (page: PDFPage, x: number, top: number, width: number, height: number) =>
    page.drawRectangle({ x, y: top - height, width, height, borderColor: BLACK, borderWidth: 0.5 });

  /** Draw lines of text in a cell, centred top-to-bottom. */
  function drawCellText(
    page: PDFPage,
    lines: string[],
    look: { font: PDFFont; colour: RGB },
    x: number,
    top: number,
    height: number,
  ): void {
    const firstBaseline = top - (height - lines.length * TABLE_LINE) / 2 - TABLE_TEXT * 0.8;
    lines.forEach((line, index) =>
      page.drawText(line, {
        x: x + CELL_PADDING,
        y: firstBaseline - index * TABLE_LINE,
        size: TABLE_TEXT,
        font: look.font,
        color: look.colour,
      }),
    );
  }

  let page = newPage(false);
  let cursor = drawHeading(page, 'Photographs', 12, BLUE, pageTop);

  const groups = content.plans.filter((each) => each.photos.length > 0);
  for (const [groupIndex, { plan, photos }] of groups.entries()) {
    onProgress(`Laying out the photographs of "${plan.name}"…`);
    // Each plan's photographs start on a new page (the first follows the heading).
    if (groupIndex > 0) {
      page = newPage(false);
      cursor = pageTop;
    }
    cursor = drawHeading(page, plan.name, 10, BLACK, cursor);

    for (let index = 0; index < photos.length; index += 2) {
      const pair: Array<WordPhoto | undefined> = [photos[index], photos[index + 1]];

      // -- Work out the block's size first, to see whether it fits on this page.
      const pictures = pair.map((photo) => {
        if (!photo) return null;
        const scale = Math.min(
          (PHOTO_MAX_CM.width * POINTS_PER_CM) / photo.picture.width,
          (PHOTO_MAX_CM.height * POINTS_PER_CM) / photo.picture.height,
        );
        return { photo, width: photo.picture.width * scale, height: photo.picture.height * scale };
      });
      const photoRowHeight = Math.max(...pictures.map((picture) => picture?.height ?? 0)) + 6;

      // The three rows of text: for each photo of the pair, a name and a value.
      const wrapValue = (text: string) => wrapText(clean(text) || '-', font, TABLE_TEXT, VALUE_WIDTH - 2 * CELL_PADDING);
      const textRows = [
        pair.map((photo) => photo && { name: clean(`Photograph ${photo.label}`), value: wrapValue(photo.description) }),
        pair.map((photo) => photo && { name: 'Observation', value: ['-'] }),
        pair.map((photo) => photo && { name: 'Nature of defect:', value: ['-'] }),
      ].map((cells) => ({
        cells,
        // A row is as tall as its longest value needs.
        height: Math.max(TEXT_ROW_HEIGHT, ...cells.map((cell) => (cell ? cell.value.length * TABLE_LINE + 4 : 0))),
      }));
      const blockHeight = photoRowHeight + textRows.reduce((sum, row) => sum + row.height, 0);

      if (cursor - blockHeight < MARGINS.bottom) {
        page = newPage(false);
        cursor = pageTop;
      }

      // -- The row of photos, each centred in its half of the table.
      for (const [column, picture] of pictures.entries()) {
        const cellLeft = tableLeft + column * halfWidth;
        drawCell(page, cellLeft, cursor, halfWidth, photoRowHeight);
        if (!picture) continue;
        page.drawImage(await report.embedJpg(picture.photo.picture.jpeg), {
          x: cellLeft + (halfWidth - picture.width) / 2,
          y: cursor - (photoRowHeight + picture.height) / 2,
          width: picture.width,
          height: picture.height,
        });
      }
      cursor -= photoRowHeight;

      // -- The three rows of text under them.
      for (const row of textRows) {
        for (const [column, cell] of row.cells.entries()) {
          const cellLeft = tableLeft + column * halfWidth;
          drawCell(page, cellLeft, cursor, NAME_WIDTH, row.height);
          drawCell(page, cellLeft + NAME_WIDTH, cursor, VALUE_WIDTH, row.height);
          if (!cell) continue; // the empty half of an odd last row
          drawCellText(page, [cell.name], { font: bold, colour: BLACK }, cellLeft, cursor, row.height);
          drawCellText(page, cell.value, { font, colour: BLUE }, cellLeft + NAME_WIDTH, cursor, row.height);
        }
        cursor -= row.height;
      }
    }
  }
  if (groups.length === 0) {
    page.drawText('No photographs.', { x: MARGINS.left, y: cursor - 14, size: 10, font, color: BLACK });
  }

  // ---- The foot of every page: a line, and the page number (i, ii, iii...) on the right.
  onProgress('Finishing the report…');
  for (const [index, each] of pages.entries()) {
    const right = each.getWidth() - MARGINS.right;
    each.drawLine({ start: { x: MARGINS.left, y: 47 }, end: { x: right, y: 47 }, thickness: 0.5, color: BLACK });
    const number = romanNumeral(index + 1);
    each.drawText(number, {
      x: right - font.widthOfTextAtSize(number, 8),
      y: 37,
      size: 8,
      font,
      color: BLACK,
    });
  }

  return {
    bytes: await report.save(),
    pageCount: pages.length,
    fileName: `${safeFileName(content.project.name)} - SitePin report ${formatIsoDate(madeAt)}.pdf`,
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

/** A number written the Roman way in small letters, for page numbers: 4 -> "iv". */
function romanNumeral(number: number): string {
  const steps: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let left = number;
  let written = '';
  for (const [value, letters] of steps) {
    while (left >= value) {
      written += letters;
      left -= value;
    }
  }
  return written;
}
