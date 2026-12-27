import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("react-native", () => ({
  View: ({ children, swipe }: Children & { swipe?: () => void }) => (
    <div data-swipe={swipe ? "yes" : undefined} onDoubleClick={swipe}>
      {children}
    </div>
  ),
  Pressable: ({ children, onPress }: Children & { onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  PanResponder: {
    create: ({
      onPanResponderRelease,
    }: {
      onPanResponderRelease: (event: unknown, state: unknown) => void;
    }) => ({
      panHandlers: {
        swipe: () =>
          onPanResponderRelease(
            { nativeEvent: { touches: [], changedTouches: [{}] } },
            { dx: 80, dy: 4 },
          ),
      },
    }),
  },
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
import { SafeUpdateBanner } from "./SafeUpdateBanner";

it("folds a queued update by swipe, reopens it with current details and never hides the restart", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (title: string, restarting = false) =>
    act(async () =>
      root.render(
        <SafeUpdateBanner
          connected
          environmentId="local"
          status={{
            targetVersion: "3",
            phase: restarting ? "installing" : "preparing",
            etaSeconds: null,
            waitingFor: [{ title, reason: "working" }],
          }}
        />,
      ),
    );
  try {
    await render("Example");
    expect(container.textContent).toContain("Example");
    await act(async () => {
      container
        .querySelector("[data-swipe=yes]")!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await render("Newer");
    expect(container.textContent).not.toContain("Newer");
    expect(container.textContent).toContain("Show update");
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain("Newer");
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain("Show update");
    await render("Newer", true);
    expect(container.textContent).toContain("T3 is updating");
    expect(container.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
