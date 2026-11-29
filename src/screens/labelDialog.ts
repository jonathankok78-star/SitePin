// The "Photo labels" dialog: choosing the prefix for a plan's photo labels.
//
// Labels look like "1.5": the prefix is typed here once for each plan
// (normally the floor level), and the number after the dot then runs up by
// itself with every photo added to that plan.

import { el } from '../util/dom';
import { cleanPrefix, guessPrefix, makeLabel } from '../util/labels';
import { plural } from '../util/text';
import { openDialog } from '../ui/dialogs';
import type { Plan, Project } from '../db/schema';

/**
 * Ask for the plan's label prefix.
 * Answers the prefix to use, '' to switch labelling off for this plan, or
 * null if the dialog was cancelled.
 *
 * unlabelledCount = how many photos already on the plan have no label yet
 * (they will be numbered as soon as a prefix is saved).
 */
export function askLabelPrefix(
  plan: Plan,
  project: Project,
  unlabelledCount: number,
): Promise<string | null> {
  return openDialog<string>((close) => {
    const input = el('input', {
      class: 'text-input',
      type: 'text',
      // Start with the current prefix, or a guess from the plan's name ("Level 3" -> 3).
      value: plan.labelPrefix || guessPrefix(plan.name),
      placeholder: 'e.g. 1',
      maxlength: 6,
      autocomplete: 'off',
      autocapitalize: 'characters',
      enterkeyhint: 'done',
      'aria-label': 'Label prefix',
    });
    const nextLine = el('p', { class: 'dialog-info' });
    const existingLine = el('p', { class: 'dialog-info-quiet' });

    /** Show what the labels will be for the prefix typed so far. */
    const preview = () => {
      const prefix = cleanPrefix(input.value);
      if (prefix === '') {
        nextLine.textContent = 'Type a prefix to see the next label.';
        existingLine.textContent = '';
        return;
      }
      // Numbers carry on from the highest one already used with this prefix
      // anywhere in the project.
      const used = project.labelCounters[prefix] ?? 0;
      if (unlabelledCount > 0) {
        const first = makeLabel(prefix, used + 1);
        const last = makeLabel(prefix, used + unlabelledCount);
        existingLine.textContent =
          unlabelledCount === 1
            ? `The photo already on this plan becomes ${first}.`
            : `The ${plural(unlabelledCount, 'photo')} already on this plan become ${first} to ${last}.`;
      } else {
        existingLine.textContent = used > 0 ? `${makeLabel(prefix, used)} is the last one used so far.` : '';
      }
      nextLine.textContent = `Next new photo: ${makeLabel(prefix, used + unlabelledCount + 1)}`;
    };
    input.addEventListener('input', preview);
    preview();

    // Select the text once the dialog is on screen, so typing replaces it.
    queueMicrotask(() => {
      input.focus();
      input.select();
    });

    return [
      el(
        'form',
        {
          onsubmit: (event: Event) => {
            event.preventDefault();
            const prefix = cleanPrefix(input.value);
            if (prefix) close(prefix);
            else input.focus(); // nothing usable typed: keep the dialog open
          },
        },
        el('h2', { class: 'dialog-title' }, 'Photo labels'),
        el(
          'p',
          { class: 'dialog-message' },
          `Photos on "${plan.name}" are numbered prefix.1, prefix.2 and so on. ` +
            'Use the floor level as the prefix: 1 for the 1st storey, R for the roof.',
        ),
        input,
        nextLine,
        existingLine,
        el(
          'div',
          { class: 'dialog-buttons' },
          el('button', { class: 'btn btn-plain', type: 'button', onclick: () => close(null) }, 'Not now'),
          el('button', { class: 'btn', type: 'submit' }, plan.labelPrefix ? 'Save' : 'Start labelling'),
        ),
        // Only offered when labelling is already on for this plan.
        plan.labelPrefix !== '' &&
          el(
            'button',
            { class: 'dialog-link', type: 'button', onclick: () => close('') },
            'Stop labelling new photos on this plan',
          ),
      ),
    ];
  });
}
