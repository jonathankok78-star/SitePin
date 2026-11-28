// Finger gestures on the plan: drag to move, pinch to zoom, double-tap.
//
// This file only works out WHAT the fingers are doing and reports it through
// the handlers below. It knows nothing about PDFs or zoom levels; planView.ts
// decides what each gesture does to the picture.
//
// It uses "pointer events", the browser's common language for fingers, mouse
// and Apple Pencil, so the same code also works with a mouse on the laptop
// (drag to move, scroll wheel to zoom).

export interface GestureHandlers {
  /** The first finger has touched the plan. */
  onStart(): void;
  /** Move the plan by this many screen pixels. */
  onPan(dx: number, dy: number): void;
  /** Zoom by this factor (1.1 = 10% bigger), keeping the point (x, y) still. */
  onZoom(factor: number, x: number, y: number): void;
  /** The last finger has lifted. Velocity is how fast it was moving, in pixels per millisecond. */
  onEnd(velocityX: number, velocityY: number): void;
  /** Two quick taps on the same spot. */
  onDoubleTap(x: number, y: number): void;
}

interface Point {
  x: number;
  y: number;
}

// What counts as a "tap": the finger barely moves and lifts quickly.
const TAP_MAX_MOVE = 10; // pixels
const TAP_MAX_TIME = 300; // milliseconds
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

  // For telling a tap from a drag.
  let couldBeTap = false;
  let touchStartTime = 0;
  let distanceMoved = 0;
  let lastTap: (Point & { time: number }) | null = null;

  // For the "flick": how fast the finger was moving just before it lifted.
  let velocity: Point = { x: 0, y: 0 };
  let lastMoveTime = 0;

  /** Convert an event's position to pixels from the element's top-left corner. */
  function pointOf(event: PointerEvent | WheelEvent): Point {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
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
    fingers.set(event.pointerId, pointOf(event));
    velocity = { x: 0, y: 0 };

    if (fingers.size === 1) {
      couldBeTap = true;
      touchStartTime = event.timeStamp;
      distanceMoved = 0;
      handlers.onStart();
    } else {
      couldBeTap = false; // two fingers down is never a tap
    }
  });

  element.addEventListener('pointermove', (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return; // a mouse moving with no button pressed
    const now = pointOf(event);

    if (fingers.size === 1) {
      // One finger: drag the plan.
      const dx = now.x - before.x;
      const dy = now.y - before.y;
      fingers.set(event.pointerId, now);
      distanceMoved += Math.hypot(dx, dy);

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
      fingers.set(event.pointerId, now);
      const middleNow = middle(now, other);
      const spreadNow = distance(now, other);

      // The midpoint moving = dragging; the fingers spreading apart = zooming.
      handlers.onPan(middleNow.x - middleBefore.x, middleNow.y - middleBefore.y);
      if (spreadBefore > 0) handlers.onZoom(spreadNow / spreadBefore, middleNow.x, middleNow.y);
    } else {
      fingers.set(event.pointerId, now); // three or more fingers: ignore
    }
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
      // If it had already stopped moving before lifting, there is no flick.
      if (event.timeStamp - lastMoveTime > 80) velocity = { x: 0, y: 0 };
      handlers.onEnd(velocity.x, velocity.y);

      const wasTap =
        type === 'pointerup' &&
        couldBeTap &&
        distanceMoved < TAP_MAX_MOVE &&
        event.timeStamp - touchStartTime < TAP_MAX_TIME;
      if (!wasTap) {
        lastTap = null;
        return;
      }

      const tap = { ...pointOf(event), time: event.timeStamp };
      if (
        lastTap &&
        tap.time - lastTap.time < DOUBLE_TAP_MAX_GAP &&
        distance(tap, lastTap) < DOUBLE_TAP_MAX_DISTANCE
      ) {
        lastTap = null;
        handlers.onDoubleTap(tap.x, tap.y);
      } else {
        lastTap = tap;
      }
    });
  }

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
