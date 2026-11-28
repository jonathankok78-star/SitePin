// Save / load / delete helpers.
// Screens call these functions and never touch the database tables directly,
// so all the rules (e.g. "deleting a plan also deletes its pins") live here.

import Dexie from 'dexie';
import { db, type Photo, type Pin, type Plan, type Project } from './schema';

// ---------------------------------------------------------------- Projects

/** A project plus the counts shown in the project list. */
export interface ProjectSummary {
  project: Project;
  planCount: number;
  pinCount: number;
}

/** All projects, most recently changed first. */
export async function listProjects(): Promise<ProjectSummary[]> {
  const projects = await db.projects.orderBy('updatedAt').reverse().toArray();
  return Promise.all(
    projects.map(async (project) => ({
      project,
      planCount: await db.plans.where('projectId').equals(project.id).count(),
      pinCount: await db.pins.where('projectId').equals(project.id).count(),
    })),
  );
}

export function getProject(id: number): Promise<Project | undefined> {
  return db.projects.get(id);
}

/** Create a project and return its new id. */
export function createProject(name: string): Promise<number> {
  const now = Date.now();
  return db.projects.add({
    name,
    createdAt: now,
    updatedAt: now,
    lastBackupAt: null,
    nextPinNumber: 1,
  });
}

export async function renameProject(id: number, name: string): Promise<void> {
  await db.projects.update(id, { name, updatedAt: Date.now() });
}

/**
 * Record that a backup of the project was made at the given time.
 * (This deliberately leaves "updatedAt" alone: a backup is not a change.)
 */
export async function markBackedUp(id: number, when: number): Promise<void> {
  await db.projects.update(id, { lastBackupAt: when });
}

/** Delete a project and everything in it: PDFs, plans, pins and photos. */
export async function deleteProject(id: number): Promise<void> {
  // A "transaction" means all of these deletes happen together or not at all,
  // so a crash half-way can never leave orphaned data behind.
  await db.transaction('rw', [db.projects, db.planFiles, db.plans, db.pins, db.photos], async () => {
    await db.photos.where('projectId').equals(id).delete();
    await db.pins.where('projectId').equals(id).delete();
    await db.plans.where('projectId').equals(id).delete();
    await db.planFiles.where('projectId').equals(id).delete();
    await db.projects.delete(id);
  });
}

// ------------------------------------------------------------------- Plans

/** A project's plans in list order. */
export function listPlans(projectId: number): Promise<Plan[]> {
  return db.plans
    .where('[projectId+sortOrder]')
    .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
    .toArray();
}

export function getPlan(id: number): Promise<Plan | undefined> {
  return db.plans.get(id);
}

/** The raw bytes of the PDF a plan came from (can be many megabytes). */
export async function getPlanPdf(plan: Plan): Promise<ArrayBuffer | undefined> {
  return (await db.planFiles.get(plan.planFileId))?.data;
}

/** What the import step provides for each page of a new PDF. */
export interface NewPlanPage {
  name: string;
  widthPt: number;
  heightPt: number;
  thumb: ArrayBuffer;
}

/**
 * Save an imported PDF and create one plan per page.
 * Returns the ids of the new plans, in page order.
 */
export function addPlanFile(
  projectId: number,
  fileName: string,
  data: ArrayBuffer,
  pages: NewPlanPage[],
): Promise<number[]> {
  return db.transaction('rw', [db.projects, db.planFiles, db.plans], async () => {
    const now = Date.now();

    const planFileId = await db.planFiles.add({
      projectId,
      fileName,
      data,
      pageCount: pages.length,
      addedAt: now,
    });

    // New plans go at the end of the project's list.
    const lastPlan = await db.plans
      .where('[projectId+sortOrder]')
      .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
      .last();
    let sortOrder = lastPlan ? lastPlan.sortOrder + 1 : 0;

    const planIds: number[] = [];
    for (const [pageIndex, page] of pages.entries()) {
      const planId = await db.plans.add({
        projectId,
        planFileId,
        pageIndex,
        fileName,
        name: page.name,
        sortOrder: sortOrder++,
        widthPt: page.widthPt,
        heightPt: page.heightPt,
        thumb: page.thumb,
      });
      planIds.push(planId);
    }

    await db.projects.update(projectId, { updatedAt: now });
    return planIds;
  });
}

/** Rename several plans at once. Takes a list of [planId, newName] pairs. */
export async function renamePlans(names: Array<[number, string]>): Promise<void> {
  await db.transaction('rw', [db.projects, db.plans], async () => {
    for (const [planId, name] of names) {
      const plan = await db.plans.get(planId);
      if (!plan) continue;
      await db.plans.update(planId, { name });
      await db.projects.update(plan.projectId, { updatedAt: Date.now() });
    }
  });
}

/** How many pins are in a whole project (used to warn before deleting it). */
export function countPinsInProject(projectId: number): Promise<number> {
  return db.pins.where('projectId').equals(projectId).count();
}

/** How many pins are on a plan (used to warn before deleting it). */
export function countPinsOnPlan(planId: number): Promise<number> {
  return db.pins.where('planId').equals(planId).count();
}

/** Delete a plan together with its pins and their photos. */
export async function deletePlan(planId: number): Promise<void> {
  await db.transaction('rw', [db.projects, db.planFiles, db.plans, db.pins, db.photos], async () => {
    const plan = await db.plans.get(planId);
    if (!plan) return;

    const pinIds = await db.pins.where('planId').equals(planId).primaryKeys();
    await db.photos.where('pinId').anyOf(pinIds).delete();
    await db.pins.bulkDelete(pinIds);
    await db.plans.delete(planId);

    // If that was the last page still in use from its PDF, remove the PDF too.
    const pagesLeft = await db.plans.where('planFileId').equals(plan.planFileId).count();
    if (pagesLeft === 0) await db.planFiles.delete(plan.planFileId);

    await db.projects.update(plan.projectId, { updatedAt: Date.now() });
  });
}

// -------------------------------------------------------------------- Pins

/** The pins on one plan, lowest number first. */
export function listPins(planId: number): Promise<Pin[]> {
  return db.pins.where('planId').equals(planId).sortBy('number');
}

/** How many pins each plan of a project has: a lookup from plan id to count. */
export async function countPinsByPlan(projectId: number): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  await db.pins
    .where('projectId')
    .equals(projectId)
    .each((pin) => counts.set(pin.planId, (counts.get(pin.planId) ?? 0) + 1));
  return counts;
}

/**
 * Drop a new pin on a plan. x and y are fractions of the page (0 to 1).
 * The pin takes the project's next number.
 */
export function addPin(plan: Plan, x: number, y: number): Promise<Pin> {
  return db.transaction('rw', [db.projects, db.pins], async () => {
    const project = await db.projects.get(plan.projectId);
    if (!project) throw new Error('This project no longer exists.');

    const now = Date.now();
    const pin = {
      projectId: plan.projectId,
      planId: plan.id,
      number: project.nextPinNumber,
      x,
      y,
      note: '',
      createdAt: now,
      updatedAt: now,
    };
    const id = await db.pins.add(pin);
    await db.projects.update(project.id, {
      nextPinNumber: project.nextPinNumber + 1,
      updatedAt: now,
    });
    return { ...pin, id };
  });
}

/**
 * Take back a pin that was only just dropped (e.g. by an accidental long
 * press). If no newer pin exists, its number is handed back as well, so a
 * slip of the finger does not leave a gap in the numbering.
 */
export async function undoNewPin(pinId: number): Promise<void> {
  await db.transaction('rw', [db.projects, db.pins, db.photos], async () => {
    const pin = await db.pins.get(pinId);
    if (!pin) return;
    await db.photos.where('pinId').equals(pinId).delete();
    await db.pins.delete(pinId);

    const project = await db.projects.get(pin.projectId);
    if (project && project.nextPinNumber === pin.number + 1) {
      await db.projects.update(project.id, { nextPinNumber: pin.number });
    }
  });
}

export async function setPinNote(pinId: number, note: string): Promise<void> {
  await changePin(pinId, { note });
}

/** Move a pin to a new spot on its plan. x and y are fractions of the page (0 to 1). */
export async function movePin(pinId: number, x: number, y: number): Promise<void> {
  await changePin(pinId, { x, y });
}

/**
 * Change some details of a pin. The pin and its project are both marked as
 * changed just now, which is how the app knows a backup is out of date.
 */
async function changePin(pinId: number, changes: Partial<Pin>): Promise<void> {
  await db.transaction('rw', [db.projects, db.pins], async () => {
    const pin = await db.pins.get(pinId);
    if (!pin) return;
    const now = Date.now();
    await db.pins.update(pinId, { ...changes, updatedAt: now });
    await db.projects.update(pin.projectId, { updatedAt: now });
  });
}

/** Delete a pin and its photos. Its number is not given to another pin. */
export async function deletePin(pinId: number): Promise<void> {
  await db.transaction('rw', [db.projects, db.pins, db.photos], async () => {
    const pin = await db.pins.get(pinId);
    if (!pin) return;
    await db.photos.where('pinId').equals(pinId).delete();
    await db.pins.delete(pinId);
    await db.projects.update(pin.projectId, { updatedAt: Date.now() });
  });
}

// ------------------------------------------------------------------ Photos

/**
 * A pin's photos, in the order they were taken.
 * (This loads the full pictures as well as the small previews. That is fine
 * for the handful of photos one pin has.)
 */
export function listPhotos(pinId: number): Promise<Photo[]> {
  return db.photos.where('pinId').equals(pinId).sortBy('sortOrder');
}

/** What the camera step provides for a new photo (see util/photos.ts). */
export interface NewPhoto {
  data: ArrayBuffer;
  thumb: ArrayBuffer;
  width: number;
  height: number;
}

/** Save a photo against a pin. */
export function addPhoto(pin: Pin, photo: NewPhoto): Promise<Photo> {
  return db.transaction('rw', [db.projects, db.pins, db.photos], async () => {
    const now = Date.now();
    const row = {
      ...photo,
      projectId: pin.projectId,
      pinId: pin.id,
      takenAt: now,
      sortOrder: 0,
    };
    const id = await db.photos.add(row);
    // Photos are shown in "sortOrder". Using the photo's own id (which only
    // ever counts upwards) puts each new photo after all earlier ones.
    await db.photos.update(id, { sortOrder: id });
    await db.pins.update(pin.id, { updatedAt: now });
    await db.projects.update(pin.projectId, { updatedAt: now });
    return { ...row, id, sortOrder: id };
  });
}

export async function deletePhoto(photo: Photo): Promise<void> {
  await db.transaction('rw', [db.projects, db.pins, db.photos], async () => {
    const now = Date.now();
    await db.photos.delete(photo.id);
    await db.pins.update(photo.pinId, { updatedAt: now });
    await db.projects.update(photo.projectId, { updatedAt: now });
  });
}
