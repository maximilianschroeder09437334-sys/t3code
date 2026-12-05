import { describe, expect, it } from "vite-plus/test";

import {
  buildUpstreamRollbackPrompt,
  buildUpstreamUpdatePrompt,
  upstreamRollbackBranchName,
  upstreamRollbackThreadTitle,
  upstreamUpdateThreadTitle,
} from "./upstreamUpdatePrompt.ts";

const input = {
  date: "2026-12-05",
  remoteUrl: "https://github.com/pingdotgg/t3code",
  remoteName: "upstream",
  branch: "main",
  workspaceRoot: "C:/t3",
  behind: 2400,
  ahead: 12,
  featureCount: 3,
  features: [
    {
      title: "Add device panel",
      prNumber: 900,
      commitCount: 4,
      filesChanged: 30,
      insertions: 800,
      deletions: 40,
    },
    {
      title: "fix(web)",
      prNumber: null,
      commitCount: 1,
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
    },
  ],
  providers: [
    { label: "Codex", currentVersion: "1.0.0", latestVersion: "1.1.0" },
    { label: "Claude", currentVersion: null, latestVersion: null },
  ],
};

describe("buildUpstreamUpdatePrompt", () => {
  it("fills in the totals, features, providers, branch and tag names", () => {
    const prompt = buildUpstreamUpdatePrompt(input);
    expect(prompt).toContain(
      "Behind upstream: 2400 commits in 3 features. Ahead (ours only): 12 commits.",
    );
    expect(prompt).toContain("1. Add device panel (#900): 4 commits, 30 files, +800/-40");
    expect(prompt).toContain("2. fix(web): 1 commit, 1 file, +1/-0");
    expect(prompt).toContain("top 2 of 3");
    expect(prompt).toContain("1 more feature not listed");
    expect(prompt).toContain("- Codex: 1.0.0, latest 1.1.0");
    expect(prompt).toContain("- Claude: unknown (latest version not checked)");
    expect(prompt).toContain("`upstream-merge-2026-12-05`");
    expect(prompt).toContain("`pre-upstream-2026-12-05`");
    expect(prompt).toContain("batched 4 per call");
    expect(prompt).toContain("Our version wins on every conflict");
    expect(prompt).toContain("Never install");
  });

  it("tells the thread the exact helper command, the change list file and the per-feature survey", () => {
    const prompt = buildUpstreamUpdatePrompt(input);
    expect(prompt).toContain(
      'node scripts/upstream-merge-feature.ts --repo . --branch upstream-merge-2026-12-05 --feature "<feature title>" --change-list "<staging folder>/upstream-change-list-2026-12-05.json" --pr <pull request number> --upstream-ref upstream/main',
    );
    expect(prompt).toContain("--commits <sha,sha,...>");
    expect(prompt).toContain("git log --reverse HEAD..upstream/main");
    expect(prompt).toContain("--dry-run");
    expect(prompt).toContain("never resolve conflicts by hand");
    expect(prompt).toContain("`droppedFiles`");
    expect(prompt).toContain("This is what upstream changed, want theirs?");
    expect(prompt).toContain("one survey for that feature");
    expect(prompt).toContain("never rewrite the commits the helper made");
  });

  it("omits the unlisted note and provider section when there is nothing to add", () => {
    const prompt = buildUpstreamUpdatePrompt({
      ...input,
      featureCount: 2,
      providers: [],
    });
    expect(prompt).not.toContain("not listed");
    expect(prompt).not.toContain("## Provider CLIs");
    expect(upstreamUpdateThreadTitle("2026-12-05")).toBe("Upstream update: 2026-12-05");
  });
});

describe("buildUpstreamRollbackPrompt", () => {
  const rollback = {
    date: "2026-12-06",
    tag: "pre-upstream-2026-12-04",
    tagCommit: "abc1234",
    tagDate: "2026-12-04",
    commitsSince: 37,
    currentBranch: "ship",
    workspaceRoot: "C:/t3",
  };

  it("names the branch from the tag, lists what is lost and asks one survey before anything runs", () => {
    const prompt = buildUpstreamRollbackPrompt(rollback);
    expect(upstreamRollbackBranchName(rollback.tag, rollback.date)).toBe(
      "rollback-pre-upstream-2026-12-04-2026-12-06",
    );
    expect(upstreamRollbackThreadTitle(rollback.tag)).toBe(
      "Upstream rollback: pre-upstream-2026-12-04",
    );
    expect(prompt).toContain("`pre-upstream-2026-12-04` (commit abc1234, made 2026-12-04)");
    expect(prompt).toContain("Lost by going back: 37 commits on ship that the tag does not have.");
    expect(prompt).toContain(
      "git worktree add -b rollback-pre-upstream-2026-12-04-2026-12-06 <staging folder>/wt-rollback pre-upstream-2026-12-04",
    );
    expect(prompt).toContain("git log --oneline pre-upstream-2026-12-04..ship");
    expect(prompt).toContain("one survey with AskUserQuestion");
    expect(prompt).toContain("Go back and install");
    expect(prompt).toContain("t3_safe_update");
    expect(prompt).toContain("Never force-push, reset or delete a branch or tag");
  });

  it("handles a detached HEAD and a missing tag date", () => {
    const prompt = buildUpstreamRollbackPrompt({
      ...rollback,
      currentBranch: null,
      tagDate: null,
      commitsSince: 1,
    });
    expect(prompt).toContain("(commit abc1234)");
    expect(prompt).toContain(
      "Lost by going back: 1 commit on the current HEAD that the tag does not have.",
    );
    expect(prompt).toContain("git log --oneline pre-upstream-2026-12-04..HEAD");
  });
});
