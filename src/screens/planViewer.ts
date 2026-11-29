// The plan viewer screen: one plan filling the screen, with zoom and pan,
// and its numbered pins. Long-press the plan to drop a pin and photograph it;
// tap a pin to see its photos and note, or to move or delete it.
// The button in the bottom-left corner sets the plan's photo labels ("1.5").

import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { el } from '../util/dom';
import { whenLeavingScreen } from '../router';
import { header } from '../ui/header';
import { showMessage } from '../ui/dialogs';
import { showBusy, showToast } from '../ui/feedback';
import { makeLabel } from '../util/labels';
import { plural } from '../util/text';
import type { Pin } from '../db/schema';
import {
  addPin,
  countUnlabelledPhotos,
  getPlan,
  getPlanPdf,
  getProject,
  listPins,
  movePin,
  setLabelPrefix,
} from '../db/repo';
import { describeError } from '../util/errors';
import { closePdf, openPdf } from '../viewer/pdfRender';
import { createPlanView, type PlanView } from '../viewer/planView';
import { askLabelPrefix } from './labelDialog';
import { openPinSheet } from './pinSheet';

// Plans for which the "Photo labels" dialog has already been offered since
// the app was opened, so it does not pop up again every time the plan is viewed.
const offeredLabels = new Set<number>();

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
    // The pin being moved, if "Move pin" was chosen. It is a copy, so the
    // real pin is untouched until Done is tapped.
    let movingPin: Pin | null = null;
    const planName = plan.name;
    const hint = el('p', { class: 'viewer-hint' }, 'Press and hold on the plan to drop a pin');

    /** Draw the pins, showing the one being moved (if any) at its trial position. */
    function drawPins(popId?: number): void {
      const moving = movingPin;
      if (moving) {
        const shown = pins.map((pin) => (pin.id === moving.id ? moving : pin));
        planView.setPins(shown, { movingId: moving.id });
      } else {
        planView.setPins(pins, { popId });
      }
    }

    /** Read the plan's pins from the database again and redraw them. */
    async function refreshPins(popId?: number): Promise<void> {
      pins = await listPins(planId);
      if (hasLeft) return;
      drawPins(popId);
      hint.hidden = pins.length > 0; // the hint is only for a plan with no pins yet
      await updateLabelsButton();
    }

    // ---- Photo labels ---------------------------------------------------------
    // The button in the bottom-left corner shows the label the next photo
    // will get ("Next: 1.7"), or "Photo labels" if labelling is off for this
    // plan. Tapping it opens the dialog for choosing the prefix.

    let labelPrefix = plan.labelPrefix;
    const labelsButton = el('button', { class: 'viewer-labels', onclick: () => void changeLabels() }, 'Photo labels');

    async function updateLabelsButton(): Promise<void> {
      const project = await getProject(projectId);
      labelsButton.textContent =
        labelPrefix && project
          ? `Next: ${makeLabel(labelPrefix, (project.labelCounters[labelPrefix] ?? 0) + 1)}`
          : 'Photo labels';
    }

    /** Open the "Photo labels" dialog and apply what was chosen. */
    async function changeLabels(): Promise<void> {
      const project = await getProject(projectId);
      const latestPlan = await getPlan(planId);
      if (!project || !latestPlan || hasLeft) return;

      const prefix = await askLabelPrefix(latestPlan, project, await countUnlabelledPhotos(planId));
      if (prefix === null) return; // "Not now"

      // Photos already on the plan are numbered at this point, which can take a moment.
      const busy = showBusy('Setting photo labels…');
      try {
        const numbered = await setLabelPrefix(planId, prefix);
        labelPrefix = prefix;
        if (prefix === '') showToast('New photos on this plan will not be labelled');
        else if (numbered > 0) showToast(`${plural(numbered, 'photo')} labelled`);
      } catch (error) {
        void showMessage('Could not set the photo labels', describeError(error));
      } finally {
        busy.close();
      }
      await refreshPins();
    }

    /** Open the sheet for a pin and wait until it is closed. */
    async function showSheet(pin: Promise<Pin>, isNew: boolean, tryCamera: boolean): Promise<void> {
      sheetIsOpen = true;
      let outcome: 'move' | 'closed' = 'closed';
      try {
        const sheet = openPinSheet({ pin, planName, isNew });
        // Straight after a long-press, go directly to the camera if the
        // phone allows it; otherwise the "Take photo" button is waiting.
        if (tryCamera) sheet.openCamera();
        outcome = await sheet.closed;
      } catch (error) {
        void showMessage('Could not save the pin', describeError(error));
      } finally {
        sheetIsOpen = false;
        await refreshPins(); // the pin may have gained photos, or been cancelled or deleted
      }
      if (outcome === 'move') startMoving(await pin);
    }

    // ---- Moving a pin -------------------------------------------------------
    // While a pin is being moved, a bar below the plan explains what to do.
    // Each tap on the plan puts the pin there (zooming and dragging still
    // work, for accuracy); Done keeps the new spot, Cancel puts it back.

    const moveText = el('p', { class: 'move-text' });
    const moveBar = el(
      'div',
      { class: 'viewer-movebar', hidden: true },
      moveText,
      el(
        'div',
        { class: 'dialog-buttons' },
        el('button', { class: 'btn btn-plain', onclick: () => stopMoving(false) }, 'Cancel'),
        el('button', { class: 'btn', onclick: () => stopMoving(true) }, 'Done'),
      ),
    );
    const fitButton = el('button', { class: 'viewer-fit', onclick: () => planView.fit() }, 'Fit');

    function startMoving(pin: Pin): void {
      if (hasLeft) return;
      movingPin = { ...pin };
      moveText.textContent = `Tap the plan where pin ${pin.number} should go`;
      moveBar.hidden = false;
      drawPins();
    }

    async function stopMoving(keep: boolean): Promise<void> {
      const moved = movingPin;
      if (!moved) return;
      movingPin = null;
      moveBar.hidden = true;
      if (keep) await movePin(moved.id, moved.x, moved.y);
      await refreshPins();
    }

    // ---- The screen -----------------------------------------------------------

    // Show the title, the viewing area and the plan's preview picture at once...
    const surface = el('div', { class: 'viewer-surface' });
    const planView = createPlanView(surface, plan, {
      onLongPress(x, y) {
        if (sheetIsOpen || droppedPin || movingPin) return;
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
      onPlanTap(x, y) {
        if (!movingPin) return false; // an ordinary tap: nothing to do here
        // Put the pin being moved where the plan was tapped (if on the page).
        const onThePage = x >= 0 && x <= 1 && y >= 0 && y <= 1;
        if (onThePage) {
          movingPin.x = x;
          movingPin.y = y;
          drawPins();
        }
        return true;
      },
      onPinTap(pinId) {
        const pin = pins.find((candidate) => candidate.id === pinId);
        if (pin && !sheetIsOpen) void showSheet(Promise.resolve(pin), false, false);
      },
    });
    view = planView;
    page.replaceChildren(
      header({ title: plan.name, backTo }),
      el('main', { class: 'viewer' }, surface, hint, labelsButton, fitButton),
      // The move bar sits below the plan rather than on top of it, so no
      // part of the plan is ever hidden underneath it.
      moveBar,
    );
    await refreshPins();
    if (hasLeft) return;

    // A plan that is opened with nothing on it yet is about to be inspected:
    // offer to set its photo labels (once; "Not now" leaves labelling off).
    if (labelPrefix === '' && pins.length === 0 && !offeredLabels.has(planId)) {
      offeredLabels.add(planId);
      void changeLabels();
    }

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
      if (!hasLeft) void showMessage('Could not open this plan', describeError(error));
    }
  }

  void load();
  return page;
}
