import {
  groupHomeNeedsByPriority,
  homeOnePageSection,
  homeStepProgress,
  isHomeAskMarkable,
  isHomeAskRead,
  partitionHomeNeedsRead,
  type HomeNeedsGroup,
  type HomeOnePageSection,
} from "@t3tools/client-runtime/state/homeOnePage";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { msg, type Msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { splitHomePinnedRows } from "./homePinned";
import { groupHomeRowsByProject } from "./homeRowOrder";

type OnePageRow = Parameters<typeof homeOnePageSection>[0] & { readonly projectKey: string };

export type HomeOnePageBlockSection = Exclude<HomeOnePageSection, "needs">;

/** The blocks below Needs you, top to bottom. "Since you last checked" sits after the first one. */
export const HOME_ONE_PAGE_BLOCKS: ReadonlyArray<{
  readonly section: HomeOnePageBlockSection;
  readonly title: string | Msg;
}> = [
  { section: "finished", title: msg("New replies, not looked at") },
  { section: "progress", title: msg("Features in progress") },
  { section: "running", title: msg("Running") },
  { section: "wrapped", title: msg("Wrapped up") },
];

export interface HomeOnePageBlock<T> {
  readonly section: HomeOnePageBlockSection;
  readonly title: string | Msg;
  readonly count: number;
  readonly projects: ReadonlyArray<{ readonly key: string; readonly rows: ReadonlyArray<T> }>;
}

/** Needs you by P1/P2/P3, then each block's rows by project; empty blocks are left out. */
export function deriveHomeOnePage<T extends OnePageRow>(
  rows: ReadonlyArray<T>,
  resolve: MessageResolver = m,
): {
  readonly needs: ReadonlyArray<HomeNeedsGroup<T>>;
  /** Asks the user marked as read: listed quietly at the end of Needs you, not counted. */
  readonly readNeeds: ReadonlyArray<T>;
  readonly blocks: ReadonlyArray<HomeOnePageBlock<T>>;
} {
  const bySection = (section: HomeOnePageSection) =>
    rows.filter((row) => homeOnePageSection(row) === section);
  const { unread, read } = partitionHomeNeedsRead(bySection("needs"));
  return {
    needs: groupHomeNeedsByPriority(unread, resolve),
    readNeeds: read,
    blocks: HOME_ONE_PAGE_BLOCKS.flatMap(({ section, title }) => {
      const sectionRows = bySection(section);
      return sectionRows.length === 0
        ? []
        : [
            {
              section,
              title,
              count: sectionRows.length,
              projects: groupHomeRowsByProject(sectionRows),
            },
          ];
    }),
  };
}

/**
 * Home's page: the pinned rows in the user's own order, above Needs you, and everything else in
 * the one-page blocks. A pinned thread appears only in the Pinned group.
 */
export function deriveHomeOnePageWithPins<T extends OnePageRow>(
  rows: ReadonlyArray<T>,
  pinnedShownOrder?: ReadonlyArray<string>,
  resolve: MessageResolver = m,
) {
  const { pinned, rest } = splitHomePinnedRows(rows, pinnedShownOrder);
  return { pinned, ...deriveHomeOnePage(rest, resolve) };
}

export type HomeStepState = "done" | "now" | "pending";

/** One bar segment per plan step: done, the current one, or still to do. */
export function homeStepSegments(
  thread: Pick<EnvironmentThreadShell, "homePlanSteps">,
): ReadonlyArray<{ readonly key: string; readonly state: HomeStepState; readonly label: string }> {
  const progress = homeStepProgress(thread);
  if (progress === null) return [];
  const seen = new Map<string, number>();
  return progress.steps.map((step, index) => {
    // Step names can repeat, so a key counts each name's occurrences.
    const count = (seen.get(step.text) ?? 0) + 1;
    seen.set(step.text, count);
    return {
      key: `${step.text}#${count}`,
      state:
        step.status === "completed" ? "done" : index + 1 === progress.current ? "now" : "pending",
      label: `${index + 1}. ${step.text}`,
    };
  });
}

/**
 * Which buttons a card offers: a live question has no Settle, a running card only Open. A text
 * ask in Needs you can be settled (`needs`); a keyed text ask adds Mark as read (`blocked`), a
 * keyed live question or approval too (`ask-unread`); once read they offer Mark unread.
 */
export type HomeCardActionsVariant =
  | "settle"
  | "ask"
  | "ask-unread"
  | "ask-read"
  | "open"
  | "needs"
  | "blocked"
  | "read";

/** Needs-you cards whose ask can be marked read (`blocked`, `ask-unread`) or unread again. */
export function homeCardMarkAction(variant: HomeCardActionsVariant): "read" | "unread" | null {
  if (variant === "blocked" || variant === "ask-unread") return "read";
  if (variant === "read" || variant === "ask-read") return "unread";
  return null;
}

export function homeCardActionsVariant(
  block: HomeOnePageSection,
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "pendingGuestMessageCount"
    | "homeFirstNextStep"
    | "homeAskKey"
    | "homeAskReadKey"
    | "runtime"
  >,
): HomeCardActionsVariant {
  const live =
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null;
  if (block === "needs" && isHomeAskMarkable(thread)) {
    if (isHomeAskRead(thread)) return live ? "ask-read" : "read";
    return live ? "ask-unread" : "blocked";
  }
  if (live) return "ask";
  if (block === "needs") return "needs";
  return block === "finished" || block === "wrapped" ? "settle" : "open";
}

/**
 * A card is one VoiceOver element, so its Settle and Snooze buttons are offered as the card's
 * accessibility actions (Open is the default activation). Snooze actions keep the menu's ids.
 */
export function homeCardAccessibilityActions(
  variant: HomeCardActionsVariant,
  snoozeActions: ReadonlyArray<{
    readonly id?: string | undefined;
    readonly title?: string | undefined;
  }>,
  resolve: MessageResolver = m,
): ReadonlyArray<{ readonly name: string; readonly label: string }> {
  return [
    ...(variant === "settle" || variant === "needs" || variant === "blocked" || variant === "read"
      ? [{ name: "settle", label: resolve(msg("Settle")) }]
      : []),
    ...(homeCardMarkAction(variant) === "read"
      ? [{ name: "mark-read", label: resolve(msg("Mark as read")) }]
      : []),
    ...(homeCardMarkAction(variant) === "unread"
      ? [{ name: "mark-unread", label: resolve(msg("Mark unread")) }]
      : []),
    ...(variant === "open" || homeCardMarkAction(variant) === "unread"
      ? []
      : snoozeActions.flatMap((action) =>
          action.id === undefined || action.title === undefined
            ? []
            : [{ name: action.id, label: resolve(msg`Snooze until ${{ time: action.title }}`) }],
        )),
  ];
}

/** "now", "12 m ago", "3 h ago", "2 d ago" for a Since-feed entry. */
export function homeFeedAgeLabel(nowMs: number, atMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - atMs) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} m ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (60 * 24))} d ago`;
}
