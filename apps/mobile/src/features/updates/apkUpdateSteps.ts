import { AppState } from "react-native";

import type { ApkUpdateSteps } from "./apkUpdate";
import { APK_MIME_TYPE } from "./apkUpdate";

// T3PackageReplacedReceiver.kt reopens the app only when this folder survived the install.
const UPDATE_DIRECTORY = "t3-apk-update";
const UPDATE_FILE = "t3-update.apk";

interface NativeUpdateControls {
  /** Runs in the system DownloadManager, so it keeps going while the app is in the background. */
  downloadApkUpdate(url: string, targetUri: string): Promise<void>;
  cancelApkUpdateDownload(): Promise<void>;
  openFile(uri: string, mimeType: string): Promise<void>;
  addListener(
    event: "onApkUpdateProgress",
    listener: (event: { readonly bytesWritten: number; readonly totalBytes: number }) => void,
  ): { remove(): void };
}

async function nativeControls() {
  const { requireNativeModule } = await import("expo");
  return requireNativeModule<NativeUpdateControls>("T3NativeControls");
}

async function updateTarget() {
  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.cache, UPDATE_DIRECTORY);
  return { directory, file: new File(directory, UPDATE_FILE) };
}

/** Deletes what an earlier run left behind, such as after the installer was cancelled. */
export async function removeStaleApkUpdate() {
  try {
    await (await nativeControls()).cancelApkUpdateDownload();
    const { directory } = await updateTarget();
    if (directory.exists) directory.delete();
  } catch (error) {
    console.warn("[apk-update] could not remove a stale update file", error);
  }
}

/** Downloads the APK from `url` into the app cache, hashes it natively, and opens the installer. */
export async function makeApkUpdateSteps(url: string): Promise<ApkUpdateSteps> {
  const native = await nativeControls();
  const { directory, file } = await updateTarget();
  return {
    download: async (onProgress) => {
      directory.create({ idempotent: true, intermediates: true });
      const subscription = native.addListener("onApkUpdateProgress", (event) =>
        onProgress(
          event.totalBytes > 0 ? Math.min(1, event.bytesWritten / event.totalBytes) : null,
        ),
      );
      try {
        await native.downloadApkUpdate(url, file.uri);
      } finally {
        subscription.remove();
      }
    },
    inspect: async () => ({ sizeBytes: file.size, sha256: await file.digest("SHA-256") }),
    whenForeground: () =>
      new Promise<void>((resolve) => {
        if (AppState.currentState === "active") return resolve();
        const subscription = AppState.addEventListener("change", (state) => {
          if (state !== "active") return;
          subscription.remove();
          resolve();
        });
      }),
    openInstaller: () => native.openFile(file.uri, APK_MIME_TYPE),
    remove: () => {
      try {
        if (directory.exists) directory.delete();
      } catch (error) {
        console.warn("[apk-update] could not remove the update file", error);
      }
    },
  };
}
