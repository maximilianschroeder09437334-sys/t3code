import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type PressProps = Children & { accessibilityLabel?: string; onPress?: () => void };

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children, accessibilityLabel, onPress }: PressProps) => (
    <div role="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </div>
  ),
}));
vi.mock("../../components/NightlySky", () => ({
  IS_NIGHTLY_STAGE: false,
  NightlySky: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({
  PullRequestGlyph: { pullRequest: "pullRequest" },
}));

import { HomeHeaderRow } from "./HomeHeaderRow";
import { homeHeaderShortcuts } from "./homeHeaderShortcuts";

afterEach(() => {
  document.body.innerHTML = "";
});

async function mount(element: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(element));
  return container;
}

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll("[role=button]")].map((node) => node.getAttribute("aria-label"));

const base = { openChecklistCount: 3, checklistOpen: false, onToggleChecklist: () => undefined };

it("header: only Home and the Checklist pill while the tab bar shows every section", async () => {
  const container = await mount(
    <HomeHeaderRow {...base} shortcuts={homeHeaderShortcuts([], vi.fn())} />,
  );
  expect(container.textContent).toContain("Home");
  expect(labels(container)).toEqual(["Checklist, 3 open"]);
});

it("header: a section hidden from the tab bar keeps its shortcut", async () => {
  const select = vi.fn();
  const container = await mount(
    <HomeHeaderRow {...base} shortcuts={homeHeaderShortcuts(["usage"], select)} />,
  );
  expect(labels(container)).toEqual(["Checklist, 3 open", "Usage"]);
  await act(async () => container.querySelector<HTMLElement>("[aria-label='Usage']")!.click());
  expect(select).toHaveBeenCalledWith("usage");
});
