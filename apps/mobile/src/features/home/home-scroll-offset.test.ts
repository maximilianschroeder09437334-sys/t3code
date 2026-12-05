import { describe, expect, it } from "vite-plus/test";

import { clampHomeScrollOffset } from "./home-scroll-offset";

describe("clampHomeScrollOffset", () => {
  it("keeps an offset the content can reach", () => {
    expect(clampHomeScrollOffset({ saved: 300, contentHeight: 2000, viewportHeight: 800 })).toBe(
      300,
    );
  });

  it("holds an offset to the end of shorter content", () => {
    expect(clampHomeScrollOffset({ saved: 900, contentHeight: 1200, viewportHeight: 800 })).toBe(
      400,
    );
  });

  it("stays at the top for content that fits, and for a bad offset", () => {
    expect(clampHomeScrollOffset({ saved: 50, contentHeight: 500, viewportHeight: 800 })).toBe(0);
    expect(clampHomeScrollOffset({ saved: -20, contentHeight: 2000, viewportHeight: 800 })).toBe(0);
    expect(
      clampHomeScrollOffset({ saved: Number.NaN, contentHeight: 2000, viewportHeight: 800 }),
    ).toBe(0);
  });
});
