import * as Device from "expo-device";
import Constants from "expo-constants";
import type { AuthClientPresentationMetadata } from "@t3tools/contracts/auth";
import { Platform } from "react-native";
import { parseInstalledApkBuild } from "../features/updates/apkUpdate";

export function authClientMetadata(appVersion?: string): AuthClientPresentationMetadata {
  const osMajorVersion = Number.parseInt(Device.osVersion?.split(".")[0] ?? "", 10);
  const deviceModel = Device.modelName?.trim();
  // Only the Maxi Android build embeds one; the PC tells the phone's build from its own offer.
  const build =
    Platform.OS === "android" ? parseInstalledApkBuild(Constants.expoConfig?.extra) : null;

  return {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
    label: "T3 Code Mobile",
    deviceType:
      Device.deviceType === Device.DeviceType.TABLET
        ? "tablet"
        : Device.deviceType === Device.DeviceType.PHONE
          ? "mobile"
          : "unknown",
    ...(Platform.OS === "ios" ? { os: "iOS" } : Platform.OS === "android" ? { os: "Android" } : {}),
    ...(Number.isFinite(osMajorVersion) && osMajorVersion > 0 ? { osMajorVersion } : {}),
    ...(deviceModel ? { deviceModel } : {}),
    surface: "mobile",
    ...(appVersion ? { appVersion } : {}),
    ...(build === null
      ? {}
      : {
          buildId: build.buildId,
          ...(build.buildLabel === undefined ? {} : { buildLabel: build.buildLabel }),
          ...(build.builtAt === null ? {} : { builtAt: build.builtAt }),
        }),
  };
}
