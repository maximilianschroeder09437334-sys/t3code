import * as NodeVM from "node:vm";
import { describe, expect, it } from "vite-plus/test";

import {
  htmlRenderPageStateRestoreMessage,
  injectHtmlPageState,
  injectHtmlRenderBootstrap,
  readHtmlRenderPageState,
  readHtmlRenderImageRequest,
  readHtmlRenderLinkRequest,
  wantsHtmlPageState,
  withHtmlPageStateQuery,
} from "./htmlRender.ts";
import { htmlRenderFromToolItem } from "./toolOutput.ts";

const reference = { attachmentId: "thread-abc-123.html", title: "Chart", height: 420 };

describe("page state bridge", () => {
  const state = { f: { "#name": "Ada" }, s: { "@": [0, 120] }, c: { step: 2 } };
  const changed = (params: unknown) => ({
    jsonrpc: "2.0",
    method: "t3/notifications/state-changed",
    params,
  });

  it("ships a bootstrap script that parses and uses the restore method", () => {
    const injected = injectHtmlRenderBootstrap("<html><head></head><body>x</body></html>");
    const script = /<script>([\s\S]*)<\/script>/.exec(injected)?.[1] ?? "";
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain(htmlRenderPageStateRestoreMessage(state).method);
    expect(script).toContain("t3.saveState");
    expect(script).toContain('meta[name="t3-state"]');
  });

  it("reads page state and rejects other shapes", () => {
    expect(readHtmlRenderPageState(changed({ v: 1, state }))).toEqual(state);
    expect(readHtmlRenderPageState(changed({ v: 1, state: { f: {}, s: {} } }))).toEqual({
      f: {},
      s: {},
    });
    expect(readHtmlRenderPageState(changed({ v: 2, state }))).toBeUndefined();
    expect(readHtmlRenderPageState(changed({ v: 1, state: { f: [], s: {} } }))).toBeUndefined();
    expect(readHtmlRenderPageState({ ...changed({ v: 1, state }), method: "x" })).toBeUndefined();
  });

  it("wraps state in a versioned restore message", () => {
    expect(htmlRenderPageStateRestoreMessage(state)).toEqual({
      jsonrpc: "2.0",
      method: "t3/notifications/state-restore",
      params: { v: 1, state },
    });
  });
});

describe("workspace page state", () => {
  const scriptOf = (html: string) => /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

  it("adds only the state script, with the file hash, leaving the page's look alone", () => {
    const injected = injectHtmlPageState(
      "<!doctype html><html><head><title>x</title></head><body><textarea></textarea></body></html>",
      "abc123",
    );
    expect(injected).not.toContain("t3-theme");
    expect(injected).not.toContain("<style");
    expect(injected.indexOf("<script>")).toBe(injected.indexOf("<head>") + "<head>".length);
    expect(scriptOf(injected)).toContain('"abc123"');
    expect(() => new Function(scriptOf(injected))).not.toThrow();
  });

  it("goes in without head or doctype changes, and never inside a comment", () => {
    expect(injectHtmlPageState("<p>hi</p>", "h").startsWith("<script>")).toBe(true);
    const docOnly = injectHtmlPageState("<!doctype html><p>hi</p>", "h");
    expect(docOnly.startsWith("<!doctype html><script>")).toBe(true);
    expect(docOnly).not.toContain("<head>");
    const commented = injectHtmlPageState("<!-- <head> --><html><body>x</body></html>", "h");
    expect(commented.indexOf("<script>")).toBe(commented.indexOf("<html>") + "<html>".length);
    expect(
      injectHtmlPageState("<!-- c --><!DOCTYPE html><p>hi</p>", "h").startsWith(
        "<!-- c --><!DOCTYPE html><script>",
      ),
    ).toBe(true);
  });

  it("asks for the state script only with the page-state query flag", () => {
    expect(wantsHtmlPageState(new URL("http://x/a/page.html"))).toBe(false);
    expect(wantsHtmlPageState(new URL(withHtmlPageStateQuery("http://x/a/page.html")))).toBe(true);
    expect(withHtmlPageStateQuery("/a/page.html?workspace-revision=3")).toBe(
      "/a/page.html?workspace-revision=3&t3-page-state=1",
    );
  });

  it("restores everything for the same file and only id/name fields once the file changed", () => {
    const applied: string[] = [];
    let onMessage: ((event: unknown) => void) | undefined;
    const parent = {};
    const field = (key: string) => ({
      tagName: "INPUT",
      type: "text",
      value: "",
      getAttribute: () => null,
      dispatchEvent: () => {
        applied.push(key);
        return true;
      },
    });
    const document = {
      addEventListener: () => undefined,
      querySelector: () => null,
      getElementById: (id: string) => field(`#${id}`),
      getElementsByName: (name: string) => [field(`n${name}`)],
      body: { children: [{ localName: "input", ...field("p") }] },
    };
    const window = {
      parent,
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        if (type === "message") onMessage = handler;
      },
      scrollTo: () => {
        applied.push("scroll");
      },
    };
    const state = (h: string) => ({
      data: {
        jsonrpc: "2.0",
        method: "t3/notifications/state-restore",
        params: {
          v: 1,
          state: {
            f: { "#id": "a", 'n["name",null]': "b", "pinput:0": "c" },
            s: { "@": [0, 50] },
            h,
          },
        },
      },
      source: parent,
    });
    const run = (savedHash: string) => {
      applied.length = 0;
      NodeVM.runInNewContext(scriptOf(injectHtmlPageState("<html><head></head></html>", "new")), {
        window,
        document,
        Event: function Event() {},
        setTimeout: () => 0,
        clearTimeout: () => undefined,
      });
      onMessage?.(state(savedHash));
      return [...new Set(applied)].toSorted();
    };
    expect(run("new")).toEqual(["#id", "nname", "p", "scroll"]);
    expect(run("old")).toEqual(["#id", "nname"]);
  });
});

describe("injectHtmlRenderBootstrap", () => {
  it("puts the theme ahead of the page's own head content", () => {
    const html =
      "<!doctype html><html><head><style>:root{--background:red}</style></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    const themeAt = injected.indexOf('<style id="t3-theme">');
    expect(themeAt).toBeGreaterThan(injected.indexOf("<head>"));
    expect(themeAt).toBeLessThan(injected.indexOf(":root{--background:red}"));
    expect(injected).toContain('<meta charset="utf-8">');
    expect(injected).toContain('name="viewport"');
  });

  it.each([
    "<html><head data-condition='x > 0'>",
    '<html><head data-condition="x > 0" data-label=\'it "works"\'>',
    "<html data-condition='x > 0'>",
    '<html data-condition="x > 0" data-label="it \'works\'">',
  ])("keeps the bootstrap after the complete opening tag: %s", (opening) => {
    const prefix = `<!doctype html>${opening}`;
    const head = opening.startsWith("<html><head") ? "" : "<head>";
    const content = `${head ? "" : "<title>Report</title></head>"}<body><p>Report</p></body></html>`;
    const injected = injectHtmlRenderBootstrap(prefix + content);
    expect(injected.startsWith(`${prefix}${head}<meta charset="utf-8">`)).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeGreaterThan(prefix.length);
    expect(injected).toContain("<script>");
    expect(injected.endsWith(content)).toBe(true);
  });

  it("wraps fragments without a head and keeps existing meta tags", () => {
    const fragment =
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p>hi</p>';
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.match(/charset/g)).toHaveLength(1);
    expect(injected.match(/name="viewport"/g)).toHaveLength(1);
    expect(injected.endsWith("<p>hi</p>")).toBe(true);
  });

  it.each(["textarea", "iframe", "plaintext"])("keeps the bootstrap outside %s content", (tag) => {
    const fragment = `<${tag}><head><meta name="viewport"></head></${tag}>`;
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeLessThan(injected.indexOf(`<${tag}>`));
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
    expect(injected.endsWith(fragment)).toBe(true);
  });

  it.each([
    '<template><head><meta name="viewport"></head></template>',
    '<template><template>inner</template><head><meta name="viewport"></head></template>',
  ])("keeps the bootstrap outside inert template content: %s", (fragment) => {
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeLessThan(injected.indexOf("<template>"));
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
    expect(injected.endsWith(fragment)).toBe(true);
  });

  it("ignores tags written inside comments and scripts", () => {
    const html =
      '<!-- copy <head> and <meta name="viewport"> here --><html><head>' +
      "<script>const tag = '<meta name=\"viewport\">';</script></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    expect(injected.indexOf('<style id="t3-theme">')).toBeGreaterThan(
      injected.indexOf("<html><head>"),
    );
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
  });
});

describe("readHtmlRenderLinkRequest", () => {
  it("accepts only http(s) URLs in an MCP Apps ui/open-link request", () => {
    const link = (url: unknown, modifiers = {}) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "ui/open-link",
      params: { url, ...modifiers },
    });
    expect(readHtmlRenderLinkRequest(link("https://example.com/a"))).toEqual({
      id: 1,
      url: "https://example.com/a",
      metaKey: false,
      ctrlKey: false,
    });
    expect(
      readHtmlRenderLinkRequest(link("https://example.com/a", { metaKey: true, ctrlKey: "yes" })),
    ).toEqual({ id: 1, url: "https://example.com/a", metaKey: true, ctrlKey: false });
    expect(readHtmlRenderLinkRequest(link("javascript:alert(1)"))).toBeUndefined();
    expect(readHtmlRenderLinkRequest(link("file:///etc/passwd"))).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({
        jsonrpc: "2.0",
        method: "ui/open-link",
        params: { url: "https://example.com" },
      }),
    ).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({ type: "t3-html-render-link", url: "https://example.com" }),
    ).toBeUndefined();
  });
});

describe("readHtmlRenderImageRequest", () => {
  it("accepts http(s) and inline image URLs in an open-image notification", () => {
    const image = (params: unknown) => ({
      jsonrpc: "2.0",
      method: "t3/notifications/open-image",
      params,
    });
    expect(
      readHtmlRenderImageRequest(image({ src: "data:image/png;base64,AA", name: " Chart " })),
    ).toEqual({ images: [{ src: "data:image/png;base64,AA", name: "Chart" }], index: 0 });
    expect(readHtmlRenderImageRequest(image({ src: "https://example.com/a.png" }))).toEqual({
      images: [{ src: "https://example.com/a.png", name: "Image" }],
      index: 0,
    });
    const boundaryImage = readHtmlRenderImageRequest(
      image({ src: "https://example.com/a.png", name: "a".repeat(199) + "😀" }),
    );
    expect(boundaryImage?.images[0]?.name.isWellFormed()).toBe(true);
    expect(boundaryImage?.images[0]?.name).toBe("a".repeat(199));
    expect(readHtmlRenderImageRequest(image({ src: "javascript:alert(1)" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "data:text/html,<p>" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "blob:null/1" }))).toBeUndefined();
  });

  it("keeps the page's other images, dropping unsafe ones, around the clicked image", () => {
    const b = { src: "https://example.com/b.png", name: "B" };
    const params = {
      ...b,
      images: [{ src: "https://example.com/a.png", name: "A" }, { src: "blob:null/1" }, b, null],
      index: 2,
    };
    const request = (overrides: object) =>
      readHtmlRenderImageRequest({
        jsonrpc: "2.0",
        method: "t3/notifications/open-image",
        params: { ...params, ...overrides },
      });
    expect(request({})).toEqual({
      images: [{ src: "https://example.com/a.png", name: "A" }, b],
      index: 1,
    });
    // An index that does not point at the clicked image falls back to that image alone.
    expect(request({ index: 0 })).toEqual({ images: [b], index: 0 });
    expect(request({ index: -1 })).toEqual({ images: [b], index: 0 });
  });
});

describe("htmlRenderFromToolItem", () => {
  const result = { htmlRender: reference, message: "Rendered above your reply." };

  it("reads the reference from each provider's result envelope", () => {
    for (const [toolName, output] of [
      ["mcp__t3-code__html_render", [{ type: "text", text: JSON.stringify(result) }]],
      ["t3-code.html_render", { structuredContent: result, content: [] }],
      ["t3-code-thread_1_html_render", JSON.stringify(result)],
      ["html_render", result],
      // OpenCode 2 Code Mode reports a script's nested html_render call as one `execute` item.
      ["execute", JSON.stringify(result)],
    ] as const) {
      expect(htmlRenderFromToolItem({ toolName, output })).toEqual(reference);
    }
  });
});
