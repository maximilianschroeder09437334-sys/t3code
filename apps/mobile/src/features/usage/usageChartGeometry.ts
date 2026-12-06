/** The x position of point `index` when `count` points span `width`, with `inset` kept clear at both ends. */
export function chartPointX(index: number, count: number, width: number, inset = 6): number {
  if (count <= 1) return width / 2;
  return inset + (index * Math.max(width - inset * 2, 0)) / (count - 1);
}

/** The point nearest a tap at `x`, or null for an empty chart. */
export function chartIndexAt(x: number, count: number, width: number, inset = 6): number | null {
  if (count <= 0 || width <= 0) return null;
  if (count === 1) return 0;
  const span = Math.max(width - inset * 2, 1);
  const index = Math.round(((x - inset) / span) * (count - 1));
  return Math.min(Math.max(index, 0), count - 1);
}
