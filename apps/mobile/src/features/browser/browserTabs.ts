import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { resolveAddressBarInput, resolveSearchUrlTemplate } from "@t3tools/shared/preview";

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
  return "Check the server connection and try again.";
}

export function latestBrowserTab(tabs: ReadonlyArray<PreviewSessionSnapshot>) {
  return tabs.reduce<PreviewSessionSnapshot | null>(
    (latest, tab) => (latest === null || tab.updatedAt > latest.updatedAt ? tab : latest),
    null,
  );
}

export function browserTabUrl(tab: PreviewSessionSnapshot) {
  return tab.navStatus._tag === "Idle" ? "" : tab.navStatus.url;
}

export function browserTabTitle(tab: PreviewSessionSnapshot) {
  if (tab.navStatus._tag === "Idle") return "New tab";
  if (tab.navStatus.title.trim()) return tab.navStatus.title;
  try {
    return new URL(tab.navStatus.url).host || tab.navStatus.url;
  } catch {
    return tab.navStatus.url;
  }
}
