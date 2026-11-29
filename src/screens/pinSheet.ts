// The pin sheet: the panel that slides up from the bottom for one pin.
// It shows the pin's photos, a big "Take photo" button and a note box, and
// (for a pin that already exists) a "More" menu to move or delete the pin.
//
// About the camera: a web app cannot switch the camera on by itself. It can
// only offer a special "file chooser" that the phone answers with its camera
// (that is what capture="environment" asks for: the rear camera). The phone
// hands back one photo each time, so for several photos the button is tapped
// again - it changes to "Take another photo".

import { el } from '../util/dom';
import { plural } from '../util/text';
import { formatDateTime } from '../util/dates';
import { jpegUrl } from '../util/objectUrls';
import { describeError } from '../util/errors';
import { summariseLabels } from '../util/labels';
import { preparePhoto } from '../util/photos';
import { askConfirm, chooseAction, openDialog, showMessage } from '../ui/dialogs';
import type { Photo, Pin } from '../db/schema';
import { addPhoto, deletePhoto, deletePin, listPhotos, setPinNote, undoNewPin } from '../db/repo';
import { openPhotoViewer } from './photoViewer';

export interface PinSheet {
  /**
   * Try to open the camera without waiting for a tap on the button. Phones
   * only allow this in the instant a finger lifts off the screen; if the
   * phone says no, nothing happens and the button is there to tap instead.
   */
  openCamera(): void;
  /**
   * Finishes when the sheet has closed and everything has been saved.
   * The answer is 'move' if the user chose "Move pin", otherwise 'closed'.
   */
  closed: Promise<'move' | 'closed'>;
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
  // The pin's photos, in order, and the preview button shown for each.
  let photos: Photo[] = [];
  const previews = new Map<number, HTMLElement>();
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
    onchange: () => savePhotos(cameraInput),
  });
  const cameraLabelText = el('span', {}, 'Take photo');
  const cameraButton = el('label', { class: 'btn btn-wide btn-camera' }, cameraLabelText, cameraInput);

  // The same kind of chooser without "capture" opens the photo library
  // instead, for photos that were taken with the iPhone's own Camera app.
  const libraryInput = el('input', {
    class: 'visually-hidden',
    type: 'file',
    accept: 'image/*',
    multiple: true,
    onchange: () => savePhotos(libraryInput),
  });
  const libraryButton = el(
    'label',
    { class: 'btn btn-wide btn-plain btn-library' },
    'Choose from photo library',
    libraryInput,
  );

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

  /** Set the camera button's wording to match how many photos there are. */
  function updateCameraLabel(): void {
    cameraLabelText.textContent = photos.length > 0 ? 'Take another photo' : 'Take photo';
  }

  /**
   * The sheet's title: the labels of the pin's photos ("1.5-1.7") when they
   * have labels, otherwise "Pin 3".
   */
  let pinNumber: number | null = null;
  function updateTitle(): void {
    const labels = photos.map((photo) => photo.label ?? '').filter((label) => label !== '');
    if (labels.length > 0) title.textContent = `Photo ${summariseLabels(labels)}`;
    else title.textContent = pinNumber === null ? 'New pin' : `Pin ${pinNumber}`;
  }

  /** Add a photo's preview to the strip. Tapping it opens the photo full size. */
  function showPhoto(photo: Photo): void {
    photos.push(photo);
    const preview = el(
      'button',
      {
        class: 'photo-thumb',
        type: 'button',
        'aria-label': photo.label ? `View photo ${photo.label}` : 'View photo',
        onclick: () => void viewPhoto(photo),
      },
      el('img', { src: jpegUrl(photo.thumb), alt: '' }),
      // The photo's label, if it has one, across the bottom of the preview.
      photo.label && el('span', { class: 'photo-thumb-label' }, photo.label),
    );
    previews.set(photo.id, preview);
    noPhotosYet.remove();
    photoStrip.append(preview);
    photoStrip.scrollLeft = photoStrip.scrollWidth; // keep the newest in view
    updateCameraLabel();
    updateTitle();
    cancelButton?.remove(); // a pin with a photo is no longer "just dropped by mistake"
  }

  /** Open a photo full size. Photos deleted in the viewer disappear from the strip too. */
  async function viewPhoto(photo: Photo): Promise<void> {
    await openPhotoViewer({
      title: title.textContent ?? '',
      photos,
      startAt: photos.indexOf(photo),
      async onDelete(deleted) {
        await deletePhoto(deleted);
        photos = photos.filter((candidate) => candidate.id !== deleted.id);
        previews.get(deleted.id)?.remove();
        previews.delete(deleted.id);
        if (photos.length === 0) photoStrip.append(noPhotosYet);
        updateCameraLabel();
        updateTitle();
      },
    });
  }

  /** Queue up the photo(s) just chosen in a file chooser for saving. */
  function savePhotos(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = ''; // ready for the next time
    for (const file of files) saving = saving.then(() => savePhoto(file));
  }

  async function savePhoto(file: File): Promise<void> {
    cameraLabelText.textContent = 'Saving photo…';
    cameraButton.classList.add('btn-busy');
    libraryButton.classList.add('btn-busy');
    try {
      const pin = await options.pin;
      showPhoto(await addPhoto(pin, await preparePhoto(file)));
    } catch (error) {
      void showMessage('Could not save the photo', describeError(error));
    } finally {
      updateCameraLabel();
      cameraButton.classList.remove('btn-busy');
      libraryButton.classList.remove('btn-busy');
    }
  }

  // Fill in the pin's number, time, note and existing photos once it is known.
  void options.pin
    .then(async (pin) => {
      pinNumber = pin.number;
      updateTitle();
      details.textContent = `${options.planName} · ${formatDateTime(pin.createdAt)}`;
      if (pin.note) noteInput.value = pin.note;
      for (const photo of await listPhotos(pin.id)) showPhoto(photo);
    })
    .catch(() => {
      // If the pin could not be saved, the screen reports it when the sheet closes.
    });

  // ---- Opening and closing ------------------------------------------------

  type Outcome = 'done' | 'cancel' | 'move' | 'deleted';
  let cancelButton: HTMLButtonElement | null = null;

  /** The "More" menu: move or delete the pin. */
  async function moreMenu(close: (outcome: Outcome) => void): Promise<void> {
    const pin = await options.pin;
    const choice = await chooseAction(`Pin ${pin.number}`, [
      { label: 'Move pin', value: 'move' as const },
      { label: 'Delete pin', value: 'delete' as const, danger: true },
    ]);

    if (choice === 'move') close('move');

    if (choice === 'delete') {
      const confirmed = await askConfirm({
        title: `Delete pin ${pin.number}?`,
        message:
          photos.length > 0
            ? `Its ${plural(photos.length, 'photo')} will be deleted too. This cannot be undone.`
            : 'This cannot be undone.',
        okLabel: 'Delete',
        danger: true,
      });
      if (!confirmed) return;
      await saving; // do not delete while a photo is still being saved
      await deletePin(pin.id);
      close('deleted');
    }
  }

  const closed = openDialog<Outcome>((close) => {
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
        el(
          'div',
          { class: 'sheet-heading' },
          title,
          // Moving and deleting are for pins that already exist; a pin that
          // was only just dropped has "Cancel pin" instead.
          !options.isNew &&
            el('button', { class: 'btn btn-plain btn-small', type: 'button', onclick: () => void moreMenu(close) }, 'More'),
        ),
        details,
        photoStrip,
        cameraButton,
        libraryButton,
        noteInput,
        el(
          'div',
          { class: 'dialog-buttons' },
          cancelButton,
          el('button', { class: 'btn btn-navy', type: 'submit' }, 'Done'),
        ),
      ),
    ];
  }, 'sheet pin-sheet').then(async (outcome): Promise<'move' | 'closed'> => {
    await saving; // let a photo that is still being saved finish first
    if (outcome === 'deleted') return 'closed';

    const pin = await options.pin;
    const note = noteInput.value.trim();

    // A brand-new pin is taken back if "Cancel pin" was tapped, or if the
    // sheet was dismissed (tap outside) with no photo and no note - most
    // likely a long-press that was not meant.
    const unwanted =
      options.isNew &&
      photos.length === 0 &&
      (outcome === 'cancel' || (outcome === null && note === ''));
    if (unwanted) await undoNewPin(pin.id);
    else if (note !== pin.note) await setPinNote(pin.id, note);

    return outcome === 'move' ? 'move' : 'closed';
  });

  return {
    openCamera: () => cameraInput.click(),
    closed,
  };
}
