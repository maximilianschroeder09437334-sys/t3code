import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { ApkUpdateProgress } from "./apkUpdate";

/** What the banner and Settings say while the app updates itself. */
export function apkUpdateLabel(progress: ApkUpdateProgress, resolve: MessageResolver = m): string {
  switch (progress.status) {
    case "downloading":
      return progress.fraction === null
        ? resolve(msg("Downloading…"))
        : resolve(msg`Downloading… ${{ percent: Math.floor(progress.fraction * 100) }}%`);
    case "verifying":
      return resolve(msg("Checking the download…"));
    case "installing":
      return resolve(msg("Opening the installer…"));
  }
}
