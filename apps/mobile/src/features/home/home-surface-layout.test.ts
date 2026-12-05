import { describe, expect, it } from "vite-plus/test";

import { deriveHomeSurfaceLayout, HOME_CONTENT_PADDING } from "./home-surface-layout";

describe("deriveHomeSurfaceLayout", () => {
  it("keeps the phone layout on the screen surface", () => {
    const layout = deriveHomeSurfaceLayout({
      sidebarSurface: false,
      platform: "ios",
      windowWidth: 400,
      columnWidth: null,
      sideInsets: undefined,
    });
    expect(layout).toMatchObject({
      surface: "screen",
      contentBackground: "bg-screen",
      paddingLeft: HOME_CONTENT_PADDING,
      paddingRight: HOME_CONTENT_PADDING,
      fullSwipeWidth: 400 - 2 * HOME_CONTENT_PADDING,
    });
  });

  it("paints the drawer and swipes across the column on an iPad sidebar", () => {
    const layout = deriveHomeSurfaceLayout({
      sidebarSurface: true,
      platform: "ios",
      windowWidth: 1180,
      columnWidth: 360,
      sideInsets: { left: 4, right: 0 },
    });
    expect(layout.surface).toBe("drawer");
    expect(layout.contentBackground).toBe("bg-drawer");
    expect(layout.paddingLeft).toBe(HOME_CONTENT_PADDING + 4);
    expect(layout.fullSwipeWidth).toBe(360 - (HOME_CONTENT_PADDING + 4) - HOME_CONTENT_PADDING);
  });

  it("ignores the column width when Home is not in a sidebar column", () => {
    const layout = deriveHomeSurfaceLayout({
      sidebarSurface: false,
      platform: "ios",
      windowWidth: 820,
      columnWidth: 360,
      sideInsets: undefined,
    });
    expect(layout.fullSwipeWidth).toBe(820 - 2 * HOME_CONTENT_PADDING);
  });

  it("centres wide Android lists at reading width", () => {
    const layout = deriveHomeSurfaceLayout({
      sidebarSurface: false,
      platform: "android",
      windowWidth: 1000,
      columnWidth: null,
      sideInsets: undefined,
    });
    expect(layout.paddingLeft).toBeGreaterThan(HOME_CONTENT_PADDING);
    expect(layout.paddingLeft).toBe(layout.paddingRight);
  });
});
