// Home screen: the list of projects, and restoring a project from a backup file.

import { el } from '../util/dom';
import { plural } from '../util/text';
import { formatDate } from '../util/dates';
import { navigate } from '../router';
import { header } from '../ui/header';
import { askText, showMessage } from '../ui/dialogs';
import { showBusy } from '../ui/feedback';
import { describeError } from '../util/errors';
import { createProject, listProjects, type ProjectSummary } from '../db/repo';

export function projectListScreen(): HTMLElement {
  const main = el('main', { class: 'screen' });

  /** Ask for a name, create the project, and open it straight away. */
  async function newProject(): Promise<void> {
    const name = await askText({
      title: 'New project',
      placeholder: 'e.g. Block A canopy',
      okLabel: 'Create',
    });
    if (!name) return; // cancelled
    const projectId = await createProject(name);
    navigate(`/project/${projectId}`);
  }

  /**
   * The "Import backup" button. Like "Add plan PDF" it is a file chooser
   * dressed up as a button: tapping it opens the Files app to pick a backup.
   */
  function importButton(): HTMLElement {
    const fileInput = el('input', {
      class: 'visually-hidden',
      type: 'file',
      accept: '.zip,application/zip,application/x-zip-compressed',
      onchange: () => {
        const file = fileInput.files?.[0];
        fileInput.value = ''; // so the same file can be chosen again later
        if (file) void restoreBackup(file);
      },
    });
    return el('label', { class: 'btn btn-navy' }, 'Import backup', fileInput);
  }

  /** Create a new project from a backup file, then open it. */
  async function restoreBackup(file: File): Promise<void> {
    const busy = showBusy('Opening the backup…');
    let restored;
    try {
      const { importBackup } = await import('../backup/backup');
      restored = await importBackup(file, busy.setText);
    } catch (error) {
      busy.close();
      await showMessage('Could not restore the backup', describeError(error));
      await refresh();
      return;
    }
    busy.close();

    await showMessage(
      'Backup restored',
      `"${restored.projectName}" is back, with ${plural(restored.planCount, 'plan')}, ` +
        `${plural(restored.pinCount, 'pin')} and ${plural(restored.photoCount, 'photo')}.`,
    );
    navigate(`/project/${restored.projectId}`);
  }

  /** Load the projects from the database and draw the list. */
  async function refresh(): Promise<void> {
    const projects = await listProjects();

    if (projects.length === 0) {
      main.replaceChildren(
        el(
          'div',
          { class: 'empty' },
          el('p', { class: 'empty-title' }, 'No projects yet'),
          el('p', {}, 'Create one project for each inspection job, then add its floor plan PDFs.'),
          el('p', { class: 'empty-extra' }, 'To bring a project back from a backup file, tap Import backup.'),
        ),
      );
      return;
    }

    main.replaceChildren(
      el('h2', { class: 'section-title' }, 'Projects'),
      el('div', { class: 'list' }, ...projects.map(projectRow)),
    );
  }

  void refresh();

  return el(
    'div',
    { class: 'page' },
    header({ title: 'SitePin', action: { label: 'About', onClick: () => navigate('/about') } }),
    main,
    el(
      'div',
      { class: 'bottom-bar bottom-bar-two' },
      el('button', { class: 'btn', onclick: () => void newProject() }, 'New project'),
      importButton(),
    ),
  );
}

/** One tappable line in the list: name, then "2 plans · 5 pins · 28 Nov 2026". */
function projectRow({ project, planCount, pinCount }: ProjectSummary): HTMLElement {
  return el(
    'div',
    { class: 'row' },
    el(
      'button',
      { class: 'row-main', onclick: () => navigate(`/project/${project.id}`) },
      el(
        'span',
        { class: 'row-text' },
        el('span', { class: 'row-title' }, project.name),
        el(
          'span',
          { class: 'row-sub' },
          `${plural(planCount, 'plan')} · ${plural(pinCount, 'pin')} · ${formatDate(project.createdAt)}`,
        ),
      ),
      el('span', { class: 'row-chevron', 'aria-hidden': 'true' }, '›'),
    ),
  );
}
