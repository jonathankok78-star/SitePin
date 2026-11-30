// Builds the Microsoft Word (.docx) report for one project.
//
// It follows the layout of an inspection report: first each plan with a
// labelled box at every photo position, then the photographs in tables, each
// with its "Photograph 1.5" line, description, "Observation" and "Nature of
// defect:". The description is the pin's note; the last two are left as "-"
// to be filled in in Word. Being a Word file, everything can be edited
// afterwards, and the label boxes can be dragged about.
//
// This file gathers the content from the database; wordXml.ts writes the
// Word file's inner texts; JSZip packs them into the .docx (which is a zip).

import JSZip from 'jszip';
import type { Photo, Pin } from '../db/schema';
import { getProject, listPhotos, listPins, listPlans } from '../db/repo';
import { formatIsoDate } from '../util/dates';
import { pinCaption, splitLabel } from '../util/labels';
import { shrinkJpeg } from '../util/photos';
import { safeFileName } from '../util/text';
import { pictureOfPlan } from './planPicture';
import { wordReportFiles, type WordPhoto, type WordPhotoGroup, type WordPlan } from './wordXml';

/** Plans are put in the report as pictures this many pixels along their longer side. */
const PLAN_PICTURE_SIDE = 3000;
/** Photos are shrunk to this size (longest side, in pixels) to keep the file easy to email. */
const REPORT_PHOTO_SIDE = 1280;
const REPORT_PHOTO_QUALITY = 0.75;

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
  const project = await getProject(projectId);
  if (!project) throw new Error('This project no longer exists.');

  const plans: WordPlan[] = [];
  const groups: WordPhotoGroup[] = [];
  let photoCount = 0;

  for (const plan of await listPlans(projectId)) {
    const pins = await listPins(plan.id);
    if (pins.length === 0) continue; // plans without pins are left out

    // The plan page: a picture of the plan, and one label box per pin.
    onProgress(`Drawing plan "${plan.name}"…`);
    const picture = await pictureOfPlan(plan, PLAN_PICTURE_SIDE, 0.9);
    plans.push({
      name: plan.name,
      picture,
      boxes: pins.map((pin) => ({
        text: pinCaption(pin),
        x: pin.x,
        y: pin.y,
        // Boxes are coloured by label prefix; pins without labels share one colour.
        group: splitLabel(pin.photoLabels[0] ?? '')?.prefix ?? '',
      })),
    });

    // The plan's photographs.
    const photos: Array<{ pin: Pin; photo: Photo }> = [];
    for (const pin of pins) {
      for (const photo of await listPhotos(pin.id)) photos.push({ pin, photo });
    }
    photos.sort(inLabelOrder);

    const rows: WordPhoto[] = [];
    for (const [index, { pin, photo }] of photos.entries()) {
      onProgress(`"${plan.name}": photo ${index + 1} of ${photos.length}…`);
      const small = await shrinkJpeg(photo.data, REPORT_PHOTO_SIDE, REPORT_PHOTO_QUALITY);
      rows.push({
        // A photo taken before labelling was switched on is named after its pin.
        label: photo.label || `(pin ${pin.number})`,
        description: pin.note,
        picture: { jpeg: small.data, width: small.width, height: small.height },
      });
    }
    if (rows.length > 0) groups.push({ heading: plan.name, photos: rows });
    photoCount += rows.length;
  }
  if (plans.length === 0) throw new Error('There are no pins in this project yet.');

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
    file: new File([blob], `${safeFileName(project.name)} - SitePin report ${formatIsoDate(Date.now())}.docx`, {
      type: blob.type,
    }),
    planCount: plans.length,
    photoCount,
    plans,
    groups,
  };
}

/**
 * Sorting rule for a plan's photos: by label ("1.2" before "1.10", prefix
 * "1" before "5"), with unlabelled photos last in the order they were taken.
 */
function inLabelOrder(a: { pin: Pin; photo: Photo }, b: { pin: Pin; photo: Photo }): number {
  const first = splitLabel(a.photo.label ?? '');
  const second = splitLabel(b.photo.label ?? '');
  if (first && second) {
    return (
      first.prefix.localeCompare(second.prefix, undefined, { numeric: true }) || first.number - second.number
    );
  }
  if (first) return -1;
  if (second) return 1;
  return a.pin.number - b.pin.number || a.photo.sortOrder - b.photo.sortOrder;
}
