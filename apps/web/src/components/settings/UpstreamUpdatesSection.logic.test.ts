import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  UpstreamFeature,
  UpstreamRollbackPoint,
  UpstreamRollbackPoints,
  UpstreamUpdateStatus,
} from "@t3tools/contracts/upstreamUpdates";
import { describe, expect, it } from "vite-plus/test";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  COLLAPSED_FEATURE_COUNT,
  canStartRollbackThread,
  behindBadge,
  canStartUpdateThread,
  isUpstreamStatusFresh,
  localDateStamp,
  mergeButtonLabel,
  providerRowText,
  rollbackConfirmMessage,
  rollbackPointDate,
  rollbackPointDetail,
  rollbackPointLabel,
  rollbackPromptInput,
  rollbackSummary,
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
  it("treats a stored status as fresh for 10 minutes only", () => {
    const checked = Date.parse("2026-12-05T10:00:00.000Z");
    expect(isUpstreamStatusFresh(status(), checked + 9 * 60_000)).toBe(true);
    expect(isUpstreamStatusFresh(status(), checked + 10 * 60_000)).toBe(false);
    expect(isUpstreamStatusFresh(status({ checkedAt: "not a date" }), checked)).toBe(false);
  });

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

  it("labels the merge button with the commit count and shows the behind badge only when behind", () => {
    expect(mergeButtonLabel(status({ behind: 14 }))).toBe("Merge 14 commits");
    expect(mergeButtonLabel(status({ behind: 1 }))).toBe("Merge 1 commit");
    expect(mergeButtonLabel(status({ behind: 0 }))).toBe("Up to date");
    expect(mergeButtonLabel(null)).toBe("Merge");
    for (const state of ["no_source_checkout", "check_failed"] as const) {
      expect(mergeButtonLabel(status({ state, behind: 0, source: null }))).toBe("Merge");
      expect(canStartUpdateThread(status({ state, source: null }))).toBe(false);
    }
    expect(behindBadge(status({ behind: 14 }))).toBe("14 behind");
    expect(behindBadge(status({ behind: 0 }))).toBeUndefined();
    expect(behindBadge(status({ state: "check_failed", behind: 0 }))).toBeUndefined();
    expect(behindBadge(null)).toBeUndefined();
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

describe("go back (rollback points) logic", () => {
  const point = (overrides: Partial<UpstreamRollbackPoint> = {}): UpstreamRollbackPoint => ({
    tag: "pre-upstream-2026-12-04",
    commit: "abc1234",
    createdAt: "2026-12-04T08:00:00+01:00",
    commitsSince: 37,
    ...overrides,
  });
  const list = (overrides: Partial<UpstreamRollbackPoints> = {}): UpstreamRollbackPoints => ({
    state: "ok",
    checkedAt: "2026-12-05T10:00:00.000Z",
    tagPattern: "pre-upstream-*",
    currentBranch: "ship",
    source: {
      projectId: "p1" as ProjectId,
      projectTitle: "T3",
      workspaceRoot: "C:/t3",
      remoteName: "up",
    },
    points: [point()],
    message: null,
    ...overrides,
  });

  it("labels a point with its date and says what going back loses", () => {
    expect(rollbackPointDate(point())).toBe("2026-12-04");
    expect(rollbackPointLabel(point())).toBe("pre-upstream-2026-12-04 (2026-12-04)");
    expect(rollbackPointLabel(point({ createdAt: null }))).toBe("pre-upstream-2026-12-04");
    expect(rollbackPointDetail(point())).toBe("Going back loses 37 commits.");
    expect(rollbackPointDetail(point({ commitsSince: 1 }))).toBe("Going back loses 1 commit.");
    expect(rollbackPointDetail(point({ commitsSince: 0 }))).toContain("nothing to lose");
  });

  it("summarises each list state", () => {
    expect(rollbackSummary(list())).toBe("1 rollback point (pre-upstream-*).");
    expect(rollbackSummary(list({ points: [] }))).toContain("No rollback points yet");
    expect(rollbackSummary(list({ state: "no_source_checkout", source: null }))).toBe(
      "No T3 source checkout found.",
    );
    expect(rollbackSummary(list({ state: "check_failed", message: "boom" }))).toBe("boom");
  });

  it("starts a thread only for an ok list with a source and something to lose", () => {
    expect(canStartRollbackThread(list(), point())).toBe(true);
    expect(canStartRollbackThread(list(), point({ commitsSince: 0 }))).toBe(false);
    expect(canStartRollbackThread(null, point())).toBe(false);
    expect(canStartRollbackThread(list({ source: null }), point())).toBe(false);
    expect(canStartRollbackThread(list({ state: "check_failed" }), point())).toBe(false);
  });

  it("builds the prompt input and the confirm text from the list and the chosen point", () => {
    expect(rollbackPromptInput(list(), point(), "2026-12-06")).toEqual({
      date: "2026-12-06",
      tag: "pre-upstream-2026-12-04",
      tagCommit: "abc1234",
      tagDate: "2026-12-04",
      commitsSince: 37,
      currentBranch: "ship",
      workspaceRoot: "C:/t3",
    });
    expect(rollbackPromptInput(list({ source: null }), point(), "2026-12-06")).toBeNull();
    const message = rollbackConfirmMessage(list(), point());
    expect(message).toContain("go-back thread to pre-upstream-2026-12-04 (2026-12-04) in T3");
    expect(message).toContain("Going back loses 37 commits.");
    expect(message).toContain("Nothing is deleted or force-pushed.");
  });
});
