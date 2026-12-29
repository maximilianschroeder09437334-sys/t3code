import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { GitHubProject } from "@t3tools/client-runtime/state/source-control";
import { foldSearchText } from "@t3tools/shared/path";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, FolderGit2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { gitHubRepositoryName, gitHubRepositoryOwner } from "./gitHubRows";

const ALL_REPOSITORIES = "";

/** Jumps to a repository that a T3 project uses. The path says where the page is, not this button. */
export function GitHubProjectsMenu({
  projects,
  repository,
  onSelect,
}: {
  projects: ReadonlyArray<GitHubProject>;
  repository: string;
  onSelect: (repository: string | null) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const needle = foldSearchText(search.trim());
  const matches = (text: string) => foldSearchText(text).includes(needle);
  const owners = new Set(projects.map((p) => gitHubRepositoryOwner(p.repository).toLowerCase()));
  const shown = projects.flatMap((project) => {
    const { names, repository: full } = project;
    const matchingName = needle ? names.find(matches) : undefined;
    if (needle && !matchingName && !matches(full)) return [];
    const name = gitHubRepositoryName(full);
    const lead = matchingName ?? names[0]!;
    const more = names.length > 1 ? ` +${names.length - 1}` : "";
    return [
      {
        full,
        name,
        owner: owners.size > 1 ? `${gitHubRepositoryOwner(full)}/` : "",
        detail: lead.toLowerCase() === name.toLowerCase() && !more ? "" : lead + more,
      },
    ];
  });
  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu onOpenChange={(open) => (open ? undefined : setSearch(""))}>
        <MenuTrigger render={<Button variant="outline" />}>
          <FolderGit2Icon aria-hidden />
          <T>Projects</T>
          <ChevronDownIcon aria-hidden className="size-3 text-muted-foreground/70" />
        </MenuTrigger>
        {/* Refocusing the button after a pointer pick would show its focus ring. */}
        <MenuPopup
          align="end"
          className="w-80 sm:w-96"
          finalFocus={(closeType) => closeType === "keyboard"}
        >
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <MenuPrimitive.List>
            <MenuRadioGroup
              className="max-h-72 overflow-y-auto"
              value={repository.toLowerCase()}
              onValueChange={(value) =>
                onSelect(shown.find((p) => p.full.toLowerCase() === value)?.full ?? null)
              }
            >
              {shown.map((project) => (
                <MenuRadioItem key={project.full} value={project.full.toLowerCase()} closeOnClick>
                  <span className="flex min-w-0 items-center">
                    <MenuItemLabel className="max-w-3/5 shrink-0">
                      <span className="text-muted-foreground">{project.owner}</span>
                      {project.name}
                    </MenuItemLabel>
                    {project.detail ? (
                      <MenuItemDetail className="min-w-0 shrink">
                        <span className="block truncate">{project.detail}</span>
                      </MenuItemDetail>
                    ) : null}
                  </span>
                </MenuRadioItem>
              ))}
              {shown.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">
                  <T>No matching projects.</T>
                </p>
              ) : null}
              {needle ? null : (
                <>
                  <MenuSeparator />
                  <MenuRadioItem value={ALL_REPOSITORIES} closeOnClick>
                    <T>All repositories</T>
                  </MenuRadioItem>
                </>
              )}
            </MenuRadioGroup>
          </MenuPrimitive.List>
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}
