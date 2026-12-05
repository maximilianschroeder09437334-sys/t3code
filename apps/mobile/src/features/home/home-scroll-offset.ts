/** The saved offset, held within what the content can scroll to; never negative. */
export function clampHomeScrollOffset(input: {
  readonly saved: number;
  readonly contentHeight: number;
  readonly viewportHeight: number;
}): number {
  if (!Number.isFinite(input.saved)) return 0;
  const maxOffset = Math.max(0, input.contentHeight - input.viewportHeight);
  return Math.max(0, Math.min(input.saved, maxOffset));
}
