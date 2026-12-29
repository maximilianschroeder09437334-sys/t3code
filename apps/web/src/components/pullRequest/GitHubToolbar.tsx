import type { GitHubStep } from "@t3tools/client-runtime/state/source-control";
import { msg } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/** What the field of each view looks through. One file has no field. */
export const GITHUB_FIELD_LABEL = {
  repositories: msg("Filter repositories"),
  branches: msg("Branch name"),
  commits: msg("Filter commits"),
  changes: msg("Filter changed files"),
  tree: msg("Filter files"),
} satisfies Record<Exclude<GitHubStep["input"]["view"], "blob">, string>;

/**
 * The field, the buttons and the path. A narrow page stacks them in this order. A file has no
 * field: there a wide page moves the path into its place.
 */
export function GitHubToolbar({
  field,
  path,
  children,
}: {
  field: ReactNode;
  path: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className={cn("flex flex-wrap items-center gap-2", !field && "gap-y-3")}>
        <div
          className={cn(
            "min-w-0 basis-full @lg/github:flex-1 @lg/github:basis-0",
            !field && "order-last @lg/github:order-none",
          )}
        >
          {field ?? path}
        </div>
        {/* One row at every width: a long repository name gives way inside its own button. */}
        <div className="flex min-w-0 max-w-full items-center gap-2">{children}</div>
      </div>
      {field ? path : null}
    </div>
  );
}
