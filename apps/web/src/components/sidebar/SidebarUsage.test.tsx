import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import "../../i18n/initializeI18n";
import { SidebarUsage } from "./SidebarUsage";

// Static markup renders without a GT provider, so `gt` resolves to the English source here.
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  const english = (strings: TemplateStringsArray, ...values: ReadonlyArray<never>) =>
    gt.mSource(gt.msg(strings, ...values));
  return { ...gt, useGT: () => english };
});

const state = vi.hoisted(() => ({
  presentations: new Map<string, unknown>(),
  settings: { usageResetPlans: {} } as unknown,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: { readonly isSettings?: boolean }) =>
    atom?.isSettings ? state.settings : state.presentations,
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { refreshProviders: {}, settingsValueAtom: () => ({ isSettings: true }) },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => Promise.resolve() }));
vi.mock("../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-09-03T12:00" }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));

const checkedAt = "2026-09-03T11:59:00.000Z";
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 25,
  windowDurationMins: 10080,
  resetsAt: "2026-09-06T12:00:00.000Z",
};
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
};
function setWindows(windows: unknown[], connection = "connected", resetCredits?: unknown) {
  state.presentations = new Map([
    [
      "test-env",
      {
        entry: { target: { label: "Test only" } },
        connection: { phase: connection },
        serverConfig: {
          providers: [
            {
              instanceId: "codex",
              driver: "codex",
              enabled: true,
              installed: true,
              status: "ready",
              auth: { status: "authenticated" },
              checkedAt,
              models: [],
              slashCommands: [],
              skills: [],
              usageLimits: { checkedAt, windows, ...(resetCredits ? { resetCredits } : {}) },
            },
          ],
        },
      },
    ],
  ]);
}

describe("offline sidebar usage fixture", () => {
  it("shows the weekly window and links to usage", () => {
    setWindows([weekly]);
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    expect(html).toContain("Codex Weekly");
    expect(html).toContain("75%");
    expect(html).toContain('href="/usage"');
    expect(html).not.toContain("Session");
  });
  it("shows both reported windows and marks disconnected data stale", () => {
    setWindows([weekly, session], "disconnected");
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    expect(html).toContain("Codex Weekly");
    expect(html).toContain("Codex Session");
    expect(html).toContain("75% stale");
    expect(html).toContain("60% stale");
  });
  it("shows a limit that has reset since it was read as unknown, each marked by its own read time", () => {
    const passed = {
      ...weekly,
      observedAt: "2026-09-03T11:00:00.000Z",
      resetsAt: "2026-09-03T11:30:00.000Z",
    };
    setWindows([passed, session], "connected", {
      availableCount: 2,
      nextExpiresAt: "2026-09-03T11:50:00.000Z",
    });
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    expect(html).not.toContain("75%");
    expect(html).toContain("Unknown stale");
    expect(html).toContain("60%");
    expect(html).not.toContain("60% stale");
    expect(html).not.toContain("reset credits banked");
  });
  it("hides the 5-hour bar when no 5-hour limit is running", () => {
    setWindows([weekly, { ...session, resetsAt: "2026-09-03T11:00:00.000Z" }]);
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    expect(html).toContain("Codex Weekly");
    expect(html).not.toContain("Codex Session");
  });
  it("shows no reset text or account line, only a count badge on the weekly bar", () => {
    setWindows([weekly, session], "connected", {
      availableCount: 2,
      nextExpiresAt: "2026-09-10T22:00:00.000Z",
    });
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    expect(html).not.toContain("expires");
    expect(html).not.toContain("reset credits ·");
    expect(html).not.toContain("redemption unavailable");
    expect(html.match(/2 reset credits banked/g)).toHaveLength(1);
    expect(html.indexOf("Codex Weekly")).toBeLessThan(html.indexOf("2 reset credits banked"));
  });
  it("marks a scheduled reset only on the limit it resets, with that limit's credit count", () => {
    const fable = { ...weekly, id: "fable", label: "Weekly · Fable", usedPercent: 10 };
    const options = [
      { creditId: "w", label: "Weekly reset", description: "d", availableCount: 1 },
      { creditId: "f", label: "Fable reset", description: "d", availableCount: 1 },
    ];
    setWindows([weekly, fable, session], "connected", { availableCount: 2, options });
    state.settings = {
      usageResetPlans: {
        "test-env:codex": {
          creditId: "w",
          plannedAt: "2026-09-04T12:00:00.000Z",
          windowResetsAt: weekly.resetsAt,
        },
      },
    };
    const html = renderToStaticMarkup(createElement(SidebarUsage));
    state.settings = { usageResetPlans: {} };
    expect(html.match(/data-testid="reset-marker"/g)).toHaveLength(1);
    expect(html.indexOf("Codex Weekly<")).toBeLessThan(html.indexOf("reset-marker"));
    expect(html.indexOf("reset-marker")).toBeLessThan(html.indexOf("Codex Fable Weekly<"));
    expect(html.match(/1 reset credit banked/g)).toHaveLength(2);
  });
  it("shows no floating surface when no usage windows are reported", () => {
    setWindows([]);
    expect(renderToStaticMarkup(createElement(SidebarUsage))).toBe("");
  });
});
