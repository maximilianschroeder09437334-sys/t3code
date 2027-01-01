import type { GitHubProject } from "@t3tools/client-runtime/state/source-control";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { Button } from "../ui/button";
import { GitHubProjectsMenu } from "./GitHubProjectsMenu";
import { GITHUB_FIELD_LABEL, GitHubPageTop, GitHubSearchField } from "./GitHubPageTop";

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

function Top({ repository }: { repository: string }) {
  return (
    <div className="p-4">
      <GitHubPageTop
        title={repository}
        status="Private · 12 branches"
        field={<GitHubSearchField label="Search files" value="" onChange={() => {}} />}
        chips={<Button size="sm-pill">Files</Button>}
      />
    </div>
  );
}

const box = (name: string | RegExp, role: "button" | "heading" | "searchbox" = "button") =>
  page.getByRole(role, { name }).element().getBoundingClientRect();

it("checks only the open repository in the projects menu", async () => {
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
  await expect.element(button).toHaveAccessibleName("Projects: T3Code");
  await expect.element(page.getByRole("menuitemradio").first()).not.toBeInTheDocument();
  await button.click();
  await expect.element(page.getByRole("menuitemradio", { name: "All repositories" })).toBeVisible();
  expect(checked()).toEqual(["t3code"]);
});

it("keeps a long repository name on a phone and puts the field below it", async () => {
  await using _viewport = await viewport(390, 844);
  await using screen = await render(<Top repository={LONG} />);
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(390);
  expect(box("Search files", "searchbox").top).toBeGreaterThanOrEqual(box(LONG, "heading").bottom);
  expect(box("Files").top).toBeGreaterThanOrEqual(box("Search files", "searchbox").bottom);
});

it("puts the field beside the title on a wide page", async () => {
  await using _viewport = await viewport(1440, 900);
  await using _screen = await render(<Top repository="t3code" />);
  expect(box("Search files", "searchbox").left).toBeGreaterThan(box("t3code", "heading").left);
  expect(box("Search files", "searchbox").top).toBeLessThan(box("Files").top);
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
    "repositories: Search repositories",
    "branches: Search branches",
    "commits: Search commits",
    "changes: Search changed files",
    "tree: Search files",
  ]);
});
