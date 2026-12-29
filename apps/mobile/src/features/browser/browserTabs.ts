import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import {
  isLoopbackHost,
  resolveAddressBarInput,
  resolveSearchUrlTemplate,
} from "@t3tools/shared/preview";
import { mSource, msg } from "gt-react-native";
import { m, type MessageResolver } from "../../i18n/messages";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

/**
 * The desktop browser keeps its search engine in per-device client settings that the server
 * never sees, so the phone cannot read the PC's choice and uses the shared default engine.
 */
export function browserSearchUrlTemplate(): string {
  return resolveSearchUrlTemplate(DEFAULT_CLIENT_SETTINGS);
}

/** Desktop address-bar rules: a domain or URL opens as https, plain text becomes a web search. */
export function resolveBrowserAddressDraft(value: string): string | null {
  try {
    return resolveAddressBarInput(value, browserSearchUrlTemplate());
  } catch {
    return null;
  }
}

export function browserOpenErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { readonly message: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return m(msg("Check the server connection and try again."));
}

export function latestBrowserTab(tabs: ReadonlyArray<PreviewSessionSnapshot>) {
  return tabs.reduce<PreviewSessionSnapshot | null>(
    (latest, tab) => (latest === null || tab.updatedAt > latest.updatedAt ? tab : latest),
    null,
  );
}

/**
 * The server resizes a tab to the phone only while the tab's viewport is "Fit to screen"; a fixed
 * preset (often left by the desktop) keeps its size and the page shows pillarboxed. Fit it once
 * per tab when this phone drives the stream; a later manual Viewport choice is left alone.
 */
export function shouldFitTabViewportToScreen(input: {
  readonly viewport: PreviewSessionSnapshot["viewport"];
  readonly streaming: boolean;
  readonly canControl: boolean;
  readonly alreadyFitted: boolean;
}): boolean {
  return (
    input.streaming &&
    input.canControl &&
    !input.alreadyFitted &&
    input.viewport !== undefined &&
    input.viewport._tag !== "fill"
  );
}

export function browserTabUrl(tab: PreviewSessionSnapshot) {
  return tab.navStatus._tag === "Idle" ? "" : tab.navStatus.url;
}

export function browserTabTitle(tab: PreviewSessionSnapshot, resolve: MessageResolver = mSource) {
  if (tab.navStatus._tag === "Idle") return resolve(msg("New tab"));
  if (tab.navStatus.title.trim()) return tab.navStatus.title;
  try {
    return new URL(tab.navStatus.url).host || tab.navStatus.url;
  } catch {
    return tab.navStatus.url;
  }
}

/** The tab's URL for this device's tunnelled webview, when it is one of the environment's loopback pages. */
export function loopbackUrlForDevice(value: string): string | null {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return null;
    // The unspecified address would name this device's own interfaces, so use localhost instead.
    if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
    if (!isLoopbackHost(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The address a local preview loads for `value`: an http(s) URL, or null when it is anything else. */
export function localPreviewUrlForDevice(value: string): string | null {
  const loopback = loopbackUrlForDevice(value);
  if (loopback !== null) return loopback;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}
