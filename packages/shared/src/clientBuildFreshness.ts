import type { AuthClientBuild } from "@t3tools/contracts/auth";
import type { SafeUpdateReadyApk } from "@t3tools/contracts/safeUpdate";

export type ClientBuildFreshness = "current" | "newer-available" | "unknown";

function versionParts(version: string): ReadonlyArray<number> | null {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(version.trim());
  return match === null ? null : match[1]!.split(".").map(Number);
}

/**
 * Every Android build shares one version code, so the git commit is the identity: an offer is newer
 * when it is another commit and not built before the running app.
 */
function apkOfferIsNewer(
  offer: Pick<SafeUpdateReadyApk, "buildId" | "builtAt">,
  installed: { readonly buildId: string; readonly builtAt: string | null },
): boolean {
  if (offer.buildId === installed.buildId) return false;
  return installed.builtAt === null || Date.parse(offer.builtAt) > Date.parse(installed.builtAt);
}

/**
 * Whether a connected client runs the newest build this PC knows. An Android phone is judged by the
 * ready APK the PC offers; any other client by its version against the PC's own. Without what is
 * needed to tell, the answer is unknown, never "current".
 */
export function clientBuildFreshness(input: {
  readonly os: string | undefined;
  readonly build: AuthClientBuild | undefined;
  readonly offer: Pick<SafeUpdateReadyApk, "buildId" | "builtAt"> | null | undefined;
  readonly serverVersion: string | undefined;
}): ClientBuildFreshness {
  const { build, offer } = input;
  if (build === undefined) return "unknown";
  if (input.os === "Android" && build.buildId !== undefined) {
    if (offer === null || offer === undefined) return "unknown";
    return apkOfferIsNewer(offer, { buildId: build.buildId, builtAt: build.builtAt ?? null })
      ? "newer-available"
      : "current";
  }
  if (build.appVersion === undefined || input.serverVersion === undefined) return "unknown";
  const client = versionParts(build.appVersion);
  const server = versionParts(input.serverVersion);
  if (client === null || server === null) return "unknown";
  for (let index = 0; index < Math.max(client.length, server.length); index += 1) {
    const difference = (server[index] ?? 0) - (client[index] ?? 0);
    if (difference !== 0) return difference > 0 ? "newer-available" : "current";
  }
  return "current";
}
