import type { GitHubProject } from "@t3tools/client-runtime/state/source-control";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { Button } from "../ui/button";
import { GitHubProjectsMenu } from "./GitHubProjectsMenu";
import { GITHUB_FIELD_LABEL, GitHubToolbar } from "./GitHubToolbar";

const LONG = "a-repository-whose-name-is-far-too-long-for-the-button-row-of-a-phone";
const project = (name: string): GitHubProject => ({
  id: ProjectId.make(name),
  name,
  repository: `me/${name}`,
  names: [name],
});
const PROJECTS = [project("t3code"), project("site"), project(LONG)];

async function viewport(width: number, height: number) {
  const before = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(before.width, before.height) };
}

function Toolbar({ field, repository }: { field?: string; repository: string }) {
  return (
    <div className="@container/github p-4">
      <GitHubToolbar
        field={field ? <input aria-label={field} className="w-full" /> : null}
        path={<nav aria-label="Path">src / list.ts</nav>}
      >
        <GitHubProjectsMenu projects={PROJECTS} repository={repository} onSelect={() => {}} />
        <Button variant="outline">Refresh</Button>
      </GitHubToolbar>
    </div>
  );
}

const box = (name: string | RegExp, role: "button" | "navigation" | "textbox" = "button") =>
  page.getByRole(role, { name }).element().getBoundingClientRect();

it("names the open repository on the button and checks only it in the menu", async () => {
  const onSelect = vi.fn();
  const menu = (repository: string) => (
    <GitHubProjectsMenu projects={PROJECTS} repository={repository} onSelect={onSelect} />
  );
  // The check mark that can be seen, not only the state behind it.
  const checked = () =>
    page
      .getByRole("menuitemradio")
      .elements()
      .filter((row) => {
        const mark = row.querySelector("[data-slot=menu-radio-item-indicator]");
        return mark !== null && getComputedStyle(mark).visibility === "visible";
      })
      .map((row) => row.textContent);
  await using screen = await render(menu(""));
  const button = page.getByRole("button", { name: /^Projects/ });
  await expect.element(button).toHaveTextContent("Projects");
  await button.click();
  await expect.element(page.getByRole("menuitemradio", { name: "All repositories" })).toBeVisible();
  expect(checked()).toEqual(["All repositories"]);

  await page.getByRole("menuitemradio", { name: "t3code" }).click();
  expect(onSelect).toHaveBeenCalledWith("me/t3code");

  // The address may spell the name in other letters than the project.
  await screen.rerender(menu("Me/T3Code"));
  await expect.element(button).toHaveTextContent("T3Code");
  await expect.element(page.getByRole("menuitemradio").first()).not.toBeInTheDocument();
  await button.click();
  await expect.element(page.getByRole("menuitemradio", { name: "All repositories" })).toBeVisible();
  expect(checked()).toEqual(["t3code"]);
});

it("keeps a long repository name inside one row of buttons on a phone", async () => {
  await using _viewport = await viewport(390, 844);
  await using screen = await render(<Toolbar field="Filter commits" repository={`me/${LONG}`} />);
  expect(box("Refresh").top).toBe(box(/^Projects/).top);
  expect(box("Refresh").right).toBeLessThanOrEqual(390 - 16);
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(390);
});

it("says what the field of each view filters", async () => {
  function Labels() {
    const m = useMessages();
    return Object.entries(GITHUB_FIELD_LABEL).map(([view, label]) => (
      <p key={view}>{`${view}: ${m(label)}`}</p>
    ));
  }
  await using screen = await render(<Labels />);
  expect([...screen.container.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
    "repositories: Filter repositories",
    "branches: Branch name",
    "commits: Filter commits",
    "changes: Filter changed files",
    "tree: Filter files",
  ]);
});

it("keeps the path of a file below the buttons on a phone and beside them on a wide page", async () => {
  await using _viewport = await viewport(390, 844);
  await using screen = await render(<Toolbar repository="me/t3code" />);
  expect(box("Path", "navigation").top).toBeGreaterThanOrEqual(box("Refresh").bottom);

  await page.viewport(1440, 900);
  const path = box("Path", "navigation");
  const refresh = box("Refresh");
  expect(path.right).toBeLessThanOrEqual(box(/^Projects/).left);
  expect(path.top).toBeGreaterThanOrEqual(refresh.top);
  expect(path.bottom).toBeLessThanOrEqual(refresh.bottom);

  // With a field, the path has its own line at every width.
  await screen.rerender(<Toolbar field="Filter files" repository="me/t3code" />);
  expect(box("Path", "navigation").top).toBeGreaterThanOrEqual(box("Refresh").bottom);
  expect(box("Filter files", "textbox").right).toBeLessThanOrEqual(box(/^Projects/).left);
});
