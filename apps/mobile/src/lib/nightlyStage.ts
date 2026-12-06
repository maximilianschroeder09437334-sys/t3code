import { resolveMobileStageLabel } from "./mobileBranding";

/** The nightly sky from the web's `--stage-night-*` tokens, as sRGB hex. */
export const NIGHTLY_SKY = {
  top: "#32155b",
  mid: "#151443",
  bottom: "#07152f",
  highlight: "#4ea4ff",
  secondary: "#696fea",
  tertiary: "#a85bea",
  line: "#e4eaff",
  glowHighlight: "#5165d8",
  glowSecondary: "#283075",
  sparkle: "#c8d7ff",
} as const;

/** Stars as the web's nightly artwork places them, in its 288 x 96 tile. */
export const NIGHTLY_STARS: ReadonlyArray<{
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly opacity: number;
}> = [
  { cx: 14, cy: 10, r: 0.6, opacity: 0.85 },
  { cx: 38, cy: 22, r: 0.4, opacity: 0.55 },
  { cx: 58, cy: 8, r: 0.5, opacity: 0.7 },
  { cx: 84, cy: 16, r: 0.4, opacity: 0.5 },
  { cx: 104, cy: 7, r: 0.6, opacity: 0.8 },
  { cx: 126, cy: 20, r: 0.4, opacity: 0.55 },
  { cx: 148, cy: 11, r: 0.5, opacity: 0.7 },
  { cx: 170, cy: 24, r: 0.4, opacity: 0.5 },
  { cx: 192, cy: 9, r: 0.6, opacity: 0.8 },
  { cx: 214, cy: 18, r: 0.4, opacity: 0.55 },
  { cx: 236, cy: 8, r: 0.5, opacity: 0.7 },
  { cx: 258, cy: 20, r: 0.45, opacity: 0.6 },
  { cx: 278, cy: 11, r: 0.55, opacity: 0.75 },
  { cx: 26, cy: 34, r: 0.4, opacity: 0.45 },
  { cx: 118, cy: 34, r: 0.4, opacity: 0.45 },
  { cx: 202, cy: 32, r: 0.4, opacity: 0.5 },
  { cx: 268, cy: 34, r: 0.4, opacity: 0.45 },
];

export const NIGHTLY_SPARKLES: ReadonlyArray<{ readonly x: number; readonly y: number }> = [
  { x: 70, y: 28 },
  { x: 160, y: 36 },
  { x: 246, y: 26 },
];

/** Only the nightly build (the `preview` app variant) wears the starry sky. */
export function isNightlyStage(appVariant: unknown): boolean {
  return resolveMobileStageLabel(appVariant) === "Nightly";
}
