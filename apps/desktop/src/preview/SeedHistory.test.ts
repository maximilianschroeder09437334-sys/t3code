import { describe, expect, it } from "vite-plus/test";

import { selectSeedHistory } from "./SeedHistory.ts";

const entry = (url: string, pageState?: string) => ({
  url,
  title: url,
  ...(pageState === undefined ? {} : { pageState }),
});

describe("selectSeedHistory", () => {
  it("keeps every entry and the active index, with page state for the entries nearest the page", () => {
    const seeded = selectSeedHistory(
      [entry("a", "aaaa"), entry("b", "bbbb"), entry("c", "cccc"), entry("d", "dddd")],
      2,
      8,
    );
    expect(seeded?.index).toBe(2);
    expect(seeded?.entries.map((item) => item.url)).toEqual(["a", "b", "c", "d"]);
    expect(seeded?.entries.map((item) => item.pageState)).toEqual([
      undefined,
      "bbbb",
      "cccc",
      undefined,
    ]);
  });

  it("drops an oversized active page state without losing the entry", () => {
    const seeded = selectSeedHistory([entry("a", "x".repeat(10)), entry("b", "bb")], 0, 4);
    expect(seeded?.entries).toEqual([
      { url: "a", title: "a" },
      { url: "b", title: "b", pageState: "bb" },
    ]);
  });

  it("refuses an empty history or an index outside it", () => {
    expect(selectSeedHistory([], 0, 10)).toBeNull();
    expect(selectSeedHistory([entry("a")], 1, 10)).toBeNull();
    expect(selectSeedHistory([entry("a")], -1, 10)).toBeNull();
  });
});
