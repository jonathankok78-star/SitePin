// Backups: saving a whole project into one file, and restoring it.
//
// A backup is an ordinary .zip file (made with the JSZip library), so it can
// also be opened on a computer. Inside it:
//
//   backup.json   the list of plans, pins and photos: names, notes, positions, dates
//   plans/        the original floor plan PDFs, exactly as they were imported
//   photos/       every photo, named by pin number: "Pin 003 - photo 1.jpg"
//   previews/     the small preview pictures (so restoring does not have to remake them)
//   README.txt    a short note saying what the file is
//
// Restoring always creates a NEW project; it never changes an existing one.

import JSZip from 'jszip';
import { db } from '../db/schema';
import { deleteProject } from '../db/repo';
import { formatDateTime, formatIsoDate } from '../util/dates';
import { splitLabel } from '../util/labels';
import { safeFileName } from '../util/text';

/** Written into backup.json so a restore can check it is reading the right kind of file. */
const FORMAT = 'sitepin-backup';
/**
 * Version 2 added photo labels ("1.5"). Version 1 backups can still be
 * restored: their photos simply have no labels.
 */
const VERSION = 2;

// ---- What backup.json looks like ---------------------------------------------
// The "id" numbers are the ones the rows had on the phone that made the
// backup. They are only used to say which pin belongs to which plan, and so
// on; a restore gives everything fresh ids.

interface BackupContents {
  format: string;
  version: number;
  exportedAt: number;
  project: { name: string; createdAt: number; updatedAt: number; nextPinNumber: number };
  planFiles: Array<{ id: number; fileName: string; pageCount: number; addedAt: number; file: string }>;
  plans: Array<{
    id: number;
    planFileId: number;
    pageIndex: number;
    fileName: string;
    name: string;
    sortOrder: number;
    widthPt: number;
    heightPt: number;
    preview: string;
    labelPrefix?: string;
  }>;
  pins: Array<{
    id: number;
    planId: number;
    number: number;
    x: number;
    y: number;
    note: string;
    createdAt: number;
    updatedAt: number;
  }>;
  photos: Array<{
    pinId: number;
    width: number;
    height: number;
    takenAt: number;
    sortOrder: number;
    file: string;
    preview: string;
    label?: string;
  }>;
}

// ---- Making a backup -----------------------------------------------------------

/**
 * Pack a whole project into a backup file.
 * onProgress is called with a short message as each step starts.
 */
export async function exportBackup(
  projectId: number,
  onProgress: (message: string) => void,
): Promise<{ file: File; exportedAt: number }> {
  const project = await db.projects.get(projectId);
  if (!project) throw new Error('This project no longer exists.');
  const exportedAt = Date.now();

  const zip = new JSZip();
  const contents: BackupContents = {
    format: FORMAT,
    version: VERSION,
    exportedAt,
    project: {
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      nextPinNumber: project.nextPinNumber,
    },
    planFiles: [],
    plans: [],
    pins: [],
    photos: [],
  };

  // The original PDFs.
  onProgress('Backing up the plans…');
  await db.planFiles.where('projectId').equals(projectId).each((planFile) => {
    const file = `plans/${planFile.id} - ${safeFileName(planFile.fileName)}`;
    zip.file(file, planFile.data);
    contents.planFiles.push({
      id: planFile.id,
      fileName: planFile.fileName,
      pageCount: planFile.pageCount,
      addedAt: planFile.addedAt,
      file,
    });
  });

  // The plans (one per PDF page) with their preview pictures.
  await db.plans.where('projectId').equals(projectId).each((plan) => {
    const preview = `previews/plan-${plan.id}.jpg`;
    zip.file(preview, plan.thumb);
    contents.plans.push({
      id: plan.id,
      planFileId: plan.planFileId,
      pageIndex: plan.pageIndex,
      fileName: plan.fileName,
      name: plan.name,
      sortOrder: plan.sortOrder,
      widthPt: plan.widthPt,
      heightPt: plan.heightPt,
      preview,
      labelPrefix: plan.labelPrefix,
    });
  });

  // The pins.
  const pinNumbers = new Map<number, number>(); // pin id -> the number shown on the pin
  await db.pins.where('projectId').equals(projectId).each((pin) => {
    pinNumbers.set(pin.id, pin.number);
    contents.pins.push({
      id: pin.id,
      planId: pin.planId,
      number: pin.number,
      x: pin.x,
      y: pin.y,
      note: pin.note,
      createdAt: pin.createdAt,
      updatedAt: pin.updatedAt,
    });
  });

  // The photos, in the order they are shown, named after their pin.
  const photoIds = await db.photos.where('projectId').equals(projectId).primaryKeys();
  const photosPerPin = new Map<number, number>();
  for (const [index, photoId] of photoIds.entries()) {
    onProgress(`Backing up photo ${index + 1} of ${photoIds.length}…`);
    const photo = await db.photos.get(photoId);
    if (!photo) continue;

    const countForPin = (photosPerPin.get(photo.pinId) ?? 0) + 1;
    photosPerPin.set(photo.pinId, countForPin);
    const pinLabel = String(pinNumbers.get(photo.pinId) ?? 0).padStart(3, '0');
    const file = `photos/Pin ${pinLabel} - photo ${countForPin}.jpg`;
    const preview = `previews/photo-${photo.id}.jpg`;
    zip.file(file, photo.data);
    zip.file(preview, photo.thumb);
    contents.photos.push({
      pinId: photo.pinId,
      width: photo.width,
      height: photo.height,
      takenAt: photo.takenAt,
      sortOrder: photo.sortOrder,
      file,
      preview,
      label: photo.label ?? '',
    });
  }

  zip.file('backup.json', JSON.stringify(contents, null, 2));
  zip.file(
    'README.txt',
    `SitePin backup of the project "${project.name}", made ${formatDateTime(exportedAt)}.\r\n\r\n` +
      'To restore it: open SitePin, and on the list of projects tap "Import backup", then choose this file.\r\n\r\n' +
      'It is also an ordinary zip file: the "photos" folder holds every photo, named by pin number,\r\n' +
      'and the "plans" folder holds the original floor plan PDFs.\r\n',
  );

  // Write the zip. Photos and PDFs are already compressed, so they are just
  // stored as they are, which is quick and uses little memory.
  onProgress('Writing the backup file…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return {
    file: new File([blob], `${safeFileName(project.name)} - SitePin backup ${formatIsoDate(exportedAt)}.zip`, {
      type: 'application/zip',
    }),
    exportedAt,
  };
}

// ---- Restoring a backup ----------------------------------------------------------

/** What a restore reports back, for the "Backup restored" message. */
export interface RestoreResult {
  projectId: number;
  projectName: string;
  planCount: number;
  pinCount: number;
  photoCount: number;
}

/**
 * Read a backup file and create a new project from it.
 * Nothing already on the phone is changed.
 */
export async function importBackup(
  file: Blob,
  onProgress: (message: string) => void,
): Promise<RestoreResult> {
  onProgress('Opening the backup…');
  const notABackup = 'This file is not a SitePin backup.';

  let zip: JSZip;
  let contents: BackupContents;
  try {
    zip = await JSZip.loadAsync(file);
    const list = zip.file('backup.json');
    if (!list) throw new Error(notABackup);
    contents = JSON.parse(await list.async('string')) as BackupContents;
  } catch {
    throw new Error(notABackup);
  }
  if (contents.format !== FORMAT || !contents.project) throw new Error(notABackup);
  if (contents.version > VERSION) {
    throw new Error('This backup was made by a newer version of SitePin. Update the app, then try again.');
  }

  /** Read one file out of the zip as raw bytes. */
  const read = async (path: string): Promise<ArrayBuffer> => {
    const entry = zip.file(String(path));
    if (!entry) throw new Error(`This backup is incomplete: "${path}" is missing.`);
    return entry.async('arraybuffer');
  };

  // The project is created under a temporary name and renamed at the very
  // end. If the phone is interrupted half-way, the half-restored project is
  // easy to recognise (and delete) by its name.
  const now = Date.now();
  const projectName = await unusedProjectName(String(contents.project.name || 'Restored project'));
  const projectId = await db.projects.add({
    name: `${projectName} (restoring…)`,
    createdAt: Number(contents.project.createdAt) || now,
    updatedAt: Number(contents.project.updatedAt) || now,
    // The restored project is exactly what the backup holds, so it counts as backed up.
    lastBackupAt: Number(contents.exportedAt) || null,
    nextPinNumber: 1,
    labelCounters: {},
  });

  try {
    // Old id -> new id, so pins can be re-attached to their plans, and so on.
    const newPlanFileIds = new Map<number, number>();
    const newPlanIds = new Map<number, number>();
    const newPinIds = new Map<number, number>();

    for (const [index, planFile] of (contents.planFiles ?? []).entries()) {
      onProgress(`Restoring PDF ${index + 1} of ${contents.planFiles.length}…`);
      const id = await db.planFiles.add({
        projectId,
        fileName: String(planFile.fileName),
        data: await read(planFile.file),
        pageCount: Number(planFile.pageCount) || 1,
        addedAt: Number(planFile.addedAt) || now,
      });
      newPlanFileIds.set(planFile.id, id);
    }

    for (const plan of contents.plans ?? []) {
      const planFileId = newPlanFileIds.get(plan.planFileId);
      if (planFileId === undefined) continue; // its PDF is not in the backup
      if (!(Number(plan.widthPt) > 0 && Number(plan.heightPt) > 0)) {
        throw new Error('This backup is damaged: a plan has no page size.');
      }
      const id = await db.plans.add({
        projectId,
        planFileId,
        pageIndex: Number(plan.pageIndex) || 0,
        fileName: String(plan.fileName),
        name: String(plan.name),
        sortOrder: Number(plan.sortOrder) || 0,
        widthPt: Number(plan.widthPt),
        heightPt: Number(plan.heightPt),
        thumb: await read(plan.preview),
        labelPrefix: String(plan.labelPrefix ?? ''),
      });
      newPlanIds.set(plan.id, id);
    }

    let highestPinNumber = 0;
    for (const pin of contents.pins ?? []) {
      const planId = newPlanIds.get(pin.planId);
      if (planId === undefined) continue;
      const number = Number(pin.number) || 0;
      highestPinNumber = Math.max(highestPinNumber, number);
      const id = await db.pins.add({
        projectId,
        planId,
        number,
        // Positions are fractions of the page, so they must lie between 0 and 1.
        x: Math.min(Math.max(Number(pin.x) || 0, 0), 1),
        y: Math.min(Math.max(Number(pin.y) || 0, 0), 1),
        note: String(pin.note ?? ''),
        photoLabels: [], // filled in below, as the photos are restored
        createdAt: Number(pin.createdAt) || now,
        updatedAt: Number(pin.updatedAt) || now,
      });
      newPinIds.set(pin.id, id);
    }

    let photoCount = 0;
    const photos = contents.photos ?? [];
    // Photo labels, gathered as the photos are restored: each pin's list of
    // labels, and the highest number used for each prefix.
    const labelsOfPin = new Map<number, string[]>();
    const labelCounters: Record<string, number> = {};
    for (const [index, photo] of photos.entries()) {
      onProgress(`Restoring photo ${index + 1} of ${photos.length}…`);
      const pinId = newPinIds.get(photo.pinId);
      if (pinId === undefined) continue;
      await db.photos.add({
        projectId,
        pinId,
        data: await read(photo.file),
        thumb: await read(photo.preview),
        width: Number(photo.width),
        height: Number(photo.height),
        takenAt: Number(photo.takenAt) || now,
        sortOrder: Number(photo.sortOrder) || 0,
        label: String(photo.label ?? ''),
      });
      photoCount++;

      const parts = splitLabel(String(photo.label ?? ''));
      if (parts) {
        labelsOfPin.set(pinId, [...(labelsOfPin.get(pinId) ?? []), String(photo.label)]);
        labelCounters[parts.prefix] = Math.max(labelCounters[parts.prefix] ?? 0, parts.number);
      }
    }
    for (const [pinId, labels] of labelsOfPin) await db.pins.update(pinId, { photoLabels: labels });

    // Finished: give the project its real name and the right next pin number.
    await db.projects.update(projectId, {
      name: projectName,
      nextPinNumber: Math.max(Number(contents.project.nextPinNumber) || 1, highestPinNumber + 1),
      labelCounters,
    });

    return {
      projectId,
      projectName,
      planCount: newPlanIds.size,
      pinCount: newPinIds.size,
      photoCount,
    };
  } catch (error) {
    // Something went wrong: remove the half-restored project again.
    await deleteProject(projectId);
    throw error;
  }
}

// ---- Small helpers -------------------------------------------------------------------

/** The backup's project name, with "(restored)" added if a project of that name already exists. */
async function unusedProjectName(name: string): Promise<string> {
  const taken = new Set((await db.projects.toArray()).map((project) => project.name));
  if (!taken.has(name)) return name;
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? `${name} (restored)` : `${name} (restored ${attempt})`;
    if (!taken.has(candidate)) return candidate;
  }
}
