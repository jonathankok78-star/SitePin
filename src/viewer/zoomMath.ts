// A small piece of arithmetic shared by the plan viewer and the photo viewer.

/**
 * Where something of length "size" may sit along a screen side of length
 * "room": centred if it fits, otherwise anywhere that leaves no empty gap.
 */
export function boundedPosition(position: number, size: number, room: number): number {
  if (size <= room) return (room - size) / 2;
  return Math.min(0, Math.max(room - size, position));
}
