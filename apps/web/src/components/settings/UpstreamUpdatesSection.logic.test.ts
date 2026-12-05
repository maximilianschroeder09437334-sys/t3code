import type { ProjectId, UpstreamFeature, UpstreamUpdateStatus } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  COLLAPSED_FEATURE_COUNT,
  canStartUpdateThread,
  localDateStamp,
  providerRowText,
  upstreamPromptInput,
  upstreamProviderRows,
  upstreamSummary,
  visibleFeatures,
} from "./UpstreamUpdatesSection.logic";

const feature = (n: number): UpstreamFeature => ({
  key: `pr:${n}`,
  title: `Feature ${n}`,
  prNumber: n,
  commitCount: 1,
  filesChanged: 1,
  insertions: 1,
  deletions: 0,
  newestAt: null,
});

const status = (overrides: Partial<UpstreamUpdateStatus> = {}): UpstreamUpdateStatus => ({
  state: "ok",
  checkedAt: "2026-12-05T10:00:00.000Z",
  remoteUrl: "https://github.com/pingdotgg/t3code",
  branch: "main",
  source: {
    projectId: "p1" as ProjectId,
    projectTitle: "T3",
    workspaceRoot: "C:/t3",
    remoteName: "up",
  },
  behind: 2400,
  ahead: 12,
  featureCount: 7,
  features: Array.from({ length: 7 }, (_, index) => feature(index + 1)),
  message: null,
  ...overrides,
});

const entry = (
  instanceId: string,
  snapshot: Record<string, unknown>,
  enabled = true,
  installed = true,
) =>
  ({
    instanceId,
    displayName: instanceId,
    enabled,
    installed,
    snapshot,
  }) as unknown as ProviderInstanceEntry;

describe("upstream updates section logic", () => {
  it("summarizes every state", () => {
    expect(upstreamSummary(status())).toBe(
      "2400 upstream commits / 7 features behind, 12 ours ahead.",
    );
    expect(upstreamSummary(status({ behind: 0, featureCount: 0, features: [] }))).toBe(
      "Up to date with upstream, 12 ours ahead.",
    );
    expect(upstreamSummary(status({ state: "no_source_checkout", source: null }))).toBe(
      "No T3 source checkout found.",
    );
    expect(upstreamSummary(status({ state: "check_failed", message: "git fetch failed: x" }))).toBe(
      "git fetch failed: x",
    );
  });

  it("collapses the feature list until expanded and only starts when behind with a source", () => {
    const shown = status().features;
    expect(visibleFeatures(shown, false)).toHaveLength(COLLAPSED_FEATURE_COUNT);
    expect(visibleFeatures(shown, true)).toHaveLength(7);
    expect(canStartUpdateThread(status())).toBe(true);
    expect(canStartUpdateThread(status({ behind: 0 }))).toBe(false);
    expect(canStartUpdateThread(status({ source: null }))).toBe(false);
    expect(canStartUpdateThread(null)).toBe(false);
  });

  it("reads provider versions from the server's advisory without claiming unchecked ones are current", () => {
    const rows = upstreamProviderRows([
      entry("codex", {
        version: "1.0.0",
        versionAdvisory: {
          status: "behind_latest",
          currentVersion: "1.0.1",
          latestVersion: "1.2.0",
        },
      }),
      entry("claude", { version: "2.0.0" }),
      entry("off", { version: "3" }, false),
    ]);
    expect(rows.map(providerRowText)).toEqual([
      "1.0.1, latest 1.2.0",
      "2.0.0, latest version not checked",
    ]);
    expect(rows[0]?.behind).toBe(true);
  });

  it("builds the prompt input from a startable status and a local date", () => {
    const providers = upstreamProviderRows([entry("claude", { version: "2.0.0" })]);
    const input = upstreamPromptInput(status(), providers, localDateStamp(new Date(2026, 11, 5)));
    expect(input).toMatchObject({
      date: "2026-12-05",
      remoteName: "up",
      workspaceRoot: "C:/t3",
      behind: 2400,
      featureCount: 7,
      providers: [{ label: "claude", currentVersion: "2.0.0", latestVersion: null }],
    });
    expect(upstreamPromptInput(status({ behind: 0 }), providers, "2026-12-05")).toBeNull();
  });
});
