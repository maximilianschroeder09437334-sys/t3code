import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type PressProps = Children & {
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
};

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children, onPress, onLongPress, accessibilityLabel }: PressProps) => (
    <div
      role="button"
      aria-label={accessibilityLabel}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: { merged: "merged" } }));

import { HomeCardActions } from "./HomeCardActions";
import { HomeSinceFeed } from "./HomeSinceFeed";
import { HomeStepBar } from "./HomeStepBar";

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

it("shows the step name on long press", async () => {
  const thread = {
    homePlanSteps: [
      { text: "Plan it", status: "completed" },
      { text: "Build it", status: "running" },
    ],
  } as never;
  const container = await mount(<HomeStepBar thread={thread} />);
  expect(container.textContent).not.toContain("2. Build it");
  const second = container.querySelectorAll("[role=button]")[1]!;
  await act(async () => {
    second.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
  expect(container.textContent).toContain("2. Build it");
});

it("shows the step name on tap and hides it on a second tap", async () => {
  const thread = {
    homePlanSteps: [
      { text: "Plan it", status: "completed" },
      { text: "Build it", status: "running" },
    ],
  } as never;
  const container = await mount(<HomeStepBar thread={thread} />);
  const second = container.querySelectorAll<HTMLElement>("[role=button]")[1]!;
  await act(async () => second.click());
  expect(container.textContent).toContain("2. Build it");
  await act(async () => second.click());
  expect(container.textContent).not.toContain("2. Build it");
});

it("offers Open, Settle and Snooze by variant", async () => {
  const props = {
    title: "T",
    snoozeActions: [],
    onSnoozeAction: () => undefined,
    onOpen: () => undefined,
    onSettle: () => undefined,
  };
  expect(labels(await mount(<HomeCardActions variant="settle" {...props} />))).toEqual([
    "Open T",
    "Settle T",
    "Choose when to snooze T",
  ]);
  document.body.innerHTML = "";
  expect(labels(await mount(<HomeCardActions variant="ask" {...props} />))).toEqual([
    "Open T",
    "Choose when to snooze T",
  ]);
  document.body.innerHTML = "";
  expect(labels(await mount(<HomeCardActions variant="open" {...props} />))).toEqual(["Open T"]);
});

it("feed: Mark seen, row open and empty text", async () => {
  const thread = { id: "t1" };
  const onOpen = vi.fn();
  const onMarkSeen = vi.fn();
  const entry = { key: "k", kind: "finished", at: 0, title: "Done thing", detail: null, thread };
  const container = await mount(
    <HomeSinceFeed
      entries={[entry] as never}
      nowMs={60_000}
      seenLabel={null}
      projectName={() => "Proj"}
      onOpen={onOpen}
      onMarkSeen={onMarkSeen}
    />,
  );
  await act(async () => {
    container.querySelector<HTMLElement>("[aria-label='Mark seen']")!.click();
  });
  expect(onMarkSeen).toHaveBeenCalledTimes(1);
  await act(async () => {
    container.querySelector<HTMLElement>("[aria-label^='Done thing']")!.click();
  });
  expect(onOpen).toHaveBeenCalledWith(thread);

  document.body.innerHTML = "";
  const empty = await mount(
    <HomeSinceFeed
      entries={[]}
      nowMs={0}
      seenLabel="09:30"
      projectName={() => null}
      onOpen={onOpen}
      onMarkSeen={onMarkSeen}
    />,
  );
  expect(empty.textContent).toContain("Nothing new since 09:30.");
});
