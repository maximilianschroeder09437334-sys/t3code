import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Pressable: ({
    children,
    className,
    disabled,
  }: Children & { className?: string; disabled?: boolean }) => (
    <button type="button" className={className} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("./AppText", () => ({
  AppText: ({ children, className }: Children & { className?: string }) => (
    <span className={className}>{children}</span>
  ),
}));

import { Button, type ButtonProps } from "./Button";

function render(props: Partial<ButtonProps>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<Button label="Go" onPress={() => {}} {...props} />));
  const button = container.querySelector("button")!;
  const label = container.querySelector("span")!;
  act(() => root.unmount());
  return { button: button.className.split(" "), label: label.className.split(" ") };
}

it("a disabled neutral button keeps its own grey instead of the shared disabled colour", () => {
  const { button, label } = render({ tone: "neutral", disabled: true });
  expect(button).toContain("bg-border");
  expect(button).not.toContain("bg-subtle-strong");
  expect(label).toContain("text-foreground-muted");
});

it("a disabled primary button still uses the shared disabled colour, never primary", () => {
  const { button } = render({ tone: "primary", disabled: true });
  expect(button).toContain("bg-subtle-strong");
  expect(button).not.toContain("bg-primary");
});

it("an enabled primary button is primary", () => {
  expect(render({ tone: "primary" }).button).toContain("bg-primary");
});
