// Save / load / delete helpers.
// Screens call these functions and never touch the database tables directly,
// so all the rules (e.g. "deleting a plan also deletes its pins") live here.

import Dexie from 'dexie';
import { db, type Plan, type Project } from './schema';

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
  await db.transaction('rw', [db.plans], async () => {
    for (const [planId, name] of names) {
      await db.plans.update(planId, { name });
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
