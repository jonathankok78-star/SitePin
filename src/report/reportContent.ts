// What goes into a report: gathered once from the database, in one place,
// so that the Word report and the PDF report always show the same things in
// the same order.
//
// For every plan that has pins this collects:
//   - one label box per pin (its photo labels, or its pin number), and where it sits;
//   - the plan's photos, in label order, each shrunk for the report, with
//     its label and description (the pin's note).

import type { Photo, Pin, Plan, Project } from '../db/schema';
import { getProject, listPhotos, listPins, listPlans } from '../db/repo';
import { pinCaption, splitLabel } from '../util/labels';
import { shrinkJpeg } from '../util/photos';
import type { WordLabelBox, WordPhoto } from './wordXml';

/** Photos are shrunk to this size (longest side, in pixels) to keep the file easy to email. */
const REPORT_PHOTO_SIDE = 1280;
const REPORT_PHOTO_QUALITY = 0.75;

/** One plan's part of the report. */
export interface ReportPlan {
  plan: Plan;
  boxes: WordLabelBox[];
  photos: WordPhoto[];
}

export interface ReportContent {
  project: Project;
  /** The plans that have pins, in the project's order. */
  plans: ReportPlan[];
  photoCount: number;
}

/**
 * Gather a project's report content. onProgress is called with a short
 * message as each step starts, so the screen can show what is happening.
 */
export async function gatherReportContent(
  projectId: number,
  onProgress: (message: string) => void,
): Promise<ReportContent> {
  const project = await getProject(projectId);
  if (!project) throw new Error('This project no longer exists.');

  const plans: ReportPlan[] = [];
  let photoCount = 0;

  for (const plan of await listPlans(projectId)) {
    const pins = await listPins(plan.id);
    if (pins.length === 0) continue; // plans without pins are left out

    const boxes = pins.map((pin) => ({
      text: pinCaption(pin),
      x: pin.x,
      y: pin.y,
      // Boxes are coloured by label prefix; pins without labels share one colour.
      group: splitLabel(pin.photoLabels[0] ?? '')?.prefix ?? '',
    }));

    const taken: Array<{ pin: Pin; photo: Photo }> = [];
    for (const pin of pins) {
      for (const photo of await listPhotos(pin.id)) taken.push({ pin, photo });
    }
    taken.sort(inLabelOrder);

    const photos: WordPhoto[] = [];
    for (const [index, { pin, photo }] of taken.entries()) {
      onProgress(`"${plan.name}": photo ${index + 1} of ${taken.length}…`);
      const small = await shrinkJpeg(photo.data, REPORT_PHOTO_SIDE, REPORT_PHOTO_QUALITY);
      photos.push({
        // A photo taken before labelling was switched on is named after its pin.
        label: photo.label || `(pin ${pin.number})`,
        description: pin.note,
        picture: { jpeg: small.data, width: small.width, height: small.height },
      });
    }

    plans.push({ plan, boxes, photos });
    photoCount += photos.length;
  }
  if (plans.length === 0) throw new Error('There are no pins in this project yet.');

  return { project, plans, photoCount };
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
