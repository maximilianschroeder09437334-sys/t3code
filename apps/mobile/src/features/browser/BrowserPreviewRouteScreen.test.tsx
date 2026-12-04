import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const harness = vi.hoisted(() => ({
  open: undefined as unknown as (input: { input: Record<string, unknown> }) => Promise<unknown>,
  refresh: undefined as unknown as (...args: unknown[]) => void,
  tabs: { tabs: [] as unknown[], loaded: true, listError: null as string | null },
  alerts: [] as Array<[string, string?]>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children, onPress }: Children & { onPress?: () => void }) => (
    <div onClick={onPress}>{children}</div>
  ),
  TextInput: (props: {
    accessibilityLabel?: string;
    value?: string;
    editable?: boolean;
    keyboardType?: string;
    onChangeText?: (value: string) => void;
    onSubmitEditing?: () => void;
  }) => (
    <input
      aria-label={props.accessibilityLabel}
      data-keyboard={props.keyboardType}
      value={props.value}
      disabled={props.editable === false}
      onChange={(event) => props.onChangeText?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") props.onSubmitEditing?.();
      }}
    />
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ goBack: () => {} }),
}));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <i data-testid="spinner" />,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string, message?: string) => harness.alerts.push([title, message]),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: (props: {
    accessibilityLabel?: string;
    label?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel ?? props.label}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
vi.mock("../../lib/appState", () => ({ useAppForeground: () => true }));
vi.mock("../../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.open }));
vi.mock("../../state/preview", () => ({
  previewEnvironment: { open: {} },
  useThreadServerBrowserTabs: () => harness.tabs,
  refreshThreadServerBrowserTabs: (...args: unknown[]) => harness.refresh(...args),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("./BrowserTabMenu", () => ({ BrowserTabMenu: () => null }));
vi.mock("./PreviewStreamWebView", () => ({ PreviewStreamWebView: () => null }));

import { BrowserPreviewInline } from "./BrowserPreviewRouteScreen";

function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(<BrowserPreviewInline environmentId="environment-1" threadId="thread-1" />),
  );
  return { container, unmount: () => act(() => root.unmount()) };
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

function reset() {
  harness.open = vi.fn(async (_input) => AsyncResult.success({ tabId: "tab-1" }));
  harness.refresh = vi.fn((..._args: unknown[]) => {});
  harness.tabs = { tabs: [], loaded: true, listError: null };
  harness.alerts = [];
}

it("puts the address bar first and opens a server tab from the empty state", async () => {
  reset();
  const { container, unmount } = mount();
  const input = container.querySelector("input")!;
  // Top of the screen: the bar comes before the hint, not a centered form.
  const order = [...container.querySelectorAll("input, span")].map((node) => node.tagName);
  expect(order[0]).toBe("INPUT");
  expect(input.dataset.keyboard).toBe("web-search");
  const go = container.querySelector<HTMLButtonElement>('button[aria-label="Open address"]')!;
  expect(go.disabled).toBe(true);

  type(input, "youtube.com");
  expect(go.disabled).toBe(false);
  await act(async () => go.click());

  expect(vi.mocked(harness.open)).toHaveBeenCalledTimes(1);
  expect(vi.mocked(harness.open).mock.calls[0]![0].input).toMatchObject({
    threadId: "thread-1",
    url: "https://youtube.com/",
    runtime: "server",
  });
  expect(vi.mocked(harness.refresh)).toHaveBeenCalled();
  unmount();
});

it("searches the web for plain text typed in the bar", async () => {
  reset();
  const { container, unmount } = mount();
  const input = container.querySelector("input")!;
  type(input, "cute cats");
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(vi.mocked(harness.open).mock.calls[0]![0].input.url).toBe(
    "https://duckduckgo.com/?q=cute%20cats",
  );
  unmount();
});

it("shows the failure inline and in an alert instead of staying silent", async () => {
  reset();
  harness.open = vi.fn(async (_input) => {
    const { Cause } = await import("effect");
    return AsyncResult.failure(Cause.fail(new Error("preview is unavailable")));
  });
  const { container, unmount } = mount();
  type(container.querySelector("input")!, "a.com");
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Open address"]')!.click(),
  );
  expect(container.textContent).toContain("preview is unavailable");
  expect(harness.alerts[0]?.[1]).toBe("preview is unavailable");
  unmount();
});

it("offers a retry when the tab list cannot be reached, and after a timeout", () => {
  reset();
  harness.tabs = { tabs: [], loaded: false, listError: "offline" };
  const failed = mount();
  expect(failed.container.textContent).toContain("Could not reach the browser.");
  failed.container.querySelector<HTMLButtonElement>('button[aria-label^="Retry"]')!.click();
  expect(vi.mocked(harness.refresh)).toHaveBeenCalledTimes(1);
  failed.unmount();

  vi.useFakeTimers();
  harness.tabs = { tabs: [], loaded: false, listError: null };
  const waiting = mount();
  expect(waiting.container.textContent).toContain("Connecting to the browser");
  act(() => {
    vi.advanceTimersByTime(12_001);
  });
  expect(waiting.container.textContent).toContain("Could not reach the browser.");
  expect(waiting.container.querySelector('button[aria-label^="Retry"]')).not.toBeNull();
  waiting.unmount();
});
