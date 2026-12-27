import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const harness = vi.hoisted(() => ({
  shelfInput: null as null | { expanded: boolean; visibleCount: number; scopes: unknown },
  unloaded: 0,
  exhausted: false,
  loading: false,
  failed: false,
  retry: vi.fn(),
}));

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: Children & { onPress?: () => void; accessibilityLabel?: string }) => (
    <div aria-label={accessibilityLabel} role="button" onClick={onPress}>
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../state/olderSettledShelf", () => ({
  useOlderSettledShelf: (input: { expanded: boolean; visibleCount: number; scopes: unknown }) => {
    harness.shelfInput = input;
    return {
      isListed: () => true,
      unloadedCount: () => harness.unloaded,
      exhausted: harness.exhausted,
      loading: harness.loading,
      failed: harness.failed,
      retry: harness.retry,
    };
  },
  useOlderSettledShelfGrowth: () => undefined,
}));
vi.mock("../../state/use-composer-drafts", () => ({
  useComposerDraft: () => null,
  composerDraftHasUserContent: () => false,
}));
vi.mock("../../state/use-thread-outbox", () => ({ useQueuedThreadKeys: () => new Set() }));
vi.mock("../threads/queued-message-icon", () => ({ QueuedMessageIcon: () => null }));
vi.mock("../threads/ThreadComputeClaim", () => ({ ThreadComputeClaim: () => null }));
vi.mock("../threads/ThreadDraftTag", () => ({ ThreadDraftTag: () => null }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../threads/ThreadPrBadge", () => ({ ThreadPrBadge: () => null }));
vi.mock("../threads/thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("./HomeThreadActionMenu", () => ({
  HomeThreadActionMenu: ({ children }: Children) => <div>{children}</div>,
}));

import { HOME_SETTLED_PAGE_SIZE } from "@t3tools/client-runtime/state/homeDashboard";
import { HomeParkedSections } from "./HomeParkedSections";

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  Object.assign(harness, { unloaded: 0, exhausted: false, loading: false, failed: false });
});

const settled = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    environmentId: "env-1",
    id: `thread-${index}`,
    projectId: "project-1",
    title: `Thread ${index}`,
    settledAt: "2026-12-01T10:00:00.000Z",
    snoozedUntil: null,
  }));

const SCOPES = [{ environmentId: "env-1", projectIds: null }] as never;

function mount(localSettled: number, searching = false) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const threads = settled(localSettled);
  act(() =>
    root.render(
      <HomeParkedSections
        parked={{ snoozed: [], settled: threads as never, predecessorsByKey: new Map() }}
        threads={threads as never}
        scopes={SCOPES}
        searching={searching}
        now="2026-12-05T10:00:00.000Z"
        projectNames={new Map()}
        onOpen={() => undefined}
        actions={{} as never}
        onOpenPullRequests={() => undefined}
      />,
    ),
  );
  const click = (label: string) =>
    act(() => container.querySelector<HTMLElement>(`[aria-label^="${label}"]`)!.click());
  return { container, click, unmount: () => act(() => root.unmount()) };
}

it("counts settled threads the client has not loaded yet", () => {
  harness.unloaded = 30;
  const { container, unmount } = mount(2);
  expect(container.textContent).toContain("Settled 32");
  unmount();
});

it("stops offering Show more once every older page was read", () => {
  harness.unloaded = 4;
  harness.exhausted = true;
  const { container, click, unmount } = mount(HOME_SETTLED_PAGE_SIZE);
  click("Settled");
  expect(container.textContent).toContain(`Settled ${HOME_SETTLED_PAGE_SIZE}`);
  expect(container.textContent).not.toContain("Show more");
  unmount();
});

it("asks for more rows with Show more and reports the threads still to come", () => {
  harness.unloaded = 30;
  const { container, click, unmount } = mount(HOME_SETTLED_PAGE_SIZE);
  click("Settled");
  expect(harness.shelfInput).toMatchObject({
    expanded: true,
    visibleCount: HOME_SETTLED_PAGE_SIZE,
  });
  expect(container.textContent).toContain("Show more (30)");

  const more = [...container.querySelectorAll("[role=button]")].find((node) =>
    node.textContent?.startsWith("Show more"),
  )!;
  act(() => (more as HTMLElement).click());
  expect(harness.shelfInput?.visibleCount).toBe(HOME_SETTLED_PAGE_SIZE * 2);
  unmount();
});

it("offers a retry when an older page fails to load", () => {
  harness.unloaded = 5;
  harness.failed = true;
  const { container, click, unmount } = mount(3);
  click("Settled");
  const retry = [...container.querySelectorAll("[role=button]")].find((node) =>
    node.textContent?.includes("Retry"),
  )!;
  act(() => (retry as HTMLElement).click());
  expect(harness.retry).toHaveBeenCalledTimes(1);
  unmount();
});

it("neither counts nor pages threads it does not hold while searching", () => {
  harness.unloaded = 30;
  const { container, click, unmount } = mount(2, true);
  expect(container.textContent).toContain("Settled 2");
  expect(container.textContent).not.toContain("Settled 32");
  click("Settled");
  expect(harness.shelfInput).toMatchObject({ expanded: true, visibleCount: 0 });
  unmount();
});

it("labels last activity and wake apart on snoozed rows, also with no wake time (D578)", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const snoozed = [
    {
      environmentId: "env-1",
      id: "snoozed-wake",
      projectId: "project-1",
      title: "Wakes later",
      settledAt: null,
      snoozedUntil: "2026-12-06T09:00:00.000Z",
      updatedAt: "2026-12-04T15:00:00.000Z",
    },
    {
      environmentId: "env-1",
      id: "snoozed-forever",
      projectId: "project-1",
      title: "No wake time",
      settledAt: null,
      snoozedUntil: null,
      updatedAt: "2026-12-04T15:00:00.000Z",
    },
  ];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <HomeParkedSections
        parked={{ snoozed: snoozed as never, settled: [], predecessorsByKey: new Map() }}
        threads={snoozed as never}
        scopes={SCOPES}
        searching={false}
        now="2026-12-05T10:00:00.000Z"
        projectNames={new Map()}
        onOpen={() => undefined}
        actions={{} as never}
        onOpenPullRequests={() => undefined}
      />,
    ),
  );
  act(() => container.querySelector<HTMLElement>(`[aria-label^="Snoozed"]`)!.click());
  expect(container.textContent).toMatch(/Last active Yesterday \d+:\d\d\s[AP]M/);
  expect(container.textContent).toMatch(/Wakes Tomorrow \d+:\d\d\s[AP]M/);
  expect(container.textContent).toContain("Wakes: no time set");
  act(() => root.unmount());
});

it("labels settled rows with their finish date and 12-hour time (D578)", () => {
  const { container, click, unmount } = mount(1);
  click("Settled");
  expect(container.textContent).toMatch(/Finished Tue \d+:\d\d\s[AP]M/);
  unmount();
});

it("scopes the shelf to the filter it is given", () => {
  const { unmount } = mount(2);
  expect(harness.shelfInput).toMatchObject({ scopes: SCOPES });
  unmount();
});
