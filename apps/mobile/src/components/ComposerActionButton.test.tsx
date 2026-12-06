import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Pressable: ({ children }: Children) => <div role="button">{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  View: ({ children, className }: Children & { className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Children) => <div>{children}</div> },
  FadeIn: { duration: () => ({}) },
  useReducedMotion: () => false,
}));
vi.mock("./NightlySky", () => ({
  IS_NIGHTLY_STAGE: true,
  NightlySky: () => <div data-testid="nightly-sky" />,
}));
vi.mock("./ui/AppSymbol", () => ({
  SymbolView: ({ tintColorClassName }: { tintColorClassName?: string }) => (
    <i data-tint={tintColorClassName} />
  ),
}));
vi.mock("./ui/AppText", () => ({ AppText: ({ children }: Children) => <span>{children}</span> }));
vi.mock("./ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, smallIconSize: 16 }),
}));

import { ComposerActionButton } from "./ComposerToolbar";

afterEach(() => {
  document.body.innerHTML = "";
});

async function mount(props: { disabled?: boolean; variant?: "primary" | "danger" }) {
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () =>
    createRoot(container).render(
      <ComposerActionButton
        accessibilityLabel="Send"
        icon={"arrow.up" as never}
        onPress={() => undefined}
        {...props}
      />,
    ),
  );
  return container;
}

const sky = (container: HTMLElement) => container.querySelector("[data-testid=nightly-sky]");

it("nightly send button wears the sky when enabled", async () => {
  const container = await mount({});
  expect(sky(container)).not.toBeNull();
  expect(container.innerHTML).not.toContain("opacity-45");
});

it("nightly send button keeps the sky, dimmed, while disabled", async () => {
  const container = await mount({ disabled: true });
  expect(sky(container)).not.toBeNull();
  expect(container.innerHTML).toContain("opacity-45");
  expect(container.querySelector("i")!.dataset.tint).toBe("accent-white");
});

it("the danger variant never wears the sky", async () => {
  const container = await mount({ variant: "danger" });
  expect(sky(container)).toBeNull();
});
