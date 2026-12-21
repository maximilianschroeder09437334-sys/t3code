import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type PressProps = Children & {
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  className?: string;
  style?: { flex?: number };
};

vi.mock("react-native", () => ({
  View: ({ children, className, accessibilityLabel }: Children & PressProps) => (
    <div className={className} aria-label={accessibilityLabel}>
      {children}
    </div>
  ),
  Pressable: ({
    children,
    onPress,
    onLongPress,
    accessibilityLabel,
    className,
    style,
  }: PressProps) => (
    <div
      role="button"
      aria-label={accessibilityLabel}
      className={className}
      data-flex={style?.flex}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: Children & { numberOfLines?: number }) => (
    <span data-lines={numberOfLines}>{children}</span>
  ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: { merged: "merged" } }));

import { HomeCardActions } from "./HomeCardActions";
import { HomeCardTitle } from "./HomeCardTitle";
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

it("card: Open, Settle and Snooze sit in one row, each button sharing the width", async () => {
  const container = await mount(
    <HomeCardActions
      variant="settle"
      title="T"
      snoozeActions={[]}
      onSnoozeAction={() => undefined}
      onOpen={() => undefined}
      onSettle={() => undefined}
    />,
  );
  const group = container.querySelector("[aria-label='Card actions']")!;
  expect(group.className).toContain("flex-row");
  expect(group.className).not.toContain("flex-col");
  const buttons = [...group.querySelectorAll("[role=button]")];
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(button.getAttribute("data-flex")).toBe("1");
    expect(button.className).toContain("h-9");
  }
  expect(buttons.map((button) => button.textContent)).toEqual(["Open", "Settle", "Snooze"]);
});

it("card: the title takes up to two lines on a row of its own", async () => {
  const container = await mount(
    <HomeCardTitle title="Farming the long title" colorClassName="text-foreground" regenerating />,
  );
  const title = container.querySelector("span")!;
  expect(title.dataset.lines).toBe("2");
  expect(title.textContent).toBe("Farming the long title");
});

function feedEntries(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    key: `k${index}`,
    kind: "finished",
    at: 0,
    title: `Entry ${index}`,
    detail: null,
    thread: { id: `t${index}` },
  }));
}

it("feed: shows five entries, Show more reveals the rest and Show less collapses", async () => {
  const container = await mount(
    <HomeSinceFeed
      entries={feedEntries(30) as never}
      nowMs={60_000}
      seenLabel={null}
      projectName={() => null}
      onOpen={() => undefined}
      onMarkSeen={() => undefined}
    />,
  );
  const rows = () => container.querySelectorAll("[aria-label^='Entry ']").length;
  expect(rows()).toBe(5);
  expect(container.textContent).toContain("30");
  expect(container.querySelector("[aria-label='Mark seen']")).not.toBeNull();
  await act(async () => container.querySelector<HTMLElement>("[aria-label='Show more']")!.click());
  expect(rows()).toBe(30);
  await act(async () => container.querySelector<HTMLElement>("[aria-label='Show less']")!.click());
  expect(rows()).toBe(5);
});

it("feed: five entries or fewer have no Show more row", async () => {
  const container = await mount(
    <HomeSinceFeed
      entries={feedEntries(5) as never}
      nowMs={60_000}
      seenLabel={null}
      projectName={() => null}
      onOpen={() => undefined}
      onMarkSeen={() => undefined}
    />,
  );
  expect(container.querySelectorAll("[aria-label^='Entry ']")).toHaveLength(5);
  expect(container.querySelector("[aria-label='Show more']")).toBeNull();
});
