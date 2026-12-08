import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_FEED_COLLAPSED_COUNT } from "@t3tools/client-runtime/state/homeOnePage";
import { HomeSinceFeed } from "./HomeSinceFeed";

vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  const english = (strings: TemplateStringsArray, ...values: ReadonlyArray<never>) =>
    gt.mFallback(gt.msg(strings, ...values));
  return { ...gt, useGT: () => english, T: (props: { children: unknown }) => props.children };
});

const entries = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    key: `k${index}`,
    kind: "finished" as const,
    at: 0,
    title: `Entry ${index}`,
    detail: null,
    thread: null,
  }));

const render = (count: number) =>
  renderToStaticMarkup(
    createElement(HomeSinceFeed, {
      entries: entries(count),
      nowMs: 60_000,
      seenLabel: null,
      projectName: () => null,
      onOpen: () => undefined,
      onMarkSeen: () => undefined,
    }),
  );

describe("HomeSinceFeed", () => {
  it("lists the first five entries and offers Show more for the rest", () => {
    const html = render(30);
    expect(html.match(/Entry \d+/g)).toHaveLength(HOME_FEED_COLLAPSED_COUNT);
    expect(html).toContain("Show more");
    expect(html).toContain("25 more");
    expect(html).toContain("Mark seen");
  });

  it("has no Show more row for five entries or fewer", () => {
    const html = render(HOME_FEED_COLLAPSED_COUNT);
    expect(html.match(/Entry \d+/g)).toHaveLength(HOME_FEED_COLLAPSED_COUNT);
    expect(html).not.toContain("Show more");
  });
});
