import { describe, expect, it } from "vite-plus/test";

import {
  isEveryProjectSelected,
  normalizeProjectSelection,
  projectSelectionIncludes,
  toggleAllProjects,
  toggleProjectSelection,
} from "./homeProjectSelection.ts";

const all = ["a", "b", "c"];

describe("Home project pill selection", () => {
  it("toggles single pills in and out and lists everything while none is chosen", () => {
    let selection = toggleProjectSelection([], "b");
    expect(selection).toEqual(["b"]);
    expect(projectSelectionIncludes(selection, "a")).toBe(false);
    expect(projectSelectionIncludes(selection, "b")).toBe(true);
    selection = toggleProjectSelection(selection, "b");
    expect(selection).toEqual([]);
    expect(projectSelectionIncludes(selection, "a")).toBe(true);
  });

  it("All selects every project, then clears; a partial selection becomes all", () => {
    expect(toggleAllProjects([], all)).toEqual(all);
    expect(toggleAllProjects(all, all)).toEqual([]);
    expect(toggleAllProjects(["a"], all)).toEqual(all);
    // Deselecting one pill after All leaves the others chosen and All unlit.
    const afterAll = toggleProjectSelection(toggleAllProjects([], all), "a");
    expect(afterAll).toEqual(["b", "c"]);
    expect(isEveryProjectSelected(afterAll, all)).toBe(false);
    expect(isEveryProjectSelected(all, all)).toBe(true);
    expect(isEveryProjectSelected([], [])).toBe(false);
  });

  it("drops projects that are no longer listed without changing a clean selection", () => {
    const clean = ["a"];
    expect(normalizeProjectSelection(clean, all)).toBe(clean);
    expect(normalizeProjectSelection(["a", "gone"], all)).toEqual(["a"]);
    expect(normalizeProjectSelection(["gone"], all)).toEqual([]);
  });
});
