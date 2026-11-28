// The pin sheet: the panel that slides up from the bottom for one pin.
// It shows the pin's photos, a big "Take photo" button and a note box.
//
// About the camera: a web app cannot switch the camera on by itself. It can
// only offer a special "file chooser" that the phone answers with its camera
// (that is what capture="environment" asks for: the rear camera). The phone
// hands back one photo each time, so for several photos the button is tapped
// again - it changes to "Take another photo".

import { el } from '../util/dom';
import { formatDateTime } from '../util/dates';
import { jpegUrl } from '../util/objectUrls';
import { preparePhoto } from '../util/photos';
import { openDialog, showMessage } from '../ui/dialogs';
import type { Photo, Pin } from '../db/schema';
import { addPhoto, listPhotos, setPinNote, undoNewPin } from '../db/repo';

export interface PinSheet {
  /**
   * Try to open the camera without waiting for a tap on the button. Phones
   * only allow this in the instant a finger lifts off the screen; if the
   * phone says no, nothing happens and the button is there to tap instead.
   */
  openCamera(): void;
  /** Finishes when the sheet has closed and everything has been saved. */
  closed: Promise<void>;
}

export function openPinSheet(options: {
  /**
   * The pin. For a pin dropped a moment ago this may still be on its way
   * into the database, which is why it is a Promise ("arrives shortly").
   */
  pin: Promise<Pin>;
  planName: string;
  /** True for a pin that was just dropped: it can still be cancelled. */
  isNew: boolean;
}): PinSheet {
  let photoCount = 0;
  // Photos are saved one after another; this keeps track of the queue so the
  // sheet can wait for the last one before it finishes closing.
  let saving: Promise<void> = Promise.resolve();

  // ---- The parts of the sheet ---------------------------------------------

  const title = el('h2', { class: 'dialog-title' }, 'New pin');
  const details = el('p', { class: 'dialog-message' }, options.planName);
  const noPhotosYet = el('p', { class: 'photo-strip-empty' }, 'No photos yet');
  const photoStrip = el('div', { class: 'photo-strip' }, noPhotosYet);

  const cameraInput = el('input', {
    class: 'visually-hidden',
    type: 'file',
    accept: 'image/*',
    capture: 'environment', // rear camera
    onchange: () => {
      const file = cameraInput.files?.[0];
      cameraInput.value = ''; // ready for the next photo
      if (file) saving = saving.then(() => savePhoto(file));
    },
  });
  const cameraLabelText = el('span', {}, 'Take photo');
  const cameraButton = el('label', { class: 'btn btn-wide btn-camera' }, cameraLabelText, cameraInput);

  const noteInput = el('input', {
    class: 'text-input',
    type: 'text',
    placeholder: 'Note (optional)',
    maxlength: 200,
    autocomplete: 'off',
    autocapitalize: 'sentences',
    enterkeyhint: 'done',
    'aria-label': 'Note',
  });

  // ---- Photos -------------------------------------------------------------

  function showPhoto(photo: Photo): void {
    noPhotosYet.remove();
    photoStrip.append(el('img', { class: 'photo-thumb', src: jpegUrl(photo.thumb), alt: '' }));
    photoStrip.scrollLeft = photoStrip.scrollWidth; // keep the newest in view
    photoCount++;
    cameraLabelText.textContent = 'Take another photo';
    cancelButton?.remove(); // a pin with a photo is no longer "just dropped by mistake"
  }

  async function savePhoto(file: File): Promise<void> {
    cameraLabelText.textContent = 'Saving photo…';
    cameraButton.classList.add('btn-busy');
    try {
      const pin = await options.pin;
      showPhoto(await addPhoto(pin, await preparePhoto(file)));
    } catch (error) {
      cameraLabelText.textContent = photoCount > 0 ? 'Take another photo' : 'Take photo';
      const outOfSpace = error instanceof Error && error.name === 'QuotaExceededError';
      void showMessage(
        'Could not save the photo',
        outOfSpace
          ? 'The phone is out of storage space for SitePin.'
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      cameraButton.classList.remove('btn-busy');
    }
  }

  // Fill in the pin's number, time, note and existing photos once it is known.
  void options.pin.then(async (pin) => {
    title.textContent = `Pin ${pin.number}`;
    details.textContent = `${options.planName} · ${formatDateTime(pin.createdAt)}`;
    if (pin.note) noteInput.value = pin.note;
    for (const photo of await listPhotos(pin.id)) showPhoto(photo);
  }).catch(() => {
    // If the pin could not be saved, the screen reports it when the sheet closes.
  });

  // ---- Opening and closing ------------------------------------------------

  let cancelButton: HTMLButtonElement | null = null;

  const closed = openDialog<'done' | 'cancel'>((close) => {
    if (options.isNew) {
      cancelButton = el(
        'button',
        { class: 'btn btn-plain', type: 'button', onclick: () => close('cancel') },
        'Cancel pin',
      );
    }
    return [
      el(
        'form',
        {
          // Runs for both the Done button and the keyboard's "Done" key.
          onsubmit: (event: Event) => {
            event.preventDefault();
            close('done');
          },
        },
        title,
        details,
        photoStrip,
        cameraButton,
        noteInput,
        el(
          'div',
          { class: 'dialog-buttons' },
          cancelButton,
          el('button', { class: 'btn btn-navy', type: 'submit' }, 'Done'),
        ),
      ),
    ];
  }, 'sheet pin-sheet').then(async (result) => {
    await saving; // let a photo that is still being saved finish first
    const pin = await options.pin;
    const note = noteInput.value.trim();

    // A brand-new pin is taken back if "Cancel pin" was tapped, or if the
    // sheet was dismissed (tap outside) with no photo and no note - most
    // likely a long-press that was not meant.
    const unwanted =
      options.isNew && photoCount === 0 && (result === 'cancel' || (result === null && note === ''));
    if (unwanted) await undoNewPin(pin.id);
    else if (note !== pin.note) await setPinNote(pin.id, note);
  });

  return {
    openCamera: () => cameraInput.click(),
    closed,
  };
}
