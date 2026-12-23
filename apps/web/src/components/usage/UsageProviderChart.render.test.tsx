import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  const plain = (strings: TemplateStringsArray, ...values: ReadonlyArray<object>) =>
    String.raw({ raw: strings }, ...values.map((value) => Object.values(value)[0]));
  return {
    ...gt,
    useGT: () => plain,
    useMessages: () => gt.mSource,
    useLocale: () => "en",
    T: ({ children }: { children: unknown }) => children,
  };
});

import { UsageProviderChart } from "./UsageProviderChart";
import "../../i18n/initializeI18n";

const daily = [
  {
    day: "2026-11-21",
    costUsd: 170,
    totalTokens: 0,
    byProvider: new Map([
      ["claude" as const, { costUsd: 100, totalTokens: 0 }],
      ["codex" as const, { costUsd: 70, totalTokens: 0 }],
    ]),
  },
];

function render(metric: "cost" | "tokens") {
  const chart = createElement(UsageProviderChart, {
    providers: ["claude", "codex"],
    days: ["2026-11-21"],
    daily,
    hours: [],
    hourly: [],
    metric,
    referenceTime: undefined,
    resolution: "day",
    timeZone: "UTC",
    hour12: false,
  });
  return renderToStaticMarkup(chart);
}

describe("UsageProviderChart", () => {
  it("adds the providers up to a total", () => {
    const markup = render("cost");
    expect(markup).toContain(">Total<");
    expect(markup).toContain("<td>$170.00</td>");
  });
});
