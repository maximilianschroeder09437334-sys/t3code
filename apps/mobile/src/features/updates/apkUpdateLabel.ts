import type { ApkUpdateProgress } from "./apkUpdate";

/** What the banner and Settings say while the app updates itself. */
export function apkUpdateLabel(progress: ApkUpdateProgress): string {
  switch (progress.status) {
    case "downloading":
      return progress.fraction === null
        ? "Downloading…"
        : `Downloading… ${Math.floor(progress.fraction * 100)}%`;
    case "verifying":
      return "Checking the download…";
    case "installing":
      return "Opening the installer…";
  }
}
