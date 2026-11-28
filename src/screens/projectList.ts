// Home screen: the list of projects.

import { el } from '../util/dom';
import { plural } from '../util/text';
import { formatDate } from '../util/dates';
import { navigate } from '../router';
import { header } from '../ui/header';
import { askText } from '../ui/dialogs';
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
      { class: 'bottom-bar' },
      el('button', { class: 'btn btn-wide', onclick: () => void newProject() }, 'New project'),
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
