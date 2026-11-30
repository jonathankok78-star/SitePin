// Builds the Microsoft Word (.docx) report for one project.
//
// It follows the layout of an inspection report: first each plan with a
// labelled box at every photo position, then the photographs in tables, each
// with its "Photograph 1.5" line, description, "Observation" and "Nature of
// defect:". The description is the pin's note; the last two are left as "-"
// to be filled in in Word. Being a Word file, everything can be edited
// afterwards, and the label boxes can be dragged about.
//
// reportContent.ts gathers the content from the database (the PDF report
// uses the very same content); wordXml.ts writes the Word file's inner
// texts; JSZip packs them into the .docx (which is a zip).

import JSZip from 'jszip';
import { formatIsoDate } from '../util/dates';
import { safeFileName } from '../util/text';
import { pictureOfPlan } from './planPicture';
import { gatherReportContent } from './reportContent';
import { wordReportFiles, type WordPhotoGroup, type WordPlan } from './wordXml';

/** Plans are put in the report as pictures this many pixels along their longer side. */
const PLAN_PICTURE_SIDE = 3000;

export interface WordReport {
  file: File;
  planCount: number;
  photoCount: number;
  /** What the report contains, kept so that it can be previewed on screen. */
  plans: WordPlan[];
  groups: WordPhotoGroup[];
}

/**
 * Build the Word report for a project. onProgress is called with a short
 * message as each step starts, so the screen can show what is happening.
 */
export async function buildWordReport(
  projectId: number,
  onProgress: (message: string) => void,
): Promise<WordReport> {
  const content = await gatherReportContent(projectId, onProgress);

  // The plan pages (a picture of each plan, with its label boxes) and the
  // photograph tables (one group of photos per plan).
  const plans: WordPlan[] = [];
  const groups: WordPhotoGroup[] = [];
  for (const { plan, boxes, photos } of content.plans) {
    onProgress(`Drawing plan "${plan.name}"…`);
    plans.push({ name: plan.name, picture: await pictureOfPlan(plan, PLAN_PICTURE_SIDE, 0.9), boxes });
    if (photos.length > 0) groups.push({ heading: plan.name, photos });
  }

  // Pack everything into the .docx. The texts are squeezed ("DEFLATE");
  // pictures are already compressed, so they are stored as they are.
  onProgress('Writing the Word file…');
  const zip = new JSZip();
  for (const [path, contents] of wordReportFiles(plans, groups)) {
    zip.file(path, contents, { compression: typeof contents === 'string' ? 'DEFLATE' : 'STORE' });
  }
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  return {
    file: new File(
      [blob],
      `${safeFileName(content.project.name)} - SitePin report ${formatIsoDate(Date.now())}.docx`,
      { type: blob.type },
    ),
    planCount: plans.length,
    photoCount: content.photoCount,
    plans,
    groups,
  };
}
