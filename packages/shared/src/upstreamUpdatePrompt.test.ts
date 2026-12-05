import { describe, expect, it } from "vite-plus/test";

import { buildUpstreamUpdatePrompt, upstreamUpdateThreadTitle } from "./upstreamUpdatePrompt.ts";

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
