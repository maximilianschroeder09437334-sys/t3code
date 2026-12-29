import type { InstalledApkBuild } from "@t3tools/client-runtime/state/safe-update";
import type { SafeUpdateReadyApk } from "@t3tools/contracts/safeUpdate";
import { msg } from "gt-react-native";
import { m } from "../../i18n/messages";

export const APK_MIME_TYPE = "application/vnd.android.package-archive";

/** The build id the Maxi Android build embeds (app.config.ts `extra`); other builds have none. */
export function parseInstalledApkBuild(extra: unknown): InstalledApkBuild | null {
  if (typeof extra !== "object" || extra === null) return null;
  const { apkBuildId, apkBuiltAt, apkBuildLabel } = extra as {
    apkBuildId?: unknown;
    apkBuiltAt?: unknown;
    apkBuildLabel?: unknown;
  };
  if (typeof apkBuildId !== "string" || apkBuildId === "") return null;
  return {
    buildId: apkBuildId,
    builtAt: typeof apkBuiltAt === "string" && apkBuiltAt !== "" ? apkBuiltAt : null,
    ...(typeof apkBuildLabel === "string" && apkBuildLabel !== ""
      ? { buildLabel: apkBuildLabel }
      : {}),
  };
}

export type ApkUpdateStatus = "downloading" | "verifying" | "installing";

export interface ApkUpdateProgress {
  readonly status: ApkUpdateStatus;
  /** 0 to 1 while downloading and the size is known. */
  readonly fraction: number | null;
}

/** What the download step and the installer hand-off do; the real ones touch the file system. */
export interface ApkUpdateSteps {
  readonly download: (onProgress: (fraction: number | null) => void) => Promise<void>;
  /** The downloaded file's size in bytes and lowercase SHA-256 hex. */
  readonly inspect: () => Promise<{ readonly sizeBytes: number; readonly sha256: string }>;
  /** Settles once the app is in the foreground; Android blocks the installer from the background. */
  readonly whenForeground: () => Promise<void>;
  /** Opens the system package installer; settles when the installer is closed. */
  readonly openInstaller: () => Promise<void>;
  /** Deletes the downloaded file; must not throw when it is already gone. */
  readonly remove: () => void;
}

export type ApkUpdateOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: "mismatch" | "failed"; readonly message: string };

/**
 * Downloads the APK, checks it is the file the PC offered, hands it to the installer and removes
 * it. A file that does not match the offer is never installed: it is deleted and reported.
 */
export async function runApkUpdate(
  offer: Pick<SafeUpdateReadyApk, "sha256" | "sizeBytes">,
  steps: ApkUpdateSteps,
  onStatus: (status: ApkUpdateStatus, progress: number | null) => void,
): Promise<ApkUpdateOutcome> {
  try {
    onStatus("downloading", null);
    await steps.download((fraction) => onStatus("downloading", fraction));
    onStatus("verifying", null);
    const actual = await steps.inspect();
    if (actual.sizeBytes !== offer.sizeBytes || actual.sha256 !== offer.sha256.toLowerCase()) {
      return {
        ok: false,
        kind: "mismatch",
        message: m(
          msg("The downloaded update did not match the file on your PC, so it was not installed."),
        ),
      };
    }
    onStatus("installing", null);
    await steps.whenForeground();
    await steps.openInstaller();
    return { ok: true };
  } catch (cause) {
    return {
      ok: false,
      kind: "failed",
      message:
        cause instanceof Error && cause.message !== ""
          ? cause.message
          : m(msg("The update failed.")),
    };
  } finally {
    steps.remove();
  }
}
