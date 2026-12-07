import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { m, type MessageResolver } from "../../i18n/messages";

import type { MobileSurfaceId } from "./threadHeader.logic";

export type MobileSidePanelTabId =
  | Exclude<MobileSurfaceId, "side-chat">
  | "lineage"
  | `side-chat:${string}`
  | `agent:${string}:${string}`;

export type MobileSurfaceTabId = Exclude<
  MobileSidePanelTabId,
  `side-chat:${string}` | `agent:${string}:${string}`
>;

export function isMobileSideChatTab(tab: MobileSidePanelTabId): tab is `side-chat:${string}` {
  return tab.startsWith("side-chat:");
}

export function mobileAgentTabId(
  environmentId: string,
  threadId: string,
): `agent:${string}:${string}` {
  return `agent:${environmentId}:${threadId}`;
}

export function mobileAgentTabTarget(tab: MobileSidePanelTabId) {
  if (!tab.startsWith("agent:")) return null;
  const separator = tab.indexOf(":", "agent:".length);
  if (separator < 0) return null;
  const environmentId = tab.slice("agent:".length, separator);
  const threadId = tab.slice(separator + 1);
  return environmentId && threadId ? { environmentId, threadId } : null;
}

export function isMobileAgentTab(tab: MobileSidePanelTabId): tab is `agent:${string}:${string}` {
  return tab.startsWith("agent:") && mobileAgentTabTarget(tab) !== null;
}

export function isMobileSurfaceTab(tab: MobileSidePanelTabId): tab is MobileSurfaceTabId {
  return !isMobileSideChatTab(tab) && !isMobileAgentTab(tab);
}

export function mobileSidePanelThreadTarget(
  tab: MobileSidePanelTabId,
  parentEnvironmentId: string,
) {
  if (isMobileSideChatTab(tab)) {
    const threadId = tab.slice("side-chat:".length);
    return threadId ? { environmentId: parentEnvironmentId, threadId } : null;
  }
  return mobileAgentTabTarget(tab);
}

export function mobileSidePanelThreadLabel(
  tab: MobileSidePanelTabId,
  parentEnvironmentId: string,
  resolve: MessageResolver = m,
): string | null {
  const target = mobileSidePanelThreadTarget(tab, parentEnvironmentId);
  if (target === null) return null;
  const thread = target.threadId.slice(-5);
  const environment =
    target.environmentId === parentEnvironmentId
      ? resolve(msg("local"))
      : target.environmentId.slice(-4);
  return resolve(msg`Agent ${{ thread }} · ${{ environment }}`);
}

export interface MobileSidePanelTabs {
  readonly tabs: ReadonlyArray<MobileSidePanelTabId>;
  readonly activeTab: MobileSidePanelTabId | null;
}

const EMPTY_TABS: MobileSidePanelTabs = { tabs: [], activeTab: null };
const snapshots = new Map<string, MobileSidePanelTabs>();
const listeners = new Map<string, Set<() => void>>();

function publish(key: string, next: MobileSidePanelTabs): void {
  if (next.tabs.length === 0) snapshots.delete(key);
  else snapshots.set(key, next);
  listeners.get(key)?.forEach((listener) => listener());
}

function getSnapshot(key: string): MobileSidePanelTabs {
  return snapshots.get(key) ?? EMPTY_TABS;
}

export const mobileSidePanelStore = {
  getSnapshot(key: string): MobileSidePanelTabs {
    return getSnapshot(key);
  },

  subscribe(key: string, listener: () => void): () => void {
    const bucket = listeners.get(key) ?? new Set<() => void>();
    bucket.add(listener);
    listeners.set(key, bucket);
    return () => {
      bucket.delete(listener);
      if (bucket.size === 0) listeners.delete(key);
    };
  },

  open(key: string, tab: MobileSidePanelTabId): void {
    const current = getSnapshot(key);
    const tabs = current.tabs.includes(tab) ? current.tabs : [...current.tabs, tab];
    if (tabs === current.tabs && current.activeTab === tab) return;
    publish(key, { tabs, activeTab: tab });
  },

  select(key: string, tab: MobileSidePanelTabId): void {
    const current = getSnapshot(key);
    if (!current.tabs.includes(tab) || current.activeTab === tab) return;
    publish(key, { ...current, activeTab: tab });
  },

  close(key: string, tab: MobileSidePanelTabId): void {
    const current = getSnapshot(key);
    const closedIndex = current.tabs.indexOf(tab);
    if (closedIndex === -1) return;
    const tabs = current.tabs.filter((entry) => entry !== tab);
    const activeTab =
      current.activeTab === tab
        ? (tabs[Math.min(closedIndex, tabs.length - 1)] ?? null)
        : current.activeTab;
    publish(key, { tabs, activeTab });
  },

  reconcile(key: string, available: ReadonlySet<MobileSidePanelTabId>): void {
    const current = getSnapshot(key);
    const tabs = current.tabs.filter((tab) => available.has(tab));
    if (tabs.length === current.tabs.length) return;
    const activeTab =
      current.activeTab !== null && tabs.includes(current.activeTab)
        ? current.activeTab
        : (tabs.at(-1) ?? null);
    publish(key, { tabs, activeTab });
  },
};

export function useMobileSidePanelTabs(key: string): MobileSidePanelTabs {
  return useSyncExternalStore(
    (listener) => mobileSidePanelStore.subscribe(key, listener),
    () => getSnapshot(key),
    () => getSnapshot(key),
  );
}
