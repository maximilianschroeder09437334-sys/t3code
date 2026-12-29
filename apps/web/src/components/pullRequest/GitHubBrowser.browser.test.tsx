import { ProjectId } from "@t3tools/contracts";
import { type GitHubProjectEntry } from "@t3tools/client-runtime/state/source-control";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { GitHubRepositoryMenu } from "./GitHubBrowser";

const PROJECTS: readonly GitHubProjectEntry[] = [
  {
    id: ProjectId.make("p1"),
    name: "T3 Code Hooks",
    repository: "maximilianschroeder09437334-sys/t3code",
    projectIds: [ProjectId.make("p1"), ProjectId.make("p2")],
    projectNames: ["T3 Code Hooks", "T3 Code Hooks active checkout"],
  },
  {
    id: ProjectId.make("p3"),
    name: "Rig Monitor",
    repository: "maximilianschroeder09437334-sys/rig-monitor",
    projectIds: [ProjectId.make("p3")],
    projectNames: ["Rig Monitor"],
  },
];

describe("GitHubRepositoryMenu keyboard navigation", () => {
  it("opens, filters by typing, navigates with arrows, selects on Enter, and closes on Escape", async () => {
    const selected: Array<string | null> = [];
    await using screen = await render(
      <SharedTooltipProvider>
        <GitHubRepositoryMenu
          projects={PROJECTS}
          currentRepository=""
          onSelect={(repository) => selected.push(repository)}
        />
      </SharedTooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Jump to repository" });
    await expect.element(trigger).toBeInTheDocument();

    (await trigger.element()).focus();
    await userEvent.keyboard("{Enter}");

    const searchInput = page.getByRole("searchbox", { name: "Search projects" });
    await expect.element(searchInput).toBeVisible();
    await expect.element(page.getByRole("menuitemradio", { name: /t3code/ })).toBeVisible();
    await expect.element(page.getByText("T3 Code Hooks +1")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.element(searchInput).not.toBeInTheDocument();

    (await trigger.element()).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("searchbox", { name: "Search projects" })).toBeVisible();
    await userEvent.keyboard("rig");
    await expect.element(page.getByRole("menuitemradio", { name: /rig-monitor/ })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Enter}");

    expect(selected).toEqual(["maximilianschroeder09437334-sys/rig-monitor"]);
  });
});
