// Turning a plan (one page of an imported PDF) into a picture.
// Used by both reports: the Word report always shows plans as pictures, and
// the PDF report does so when the original drawing cannot be reused directly.

import type { Plan } from '../db/schema';
import { getPlanPdf } from '../db/repo';
import { canvasToJpeg, freeCanvas } from '../util/canvas';
import { closePdf, drawPagePart, openPdf } from '../viewer/pdfRender';

export interface PlanPicture {
  /** The picture as JPEG bytes. */
  jpeg: ArrayBuffer;
  /** Its size in pixels. */
  width: number;
  height: number;
}

/**
 * Draw a plan exactly as the plan viewer shows it (markups included).
 * longSide = how many pixels the longer side of the picture should have;
 * quality = JPEG quality, 0 to 1.
 */
export async function pictureOfPlan(plan: Plan, longSide: number, quality: number): Promise<PlanPicture> {
  const data = await getPlanPdf(plan);
  if (!data) throw new Error('The PDF for this plan is missing from the phone.');

  const pdf = await openPdf(data);
  try {
    const pixelsPerPoint = longSide / Math.max(plan.widthPt, plan.heightPt);
    const width = Math.round(plan.widthPt * pixelsPerPoint);
    const height = Math.round(plan.heightPt * pixelsPerPoint);
    const drawing = drawPagePart(await pdf.getPage(plan.pageIndex + 1), pixelsPerPoint, 0, 0, width, height);
    if (!(await drawing.done)) throw new Error(`The plan "${plan.name}" could not be drawn.`);

    const jpeg = await canvasToJpeg(drawing.canvas, quality);
    freeCanvas(drawing.canvas);
    return { jpeg, width, height };
  } finally {
    await closePdf(pdf);
  }
}
