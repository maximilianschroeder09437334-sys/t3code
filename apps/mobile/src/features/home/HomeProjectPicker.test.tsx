import type { ReactNode, Ref } from "react";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type Measurable = {
  measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
};

const frame = (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 700, 120, 30);
const measurable = (node: unknown) => {
  if (node) (node as Measurable).measureInWindow = frame;
};

vi.mock("react-native", () => ({
  View: ({ children, onLayout, ref }: Children & { onLayout?: () => void; ref?: Ref<unknown> }) => {
    // A layout event fires once when the view mounts.
    useEffect(() => onLayout?.(), []);
    return (
      <div
        ref={(node) => {
          measurable(node);
          if (typeof ref === "function") ref(node);
          else if (ref) (ref as { current: unknown }).current = node;
        }}
      >
        {children}
      </div>
    );
  },
  ScrollView: ({ children }: Children) => <div data-scroll>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    ref,
  }: Children & { onPress?: () => void; accessibilityLabel?: string; ref?: Ref<unknown> }) => (
    <div
      role="button"
      aria-label={accessibilityLabel}
      ref={(node) => {
        measurable(node);
        if (typeof ref === "function") ref(node);
      }}
      onClick={onPress}
    >
      {children}
    </div>
  ),
}));
vi.mock("../../components/ProjectFavicon", () => ({
  ProjectFavicon: (props: { projectTitle: string }) => <i data-icon={props.projectTitle} />,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: Children) => <>{children}</>,
}));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => undefined }));

import { HomeProjectPicker } from "./HomeProjectPicker";

const project = (id: string, title: string) =>
  ({ environmentId: "env-1", id, title, workspaceRoot: null, faviconPath: null }) as never;

function mount(handlers: { onSelect: (project: unknown) => void; onAddProject: () => void }) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const projects = [project("a", "Alpha"), project("b", "Beta")];
  act(() =>
    root.render(<HomeProjectPicker projects={projects} selected={projects[0]!} {...handlers} />),
  );
  const press = (label: string) =>
    act(() => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
  return { container, press, unmount: () => act(() => root.unmount()) };
}

it("lists every project with its icon in a scroll area, plus an Add new project entry", () => {
  const { container, press, unmount } = mount({ onSelect: () => {}, onAddProject: () => {} });
  expect(container.querySelector("[data-scroll]")).toBeNull();
  press("Project: Alpha");
  const scroll = container.querySelector("[data-scroll]")!;
  expect(
    [...scroll.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon")),
  ).toEqual(["Alpha", "Beta"]);
  expect(container.querySelector('[aria-label="Add new project"]')).not.toBeNull();
  unmount();
});

it("selects a project, or opens the add-project flow, and closes the list", () => {
  const onSelect = vi.fn();
  const onAddProject = vi.fn();
  const { container, press, unmount } = mount({ onSelect, onAddProject });
  press("Project: Alpha");
  act(() =>
    [...container.querySelectorAll("[role=button]")]
      .find((node) => node.textContent === "Beta")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(container.querySelector("[data-scroll]")).toBeNull();

  press("Project: Alpha");
  press("Add new project");
  expect(onAddProject).toHaveBeenCalledTimes(1);
  unmount();
});
