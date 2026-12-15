import { describe, expect, it } from "vite-plus/test";

import { resolveThreadStatusPresentation } from "./SidebarThreadRow";

type Gt = Parameters<typeof resolveThreadStatusPresentation>[0];

// Plain-English stand-in for useGT: both gt`...` and gt({ context })`...` return the source text.
const render = (strings: TemplateStringsArray, ...values: unknown[]) =>
  String.raw({ raw: strings }, ...values);
const gt = ((first: TemplateStringsArray | object, ...values: unknown[]) =>
  "raw" in first ? render(first, ...values) : render) as Gt;

const idle = { status: "ready", goal: false, woke: false, unread: false } as const;

describe("resolveThreadStatusPresentation (#383)", () => {
  it("an ended, unread turn reads New reply in a neutral colour, not a green Done", () => {
    const presentation = resolveThreadStatusPresentation(gt, { ...idle, unread: true });
    expect(presentation).toMatchObject({
      label: "New reply",
      icon: "reply",
      className: "text-foreground",
    });
  });

  it("settled work whose result is read still says Wrapped up", () => {
    expect(
      resolveThreadStatusPresentation(gt, { ...idle, unread: true, wrappedUp: true }),
    ).toMatchObject({ label: "Wrapped up" });
  });

  it("a read, idle row has no status", () => {
    expect(resolveThreadStatusPresentation(gt, idle)).toBeNull();
  });
});
