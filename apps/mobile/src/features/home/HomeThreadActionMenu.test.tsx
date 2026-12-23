import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  menuInput: null as null | Record<string, unknown>,
  menuProps: null as null | Record<string, unknown>,
  snoozeSheet: null as null | { onSnooze: (until: string) => void },
  snooze: vi.fn(),
  openCustomSnooze: null as null | (() => void),
}));

const environments = {
  snoozePresetsByEnvironmentId: new Map(),
  settlementEnvironmentIds: new Set(["env-1"]),
  snoozeEnvironmentIds: new Set(["env-1"]),
  pinningEnvironmentIds: new Set(["env-1"]),
  autoSettleOptOutEnvironmentIds: new Set<string>(),
  notificationControlEnvironmentIds: new Set(["env-1"]),
  autoSnoozeEnvironmentIds: new Set(["env-1"]),
  titleRegenerationEnvironmentIds: new Set<string>(),
};

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => environments }));
vi.mock("../../state/presentation", () => ({ threadListEnvironmentsAtom: {} }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: { children: ReactNode } & Record<string, unknown>) => {
    harness.menuProps = props;
    return <div>{props.children}</div>;
  },
}));
vi.mock("../threads/CustomSnoozeSheet", () => ({
  CustomSnoozeSheet: (props: { onSnooze: (until: string) => void }) => {
    harness.snoozeSheet = props;
    return <div>sheet</div>;
  },
}));
vi.mock("../threads/useThreadListV2RowMenu", () => ({
  useThreadListRowMenu: (input: Record<string, unknown> & { openCustomSnooze: () => void }) => {
    harness.menuInput = input;
    harness.openCustomSnooze = input.openCustomSnooze;
    return {
      menuActions: [{ id: "settle", title: "Settle" }],
      handleMenuAction: () => undefined,
      handleSnooze: harness.snooze,
    };
  },
}));

import { HomeThreadActionMenu, type HomeThreadActions } from "./HomeThreadActionMenu";

afterEach(() => {
  vi.clearAllMocks();
  harness.snoozeSheet = null;
});

const thread = { environmentId: "env-1", id: "thread-1" };
const actions = { onDeleteThread: vi.fn(), onPinThread: vi.fn() } as unknown as HomeThreadActions;

function render(variant: "card" | "slim", snoozed?: boolean) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      <HomeThreadActionMenu
        thread={thread as never}
        variant={variant}
        snoozed={snoozed}
        now="2026-12-05T10:00:00.000Z"
        actions={actions}
      >
        <span>row</span>
      </HomeThreadActionMenu>,
    ),
  );
  return { [Symbol.dispose]: () => act(() => root.unmount()) };
}

it("opens the shared row menu on long press with the environment's capabilities", () => {
  using _root = render("card");

  expect(harness.menuProps?.shouldOpenOnLongPress).toBe(true);
  expect(harness.menuProps?.actions).toEqual([{ id: "settle", title: "Settle" }]);
  expect(harness.menuInput).toMatchObject({
    variant: "card",
    settlementSupported: true,
    snoozeSupported: true,
    pinningSupported: true,
    autoSettleOptOutSupported: false,
    notificationControlsSupported: true,
    autoSnoozeSupported: true,
    titleRegenerationSupported: false,
    // Home has no manual order.
    reorderSupported: false,
    snoozePresetMinute: "2026-12-05T10:00:00.000Z",
    onDeleteThread: actions.onDeleteThread,
    onPinThread: actions.onPinThread,
  });
});

it("passes the shelf kind through so settled rows offer Un-settle and snoozed rows Wake", () => {
  using _root = render("slim");
  expect(harness.menuInput).toMatchObject({ variant: "slim" });
  using _snoozed = render("card", true);
  expect(harness.menuInput).toMatchObject({ variant: "card", snoozed: true });
});

it("Custom… opens the snooze sheet and a chosen time snoozes the thread", () => {
  using _root = render("card");
  expect(harness.snoozeSheet).toBeNull();
  act(() => harness.openCustomSnooze!());
  expect(harness.snoozeSheet).not.toBeNull();
  act(() => harness.snoozeSheet!.onSnooze("2026-12-06T08:00:00.000Z"));
  expect(harness.snooze).toHaveBeenCalledWith("2026-12-06T08:00:00.000Z");
});
