import { describe, expect, it, vi } from "vite-plus/test";

import {
  createHtmlPageStateStore,
  htmlFileStateKey,
  htmlPageStateKey,
  isHtmlFilePath,
} from "./htmlPageStateStore";

const memoryStorage = (initial?: string) => {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set("t3code:html-page-state:v1", initial);
  return {
    values,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => void values.set(name, value),
  };
};
const typed = (value: string) => ({ f: { "#name": value }, s: {} });

describe("html page state store", () => {
  it("keys a page by environment and attachment", () => {
    expect(htmlPageStateKey("env-1", "thread-abc.html")).toBe("html:env-1:thread-abc.html");
  });

  it("keys a workspace file by environment, workspace and relative path", () => {
    expect(htmlFileStateKey("env-1", "C:/work/a", "docs/index.html")).toBe(
      "html-file:env-1:C:/work/a:docs/index.html",
    );
    expect(htmlFileStateKey("env-1", "C:/work/b", "docs/index.html")).not.toBe(
      htmlFileStateKey("env-1", "C:/work/a", "docs/index.html"),
    );
    for (const path of ["docs\\index.html", "./docs/index.html", "C:/work/a/docs/index.html"]) {
      expect(htmlFileStateKey("env-1", "C:\\work\\a\\", path)).toBe(
        "html-file:env-1:C:/work/a:docs/index.html",
      );
    }
    expect(["a/b.HTML", "c.htm"].every(isHtmlFilePath)).toBe(true);
    expect(["a.html.txt", "a.pdf"].some(isHtmlFilePath)).toBe(false);
  });

  it("keeps the file hash a workspace page was saved against", () => {
    const storage = memoryStorage();
    const store = createHtmlPageStateStore(storage);
    store.write("k", { ...typed("A"), h: "abc123" });
    store.flush();
    expect(createHtmlPageStateStore(storage).read("k")).toEqual({ ...typed("A"), h: "abc123" });
  });

  it("persists in least-recently-used order and reloads it", () => {
    const storage = memoryStorage();
    const store = createHtmlPageStateStore(storage);
    store.write("a", typed("A"));
    store.write("b", typed("B"));
    store.write("c", { f: {}, s: { "@": [0, 40] }, c: { step: 2 } });
    store.read("a");
    store.flush();
    const reloaded = createHtmlPageStateStore(storage);
    expect(reloaded.read("c")).toEqual({ f: {}, s: { "@": [0, 40] }, c: { step: 2 } });
    expect(
      JSON.parse(storage.values.get("t3code:html-page-state:v1") ?? "").docs.map(
        ([k]: [string]) => k,
      ),
    ).toEqual(["b", "c", "a"]);
  });

  it("evicts the least recently used page past 50", () => {
    const store = createHtmlPageStateStore(null);
    for (let n = 0; n < 50; n++) store.write(`k${n}`, typed("x"));
    store.read("k0");
    store.write("k50", typed("x"));
    expect(store.has("k0")).toBe(true);
    expect(store.has("k1")).toBe(false);
    expect(store.has("k50")).toBe(true);
  });

  it("drops state over 256 KB, including the earlier copy", () => {
    const store = createHtmlPageStateStore(null);
    store.write("a", typed("small"));
    store.write("a", typed("x".repeat(256 * 1024)));
    expect(store.has("a")).toBe(false);
    store.write("b", typed("x".repeat(256 * 1024 - 100)));
    expect(store.has("b")).toBe(true);
  });

  it("keeps all pages under 1 MB together, dropping the least recently used", () => {
    const store = createHtmlPageStateStore(null);
    const big = typed("x".repeat(200 * 1024));
    for (let n = 0; n < 5; n++) store.write(`k${n}`, big);
    store.read("k0");
    store.write("k5", big);
    expect(store.has("k0")).toBe(true);
    expect(store.has("k1")).toBe(false);
    expect(store.has("k2")).toBe(true);
    expect(store.has("k5")).toBe(true);
  });

  it("forgets a page whose state went back to empty", () => {
    const store = createHtmlPageStateStore(null);
    store.write("a", typed("A"));
    store.write("a", { f: {}, s: {} });
    expect(store.has("a")).toBe(false);
  });

  it("reset clears the page and notifies mounted frames", () => {
    const store = createHtmlPageStateStore(null);
    const listener = vi.fn();
    store.subscribe(listener);
    store.write("a", typed("A"));
    store.reset("a");
    expect(store.has("a")).toBe(false);
    expect(store.resetCount("a")).toBe(1);
    expect(store.resetCount("b")).toBe(0);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("ignores unreadable or malformed storage", () => {
    expect(createHtmlPageStateStore(memoryStorage("{nope")).has("a")).toBe(false);
    const malformed = JSON.stringify({
      v: 1,
      docs: [
        ["a", { f: [], s: {} }],
        ["b", typed("B")],
      ],
    });
    const store = createHtmlPageStateStore(memoryStorage(malformed));
    expect(store.has("a")).toBe(false);
    expect(store.read("b")).toEqual(typed("B"));
  });
});
