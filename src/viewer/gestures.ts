// Finger gestures on the plan: drag to move, pinch to zoom, tap, double-tap,
// and long-press (hold still for half a second).
//
// This file only works out WHAT the fingers are doing and reports it through
// the handlers below. It knows nothing about PDFs, zoom levels or pins;
// planView.ts decides what each gesture does.
//
// It uses "pointer events", the browser's common language for fingers, mouse
// and Apple Pencil, so the same code also works with a mouse on the laptop
// (drag to move, scroll wheel to zoom, click-and-hold for a long-press).

export interface GestureHandlers {
  /** The first finger has touched the plan. */
  onStart(): void;
  /** Move the plan by this many screen pixels. */
  onPan(dx: number, dy: number): void;
  /** Zoom by this factor (1.1 = 10% bigger), keeping the point (x, y) still. */
  onZoom(factor: number, x: number, y: number): void;
  /** The last finger has lifted. Velocity is how fast it was moving, in pixels per millisecond. */
  onEnd(velocityX: number, velocityY: number): void;
  /** One quick tap. Answer true if the tap was used (e.g. it hit a pin). */
  onTap(x: number, y: number): boolean;
  /** Two quick taps on the same spot (when the first was not used by onTap). */
  onDoubleTap(x: number, y: number): void;
  /** A finger has been held still on one spot for half a second. */
  onLongPress(x: number, y: number): void;
  /**
   * The finger that made the long-press has lifted. byTouch is true for a
   * finger or pencil, false for a mouse.
   */
  onLongPressEnd(byTouch: boolean): void;
}

interface Point {
  x: number;
  y: number;
}

/** A finger counts as "still" while it stays within this many pixels of where it landed. */
const STILL_DISTANCE = 10;
/** A tap must lift within this time; a long-press must hold for longer. In milliseconds. */
const TAP_MAX_TIME = 300;
const LONG_PRESS_TIME = 500;
// What counts as a "double" tap: the second tap is soon after and close by.
const DOUBLE_TAP_MAX_GAP = 300; // milliseconds
const DOUBLE_TAP_MAX_DISTANCE = 30; // pixels

/**
 * Start listening for gestures on an element.
 * Positions are reported in pixels from the element's top-left corner.
 */
export function attachGestures(element: HTMLElement, handlers: GestureHandlers): void {
  // Where each finger currently is, by the browser's id for that finger.
  const fingers = new Map<number, Point>();

  // For telling a tap and a long-press from a drag: where and when the first
  // finger landed, and whether it has stayed still and alone since.
  let touchStart: Point = { x: 0, y: 0 };
  let touchStartTime = 0;
  let stillAndAlone = false;
  let lastTap: (Point & { time: number }) | null = null;

  // For the long-press.
  let longPressTimer = 0;
  let longPressing = false;

  // For the "flick": how fast the finger was moving just before it lifted.
  let velocity: Point = { x: 0, y: 0 };
  let lastMoveTime = 0;

  /** Convert an event's position to pixels from the element's top-left corner. */
  function pointOf(event: PointerEvent | WheelEvent): Point {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** The finger moved away or was joined by another: this is no longer a tap or long-press. */
  function noLongerStill(): void {
    stillAndAlone = false;
    clearTimeout(longPressTimer);
  }

  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return; // left mouse button only

    // "Capture" keeps this finger's movements coming to us even if it slides
    // off the plan, e.g. onto the title bar. If the browser refuses, the
    // gesture still works while the finger stays on the plan.
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // carry on without capture
    }
    const point = pointOf(event);
    fingers.set(event.pointerId, point);
    velocity = { x: 0, y: 0 };

    if (fingers.size > 1) {
      noLongerStill(); // two fingers down is a pinch
      return;
    }

    touchStart = point;
    touchStartTime = event.timeStamp;
    stillAndAlone = true;
    longPressing = false;
    handlers.onStart();

    // If nothing disturbs it in the next half second, it is a long-press.
    clearTimeout(longPressTimer);
    longPressTimer = window.setTimeout(() => {
      if (!stillAndAlone) return;
      stillAndAlone = false;
      longPressing = true;
      handlers.onLongPress(touchStart.x, touchStart.y);
    }, LONG_PRESS_TIME);
  });

  element.addEventListener('pointermove', (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return; // a mouse moving with no button pressed
    const now = pointOf(event);
    fingers.set(event.pointerId, now);

    // After a long-press the plan stays put until the finger lifts.
    if (longPressing) return;

    if (fingers.size === 1) {
      // One finger: drag the plan.
      const dx = now.x - before.x;
      const dy = now.y - before.y;
      if (distance(now, touchStart) > STILL_DISTANCE) noLongerStill();

      // Keep a running average of the speed, for the flick at the end.
      const elapsed = event.timeStamp - lastMoveTime;
      if (elapsed > 0 && elapsed < 100) {
        velocity = {
          x: velocity.x * 0.5 + (dx / elapsed) * 0.5,
          y: velocity.y * 0.5 + (dy / elapsed) * 0.5,
        };
      }
      lastMoveTime = event.timeStamp;

      handlers.onPan(dx, dy);
    } else if (fingers.size === 2) {
      // Two fingers: compare where they were with where they are now.
      const other = [...fingers].find(([id]) => id !== event.pointerId)![1];
      const middleBefore = middle(before, other);
      const spreadBefore = distance(before, other);
      const middleNow = middle(now, other);
      const spreadNow = distance(now, other);

      // The midpoint moving = dragging; the fingers spreading apart = zooming.
      handlers.onPan(middleNow.x - middleBefore.x, middleNow.y - middleBefore.y);
      if (spreadBefore > 0) handlers.onZoom(spreadNow / spreadBefore, middleNow.x, middleNow.y);
    }
    // Three or more fingers: ignored.
  });

  // "pointercancel" is the phone taking the touch away, e.g. for an incoming call.
  for (const type of ['pointerup', 'pointercancel'] as const) {
    element.addEventListener(type, (event) => {
      if (!fingers.delete(event.pointerId)) return;

      if (fingers.size > 0) {
        velocity = { x: 0, y: 0 }; // lifting one finger of a pinch is not a flick
        return;
      }

      // The last finger has lifted.
      clearTimeout(longPressTimer);

      if (longPressing) {
        longPressing = false;
        lastTap = null;
        handlers.onEnd(0, 0);
        handlers.onLongPressEnd(event.pointerType !== 'mouse');
        return;
      }

      // If it had already stopped moving before lifting, there is no flick.
      if (event.timeStamp - lastMoveTime > 80) velocity = { x: 0, y: 0 };
      handlers.onEnd(velocity.x, velocity.y);

      const wasTap =
        type === 'pointerup' && stillAndAlone && event.timeStamp - touchStartTime < TAP_MAX_TIME;
      stillAndAlone = false;
      if (!wasTap) {
        lastTap = null;
        return;
      }

      const tap = { ...pointOf(event), time: event.timeStamp };
      const isSecondTap =
        lastTap !== null &&
        tap.time - lastTap.time < DOUBLE_TAP_MAX_GAP &&
        distance(tap, lastTap) < DOUBLE_TAP_MAX_DISTANCE;

      if (isSecondTap) {
        lastTap = null;
        handlers.onDoubleTap(tap.x, tap.y);
      } else if (handlers.onTap(tap.x, tap.y)) {
        lastTap = null; // the tap was used, so it cannot start a double-tap
      } else {
        lastTap = tap;
      }
    });
  }

  // A long-press with a mouse or on Android would also open the browser's
  // own pop-up menu; switch that off over the plan.
  element.addEventListener('contextmenu', (event) => event.preventDefault());

  // Laptop only: the mouse wheel (or a trackpad pinch) zooms about the cursor.
  element.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault(); // do not scroll or zoom the whole page
      const point = pointOf(event);
      // Wheels report in lines or pixels; a trackpad pinch arrives as small
      // pixel amounts with the Ctrl key marked as held.
      const amount = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
      const sensitivity = event.ctrlKey ? 0.01 : 0.002;
      handlers.onStart();
      handlers.onZoom(Math.exp(-amount * sensitivity), point.x, point.y);
      handlers.onEnd(0, 0);
    },
    { passive: false }, // needed for preventDefault() to be allowed
  );
}

function middle(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
