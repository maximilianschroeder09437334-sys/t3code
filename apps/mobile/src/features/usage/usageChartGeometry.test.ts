import { expect, it } from "vite-plus/test";

import { chartIndexAt, chartPointX } from "./usageChartGeometry";

it("maps a tap to the nearest point and clamps to the ends", () => {
  expect(chartIndexAt(0, 5, 112)).toBe(0);
  expect(chartIndexAt(56, 5, 112)).toBe(2);
  expect(chartIndexAt(500, 5, 112)).toBe(4);
  expect(chartIndexAt(10, 1, 112)).toBe(0);
  expect(chartIndexAt(10, 0, 112)).toBeNull();
  expect(chartIndexAt(10, 5, 0)).toBeNull();
});

it("places points evenly inside the inset and a lone point in the middle", () => {
  expect(chartPointX(0, 3, 112)).toBe(6);
  expect(chartPointX(1, 3, 112)).toBe(56);
  expect(chartPointX(2, 3, 112)).toBe(106);
  expect(chartPointX(0, 1, 112)).toBe(56);
});
