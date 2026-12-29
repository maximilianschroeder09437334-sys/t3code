import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { HookBuilder } from "./HookBuilder";

import "../../index.css";

const state = vi.hoisted(() => ({ save: vi.fn(), saved: vi.fn() }));
vi.mock("../../state/hooks", () => ({ hookCreateDraft: { permissionAtom: () => null } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.save }));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: () => true,
}));

it.each([390, 1280])(
  "saves a reviewable inactive recipe without overflow at %spx",
  async (width) => {
    vi.clearAllMocks();
    state.save.mockResolvedValue({ _tag: "Success", value: {} });
    await page.viewport(width, 900);
    await using screen = await render(
      <div style={{ width: "100%", maxWidth: 800 }}>
        <HookBuilder
          environmentId={EnvironmentId.make("test-environment")}
          projectId={ProjectId.make("test-project")}
          scope="project"
          onSaved={state.saved}
        />
      </div>,
      { router: false },
    );
    await expect.element(screen.getByRole("button", { name: "Save inactive draft" })).toBeEnabled();
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    await screen.getByRole("button", { name: "Save inactive draft" }).click();
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        "Saved an inactive draft. Review the exact script, event and scope below before approving.",
      );
    expect(state.saved).toHaveBeenCalledOnce();
    expect(state.save).toHaveBeenCalledExactlyOnceWith({
      environmentId: "test-environment",
      input: {
        projectId: "test-project",
        scope: "project",
        name: expect.any(String),
        event: "thread_stalled",
        script: expect.stringContaining("allowIdleResume"),
      },
    });
  },
);

it("keeps a valid repair limit while its number box is empty and folds the script", async () => {
  vi.clearAllMocks();
  state.save.mockResolvedValue({ _tag: "Success", value: {} });
  await page.viewport(1280, 900);
  await using screen = await render(
    <HookBuilder
      environmentId={EnvironmentId.make("test-environment")}
      projectId={ProjectId.make("test-project")}
      scope="project"
      onSaved={state.saved}
    />,
    { router: false },
  );
  const seconds = screen.getByRole("textbox", { name: "Time limit in seconds" });
  await seconds.fill("");
  await expect.element(seconds).toHaveValue("");
  await expect.element(screen.getByRole("button", { name: "Save inactive draft" })).toBeEnabled();
  await seconds.fill("120");
  await screen.getByRole("button", { name: "Decrease Time limit in seconds" }).click();
  await expect.element(seconds).toHaveValue("110");
  const fold = screen.getByRole("button", { name: "Review generated script" });
  await expect.element(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect.element(screen.getByText(/"deadlineSeconds":110/)).toBeVisible();
});

it("goes back to the earlier time limit when its box is cleared key by key", async () => {
  vi.clearAllMocks();
  state.save.mockResolvedValue({ _tag: "Success", value: {} });
  await page.viewport(1280, 900);
  await using screen = await render(
    <HookBuilder
      environmentId={EnvironmentId.make("test-environment")}
      projectId={ProjectId.make("test-project")}
      scope="project"
      onSaved={state.saved}
    />,
    { router: false },
  );
  const seconds = screen.getByRole("textbox", { name: "Time limit in seconds" });
  await seconds.click();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{Backspace}{Backspace}{Backspace}");
  await expect.element(seconds).toHaveValue("");
  await screen.getByRole("button", { name: "Save inactive draft" }).click();
  await expect.element(seconds).toHaveValue("300");
  expect(state.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      input: expect.objectContaining({
        script: expect.stringContaining('"deadlineSeconds":300'),
      }),
    }),
  );
});

it("shows readable names in the closed event and comparison boxes", async () => {
  await page.viewport(1280, 900);
  await using screen = await render(
    <HookBuilder
      environmentId={EnvironmentId.make("test-environment")}
      projectId={ProjectId.make("test-project")}
      scope="project"
      onSaved={state.saved}
    />,
    { router: false },
  );
  await expect
    .element(screen.getByRole("combobox", { name: "Event" }))
    .toHaveTextContent("Work obligation stalled");
  await screen.getByRole("button", { name: "Add condition" }).first().click();
  const comparison = screen.getByRole("combobox", { name: "When comparison 1" });
  await comparison.click();
  await screen.getByRole("option", { name: "not equals" }).click();
  await expect.element(comparison).toHaveTextContent("not equals");
});
