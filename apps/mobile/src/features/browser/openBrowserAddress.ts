import { DEFAULT_BROWSER_PROFILE_ID } from "@t3tools/contracts/browserProfile";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PreviewOpenInput, PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react-native";
import { m } from "../../i18n/messages";
import { browserOpenErrorMessage, resolveBrowserAddressDraft } from "./browserTabs";

/** How long the phone waits for the server to answer an open request before it says so. */
export const BROWSER_OPEN_TIMEOUT_MS = 20_000;

export type OpenBrowserTabCommand = (input: {
  readonly environmentId: EnvironmentId;
  readonly input: PreviewOpenInput;
}) => Promise<AtomCommandResult<PreviewSessionSnapshot, unknown>>;

export type BrowserOpenOutcome =
  | { readonly ok: true; readonly snapshot: PreviewSessionSnapshot }
  | { readonly ok: false; readonly title: string; readonly message: string };

/**
 * The same request the desktop panel sends for a server-browser tab. Without
 * `runtime: "server"` the server keeps the tab for a desktop webview, and the phone,
 * which lists only server tabs, would never show what it just opened.
 */
export function browserServerOpenInput(threadId: ThreadId, url: string): PreviewOpenInput {
  return {
    threadId,
    url,
    runtime: "server",
    viewport: DEFAULT_CLIENT_SETTINGS.browserDefaultViewport,
    profileId: DEFAULT_BROWSER_PROFILE_ID,
    zoomFactor: DEFAULT_CLIENT_SETTINGS.browserDefaultZoomFactor,
    colorScheme: DEFAULT_CLIENT_SETTINGS.browserDefaultAppearance,
  };
}

const TIMED_OUT = Symbol("browser-open-timed-out");

/** Resolves the typed address like the desktop address bar and opens it; never settles silently. */
export async function openBrowserAddress(input: {
  readonly open: OpenBrowserTabCommand;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly address: string;
  readonly timeoutMs?: number;
}): Promise<BrowserOpenOutcome> {
  const url = resolveBrowserAddressDraft(input.address);
  if (url === null) {
    return {
      ok: false,
      title: m(msg("Could not open this address")),
      message: m(msg("Enter a web address or a search.")),
    };
  }
  const timeoutMs = input.timeoutMs ?? BROWSER_OPEN_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  try {
    const result = await Promise.race([
      input.open({
        environmentId: input.environmentId,
        input: browserServerOpenInput(input.threadId, url),
      }),
      timeout,
    ]);
    if (result === TIMED_OUT) {
      return {
        ok: false,
        title: m(msg("Browser did not answer")),
        message: m(
          msg`The server did not answer within ${{ seconds: Math.round(timeoutMs / 1000) }} seconds. Check the connection and try again.`,
        ),
      };
    }
    if (result._tag === "Failure") {
      return {
        ok: false,
        title: m(msg("Browser could not open this page")),
        message: browserOpenErrorMessage(squashAtomCommandFailure(result)),
      };
    }
    return { ok: true, snapshot: result.value };
  } finally {
    clearTimeout(timer);
  }
}
