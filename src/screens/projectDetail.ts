// One project: its list of plans, importing floor plan PDFs, making the PDF
// report, and backing the project up.

import { el } from '../util/dom';
import { plural, withoutPdfExtension } from '../util/text';
import { jpegUrl, releaseObjectUrls } from '../util/objectUrls';
import { goBack, navigate } from '../router';
import { header } from '../ui/header';
import { askConfirm, askText, chooseAction, openDialog, showMessage } from '../ui/dialogs';
import { showBusy, showToast } from '../ui/feedback';
import { fileSize, offerFile } from '../ui/shareDialog';
import { formatDateTime } from '../util/dates';
import { describeError } from '../util/errors';
import { shareOrDownload, willShare } from '../util/share';
import { readPlanPages } from '../viewer/pdfRender';
import type { Plan, Project } from '../db/schema';
import {
  addPlanFile,
  countPinsByPlan,
  countPinsInProject,
  countPinsOnPlan,
  deletePlan,
  deleteProject,
  getProject,
  listPlans,
  markBackedUp,
  renamePlans,
  renameProject,
} from '../db/repo';

export function projectDetailScreen(projectId: number): HTMLElement {
  // The whole screen is redrawn by refresh() after every change. Redrawing
  // everything is simple and plenty fast enough for a list of plans.
  const page = el('div', { class: 'page' });

  // ------------------------------------------------------------ drawing

  async function refresh(): Promise<void> {
    const project = await getProject(projectId);
    releaseObjectUrls(); // free the previous drawing's preview pictures

    if (!project) {
      page.replaceChildren(
        header({ title: 'Not found', backTo: '/' }),
        el('main', { class: 'screen' }, el('p', { class: 'empty' }, 'This project no longer exists.')),
      );
      return;
    }

    const plans = await listPlans(projectId);
    const pinCounts = await countPinsByPlan(projectId);

    page.replaceChildren(
      header({
        title: project.name,
        backTo: '/',
        action: { label: 'More', onClick: () => void projectMenu(project, plans.length) },
      }),
      el(
        'main',
        { class: 'screen' },
        plans.length === 0
          ? el(
              'div',
              { class: 'empty' },
              el('p', { class: 'empty-title' }, 'No plans yet'),
              el('p', {}, 'Add a floor plan PDF from the Files app. Each page becomes one plan that you can name.'),
            )
          : el('h2', { class: 'section-title' }, `Plans (${plans.length})`),
        plans.length > 0 && el(
            'div',
            { class: 'list' },
            ...plans.map((plan) => planRow(plan, pinCounts.get(plan.id) ?? 0)),
          ),
        plans.length > 0 && backupRow(project),
      ),
      el(
        'div',
        { class: 'bottom-bar bottom-bar-two' },
        addPdfButton(),
        el('button', { class: 'btn btn-navy', onclick: () => void chooseReport() }, 'Report'),
      ),
    );
  }

  /** Whether the project's latest changes are in a backup, with a button to make one. */
  function backupRow(project: Project): HTMLElement {
    const last = project.lastBackupAt;
    const [status, tone] =
      last === null
        ? ['Never backed up', 'warn']
        : project.updatedAt > last
          ? [`Changed since the last backup (${formatDateTime(last)})`, 'warn']
          : [`Backed up ${formatDateTime(last)}`, 'good'];
    return el(
      'div',
      { class: 'backup-row' },
      el(
        'div',
        { class: 'row-text' },
        el('span', { class: 'row-title' }, 'Backup'),
        el('span', { class: `backup-status tone-${tone}` }, status),
      ),
      el('button', { class: 'btn btn-plain btn-small', onclick: () => void backUpProject() }, 'Back up now'),
    );
  }

  /** One line in the list: preview picture, name, source page, pin count, and a "..." menu. */
  function planRow(plan: Plan, pinCount: number): HTMLElement {
    return el(
      'div',
      { class: 'row' },
      el(
        'button',
        {
          class: 'row-main',
          onclick: () => navigate(`/project/${projectId}/plan/${plan.id}`),
        },
        el('img', { class: 'thumb', src: jpegUrl(plan.thumb), alt: '' }),
        el(
          'span',
          { class: 'row-text' },
          el('span', { class: 'row-title' }, plan.name),
          el(
            'span',
            { class: 'row-sub' },
            `${plural(pinCount, 'pin')} · Page ${plan.pageIndex + 1} · ${plan.fileName}`,
          ),
        ),
      ),
      el(
        'button',
        {
          class: 'row-more',
          'aria-label': `Options for ${plan.name}`,
          onclick: () => void planMenu(plan),
        },
        '⋯',
      ),
    );
  }

  /**
   * The "Add plan PDF" button. It is really a file chooser dressed up as
   * a button: tapping it opens the iPhone's Files app to pick one or more PDFs.
   */
  function addPdfButton(): HTMLElement {
    const fileInput = el('input', {
      class: 'visually-hidden',
      type: 'file',
      accept: 'application/pdf,.pdf',
      multiple: true,
      onchange: () => {
        const files = Array.from(fileInput.files ?? []);
        fileInput.value = ''; // so the same file can be chosen again later
        if (files.length > 0) void importPdfs(files);
      },
    });
    return el('label', { class: 'btn' }, 'Add plan PDF', fileInput);
  }

  // ---------------------------------------------------------- importing

  async function importPdfs(files: File[]): Promise<void> {
    const busy = showBusy('Reading PDF…');
    const newPlanIds: number[] = [];
    const problems: string[] = [];

    try {
      for (const file of files) {
        try {
          busy.setText(`Reading ${file.name}…`);
          const data = await file.arrayBuffer();

          // Work out each page's size and preview picture...
          const pages = await readPlanPages(data, (done, total) =>
            busy.setText(`${file.name}: page ${done} of ${total}`),
          );

          // ...then save the PDF and one plan per page. Starting names come
          // from the file name; the user is asked for better ones just below.
          const baseName = withoutPdfExtension(file.name);
          const planIds = await addPlanFile(
            projectId,
            file.name,
            data,
            pages.map((page, index) => ({
              ...page,
              name: pages.length === 1 ? baseName : `${baseName} p${index + 1}`,
            })),
          );
          newPlanIds.push(...planIds);
        } catch (error) {
          // One bad file should not stop the others from importing.
          problems.push(`${file.name}: ${describeError(error)}`);
        }
      }
    } finally {
      busy.close();
    }

    await refresh();
    if (problems.length > 0) await showMessage('Could not import', problems.join('\n\n'));
    if (newPlanIds.length > 0) {
      await nameNewPlans(newPlanIds);
      await refresh();
    }
  }

  /** After an import: one dialog listing the new pages, each with a name box. */
  async function nameNewPlans(planIds: number[]): Promise<void> {
    const plans = (await listPlans(projectId)).filter((plan) => planIds.includes(plan.id));

    const newNames = await openDialog<Array<[number, string]>>((close) => {
      const rows = plans.map((plan) => {
        const input = el('input', {
          class: 'text-input',
          type: 'text',
          value: plan.name,
          maxlength: 80,
          autocomplete: 'off',
          autocapitalize: 'sentences',
          enterkeyhint: 'done',
          'aria-label': `Name for page ${plan.pageIndex + 1}`,
          // Tapping a box selects its text, so typing replaces the starting name.
          onfocus: () => input.select(),
        });
        return { plan, input };
      });

      return [
        el(
          'form',
          {
            onsubmit: (event: Event) => {
              event.preventDefault();
              // A box left empty keeps the name it started with.
              close(rows.map(({ plan, input }) => [plan.id, input.value.trim() || plan.name]));
            },
          },
          el('h2', { class: 'dialog-title' }, plans.length === 1 ? 'Name this plan' : 'Name each plan'),
          el('p', { class: 'dialog-message' }, 'For example "Level 3" or "Roof". You can rename them later.'),
          el(
            'div',
            { class: 'name-list' },
            ...rows.map(({ plan, input }) =>
              el(
                'div',
                { class: 'name-row' },
                el('img', { class: 'thumb', src: jpegUrl(plan.thumb), alt: '' }),
                input,
              ),
            ),
          ),
          el(
            'div',
            { class: 'dialog-buttons' },
            el('button', { class: 'btn btn-plain', type: 'button', onclick: () => close(null) }, 'Skip'),
            el('button', { class: 'btn', type: 'submit' }, 'Save names'),
          ),
        ),
      ];
    });

    if (newNames) await renamePlans(newNames);
  }

  // ------------------------------------------------------------- report

  /** The "Report" button: ask which kind of report to make. */
  async function chooseReport(): Promise<void> {
    const kind = await chooseAction('Make a report', [
      { label: 'PDF report', value: 'pdf' as const },
      { label: 'Word report (.docx)', value: 'word' as const },
    ]);
    if (kind) await exportReport(kind);
  }

  /**
   * Build a report, then offer to share it.
   *   PDF:  the plans with their pins, then photo pages. Ready to send as it is.
   *   Word: laid out like an inspection report, for finishing in Microsoft Word.
   */
  async function exportReport(kind: 'pdf' | 'word'): Promise<void> {
    if ((await countPinsInProject(projectId)) === 0) {
      await showMessage(
        'Nothing to report yet',
        'Open a plan, then press and hold on it to drop a pin. The report shows every pin with its photos.',
      );
      return;
    }

    const busy = showBusy('Building the report…');
    let file: File;
    let contents: string; // e.g. "6 pages", shown in the "Report ready" dialog
    let preview: () => Promise<void>; // what the Preview button does
    try {
      // The report-making code (and the library it uses) is only loaded at
      // this point, so it does not slow down opening the app.
      if (kind === 'pdf') {
        const { buildReport } = await import('../report/buildReport');
        const report = await buildReport(projectId, busy.setText);
        const pdfFile = new File([report.bytes as BlobPart], report.fileName, { type: 'application/pdf' });
        file = pdfFile;
        contents = plural(report.pageCount, 'page');
        preview = async () => (await import('./reportPreview')).previewPdfReport(pdfFile);
      } else {
        const { buildWordReport } = await import('../report/buildWordReport');
        const report = await buildWordReport(projectId, busy.setText);
        file = report.file;
        contents = `${plural(report.planCount, 'plan')}, ${plural(report.photoCount, 'photo')}`;
        preview = async () => (await import('./reportPreview')).previewWordReport(report.plans, report.groups);
      }
    } catch (error) {
      busy.close();
      await showMessage('Could not build the report', describeError(error));
      return;
    }
    busy.close();

    await offerFile({
      title: 'Report ready',
      details: `${contents} · ${fileSize(file)}\n${file.name}`,
      file,
      noun: 'report',
      preview,
    });
  }

  // ------------------------------------------------------------- backup

  /**
   * Pack the whole project into one backup file and hand it to the share
   * sheet (on a laptop: download it).
   */
  async function backUpProject(): Promise<void> {
    const busy = showBusy('Backing up…');
    let backup: { file: File; exportedAt: number };
    try {
      // Like the report, the backup code (and the JSZip library) is loaded only when needed.
      const { exportBackup } = await import('../backup/backup');
      backup = await exportBackup(projectId, busy.setText);
    } catch (error) {
      busy.close();
      await showMessage('Could not make the backup', describeError(error));
      return;
    }
    busy.close();

    // Go straight to the share sheet. If making the file took so long that
    // the phone no longer accepts the original tap, ask for one more tap.
    let saved = false;
    try {
      const outcome = await shareOrDownload(backup.file);
      saved =
        outcome === 'not-allowed'
          ? await offerFile({
              title: 'Backup ready',
              details: `${fileSize(backup.file)}\n${backup.file.name}`,
              file: backup.file,
              noun: 'backup',
            })
          : outcome === 'done';
    } catch (error) {
      await showMessage('Could not share the backup', describeError(error));
    }

    if (saved) {
      await markBackedUp(projectId, backup.exportedAt);
      showToast(willShare(backup.file) ? 'Backup shared' : 'Backup saved to Downloads');
    } else {
      showToast('The backup was not saved');
    }
    await refresh();
  }

  // -------------------------------------------------------------- menus

  /** The "..." menu on a plan: rename or delete it. */
  async function planMenu(plan: Plan): Promise<void> {
    const choice = await chooseAction(plan.name, [
      { label: 'Rename plan', value: 'rename' as const },
      { label: 'Delete plan', value: 'delete' as const, danger: true },
    ]);

    if (choice === 'rename') {
      const name = await askText({ title: 'Rename plan', value: plan.name, okLabel: 'Save' });
      if (name) await renamePlans([[plan.id, name]]);
    }

    if (choice === 'delete') {
      const pinCount = await countPinsOnPlan(plan.id);
      const confirmed = await askConfirm({
        title: `Delete "${plan.name}"?`,
        message:
          pinCount > 0
            ? `Its ${plural(pinCount, 'pin')} and their photos will be deleted too. This cannot be undone.`
            : 'This cannot be undone.',
        okLabel: 'Delete',
        danger: true,
      });
      if (confirmed) await deletePlan(plan.id);
    }

    await refresh();
  }

  /** The "More" menu in the title bar: back up, rename or delete the whole project. */
  async function projectMenu(project: Project, planCount: number): Promise<void> {
    const choice = await chooseAction(project.name, [
      { label: 'Back up project', value: 'backup' as const },
      { label: 'Rename project', value: 'rename' as const },
      { label: 'Delete project', value: 'delete' as const, danger: true },
    ]);

    if (choice === 'backup') await backUpProject();

    if (choice === 'rename') {
      const name = await askText({ title: 'Rename project', value: project.name, okLabel: 'Save' });
      if (name) await renameProject(project.id, name);
      await refresh();
    }

    if (choice === 'delete') {
      const pinCount = await countPinsInProject(project.id);
      // Say so if deleting would lose work that is in no backup.
      const notBackedUp =
        planCount > 0 && (project.lastBackupAt === null || project.updatedAt > project.lastBackupAt);
      const confirmed = await askConfirm({
        title: `Delete "${project.name}"?`,
        message:
          `This removes its ${plural(planCount, 'plan')}, ${plural(pinCount, 'pin')} ` +
          'and all photos from this phone. This cannot be undone.' +
          (notBackedUp ? '\n\nIts latest changes are NOT in any backup.' : ''),
        okLabel: 'Delete project',
        danger: true,
      });
      if (confirmed) {
        await deleteProject(project.id);
        goBack('/'); // back to the project list
      }
    }
  }

  void refresh();
  return page;
}
