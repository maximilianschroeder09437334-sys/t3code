import type { UpstreamFeature, UpstreamUpdateStatus } from "@t3tools/contracts";
import type { UpstreamUpdatePromptInput } from "@t3tools/shared/upstreamUpdatePrompt";

import type { ProviderInstanceEntry } from "../../providerInstances";

/** Features shown before "Show all"; the server already caps the full list. */
export const COLLAPSED_FEATURE_COUNT = 5;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function upstreamSummary(status: UpstreamUpdateStatus): string {
  if (status.state === "no_source_checkout") return "No T3 source checkout found.";
  if (status.state === "check_failed") return status.message ?? "The check failed.";
  const ahead = `${status.ahead} ours ahead`;
  if (status.behind === 0) return `Up to date with upstream, ${ahead}.`;
  return `${plural(status.behind, "upstream commit")} / ${plural(status.featureCount, "feature")} behind, ${ahead}.`;
}

export function canStartUpdateThread(status: UpstreamUpdateStatus | null): boolean {
  return status?.state === "ok" && status.source !== null && status.behind > 0;
}

export function visibleFeatures(
  features: ReadonlyArray<UpstreamFeature>,
  expanded: boolean,
): ReadonlyArray<UpstreamFeature> {
  return expanded ? features : features.slice(0, COLLAPSED_FEATURE_COUNT);
}

export function featureDetail(feature: UpstreamFeature): string {
  return `${plural(feature.commitCount, "commit")}, ${plural(feature.filesChanged, "file")}, +${feature.insertions}/-${feature.deletions}`;
}

export interface UpstreamProviderRow {
  readonly instanceId: string;
  readonly label: string;
  readonly currentVersion: string | null;
  /** Null when the server has not checked the latest version, which is not the same as current. */
  readonly latestVersion: string | null;
  readonly behind: boolean;
}

/** Reads what the server already knows about provider versions; nothing is fetched here. */
export function upstreamProviderRows(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<UpstreamProviderRow> {
  return entries
    .filter((entry) => entry.enabled && entry.installed)
    .map((entry) => {
      const advisory = entry.snapshot.versionAdvisory;
      return {
        instanceId: entry.instanceId,
        label: entry.displayName,
        currentVersion: advisory?.currentVersion ?? entry.snapshot.version,
        latestVersion: advisory?.latestVersion ?? null,
        behind: advisory?.status === "behind_latest",
      };
    });
}

export function providerRowText(row: UpstreamProviderRow): string {
  const current = row.currentVersion ?? "version unknown";
  if (row.latestVersion === null) return `${current}, latest version not checked`;
  return row.behind ? `${current}, latest ${row.latestVersion}` : `${current}, up to date`;
}

export function localDateStamp(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Null unless the status names a source checkout and has upstream commits to bring in. */
export function upstreamPromptInput(
  status: UpstreamUpdateStatus,
  providers: ReadonlyArray<UpstreamProviderRow>,
  date: string,
): UpstreamUpdatePromptInput | null {
  if (!canStartUpdateThread(status) || status.source === null) return null;
  return {
    date,
    remoteUrl: status.remoteUrl,
    remoteName: status.source.remoteName,
    branch: status.branch,
    workspaceRoot: status.source.workspaceRoot,
    behind: status.behind,
    ahead: status.ahead,
    featureCount: status.featureCount,
    features: status.features,
    providers: providers.map((row) => ({
      label: row.label,
      currentVersion: row.currentVersion,
      latestVersion: row.latestVersion,
    })),
  };
}

export function startConfirmMessage(status: UpstreamUpdateStatus): string {
  return [
    `Start an upstream update thread in ${status.source?.projectTitle ?? "the source project"}?`,
    "",
    upstreamSummary(status),
    "It creates a new thread that asks you about each feature before changing anything. Nothing is installed or restarted.",
  ].join("\n");
}
