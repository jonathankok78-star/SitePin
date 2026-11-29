// The full-size photo viewer: one photo filling the screen.
// Pinch or double-tap to zoom, drag to move around, Previous / Next to step
// through the pin's photos, and Delete to remove the one on screen.

import { el } from '../util/dom';
import { formatDateTime } from '../util/dates';
import { jpegUrl } from '../util/objectUrls';
import { askConfirm, openDialog } from '../ui/dialogs';
import type { Photo } from '../db/schema';
import { attachGestures } from '../viewer/gestures';
import { boundedPosition } from '../viewer/zoomMath';

/** Furthest zoom in: 6 times the size at which the whole photo fits the screen. */
const MAX_ZOOM = 6;

/**
 * Show a pin's photos full size, starting with photos[startAt].
 * onDelete is called to actually remove a photo once the user has confirmed.
 * The returned Promise finishes when the viewer is closed.
 */
export async function openPhotoViewer(options: {
  /** Shown in the caption, e.g. "Pin 3". */
  title: string;
  photos: Photo[];
  startAt: number;
  onDelete(photo: Photo): Promise<void>;
}): Promise<void> {
  const photos = [...options.photos]; // our own list, so deleting here is simple
  let index = options.startAt;

  // The view: zoom = 1 means the whole photo just fits; x, y = where the
  // photo's top-left corner sits on the stage, in pixels.
  let zoom = 1;
  let x = 0;
  let y = 0;

  // Temporary addresses for the full-size pictures, made the first time each is shown.
  const addresses = new Map<number, string>();

  await openDialog<true>((close) => {
    const picture = el('img', { class: 'photo-full', alt: '', draggable: 'false' });
    const stage = el('div', { class: 'photo-stage' }, picture);
    const caption = el('p', { class: 'photo-caption' });
    const previous = el('button', { class: 'photo-btn', type: 'button', onclick: () => show(index - 1) }, '‹ Previous');
    const next = el('button', { class: 'photo-btn', type: 'button', onclick: () => show(index + 1) }, 'Next ›');

    /** Size and position the picture to match the current view. */
    function place(): void {
      const photo = photos[index];
      if (!photo || stage.clientWidth === 0) return;
      const fit = Math.min(stage.clientWidth / photo.width, stage.clientHeight / photo.height);
      const width = photo.width * fit * zoom;
      const height = photo.height * fit * zoom;
      x = boundedPosition(x, width, stage.clientWidth);
      y = boundedPosition(y, height, stage.clientHeight);
      // The picture is given its real on-screen size (rather than being
      // stretched), so the browser always draws it as sharply as it can.
      picture.style.width = `${width}px`;
      picture.style.height = `${height}px`;
      picture.style.transform = `translate(${x}px, ${y}px)`;
    }

    /** Change the zoom while keeping the screen point (aboutX, aboutY) over the same spot of the photo. */
    function zoomTo(newZoom: number, aboutX: number, aboutY: number): void {
      newZoom = Math.min(Math.max(newZoom, 1), MAX_ZOOM);
      x = aboutX - (aboutX - x) * (newZoom / zoom);
      y = aboutY - (aboutY - y) * (newZoom / zoom);
      zoom = newZoom;
      place();
    }

    /** Switch to another of the pin's photos. */
    function show(newIndex: number): void {
      const photo = photos[newIndex];
      if (!photo) return;
      index = newIndex;
      zoom = 1;

      let address = addresses.get(photo.id);
      if (!address) {
        address = jpegUrl(photo.data);
        addresses.set(photo.id, address);
      }
      picture.src = address;
      // A labelled photo is known by its label; otherwise by its place in the pin.
      caption.textContent = photo.label
        ? `Photograph ${photo.label} · ${formatDateTime(photo.takenAt)}`
        : `${options.title} · Photo ${index + 1} of ${photos.length} · ${formatDateTime(photo.takenAt)}`;
      previous.disabled = index === 0;
      next.disabled = index === photos.length - 1;
      place();
    }

    async function deleteCurrent(): Promise<void> {
      const photo = photos[index];
      if (!photo) return;
      const confirmed = await askConfirm({
        title: 'Delete this photo?',
        message: 'This cannot be undone.',
        okLabel: 'Delete',
        danger: true,
      });
      if (!confirmed) return;

      await options.onDelete(photo);
      photos.splice(index, 1);
      if (photos.length === 0) close(true); // that was the last one
      else show(Math.min(index, photos.length - 1));
    }

    attachGestures(stage, {
      onStart() {},
      onPan(dx, dy) {
        x += dx;
        y += dy;
        place();
      },
      onZoom(factor, aboutX, aboutY) {
        zoomTo(zoom * factor, aboutX, aboutY);
      },
      onEnd() {},
      onTap: () => false,
      onDoubleTap(tapX, tapY) {
        // Double-tap zooms in; double-tap again shows the whole photo.
        zoomTo(zoom > 1.2 ? 1 : 3, tapX, tapY);
      },
      onLongPress() {},
      onLongPressEnd() {},
    });

    // Lay the picture out once the viewer is on screen, and again whenever
    // its size changes (e.g. the phone is rotated).
    new ResizeObserver(place).observe(stage);
    show(index);

    return [
      el(
        'div',
        { class: 'photo-bar photo-bar-top' },
        el('button', { class: 'photo-btn', type: 'button', onclick: () => close(true) }, '‹ Back'),
        el(
          'button',
          { class: 'photo-btn photo-btn-danger', type: 'button', onclick: () => void deleteCurrent() },
          'Delete',
        ),
      ),
      stage,
      caption,
      el('div', { class: 'photo-bar photo-bar-bottom' }, previous, next),
    ];
  }, 'photo-viewer');
}
