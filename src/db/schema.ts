// The database: what SitePin stores on the phone, and in what shape.
//
// Data lives in IndexedDB (the browser's built-in on-device database).
// Dexie is a small library that makes IndexedDB pleasant to use.
//
// There are five tables: projects, the imported PDFs, plans (one per PDF
// page), pins and photos.
//
// Conventions:
//  - every row has a numeric "id" that the database assigns automatically
//  - dates are stored as a number: milliseconds since 1 Jan 1970 (Date.now())
//  - files and images are stored as raw bytes (ArrayBuffer), which is the most
//    reliable way to keep binary data in Safari's IndexedDB

import Dexie, { type EntityTable } from 'dexie';

/** One inspection job, e.g. "Block A canopy". */
export interface Project {
  id: number;
  name: string;
  createdAt: number;
  /** Changes whenever anything in the project changes; newest is listed first. */
  updatedAt: number;
  /** When a backup was last exported (null = never). Used from Stage 6. */
  lastBackupAt: number | null;
  /**
   * The number the next new pin will get. A deleted pin's number is never
   * reused; only a pin cancelled straight after being dropped hands its number back.
   */
  nextPinNumber: number;
  /**
   * Photo labels look like "1.5": a prefix, a dot, and a number that runs up
   * by itself. This remembers, for each prefix used in the project, the
   * highest number given out so far - e.g. { "1": 12, "R": 3 }.
   */
  labelCounters: Record<string, number>;
}

/** One imported PDF file, kept exactly as it was imported. */
export interface PlanFile {
  id: number;
  projectId: number;
  fileName: string;
  /** The original PDF bytes (needed later to draw the report at full quality). */
  data: ArrayBuffer;
  pageCount: number;
  addedAt: number;
}

/** One page of a PDF = one plan / level. */
export interface Plan {
  id: number;
  projectId: number;
  planFileId: number;
  /** Which page of the PDF: 0 = first page. */
  pageIndex: number;
  /**
   * Name of the PDF this page came from. It is copied here (as well as being
   * on the PlanFile) so that lists can show it without loading the whole PDF.
   */
  fileName: string;
  /** The name you give it, e.g. "Level 3". */
  name: string;
  /** Position in the project's list of plans (lowest first). */
  sortOrder: number;
  /** Page size in PDF points (1 point = 1/72 inch), as seen upright on screen. */
  widthPt: number;
  heightPt: number;
  /** Small JPEG preview picture for lists. */
  thumb: ArrayBuffer;
  /**
   * The prefix for labelling new photos on this plan, usually the floor
   * level ("1", "2", "R"...). Empty = photo labelling is not switched on.
   */
  labelPrefix: string;
}

/** One numbered pin on a plan. */
export interface Pin {
  id: number;
  projectId: number;
  planId: number;
  /** The number shown on the pin. */
  number: number;
  /**
   * Position as a fraction of the page: x = 0 is the left edge, 1 the right;
   * y = 0 is the top edge, 1 the bottom. Because it is a fraction of the
   * drawing (not screen pixels), the pin stays on the same spot at any zoom.
   */
  x: number;
  y: number;
  note: string;
  /**
   * The labels of this pin's photos, in order, e.g. ["1.5", "1.6"]. Kept
   * here (as well as on each photo) so the plan can show them without
   * loading the photos themselves.
   */
  photoLabels: string[];
  createdAt: number;
  updatedAt: number;
}

/** One photo belonging to a pin. */
export interface Photo {
  id: number;
  projectId: number;
  pinId: number;
  /** The compressed JPEG. */
  data: ArrayBuffer;
  /** Small JPEG preview. */
  thumb: ArrayBuffer;
  width: number;
  height: number;
  takenAt: number;
  sortOrder: number;
  /** The photo's label, e.g. "1.5". Empty or missing = not labelled. */
  label?: string;
}

// "EntityTable<Project, 'id'>" means: a table of Projects whose key is "id",
// and "id" may be left out when adding a new row (the database fills it in).
export const db = new Dexie('sitepin') as Dexie & {
  projects: EntityTable<Project, 'id'>;
  planFiles: EntityTable<PlanFile, 'id'>;
  plans: EntityTable<Plan, 'id'>;
  pins: EntityTable<Pin, 'id'>;
  photos: EntityTable<Photo, 'id'>;
};

// Only the fields we SEARCH or SORT by are listed here ("indexes").
// "++id" = auto-numbered key. All other fields are still saved.
// "[projectId+sortOrder]" lets us fetch a project's plans already in order.
const TABLES = {
  projects: '++id, updatedAt',
  planFiles: '++id, projectId',
  plans: '++id, projectId, planFileId, [projectId+sortOrder]',
  pins: '++id, projectId, planId',
  photos: '++id, projectId, pinId',
};
db.version(1).stores(TABLES);

// Version 2 added photo labels. The tables are the same; projects, plans and
// pins saved by the earlier version are simply given the new (empty) fields.
// This runs once on each phone, the first time the updated app opens.
db.version(2)
  .stores(TABLES)
  .upgrade(async (old) => {
    await old.table('projects').toCollection().modify((project) => {
      project.labelCounters ??= {};
    });
    await old.table('plans').toCollection().modify((plan) => {
      plan.labelPrefix ??= '';
    });
    await old.table('pins').toCollection().modify((pin) => {
      pin.photoLabels ??= [];
    });
  });
