import type {
  UpstreamFeature,
  UpstreamRollbackPoint,
  UpstreamRollbackPoints,
  UpstreamUpdateStatus,
} from "@t3tools/contracts/upstreamUpdates";
import type {
  UpstreamRollbackPromptInput,
  UpstreamUpdatePromptInput,
} from "@t3tools/shared/upstreamUpdatePrompt";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { msg, part, plural } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";

/** Features shown before "Show all"; the server already caps the full list. */
export const COLLAPSED_FEATURE_COUNT = 5;

export function upstreamSummary(
  status: UpstreamUpdateStatus,
  resolve: MessageResolver = m,
): string {
  if (status.state === "no_source_checkout") {
    return resolve(msg("No T3 source checkout found."));
  }
  if (status.state === "check_failed") return status.message ?? resolve(msg("The check failed."));
  const { ahead, behind, featureCount } = status;
  if (behind === 0) return resolve(msg`Up to date with upstream, ${{ ahead }} ours ahead.`);
  const commits = resolve(
    msg`${plural(
      { behind },
      { one: part`${{ behind }} upstream commit`, other: part`${{ behind }} upstream commits` },
    )}`,
  );
  const features = resolve(
    msg`${plural(
      { featureCount },
      { one: part`${{ featureCount }} feature`, other: part`${{ featureCount }} features` },
    )}`,
  );
  return resolve(msg`${{ commits }} / ${{ features }} behind, ${{ ahead }} ours ahead.`);
}

/** Label of the primary button: what it will merge, or why it has nothing to do. */
export function mergeButtonLabel(
  status: UpstreamUpdateStatus | null,
  resolve: MessageResolver = m,
): string {
  if (status?.state !== "ok") return resolve(msg("Merge"));
  const { behind } = status;
  return behind === 0
    ? resolve(msg("Up to date"))
    : resolve(
        msg`${plural(
          { behind },
          { one: part`Merge ${{ behind }} commit`, other: part`Merge ${{ behind }} commits` },
        )}`,
      );
}

/** A stored status older than this is checked again when the section opens, so a merge done since
 * the last automatic check does not offer the same commits again. */
const UPSTREAM_STATUS_FRESH_MS = 10 * 60 * 1000;

export function isUpstreamStatusFresh(status: UpstreamUpdateStatus, nowMs: number): boolean {
  const checkedMs = Date.parse(status.checkedAt);
  return Number.isFinite(checkedMs) && nowMs - checkedMs < UPSTREAM_STATUS_FRESH_MS;
}

/** Short "N behind" mark for the section row, only while the checkout lags upstream. */
export function behindBadge(
  status: UpstreamUpdateStatus | null,
  resolve: MessageResolver = m,
): string | undefined {
  if (status?.state !== "ok" || status.behind <= 0) return undefined;
  const { behind } = status;
  return resolve(msg`${{ behind }} behind`);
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

export function featureDetail(feature: UpstreamFeature, resolve: MessageResolver = m): string {
  const { commitCount, filesChanged, insertions, deletions } = feature;
  const commits = resolve(
    msg`${plural(
      { commitCount },
      { one: part`${{ commitCount }} commit`, other: part`${{ commitCount }} commits` },
    )}`,
  );
  const files = resolve(
    msg`${plural(
      { filesChanged },
      { one: part`${{ filesChanged }} file`, other: part`${{ filesChanged }} files` },
    )}`,
  );
  return `${commits}, ${files}, +${insertions}/-${deletions}`;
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

/** `YYYY-MM-DD` from git's ISO date, or null when the tag has none. */
export function rollbackPointDate(point: UpstreamRollbackPoint): string | null {
  return point.createdAt === null ? null : point.createdAt.slice(0, 10);
}

export function rollbackPointLabel(point: UpstreamRollbackPoint): string {
  const date = rollbackPointDate(point);
  return date === null ? point.tag : `${point.tag} (${date})`;
}

export function rollbackPointDetail(
  point: UpstreamRollbackPoint,
  resolve: MessageResolver = m,
): string {
  const count = point.commitsSince;
  return count === 0
    ? resolve(msg("Same as the current checkout, nothing to lose."))
    : resolve(
        msg`${plural(
          { count },
          {
            one: part`Going back loses ${{ count }} commit.`,
            other: part`Going back loses ${{ count }} commits.`,
          },
        )}`,
      );
}

export function rollbackSummary(
  result: UpstreamRollbackPoints,
  resolve: MessageResolver = m,
): string {
  if (result.state === "no_source_checkout") {
    return resolve(msg("No T3 source checkout found."));
  }
  if (result.state === "check_failed") {
    return result.message ?? resolve(msg("Could not list rollback points."));
  }
  const tagPattern = result.tagPattern;
  const count = result.points.length;
  if (count === 0) {
    return resolve(
      msg`No rollback points yet. The update thread makes one (${{ tagPattern }}) before it merges.`,
    );
  }
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} rollback point (${{ tagPattern }}).`,
        other: part`${{ count }} rollback points (${{ tagPattern }}).`,
      },
    )}`,
  );
}

/** A point can be gone back to only while the list names a source checkout to work from. */
export function canStartRollbackThread(
  result: UpstreamRollbackPoints | null,
  point: UpstreamRollbackPoint,
): boolean {
  return result?.state === "ok" && result.source !== null && point.commitsSince > 0;
}

export function rollbackPromptInput(
  result: UpstreamRollbackPoints,
  point: UpstreamRollbackPoint,
  date: string,
): UpstreamRollbackPromptInput | null {
  if (!canStartRollbackThread(result, point) || result.source === null) return null;
  return {
    date,
    tag: point.tag,
    tagCommit: point.commit,
    tagDate: rollbackPointDate(point),
    commitsSince: point.commitsSince,
    currentBranch: result.currentBranch,
    workspaceRoot: result.source.workspaceRoot,
  };
}

export function rollbackConfirmMessage(
  result: UpstreamRollbackPoints,
  point: UpstreamRollbackPoint,
): string {
  return [
    `Start a go-back thread to ${rollbackPointLabel(point)} in ${result.source?.projectTitle ?? "the source project"}?`,
    "",
    rollbackPointDetail(point),
    "It creates a new thread that works on its own branch, lists what you would lose and asks you once before building or installing anything. Nothing is deleted or force-pushed.",
  ].join("\n");
}
