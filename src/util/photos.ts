// Getting a photo from the camera ready to store.
//
// An iPhone photo is about 12 megapixels and 3-5 MB. That is far more than a
// report needs, and hundreds of them would fill the phone's storage for
// SitePin. So each photo is shrunk in the browser before it is saved:
//   - the photo itself: longest side 2048 pixels, about 0.5 MB
//   - a small preview:  longest side 320 pixels, for lists

import type { NewPhoto } from '../db/repo';
import { canvasToJpeg, freeCanvas } from './canvas';

const PHOTO_MAX_SIDE = 2048;
const PHOTO_QUALITY = 0.8; // JPEG quality, 0 to 1
const PREVIEW_MAX_SIDE = 320;
const PREVIEW_QUALITY = 0.7;

/** Shrink a photo file from the camera into the two pictures SitePin stores. */
export async function preparePhoto(file: Blob): Promise<NewPhoto> {
  const picture = await openPicture(file);
  const photo = shrink(picture, picture.naturalWidth, picture.naturalHeight, PHOTO_MAX_SIDE);
  const preview = shrink(photo, photo.width, photo.height, PREVIEW_MAX_SIDE);
  try {
    return {
      data: await canvasToJpeg(photo, PHOTO_QUALITY),
      thumb: await canvasToJpeg(preview, PREVIEW_QUALITY),
      width: photo.width,
      height: photo.height,
    };
  } finally {
    freeCanvas(photo);
    freeCanvas(preview);
  }
}

/**
 * Make a smaller copy of a stored photo (used for the report, to keep the
 * PDF small enough to email). The stored photo itself is not changed.
 */
export async function shrinkJpeg(
  jpeg: ArrayBuffer,
  maxSide: number,
  quality: number,
): Promise<{ data: ArrayBuffer; width: number; height: number }> {
  const picture = await openPicture(new Blob([jpeg], { type: 'image/jpeg' }));
  const canvas = shrink(picture, picture.naturalWidth, picture.naturalHeight, maxSide);
  try {
    return { data: await canvasToJpeg(canvas, quality), width: canvas.width, height: canvas.height };
  } finally {
    freeCanvas(canvas);
  }
}

/**
 * Let the browser open image bytes as a picture. This also turns the picture
 * the right way up, using the orientation the camera recorded.
 */
async function openPicture(file: Blob): Promise<HTMLImageElement> {
  const address = URL.createObjectURL(file);
  const picture = new Image();
  try {
    picture.src = address;
    await picture.decode();
    return picture;
  } catch {
    throw new Error('This photo could not be read.');
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** Draw a picture onto a new canvas whose longest side is at most maxSide. Never enlarges. */
function shrink(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxSide: number,
): HTMLCanvasElement {
  const factor = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * factor));
  canvas.height = Math.max(1, Math.round(height * factor));

  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('The phone is out of memory for pictures. Close and reopen SitePin.');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}
