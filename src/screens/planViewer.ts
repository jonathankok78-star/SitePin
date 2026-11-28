// The plan viewer screen: one plan filling the screen, with zoom and pan.
// (Pins are added on top of this in Stage 3.)

import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { el } from '../util/dom';
import { whenLeavingScreen } from '../router';
import { header } from '../ui/header';
import { showMessage } from '../ui/dialogs';
import { getPlan, getPlanPdf } from '../db/repo';
import { closePdf, describePdfError, openPdf } from '../viewer/pdfRender';
import { createPlanView, type PlanView } from '../viewer/planView';

export function planViewerScreen(projectId: number, planId: number): HTMLElement {
  const backTo = `/project/${projectId}`;
  const page = el('div', { class: 'page viewer-page' }, header({ title: 'Plan', backTo }));

  let view: PlanView | null = null;
  let pdf: PDFDocumentProxy | null = null;
  let hasLeft = false;

  // When the user goes back: stop drawing and free the memory the PDF uses.
  whenLeavingScreen(() => {
    hasLeft = true;
    view?.close();
    if (pdf) void closePdf(pdf);
  });

  async function load(): Promise<void> {
    const plan = await getPlan(planId);
    if (hasLeft) return;

    if (!plan || plan.projectId !== projectId) {
      page.replaceChildren(
        header({ title: 'Not found', backTo }),
        el('main', { class: 'screen' }, el('p', { class: 'empty' }, 'This plan no longer exists.')),
      );
      return;
    }

    // Show the title, the viewing area and the plan's preview picture at once...
    const surface = el('div', { class: 'viewer-surface' });
    const planView = createPlanView(surface, plan);
    view = planView;
    page.replaceChildren(
      header({ title: plan.name, backTo }),
      el(
        'main',
        { class: 'viewer' },
        surface,
        el('button', { class: 'viewer-fit', onclick: () => planView.fit() }, 'Fit'),
      ),
    );

    // ...then open the PDF itself, which can take a moment for a big drawing.
    try {
      const data = await getPlanPdf(plan);
      if (!data) throw new Error('The PDF for this plan is missing from the phone.');
      const opened = await openPdf(data);
      if (hasLeft) {
        void closePdf(opened); // the user went back while it was opening
        return;
      }
      pdf = opened;
      planView.showPage(await opened.getPage(plan.pageIndex + 1));
    } catch (error) {
      if (!hasLeft) void showMessage('Could not open this plan', describePdfError(error));
    }
  }

  void load();
  return page;
}
