import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";

/** Home's side padding on a phone, and the width a row's full swipe leaves for it. */
export const HOME_CONTENT_PADDING = 16;

export interface HomeSideInsets {
  readonly left: number;
  readonly right: number;
}

/**
 * Where Home sits and how wide its rows are. On an iPad Home is the sidebar column: it paints the
 * drawer surface, clears the column's safe area, and its rows swipe across the column's width
 * rather than the window's. Wide Android windows centre the rows at reading width.
 */
export function deriveHomeSurfaceLayout(input: {
  readonly sidebarSurface: boolean;
  readonly platform: string;
  readonly windowWidth: number;
  /** The native column's width; null outside a native sidebar column. */
  readonly columnWidth: number | null;
  readonly sideInsets: HomeSideInsets | undefined;
}) {
  const androidGutter =
    input.platform === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: input.windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const paddingLeft = HOME_CONTENT_PADDING + (input.sideInsets?.left ?? 0) + androidGutter;
  const paddingRight = HOME_CONTENT_PADDING + (input.sideInsets?.right ?? 0) + androidGutter;
  const width =
    input.sidebarSurface && input.columnWidth !== null ? input.columnWidth : input.windowWidth;
  return {
    surface: input.sidebarSurface ? ("drawer" as const) : ("screen" as const),
    contentBackground: input.sidebarSurface ? "bg-drawer" : "bg-screen",
    paddingLeft,
    paddingRight,
    fullSwipeWidth: Math.max(0, width - paddingLeft - paddingRight),
  };
}
