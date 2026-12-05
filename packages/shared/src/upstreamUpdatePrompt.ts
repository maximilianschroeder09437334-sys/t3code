export interface UpstreamPromptFeature {
  readonly title: string;
  readonly prNumber: number | null;
  readonly commitCount: number;
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
}

export interface UpstreamPromptProvider {
  readonly label: string;
  readonly currentVersion: string | null;
  readonly latestVersion: string | null;
}

export interface UpstreamUpdatePromptInput {
  /** Local calendar date, `YYYY-MM-DD`; names the branch and the rollback tag. */
  readonly date: string;
  readonly remoteUrl: string;
  readonly remoteName: string;
  readonly branch: string;
  readonly workspaceRoot: string;
  readonly behind: number;
  readonly ahead: number;
  /** All features behind, including those past the list below. */
  readonly featureCount: number;
  /** Biggest first; the cap applied by the server. */
  readonly features: ReadonlyArray<UpstreamPromptFeature>;
  readonly providers: ReadonlyArray<UpstreamPromptProvider>;
}

export const SURVEY_BATCH_SIZE = 4;

/** Path of the ours-wins helper from the root of a staging worktree. */
export const MERGE_HELPER_SCRIPT = "scripts/upstream-merge-feature.ts";
export const CHANGE_LIST_FILE_PREFIX = "upstream-change-list-";

function helperCommand(input: UpstreamUpdatePromptInput): string {
  return `node ${MERGE_HELPER_SCRIPT} --repo . --branch upstream-merge-${input.date} --feature "<feature title>" --change-list "<staging folder>/${CHANGE_LIST_FILE_PREFIX}${input.date}.json" --pr <pull request number> --upstream-ref ${input.remoteName}/${input.branch}`;
}

export function upstreamUpdateThreadTitle(date: string): string {
  return `Upstream update: ${date}`;
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function featureLine(feature: UpstreamPromptFeature, index: number): string {
  const pr = feature.prNumber === null ? "" : ` (#${feature.prNumber})`;
  return `${index + 1}. ${feature.title}${pr}: ${plural(feature.commitCount, "commit")}, ${plural(feature.filesChanged, "file")}, +${feature.insertions}/-${feature.deletions}`;
}

function providerLine(provider: UpstreamPromptProvider): string {
  const current = provider.currentVersion ?? "unknown";
  return provider.latestVersion === null
    ? `- ${provider.label}: ${current} (latest version not checked)`
    : `- ${provider.label}: ${current}, latest ${provider.latestVersion}`;
}

/**
 * The first message of an upstream update thread. The thread only plans and asks until the user
 * approves features; nothing here installs or restarts the app.
 */
export function buildUpstreamUpdatePrompt(input: UpstreamUpdatePromptInput): string {
  const upstreamRef = `${input.remoteName}/${input.branch}`;
  const unlisted = input.featureCount - input.features.length;
  const lines: string[] = [
    `Update this T3 Code fork from upstream (${input.remoteUrl}, branch ${input.branch}). Nothing here is automatic: work only in the steps below.`,
    "",
    "## Where we stand",
    `- Checkout: ${input.workspaceRoot}`,
    `- Upstream ref: ${upstreamRef}, already fetched.`,
    `- Behind upstream: ${plural(input.behind, "commit")} in ${plural(input.featureCount, "feature")}. Ahead (ours only): ${plural(input.ahead, "commit")}.`,
    "",
    `## Upstream features, biggest first${unlisted > 0 ? ` (top ${input.features.length} of ${input.featureCount})` : ""}`,
    ...(input.features.length === 0
      ? ["(none listed)"]
      : input.features.map((feature, index) => featureLine(feature, index))),
    ...(unlisted > 0
      ? [
          `${plural(unlisted, "more feature")} not listed; find them with \`git log HEAD..${upstreamRef}\` and group them the same way (pull request number first, then type(scope)).`,
        ]
      : []),
  ];
  if (input.providers.length > 0) {
    lines.push("", "## Provider CLIs", ...input.providers.map(providerLine));
  }
  lines.push(
    "",
    "## Steps",
    `1. Work in a staging worktree. Create branch \`upstream-merge-${input.date}\` from the current ship branch (the branch checked out in ${input.workspaceRoot}) and keep the main checkout untouched.`,
    `2. Record a rollback point first: tag the ship branch head \`pre-upstream-${input.date}\` and push the tag. Push every later step too; GitHub is the only backup.`,
    `3. Ask the user about each feature above, in size order, big relevant ones first. One survey per feature with AskUserQuestion, batched ${SURVEY_BATCH_SIZE} per call, each self-contained: what the feature does for a user, an approve option, a skip option, and room for text with changes. Ask about features, not commits. Never apply anything before its answer.`,
    `4. Apply each approved feature with the ours-wins helper, one run per feature, from the root of the staging worktree (the target branch must be checked out there). Our version wins on every conflict; never resolve conflicts by hand. Keep going on features that do not depend on an answer you are waiting for:`,
    `   \`${helperCommand(input)}\``,
    `   Use \`--commits <sha,sha,...>\` (oldest first, from \`git log --reverse HEAD..${upstreamRef}\`) instead of \`--pr\` for a feature without a pull request number, and add \`--dry-run\` to preview in a throwaway worktree without changing the branch or the change list. The helper cherry-picks in order, never pushes and never switches branches; push the branch yourself after each feature. Exit 1 means it aborted cleanly: report its error, do not retry by hand, and go on with the other features.`,
    `5. Keep the change list in the staging folder for this workstream (create the folder if it is missing): \`<staging folder>/${CHANGE_LIST_FILE_PREFIX}${input.date}.json\`. The helper appends to it and writes the readable \`.md\` beside it. After each feature, read \`droppedFiles\` in the helper's output. If it is not empty, ask one survey for that feature, titled "This is what upstream changed, want theirs?", batched ${SURVEY_BATCH_SIZE} per call and self-contained: each file with the upstream diff stat and a one-line description of upstream's change (read it with \`git show <sha> -- <file>\`), and the options keep ours (default), take theirs for all, and let me pick, plus room for text. Take theirs with \`git checkout <sha> -- <file>\` and a new commit; never rewrite the commits the helper made.`,
    "6. Run focused checks on the merged branch and report what passed, failed, or was not run. Send the change list when the merge is done.",
    "",
    "## Limits",
    "- Never install, build for release, or restart the app. Shipping goes through t3_safe_update only after the user says OK.",
    "- Do not delete the rollback tag or force-push the ship branch.",
    "- Report in short, plain steps: what happened, what comes next.",
  );
  return lines.join("\n");
}

export interface UpstreamRollbackPromptInput {
  /** Local calendar date, `YYYY-MM-DD`; names the rollback branch. */
  readonly date: string;
  readonly tag: string;
  readonly tagCommit: string;
  /** When the tag was made, `YYYY-MM-DD`, or null when git did not say. */
  readonly tagDate: string | null;
  /** Commits on the current branch that the tag does not have: what going back loses. */
  readonly commitsSince: number;
  readonly currentBranch: string | null;
  readonly workspaceRoot: string;
}

export function upstreamRollbackBranchName(tag: string, date: string): string {
  return `rollback-${tag}-${date}`;
}

export function upstreamRollbackThreadTitle(tag: string): string {
  return `Upstream rollback: ${tag}`;
}

/**
 * The first message of a go-back thread. It stays on its own branch, asks one survey, and only
 * installs through t3_safe_update after the user says so in that survey.
 */
export function buildUpstreamRollbackPrompt(input: UpstreamRollbackPromptInput): string {
  const branch = upstreamRollbackBranchName(input.tag, input.date);
  const current = input.currentBranch ?? "the current HEAD";
  const range = `${input.tag}..${input.currentBranch ?? "HEAD"}`;
  return [
    `Go back to the rollback point \`${input.tag}\` (commit ${input.tagCommit}${input.tagDate === null ? "" : `, made ${input.tagDate}`}). Nothing here is automatic: work only in the steps below.`,
    "",
    "## Where we stand",
    `- Checkout: ${input.workspaceRoot}, on ${current}.`,
    `- Lost by going back: ${plural(input.commitsSince, "commit")} on ${current} that the tag does not have.`,
    "",
    "## Steps",
    `1. Work in a staging worktree for this workstream. Create branch \`${branch}\` from the tag there (\`git worktree add -b ${branch} <staging folder>/wt-rollback ${input.tag}\`) and keep the main checkout untouched. Push the branch.`,
    `2. List what will be lost: \`git log --oneline ${range}\` and \`git diff --stat ${range}\`. Group the commits by pull request number, then type(scope), and write a short plain summary of what a user would stop having.`,
    `3. Ask the user one survey with AskUserQuestion, self-contained: the tag, the date, the number of lost commits and the summary, with the options "Go back and install", "Go back, build only, install later" and "Cancel", plus room for text. Do nothing else before the answer.`,
    "4. On Cancel, say so and stop. Otherwise build the branch and run focused checks; report what passed, failed or was not run. Push every step.",
    '5. Only on "Go back and install", hand the build over with t3_safe_update (follow the t3-safe-update skill; it needs the installer path and SHA-256). On "build only", report the installer path and wait.',
    "",
    "## Limits",
    `- Never force-push, reset or delete a branch or tag; \`${input.tag}\` and ${current} stay as they are.`,
    "- Never install, build for release, or restart the app except through t3_safe_update after the user's answer.",
    "- Report in short, plain steps: what happened, what comes next.",
  ].join("\n");
}
