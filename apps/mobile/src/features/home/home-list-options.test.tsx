import type { EnvironmentId } from "@t3tools/contracts";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({ saved: [] as unknown[] }));

vi.mock("../../state/preferences", () => ({ updateMobilePreferencesAtom: {} }));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomSet: () => (value: unknown) => harness.saved.push(value),
}));

import { HomeListOptionsProvider, useHomeListOptions } from "./home-list-options";

const ENVIRONMENT = "env-1" as EnvironmentId;
const AVAILABLE = new Set([ENVIRONMENT]);

it("saves the scope from every update made in one event", async () => {
  harness.saved = [];
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(AVAILABLE);
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider projectGroupingMode="repository">
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );
  act(() => {
    controls!.setSelectedEnvironmentId(ENVIRONMENT);
    controls!.setSelectedProjectKey("env-1:project-1");
  });

  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: {
      environmentId: ENVIRONMENT,
      projectKey: "env-1:project-1",
      projectKeys: ["env-1:project-1"],
      showChecklist: false,
      checklistShowFinished: false,
      checklistView: "now",
      homeLayout: "grouped",
    },
  });
  expect(controls!.options.selectedEnvironmentId).toBe(ENVIRONMENT);
  expect(controls!.options.selectedProjectKey).toBe("env-1:project-1");
  act(() => root.unmount());
});

it("saves Home's layout next to the scope and restores it", async () => {
  harness.saved = [];
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(AVAILABLE);
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HomeListOptionsProvider
        projectGroupingMode="repository"
        savedFilters={{ environmentId: ENVIRONMENT, projectKey: null, homeLayout: "recent" }}
      >
        <Probe />
      </HomeListOptionsProvider>,
    ),
  );
  expect(controls!.options.homeLayout).toBe("recent");
  act(() => controls!.setHomeLayout("grouped"));
  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: {
      environmentId: ENVIRONMENT,
      projectKey: null,
      projectKeys: [],
      showChecklist: false,
      checklistShowFinished: false,
      checklistView: "now",
      homeLayout: "grouped",
    },
  });
  act(() => root.unmount());
});

it("saves and restores the project pills and the checklist toggles", async () => {
  harness.saved = [];
  let controls: ReturnType<typeof useHomeListOptions> | undefined;
  function Probe() {
    const result = useHomeListOptions(AVAILABLE);
    useLayoutEffect(() => {
      controls = result;
    });
    return null;
  }
  const mount = async (
    savedFilters?: Parameters<typeof HomeListOptionsProvider>[0]["savedFilters"],
  ) => {
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <HomeListOptionsProvider projectGroupingMode="repository" savedFilters={savedFilters}>
          <Probe />
        </HomeListOptionsProvider>,
      ),
    );
    return root;
  };

  const root = await mount();
  act(() => {
    controls!.setSelectedProjectKeys(["a", "b"]);
    controls!.setShowChecklist(true);
  });
  // Two pills chosen: no single-project scope, but both keys and the toggle persist.
  expect(controls!.options.selectedProjectKey).toBeNull();
  expect(harness.saved.at(-1)).toEqual({
    threadListFilters: {
      environmentId: null,
      projectKey: null,
      projectKeys: ["a", "b"],
      showChecklist: true,
      checklistShowFinished: false,
      checklistView: "now",
      homeLayout: "grouped",
    },
  });
  act(() => controls!.setChecklistView("workstream"));
  expect(harness.saved.at(-1)).toMatchObject({
    threadListFilters: { checklistView: "workstream" },
  });
  act(() => controls!.setSelectedProjectKeys(["b"]));
  expect(controls!.options.selectedProjectKey).toBe("b");
  // Mark seen persists its time, and the saved time restores.
  act(() => controls!.setFeedSeenAt("2026-12-06T04:00:00.000Z"));
  expect(harness.saved.at(-1)).toMatchObject({
    threadListFilters: { feedSeenAt: "2026-12-06T04:00:00.000Z" },
  });
  act(() => root.unmount());
  const seen = await mount({
    environmentId: null,
    projectKey: null,
    feedSeenAt: "2026-12-06T04:00:00.000Z",
  });
  expect(controls!.options.feedSeenAt).toBe("2026-12-06T04:00:00.000Z");
  act(() => seen.unmount());

  // The saved view mode restores.
  const restored = await mount({
    environmentId: null,
    projectKey: null,
    checklistView: "workstream",
  });
  expect(controls!.options.checklistView).toBe("workstream");
  act(() => restored.unmount());

  // An older save with only a single project key restores as one selected pill.
  const legacy = await mount({ environmentId: null, projectKey: "legacy", homeLayout: "grouped" });
  expect(controls!.options.selectedProjectKeys).toEqual(["legacy"]);
  expect(controls!.options.showChecklist).toBe(false);
  act(() => legacy.unmount());
});
