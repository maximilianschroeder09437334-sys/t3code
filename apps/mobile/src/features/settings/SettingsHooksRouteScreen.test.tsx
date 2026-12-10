import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    refresh: vi.fn(),
    listeners: [] as Array<(state: string) => void>,
    hooks: [] as Array<Record<string, unknown>>,
    alert: vi.fn(),
    approve: vi.fn(async () => ({ _tag: "Success" })),
    approveTag: { permissionAtom: () => true },
    otherTag: { permissionAtom: () => true },
    canWrite: true,
    navigationCapability: false,
    hooksList: vi.fn((_input: unknown) => ({})),
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  ScrollView: Children,
  TextInput: ({ value }: { value: string }) => <pre>{value}</pre>,
  Switch: () => null,
  Alert: { alert: mocks.alert },
  AppState: {
    addEventListener: (_event: string, callback: (state: string) => void) => {
      mocks.listeners.push(callback);
      return {
        remove: () => {
          mocks.listeners = mocks.listeners.filter((item) => item !== callback);
        },
      };
    },
  },
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: mocks.hooks,
    error: null,
    isPending: false,
    refresh: mocks.refresh,
  }),
}));
vi.mock("../../state/hooks", () => ({
  hooksList: mocks.hooksList,
  hookApprove: mocks.approveTag,
  hookSetEnabled: mocks.otherTag,
  hookUpdateDraft: mocks.otherTag,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => (command === mocks.approveTag ? mocks.approve : vi.fn()),
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => mocks.canWrite,
  useEnvironmentScope: () => true,
}));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  AndroidSettingsEnvironmentFilter: () => null,
  SettingsEnvironmentFilterHeader: () => null,
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    availableTargets: [{ environmentId: "pc", label: "PC" }],
    selectedTargets: [
      {
        environmentId: "pc",
        label: "PC",
        serverConfig: {
          environment: { capabilities: { hookBrowserNavigation: mocks.navigationCapability } },
        },
      },
    ],
    projectGroups: [
      {
        key: "p",
        label: "Project",
        members: [
          { project: { id: "p", title: "Project", environmentId: "pc", archivedAt: null } },
        ],
      },
    ],
    selectedProjectKey: null,
  }),
}));

import { SettingsHooksRouteScreen } from "./SettingsHooksRouteScreen";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.refresh.mockReset();
  mocks.listeners = [];
  mocks.hooks = [];
  mocks.alert.mockReset();
  mocks.approve.mockClear();
  mocks.canWrite = true;
  mocks.navigationCapability = false;
  mocks.hooksList.mockClear();
});

it("requests the new navigation event only from a server that advertises it", () => {
  act(() => root.render(<SettingsHooksRouteScreen />));
  let input = mocks.hooksList.mock.calls.at(-1)?.[0] as { input: { supportedEvents: string[] } };
  expect(input.input.supportedEvents).not.toContain("before_browser_navigation");
  mocks.navigationCapability = true;
  act(() => root.render(<SettingsHooksRouteScreen />));
  input = mocks.hooksList.mock.calls.at(-1)?.[0] as { input: { supportedEvents: string[] } };
  expect(input.input.supportedEvents).toContain("before_browser_navigation");
});

it("shows draft review and sends the reviewed event, scope and hash only after confirmation", async () => {
  const hash = "a".repeat(64);
  const script = 'return { decision: "allow" };';
  mocks.hooks = [
    {
      id: "browser-recovery",
      projectId: "p",
      name: "Require browser recovery after failure",
      event: "before_browser_action",
      scope: "all-projects",
      script,
      scriptSha256: hash,
      status: "draft",
      enabled: false,
      createdAt: 1,
    },
  ];
  act(() => root.render(<SettingsHooksRouteScreen />));
  expect(container.textContent).toContain(script);
  const button = container.querySelector<HTMLButtonElement>(
    '[aria-label="Review and approve Require browser recovery after failure"]',
  );
  expect(button).not.toBeNull();
  act(() => button!.click());
  expect(mocks.approve).not.toHaveBeenCalled();
  const [title, message, choices] = mocks.alert.mock.calls[0] as unknown as [
    string,
    string,
    Array<{ text: string; onPress?: () => void }>,
  ];
  expect(title).toBe("Approve this exact script?");
  expect(message).toContain(hash);
  expect(message).toContain("Before T3 preview_act action");
  expect(message).toContain("all projects in this environment");
  const confirm = choices.find((choice) => choice.text === "Approve")?.onPress;
  expect(confirm).toBeDefined();
  mocks.canWrite = false;
  act(() => confirm!());
  expect(mocks.approve).not.toHaveBeenCalled();
  mocks.canWrite = true;
  await act(async () => confirm!());
  expect(mocks.approve).toHaveBeenCalledWith({
    environmentId: "pc",
    input: {
      projectId: "p",
      hookId: "browser-recovery",
      reviewedSha256: hash,
      reviewedEvent: "before_browser_action",
      reviewedScope: "all-projects",
    },
  });
});
afterEach(() => act(() => root.unmount()));

it("refreshes hook state on foreground and when the user asks", () => {
  act(() => root.render(<SettingsHooksRouteScreen />));
  expect(mocks.listeners.length).toBeGreaterThan(0);
  act(() => mocks.listeners.forEach((listener) => listener("background")));
  expect(mocks.refresh).not.toHaveBeenCalled();
  act(() => mocks.listeners.forEach((listener) => listener("active")));
  expect(mocks.refresh).toHaveBeenCalled();
  mocks.refresh.mockClear();
  const button = container.querySelector<HTMLButtonElement>(
    '[aria-label="Refresh hooks for All projects"]',
  );
  expect(button).not.toBeNull();
  act(() => button!.click());
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
