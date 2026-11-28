// Helpers for canvases. A "canvas" is a picture the app can draw on; SitePin
// uses them to draw plans and to shrink photos.

/** Save what is drawn on a canvas as JPEG bytes. quality: 0 (worst) to 1 (best). */
export function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob.arrayBuffer());
        else reject(new Error('Could not create the picture.'));
      },
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Give back the memory a canvas uses. iPhones have a strict limit on the
 * total size of all canvases, so every one is freed as soon as it is finished with.
 */
export function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}
