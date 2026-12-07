import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type MobileSurfaceId =
  | "browser"
  | "terminal"
  | "files"
  | "diff"
  | "pull-request"
  | "linked-pull-requests"
  | "device"
  | "side-chat";

export interface MobileSurfaceItem {
  readonly id: MobileSurfaceId;
  readonly label: string;
  readonly available: boolean;
  readonly reason?: string;
}

export function deferUntilModalDismiss(action: () => void): () => void {
  return action;
}

export function runAfterModalDismiss(action: (() => void) | null): void {
  action?.();
}

export function formatContextUsage(usedTokens: number, maxTokens: number | null): string {
  const format = (value: number) =>
    value >= 1_000_000
      ? `${Number((value / 1_000_000).toFixed(1))}m`
      : value >= 1_000
        ? `${Math.round(value / 1_000)}k`
        : String(value);
  return `${format(usedTokens)} / ${maxTokens === null ? "unknown" : format(maxTokens)}`;
}

export function mobileThreadSurfaces(input: {
  readonly canOpenTerminal: boolean;
  readonly canOpenFiles: boolean;
  readonly canOpenBrowser: boolean;
  readonly isGitRepo: boolean;
  readonly hasPullRequest: boolean;
  readonly hasSideChat: boolean;
  readonly isAndroid?: boolean;
  readonly resolve?: MessageResolver;
}): ReadonlyArray<MobileSurfaceItem> {
  const resolve = input.resolve ?? m;
  return [
    {
      id: "browser",
      label: resolve(msg("Browser")),
      available: input.canOpenBrowser,
      reason: resolve(msg("Unavailable for this thread")),
    },
    {
      id: "terminal",
      label: resolve(msg("Terminal")),
      available: input.canOpenTerminal,
      reason: resolve(msg("Unavailable for this thread")),
    },
    {
      id: "files",
      label: resolve(msg("Files")),
      available: input.canOpenFiles,
      reason: resolve(msg("Unavailable for this thread")),
    },
    {
      id: "diff",
      label: resolve(msg("Diff")),
      available: input.isGitRepo,
      reason: resolve(msg("Unavailable for this thread")),
    },
    {
      id: "pull-request",
      label: resolve(msg("Pull request")),
      available: input.hasPullRequest,
      reason: resolve(msg("Unavailable for this thread")),
    },
    {
      id: "linked-pull-requests",
      label: resolve(msg("Linked pull requests")),
      available: input.isAndroid === true,
      reason: input.isAndroid ? undefined : resolve(msg("Not available in this view")),
    },
    {
      id: "device",
      label: resolve(msg("Device")),
      available: input.isAndroid === true,
      reason: input.isAndroid ? undefined : resolve(msg("Not available in this view")),
    },
    {
      id: "side-chat",
      label: resolve(msg("Side chat")),
      available: input.hasSideChat,
      reason: input.hasSideChat ? undefined : resolve(msg("No side chats for this thread")),
    },
  ];
}
