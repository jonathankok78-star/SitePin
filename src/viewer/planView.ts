// The plan viewer: shows one page of a PDF with pinch-zoom and pan.
//
// How it is both smooth and sharp:
//  - While fingers are moving, nothing is redrawn from the PDF. The pictures
//    already on screen are simply moved and stretched by the phone's graphics
//    chip, which is instant.
//  - When the fingers lift, the part of the plan now on screen is drawn again
//    from the PDF at exactly the screen's resolution, so lines and text are crisp.
//
// Up to three pictures ("layers") are stacked, each sharper than the one below:
//    1. preview - the small picture saved at import. Shows instantly.
//    2. base    - the whole page at medium sharpness. Seen while moving around.
//    3. sharp   - the part on screen at full sharpness. Redrawn after each gesture.
//
// Positions on the page are measured in PDF "points" (1/72 inch on paper)
// from the top-left corner of the page.
//
// Pins are drawn on top of the pictures. Each pin remembers its spot as a
// fraction of the page (e.g. 0.25 across, 0.6 down), and its place on screen
// is worked out afresh from that every time the view changes. That is why a
// pin stays on exactly the same spot of the drawing at any zoom or rotation.

import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { el } from '../util/dom';
import { jpegUrl } from '../util/objectUrls';
import type { Pin, Plan } from '../db/schema';
import { attachGestures } from './gestures';
import { freeCanvas } from '../util/canvas';
import { pinCaption } from '../util/labels';
import { drawPagePart, type PageDrawing } from './pdfRender';
import { boundedPosition } from './zoomMath';

/** Furthest zoom in: screen pixels per PDF point. 8 is about 8x printed size. */
const MAX_ZOOM = 8;
/** Gap left around the page when the whole plan is shown, in pixels. */
const FIT_MARGIN = 8;
/** Size limits for the pictures, in pixels. They keep memory use safe on an iPhone. */
const BASE_MAX_PIXELS = 4_000_000;
const SHARP_MAX_PIXELS = 6_000_000;
const MAX_CANVAS_SIDE = 4096;
/** Fastest the plan may slide after a flick, in pixels per millisecond. */
const MAX_FLICK_SPEED = 3;
/** A tap this close to a pin's marker still counts as a tap on the pin, in pixels. */
const PIN_TAP_SLACK = 10;
/** How long to wait after a gesture before redrawing sharply, in milliseconds. */
const SHARPEN_DELAY = 150;

export interface PlanView {
  /** Hand over the opened PDF page, once it has loaded. */
  showPage(page: PDFPageProxy): void;
  /** Zoom out to show the whole plan. */
  fit(): void;
  /**
   * Show these pins on the plan.
   * popId: that pin "pops" into place (it was just dropped).
   * movingId: that pin is highlighted as the one being moved, the others are faded.
   */
  setPins(pins: Pin[], options?: { popId?: number; movingId?: number }): void;
  /** Stop everything and free memory. Call when leaving the screen. */
  close(): void;
}

/** Things that happen on the plan which the screen decides what to do about. */
export interface PlanViewEvents {
  /** A finger was held still on the page. x and y are fractions of the page (0 to 1). */
  onLongPress(x: number, y: number): void;
  /** That finger has now lifted. byTouch is false if it was a mouse. */
  onLongPressEnd(byTouch: boolean): void;
  /**
   * The plan was tapped. x and y are fractions of the page. Answer true to
   * use the tap yourself; otherwise a pin under the finger is opened.
   */
  onPlanTap(x: number, y: number): boolean;
  /** A pin was tapped. */
  onPinTap(pinId: number): void;
}

/** One of the stacked pictures. */
interface Layer {
  element: HTMLElement;
  /** How many screen pixels each PDF point takes in this picture, before any stretching. */
  scale: number;
  /** Where on the page this picture's top-left corner belongs, in points. */
  left: number;
  top: number;
}

/** A rectangle on the page, in points. */
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Show a plan inside "surface" (an empty element that fills the viewing area).
 * The preview picture appears at once; call showPage() when the PDF has opened.
 */
export function createPlanView(
  surface: HTMLElement,
  plan: Plan,
  events: PlanViewEvents,
): PlanView {
  const pageWidth = plan.widthPt;
  const pageHeight = plan.heightPt;

  // ---- The current view -------------------------------------------------
  // scale = screen pixels per PDF point (bigger = zoomed in).
  // x, y  = where the page's top-left corner sits on screen, in pixels.
  // So a point (px, py) on the page appears on screen at
  //   (x + px * scale,  y + py * scale).
  let scale = 1;
  let x = 0;
  let y = 0;

  // Size of the viewing area in pixels (0 until it is first measured).
  let width = 0;
  let height = 0;

  let page: PDFPageProxy | null = null;
  let closed = false;
  let firstDrawStarted = false;

  // ---- Layers -----------------------------------------------------------

  const layers: Layer[] = [];

  function addLayer(
    element: HTMLElement,
    order: number, // higher = drawn on top
    displayWidth: number,
    displayHeight: number,
    layerScale: number,
    left: number,
    top: number,
  ): Layer {
    element.classList.add('viewer-layer');
    element.style.zIndex = String(order);
    element.style.width = `${displayWidth}px`;
    element.style.height = `${displayHeight}px`;
    const layer = { element, scale: layerScale, left, top };
    layers.push(layer);
    surface.append(element);
    return layer;
  }

  function removeLayer(layer: Layer | null): void {
    if (!layer) return;
    layers.splice(layers.indexOf(layer), 1);
    layer.element.remove();
    if (layer.element instanceof HTMLCanvasElement) freeCanvas(layer.element);
  }

  // Layer 1: the preview saved at import, so there is something to look at
  // immediately while the PDF itself is being opened.
  const previewScale = 480 / Math.max(pageWidth, pageHeight);
  let preview: Layer | null = addLayer(
    el('img', { src: jpegUrl(plan.thumb), alt: '', draggable: 'false' }),
    1,
    pageWidth * previewScale,
    pageHeight * previewScale,
    previewScale,
    0,
    0,
  );
  let base: Layer | null = null;
  let baseDrawing: PageDrawing | null = null;
  let sharp: Layer | null = null;
  // Which part of the page the sharp layer covers, and how finely it was drawn.
  let sharpArea: Box = { left: 0, top: 0, right: 0, bottom: 0 };
  let sharpPixelsPerPoint = 0;
  let sharpDrawing: PageDrawing | null = null;
  let sharpenTimer = 0;

  // ---- Pins -------------------------------------------------------------

  // A see-through layer over the pictures that the pin markers sit on.
  const pinLayer = el('div', { class: 'viewer-pins' });
  surface.append(pinLayer);
  let markers: Array<{ pin: Pin; element: HTMLElement }> = [];

  /** Where a spot given as fractions of the page is on screen right now, in pixels. */
  function screenPosition(pin: Pin): { left: number; top: number } {
    return {
      left: x + pin.x * pageWidth * scale,
      top: y + pin.y * pageHeight * scale,
    };
  }

  /** The pin whose marker is under a screen point, if any (the nearest, if several are close). */
  function pinAt(screenX: number, screenY: number): Pin | null {
    // Markers come in different shapes and widths, so ask the browser where
    // each one's visible part actually is on screen.
    const surfaceBox = surface.getBoundingClientRect();
    const tapX = surfaceBox.left + screenX;
    const tapY = surfaceBox.top + screenY;

    let nearest: Pin | null = null;
    let nearestDistance = Infinity;
    for (const { pin, element } of markers) {
      const box = element.querySelector('.pin-head, .pin-tag')?.getBoundingClientRect();
      if (!box) continue;
      // How far outside the marker the tap is (0 if inside it)...
      const outside = Math.hypot(
        Math.max(box.left - tapX, 0, tapX - box.right),
        Math.max(box.top - tapY, 0, tapY - box.bottom),
      );
      if (outside > PIN_TAP_SLACK) continue;
      // ...and among those close enough, the one whose middle is nearest wins.
      const away = Math.hypot(tapX - (box.left + box.right) / 2, tapY - (box.top + box.bottom) / 2);
      if (away < nearestDistance) {
        nearest = pin;
        nearestDistance = away;
      }
    }
    return nearest;
  }

  /** Move and stretch every layer to match the current view. Fast: no redrawing. */
  function draw(): void {
    for (const layer of layers) {
      const stretch = scale / layer.scale;
      const left = x + layer.left * scale;
      const top = y + layer.top * scale;
      layer.element.style.transform = `translate(${left}px, ${top}px) scale(${stretch})`;
    }
    // Pins move with the drawing but are never stretched: always the same size.
    for (const marker of markers) {
      const { left, top } = screenPosition(marker.pin);
      marker.element.style.transform = `translate(${left}px, ${top}px)`;
    }
  }

  // ---- Zoom and position rules --------------------------------------------

  /** The zoom at which the whole page just fits on screen. Also the furthest zoom out. */
  function fitScale(): number {
    const fit = Math.min(
      (width - 2 * FIT_MARGIN) / pageWidth,
      (height - 2 * FIT_MARGIN) / pageHeight,
    );
    return Math.max(fit, 0.01);
  }

  function maxScale(): number {
    return Math.max(MAX_ZOOM, fitScale() * 4);
  }

  /** Keep the zoom within its limits and stop the page being dragged off screen. */
  function keepInBounds(): void {
    scale = Math.min(Math.max(scale, fitScale()), maxScale());
    x = boundedPosition(x, pageWidth * scale, width);
    y = boundedPosition(y, pageHeight * scale, height);
  }

  /** Change the zoom while keeping the screen point (aboutX, aboutY) over the same spot of the plan. */
  function zoomTo(newScale: number, aboutX: number, aboutY: number): void {
    newScale = Math.min(Math.max(newScale, fitScale()), maxScale());
    x = aboutX - (aboutX - x) * (newScale / scale);
    y = aboutY - (aboutY - y) * (newScale / scale);
    scale = newScale;
    keepInBounds();
  }

  // ---- Animations ---------------------------------------------------------

  let animation = 0; // id of the animation in progress, 0 if none

  function stopAnimation(): void {
    cancelAnimationFrame(animation);
    animation = 0;
  }

  /** Smoothly zoom to newScale over a quarter of a second. */
  function animateZoom(newScale: number, aboutX: number, aboutY: number): void {
    stopAnimation();
    cancelSharpen();
    const start = { scale, x, y, time: performance.now() };

    const step = (now: number) => {
      const progress = Math.min((now - start.time) / 250, 1);
      const eased = 1 - (1 - progress) ** 3; // fast at first, slowing to a stop
      // Each frame is worked out afresh from the starting view.
      ({ scale, x, y } = start);
      zoomTo(start.scale * (newScale / start.scale) ** eased, aboutX, aboutY);
      draw();

      if (progress < 1) {
        animation = requestAnimationFrame(step);
      } else {
        animation = 0;
        sharpenSoon();
      }
    };
    animation = requestAnimationFrame(step);
  }

  /** After a flick, let the plan keep sliding and slow to a stop. Speeds are in pixels per millisecond. */
  function glide(speedX: number, speedY: number): void {
    let lastTime = performance.now();

    const step = (now: number) => {
      const elapsed = Math.min(now - lastTime, 50);
      lastTime = now;

      const before = { x, y };
      x += speedX * elapsed;
      y += speedY * elapsed;
      keepInBounds();
      draw();

      // Friction: lose 0.4% of the speed every millisecond.
      speedX *= 0.996 ** elapsed;
      speedY *= 0.996 ** elapsed;

      const hitEdge = x === before.x && y === before.y;
      if (hitEdge || Math.hypot(speedX, speedY) < 0.03) {
        animation = 0;
        sharpenSoon();
      } else {
        animation = requestAnimationFrame(step);
      }
    };
    animation = requestAnimationFrame(step);
  }

  // ---- Gestures -----------------------------------------------------------

  attachGestures(surface, {
    onStart() {
      // A finger is down: stop any movement and any redraw in progress, so
      // the phone can give its full attention to following the finger.
      stopAnimation();
      cancelSharpen();
    },
    onPan(dx, dy) {
      x += dx;
      y += dy;
      keepInBounds();
      draw();
    },
    onZoom(factor, aboutX, aboutY) {
      zoomTo(scale * factor, aboutX, aboutY);
      draw();
    },
    onEnd(speedX, speedY) {
      const speed = Math.hypot(speedX, speedY);
      if (speed > 0.15) {
        // A flick: keep sliding, but never faster than MAX_FLICK_SPEED so a
        // wild swipe cannot throw the plan right across to its far edge.
        const limit = Math.min(1, MAX_FLICK_SPEED / speed);
        glide(speedX * limit, speedY * limit);
      } else {
        sharpenSoon();
      }
    },
    onTap(tapX, tapY) {
      // Offer the tap to the screen first (it uses taps while a pin is being moved).
      const pageX = (tapX - x) / scale / pageWidth;
      const pageY = (tapY - y) / scale / pageHeight;
      if (events.onPlanTap(pageX, pageY)) return true;

      const pin = pinAt(tapX, tapY);
      if (pin) events.onPinTap(pin.id);
      return pin !== null;
    },
    onLongPress(pressX, pressY) {
      // Turn the screen position into a fraction of the page.
      const pageX = (pressX - x) / scale / pageWidth;
      const pageY = (pressY - y) / scale / pageHeight;
      const onThePage = pageX >= 0 && pageX <= 1 && pageY >= 0 && pageY <= 1;
      if (onThePage) events.onLongPress(pageX, pageY);
    },
    onLongPressEnd(byTouch) {
      events.onLongPressEnd(byTouch);
    },
    onDoubleTap(tapX, tapY) {
      // Double-tap zooms in to a readable size; double-tap again shows the whole plan.
      const fit = fitScale();
      if (scale > fit * 1.2) animateZoom(fit, tapX, tapY);
      else animateZoom(Math.max(fit * 3, 1), tapX, tapY);
    },
  });

  // ---- Drawing from the PDF -----------------------------------------------

  function sharpenSoon(): void {
    clearTimeout(sharpenTimer);
    sharpenTimer = window.setTimeout(() => void sharpen(), SHARPEN_DELAY);
  }

  function cancelSharpen(): void {
    clearTimeout(sharpenTimer);
    sharpDrawing?.cancel();
  }

  /** Redraw the part of the plan that is on screen, at the screen's full resolution. */
  async function sharpen(): Promise<void> {
    if (!page || closed || width === 0) return;
    cancelSharpen();

    // Phone screens have 2 or 3 physical pixels for each "CSS pixel" that
    // sizes are measured in. Drawing at the physical resolution is what makes
    // the result look crisp.
    const ratio = window.devicePixelRatio || 1;

    // Line the view up with whole physical pixels, so nothing is blurred by
    // sitting half-way between two of them.
    x = Math.round(x * ratio) / ratio;
    y = Math.round(y * ratio) / ratio;
    draw();

    // Which part of the page is on screen right now?
    const seen: Box = {
      left: Math.max(0, -x / scale),
      top: Math.max(0, -y / scale),
      right: Math.min(pageWidth, (width - x) / scale),
      bottom: Math.min(pageHeight, (height - y) / scale),
    };
    if (seen.right <= seen.left || seen.bottom <= seen.top) return;

    let layerScale = scale;
    let pixelsPerPoint = scale * ratio;
    const pixelCount = (box: Box) =>
      (box.right - box.left) * (box.bottom - box.top) * pixelsPerPoint ** 2;

    // Draw a little more than is visible (a quarter of a screen on each side)
    // so that a small drag afterwards still shows sharp drawing.
    let area: Box = {
      left: Math.max(0, seen.left - (0.25 * width) / scale),
      top: Math.max(0, seen.top - (0.25 * height) / scale),
      right: Math.min(pageWidth, seen.right + (0.25 * width) / scale),
      bottom: Math.min(pageHeight, seen.bottom + (0.25 * height) / scale),
    };
    // Too big for the memory limit? Drop the extra margin, and if it is still
    // too big (a very large screen), draw a little less finely.
    if (pixelCount(area) > SHARP_MAX_PIXELS) area = seen;
    if (pixelCount(area) > SHARP_MAX_PIXELS) {
      const shrink = Math.sqrt(SHARP_MAX_PIXELS / pixelCount(area));
      pixelsPerPoint *= shrink;
      layerScale *= shrink;
    }

    // Nothing to do if the sharp picture we already have covers this view at
    // this zoom (the user only moved a little).
    const slack = 0.01;
    if (
      sharp &&
      Math.abs(sharpPixelsPerPoint / pixelsPerPoint - 1) < 0.01 &&
      sharpArea.left <= seen.left + slack &&
      sharpArea.top <= seen.top + slack &&
      sharpArea.right >= seen.right - slack &&
      sharpArea.bottom >= seen.bottom - slack
    ) {
      return;
    }

    // Work out the canvas in whole pixels.
    const left = Math.floor(area.left * pixelsPerPoint);
    const top = Math.floor(area.top * pixelsPerPoint);
    const canvasWidth = Math.min(Math.ceil(area.right * pixelsPerPoint) - left, MAX_CANVAS_SIDE);
    const canvasHeight = Math.min(Math.ceil(area.bottom * pixelsPerPoint) - top, MAX_CANVAS_SIDE);

    const drawing = drawPagePart(page, pixelsPerPoint, left, top, canvasWidth, canvasHeight);
    sharpDrawing = drawing;
    const finished = await drawing.done;
    if (sharpDrawing === drawing) sharpDrawing = null;
    if (!finished) return; // cancelled because the user started another gesture
    if (closed) {
      freeCanvas(drawing.canvas);
      return;
    }

    // Swap the new sharp picture in for the old one.
    removeLayer(sharp);
    sharp = addLayer(
      drawing.canvas,
      3,
      canvasWidth / ratio,
      canvasHeight / ratio,
      layerScale,
      left / pixelsPerPoint,
      top / pixelsPerPoint,
    );
    sharpPixelsPerPoint = pixelsPerPoint;
    sharpArea = {
      left: left / pixelsPerPoint,
      top: top / pixelsPerPoint,
      right: (left + canvasWidth) / pixelsPerPoint,
      bottom: (top + canvasHeight) / pixelsPerPoint,
    };
    draw();
  }

  /** Draw the whole page once at medium sharpness: the picture seen while zooming and moving. */
  async function drawBase(): Promise<void> {
    if (!page || closed || base) return;
    const ratio = window.devicePixelRatio || 1;
    const pixelsPerPoint = Math.min(
      Math.sqrt(BASE_MAX_PIXELS / (pageWidth * pageHeight)),
      MAX_CANVAS_SIDE / Math.max(pageWidth, pageHeight),
    );
    const canvasWidth = Math.round(pageWidth * pixelsPerPoint);
    const canvasHeight = Math.round(pageHeight * pixelsPerPoint);

    const drawing = drawPagePart(page, pixelsPerPoint, 0, 0, canvasWidth, canvasHeight);
    baseDrawing = drawing;
    const finished = await drawing.done;
    baseDrawing = null;
    if (!finished) return;
    if (closed) {
      freeCanvas(drawing.canvas);
      return;
    }

    base = addLayer(
      drawing.canvas,
      2,
      canvasWidth / ratio,
      canvasHeight / ratio,
      pixelsPerPoint / ratio,
      0,
      0,
    );
    // The preview has done its job.
    removeLayer(preview);
    preview = null;
    draw();
  }

  /** Runs once, when both the PDF page and the screen size are known. */
  async function firstDraw(): Promise<void> {
    if (firstDrawStarted || !page || width === 0) return;
    firstDrawStarted = true;
    await sharpen(); // first what is on screen, so it turns crisp quickly...
    await drawBase(); // ...then the whole page, ready for zooming and moving
  }

  // ---- Screen size and rotation -------------------------------------------

  // Called when the viewing area is first laid out, and again whenever its
  // size changes - most importantly when the phone is rotated.
  const sizeWatcher = new ResizeObserver(() => {
    const newWidth = surface.clientWidth;
    const newHeight = surface.clientHeight;
    if (newWidth === 0 || newHeight === 0) return;

    if (width === 0) {
      // First time: show the whole plan.
      width = newWidth;
      height = newHeight;
      scale = 0; // keepInBounds() raises this to "fit" and centres the page
      keepInBounds();
      draw();
      void firstDraw();
      return;
    }

    // Size changed. Keep the same spot of the plan in the middle of the
    // screen at the same zoom - unless the whole plan was showing, in which
    // case keep showing the whole plan.
    const wasFitted = scale <= fitScale() * 1.001;
    const middleX = (width / 2 - x) / scale;
    const middleY = (height / 2 - y) / scale;
    width = newWidth;
    height = newHeight;
    if (wasFitted) scale = 0;
    else scale = Math.min(Math.max(scale, fitScale()), maxScale());
    x = width / 2 - middleX * scale;
    y = height / 2 - middleY * scale;
    keepInBounds();
    draw();
    sharpenSoon();
  });
  sizeWatcher.observe(surface);

  // ---- What the screen can ask of the viewer ------------------------------

  return {
    showPage(newPage) {
      page = newPage;
      void firstDraw();
    },
    fit() {
      animateZoom(fitScale(), width / 2, height / 2);
    },
    setPins(pins, options = {}) {
      const styleOf = (pin: Pin) => {
        if (pin.id === options.popId) return 'pin pin-new';
        if (pin.id === options.movingId) return 'pin pin-moving';
        return options.movingId === undefined ? 'pin' : 'pin pin-faded';
      };
      markers = pins.map((pin) => ({
        pin,
        element: el(
          'div',
          { class: styleOf(pin) },
          pin.photoLabels.length > 0
            ? // A pin whose photos are labelled shows the labels on a little
              // tag (as wide as it needs to be), e.g. "1.5" or "1.5-1.7".
              el('div', { class: 'pin-body pin-body-tag' }, el('span', { class: 'pin-tag' }, pinCaption(pin)))
            : // Otherwise: the round-headed pin with its pin number.
              el(
                'div',
                { class: 'pin-body' },
                el('div', { class: 'pin-head' }),
                el(
                  'span',
                  { class: pin.number > 99 ? 'pin-number pin-number-small' : 'pin-number' },
                  String(pin.number),
                ),
              ),
        ),
      }));
      pinLayer.replaceChildren(...markers.map((marker) => marker.element));
      draw();
    },
    close() {
      closed = true;
      sizeWatcher.disconnect();
      stopAnimation();
      cancelSharpen();
      baseDrawing?.cancel();
      for (const layer of [...layers]) removeLayer(layer);
      pinLayer.remove();
    },
  };
}
