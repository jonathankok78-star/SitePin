// One project: its list of plans, and importing floor plan PDFs.

import { el } from '../util/dom';
import { plural, withoutPdfExtension } from '../util/text';
import { jpegUrl, releaseObjectUrls } from '../util/objectUrls';
import { goBack, navigate } from '../router';
import { header } from '../ui/header';
import { askConfirm, askText, chooseAction, openDialog, showMessage } from '../ui/dialogs';
import { showBusy } from '../ui/feedback';
import { describePdfError, readPlanPages } from '../viewer/pdfRender';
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
      ),
      el('div', { class: 'bottom-bar' }, addPdfButton()),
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
   * The "Add floor plan PDF" button. It is really a file chooser dressed up as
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
    return el('label', { class: 'btn btn-wide' }, 'Add floor plan PDF', fileInput);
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
          problems.push(`${file.name}: ${describePdfError(error)}`);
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

  /** The "More" menu in the title bar: rename or delete the whole project. */
  async function projectMenu(project: Project, planCount: number): Promise<void> {
    const choice = await chooseAction(project.name, [
      { label: 'Rename project', value: 'rename' as const },
      { label: 'Delete project', value: 'delete' as const, danger: true },
    ]);

    if (choice === 'rename') {
      const name = await askText({ title: 'Rename project', value: project.name, okLabel: 'Save' });
      if (name) await renameProject(project.id, name);
      await refresh();
    }

    if (choice === 'delete') {
      const pinCount = await countPinsInProject(project.id);
      const confirmed = await askConfirm({
        title: `Delete "${project.name}"?`,
        message:
          `This removes its ${plural(planCount, 'plan')}, ${plural(pinCount, 'pin')} ` +
          'and all photos from this phone. This cannot be undone.',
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
