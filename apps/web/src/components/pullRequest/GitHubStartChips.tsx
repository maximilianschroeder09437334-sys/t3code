import { T } from "gt-react";

import { GitHubChip } from "./GitHubPageTop";
import { readPullRequestListPreferences } from "./pullRequestListPreferences";

/** The two halves of the GitHub page, in the same place on both. */
export function GitHubStartChips({
  current,
  count,
}: {
  current: "repositories" | "pull-requests";
  count?: number | undefined;
}) {
  const counted = (half: typeof current) => (half === current ? count : undefined);
  return (
    <>
      <GitHubChip
        current={current === "repositories"}
        count={counted("repositories")}
        search={{ browse: true, involvement: "all", state: "open" }}
      >
        <T>Repositories</T>
      </GitHubChip>
      <GitHubChip
        current={current === "pull-requests"}
        count={counted("pull-requests")}
        search={readPullRequestListPreferences()}
      >
        <T>Pull requests</T>
      </GitHubChip>
    </>
  );
}
