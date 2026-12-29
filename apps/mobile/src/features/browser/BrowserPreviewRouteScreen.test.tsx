import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { act, useLayoutEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const harness = vi.hoisted(() => ({
  open: undefined as unknown as (input: { input: Record<string, unknown> }) => Promise<unknown>,
  refresh: undefined as unknown as (...args: unknown[]) => void,
  listeners: new Set<() => void>(),
  tabs: { tabs: [] as unknown[], loaded: true, listError: null as string | null },
  alerts: [] as Array<[string, string?]>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ children }: Children) => <div>{children}</div>,
  Modal: ({ children, onRequestClose }: Children & { onRequestClose?: () => void }) => (
    <div data-modal="" onKeyDown={(event) => event.key === "Escape" && onRequestClose?.()}>
      {children}
    </div>
  ),
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: Children & { onPress?: () => void; accessibilityLabel?: string }) => (
    <div aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </div>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: Children) => <div>{children}</div>,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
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
  useThreadServerBrowserTabs: () =>
    useSyncExternalStore(
      (listener) => {
        harness.listeners.add(listener);
        return () => {
          harness.listeners.delete(listener);
        };
      },
      () => harness.tabs,
    ),
  refreshThreadServerBrowserTabs: (...args: unknown[]) => harness.refresh(...args),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./BrowserTabMenu", () => ({
  BrowserTabMenu: ({ onFullScreen }: { onFullScreen?: () => void }) => (
    <button aria-label="Full screen" onClick={onFullScreen} />
  ),
}));
vi.mock("../../components/ui/Menu", () => ({ Menu: ({ children }: Children) => children }));
vi.mock("./BrowserBar", () => ({
  BrowserChrome: (props: {
    bar: {
      url: string;
      editable: boolean;
      search?: boolean;
      onSubmit: (value: string) => void;
      trailing?: ReactNode;
    };
    children: (page: { topInset: number; onScrollDirection: () => void }) => ReactNode;
  }) => (
    <div>
      <input
        aria-label="Address"
        data-search={String(props.bar.search)}
        defaultValue={props.bar.url}
        disabled={!props.bar.editable}
        onKeyDown={(event) => {
          if (event.key === "Enter") props.bar.onSubmit(event.currentTarget.value);
        }}
      />
      {props.bar.trailing}
      {props.children({ topInset: 0, onScrollDirection: () => {} })}
    </div>
  ),
}));
vi.mock("./PreviewStreamWebView", () => ({
  PreviewStreamWebView: (props: {
    tabId: string;
    onStreamingChange: (streaming: boolean) => void;
    onControl: (control: { controller: string } | null) => void;
  }) => {
    const { onStreamingChange, onControl } = props;
    useLayoutEffect(
      () => () => {
        onStreamingChange(false);
        onControl(null);
      },
      [],
    );
    return (
      <button
        data-stream={props.tabId}
        onClick={() => {
          onStreamingChange(true);
          onControl({ controller: "you" });
        }}
      />
    );
  },
}));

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

async function submit(container: HTMLElement, value: string) {
  const input = container.querySelector("input")!;
  input.value = value;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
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

it("opens a server tab from the address bar in the empty state", async () => {
  reset();
  const { container, unmount } = mount();
  // The bar takes searches as well as addresses.
  expect(container.querySelector("input")!.dataset.search).toBe("true");

  await submit(container, "youtube.com");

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
  await submit(container, "cute cats");
  expect(vi.mocked(harness.open).mock.calls[0]![0].input.url).toBe(
    "https://duckduckgo.com/?q=cute%20cats",
  );
  unmount();
});

it("shows the failure inline and in an alert instead of staying silent", async () => {
  reset();
  harness.open = vi.fn(async (_input) => {
    return AsyncResult.failure(Cause.fail(new Error("preview is unavailable")));
  });
  const { container, unmount } = mount();
  await submit(container, "a.com");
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

it("full screen moves the page into a modal with an exit button, and exiting returns it", () => {
  reset();
  harness.tabs = {
    tabs: [
      {
        tabId: "tab-1",
        threadId: "thread-1",
        updatedAt: "2026-12-05T10:00:00.000Z",
        navStatus: { _tag: "Success", url: "https://a.com/", title: "A" },
        canGoBack: false,
        canGoForward: false,
      },
    ],
    loaded: true,
    listError: null,
  };
  const { container, unmount } = mount();
  const streams = () => container.querySelectorAll("[data-stream]").length;
  expect(streams()).toBe(1);
  expect(container.querySelector("[data-modal]")).toBeNull();

  act(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Full screen"]')!.click(),
  );
  const modal = container.querySelector("[data-modal]")!;
  // One stream only, now inside the modal, with the exit button over it.
  expect(streams()).toBe(1);
  expect(modal.querySelector("[data-stream]")).not.toBeNull();
  expect(container.querySelector('[aria-label="Exit full screen"]')).not.toBeNull();

  act(() => container.querySelector<HTMLElement>('[aria-label="Exit full screen"]')!.click());
  expect(container.querySelector("[data-modal]")).toBeNull();
  expect(streams()).toBe(1);

  act(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Full screen"]')!.click(),
  );
  harness.tabs = { ...harness.tabs, tabs: [{ tabId: "tab-2", navStatus: { _tag: "Idle" } }] };
  act(() => harness.listeners.forEach((listener) => listener()));
  expect(container.querySelector("[data-modal]")).toBeNull();
  expect(container.querySelector("[data-stream]")?.getAttribute("data-stream")).toBe("tab-2");
  unmount();
});

it("waits for control of the replacement tab before resizing it", () => {
  reset();
  const tab = (tabId: string) => ({
    tabId,
    navStatus: { _tag: "Idle" },
    viewport: { _tag: "freeform", width: 1280, height: 800 },
  });
  harness.tabs.tabs = [tab("first")];
  const { container, unmount } = mount();
  act(() => container.querySelector<HTMLButtonElement>("[data-stream]")!.click());
  const resized = () => vi.mocked(harness.open).mock.calls.map(([request]) => request.input.tabId);
  expect(resized()).toContain("first");
  harness.tabs = { ...harness.tabs, tabs: [tab("second")] };
  act(() => harness.listeners.forEach((listener) => listener()));
  expect(container.querySelector("[data-stream]")?.getAttribute("data-stream")).toBe("second");
  expect(resized()).not.toContain("second");
  act(() => container.querySelector<HTMLButtonElement>("[data-stream]")!.click());
  expect(resized()).toContain("second");
  unmount();
});
