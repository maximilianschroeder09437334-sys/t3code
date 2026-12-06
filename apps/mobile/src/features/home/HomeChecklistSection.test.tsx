import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const harness = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children, onPress }: Children & { onPress?: () => void }) => (
    <div role="button" onClick={onPress}>
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../state/checklist", () => ({
  setChecklistItemHidden: vi.fn(),
  useChecklistSnapshots: (ids: ReadonlyArray<string>) =>
    ids.map((environmentId) => ({
      environmentId,
      snapshot: { state: "ok", items: harness.items },
    })),
}));

import { HomeChecklistSection } from "./HomeChecklistSection";

afterEach(() => {
  document.body.innerHTML = "";
});

const item = (id: number, ws: string, title: string) => ({
  id,
  parent: null,
  title,
  ws,
  project: null,
  status: "doing",
  note: "",
  hidden: false,
  updated: id,
  ownerThreadId: null,
});

it("regroups into one row per workstream when the mode switches", async () => {
  harness.items = [
    item(1, "Alpha", "Task A1"),
    item(2, "Alpha", "Task A2"),
    item(3, "Beta", "Task B"),
  ];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (mode: "now" | "workstream") =>
    root.render(
      <HomeChecklistSection
        environmentIds={["env-1"] as never}
        projectTitles={[]}
        showFinished={false}
        onShowFinishedChange={() => undefined}
        mode={mode}
        onModeChange={() => undefined}
        threads={[]}
        onOpenThread={() => undefined}
      />,
    );
  await act(async () => render("now"));
  expect(container.textContent).toContain("Task A1");
  expect(container.textContent).toContain("Task B");

  await act(async () => render("workstream"));
  expect(container.textContent).toContain("Alpha");
  expect(container.textContent).toContain("Beta");
  expect(container.textContent).not.toContain("Task A1");
  await act(async () => root.unmount());
});
