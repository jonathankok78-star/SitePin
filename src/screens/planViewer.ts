// The plan viewer screen: one plan filling the screen, with zoom and pan,
// and its numbered pins. Long-press the plan to drop a pin and photograph it;
// tap a pin to see its photos and note.

import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { el } from '../util/dom';
import { whenLeavingScreen } from '../router';
import { header } from '../ui/header';
import { showMessage } from '../ui/dialogs';
import type { Pin } from '../db/schema';
import { addPin, getPlan, getPlanPdf, listPins } from '../db/repo';
import { closePdf, describePdfError, openPdf } from '../viewer/pdfRender';
import { createPlanView, type PlanView } from '../viewer/planView';
import { openPinSheet } from './pinSheet';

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

    // ---- Pins ---------------------------------------------------------------

    let pins: Pin[] = [];
    // A pin dropped by a long-press whose finger is still on the screen.
    let droppedPin: Promise<Pin> | null = null;
    let sheetIsOpen = false;
    const planName = plan.name;
    const hint = el('p', { class: 'viewer-hint' }, 'Press and hold on the plan to drop a pin');

    /** Read the plan's pins from the database again and redraw them. */
    async function refreshPins(newPinId?: number): Promise<void> {
      pins = await listPins(planId);
      if (hasLeft) return;
      planView.setPins(pins, newPinId);
      hint.hidden = pins.length > 0; // the hint is only for a plan with no pins yet
    }

    /** Open the sheet for a pin and wait until it is closed. */
    async function showSheet(pin: Promise<Pin>, isNew: boolean, tryCamera: boolean): Promise<void> {
      sheetIsOpen = true;
      try {
        const sheet = openPinSheet({ pin, planName, isNew });
        // Straight after a long-press, go directly to the camera if the
        // phone allows it; otherwise the "Take photo" button is waiting.
        if (tryCamera) sheet.openCamera();
        await sheet.closed;
      } catch (error) {
        void showMessage('Could not save the pin', error instanceof Error ? error.message : String(error));
      } finally {
        sheetIsOpen = false;
        await refreshPins(); // the pin may have gained photos, or been cancelled
      }
    }

    // ---- The screen -----------------------------------------------------------

    // Show the title, the viewing area and the plan's preview picture at once...
    const surface = el('div', { class: 'viewer-surface' });
    const planView = createPlanView(surface, plan, {
      onLongPress(x, y) {
        if (sheetIsOpen || droppedPin) return;
        // Save the pin straight away, so it appears under the finger...
        droppedPin = addPin(plan, x, y);
        droppedPin.then(
          (pin) => refreshPins(pin.id),
          () => {}, // a failure is reported by showSheet()
        );
      },
      onLongPressEnd(byTouch) {
        // ...and when the finger lifts, open its sheet (and the camera).
        if (!droppedPin) return;
        const pin = droppedPin;
        droppedPin = null;
        void showSheet(pin, true, byTouch);
      },
      onPinTap(pinId) {
        const pin = pins.find((candidate) => candidate.id === pinId);
        if (pin && !sheetIsOpen) void showSheet(Promise.resolve(pin), false, false);
      },
    });
    view = planView;
    page.replaceChildren(
      header({ title: plan.name, backTo }),
      el(
        'main',
        { class: 'viewer' },
        surface,
        hint,
        el('button', { class: 'viewer-fit', onclick: () => planView.fit() }, 'Fit'),
      ),
    );
    await refreshPins();
    if (hasLeft) return;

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
