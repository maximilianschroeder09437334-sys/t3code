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
          `${plural(unlisted, "more feature")} not listed; find them with \`git log --first-parent HEAD..${upstreamRef}\` and group them the same way (pull request number first, then type(scope)).`,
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
    "4. Apply the approved features. Our version wins on every conflict. Keep going on features that do not depend on an answer you are waiting for.",
    `5. For each conflict you settled our way, add it to an upstream change list titled "This is what upstream changed, want theirs?" with the feature, the files, and a one-line description of upstream's change, so the user can pick theirs later. Send the list when the merge is done.`,
    "6. Run focused checks on the merged branch and report what passed, failed, or was not run.",
    "",
    "## Limits",
    "- Never install, build for release, or restart the app. Shipping goes through t3_safe_update only after the user says OK.",
    "- Do not delete the rollback tag or force-push the ship branch.",
    "- Report in short, plain steps: what happened, what comes next.",
  );
  return lines.join("\n");
}
