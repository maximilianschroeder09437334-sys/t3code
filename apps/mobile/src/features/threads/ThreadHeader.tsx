import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { ThreadScreenOverlay } from "./ThreadScreenHost";
import { useGT, T, Var, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { View, Modal, Platform, Pressable, ScrollView } from "react-native";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  threadTitleSnoozes,
  threadTitleActions,
  threadTitleDeadline,
} from "@t3tools/client-runtime/state/thread-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { useHardwareBack } from "../../lib/backHandler";
import { useNowAfter } from "../../lib/clock";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { useThreadListNow } from "./use-thread-list-now";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useThreadGitMenuDefinition, type ThreadGitControlsProps } from "./ThreadGitControls";
import {
  deferUntilModalDismiss,
  formatContextUsage,
  mobileThreadSurfaces,
  runAfterModalDismiss,
} from "./threadHeader.logic";
import { ThreadPredecessorSheetList } from "./ThreadPredecessorSheetList";
import { useSideChats, useThreadPredecessors } from "../../state/entities";
import { Menu } from "../../components/ui/Menu";
import { appBarMenuItemsFromActions } from "../../components/ui/menuActionItems";
import { ThreadHeaderOptions, type ThreadHeaderOptionsMenu } from "./ThreadHeaderOptions";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import {
  isMobileAgentTab,
  isMobileSideChatTab,
  isMobileSurfaceTab,
  mobileAgentTabTarget,
  mobileSidePanelThreadLabel,
  mobileSidePanelStore,
  useMobileSidePanelTabs,
  type MobileSidePanelTabId,
  type MobileSurfaceTabId,
} from "./mobileSidePanelStore";
import {
  InlineSidePanelNavigator,
  type InlineSidePanelNavigation,
} from "./InlineSidePanelNavigator";
import { useOpenHome } from "../home/open-home";

type ThreadSheet = "details" | "surfaces" | "surface-list" | "predecessors";

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  readonly title: string;
  readonly subtitle: string;
  readonly environmentLabel?: string | null;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly activityMenu?: AppBarMenu | null;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly onOpenGitInspector: () => void;
  readonly contextUsage?: { readonly usedTokens: number; readonly maxTokens: number | null } | null;
  readonly contextPercentage?: number | null;
  readonly previousAgentCount?: number;
  readonly onOpenLineage?: () => void;
  readonly canOpenBrowser?: boolean;
  readonly onOpenBrowserPreview?: () => void;
  readonly onStartNewSideChat?: () => Promise<MobileSidePanelTabId | null>;
  readonly renderSidePanelSurface?: (tab: MobileSidePanelTabId, sideChatId?: string) => ReactNode;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const openHome = useOpenHome();
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === "android";
  const [sheets, setSheets] = useState<ReadonlyArray<ThreadSheet>>([]);
  const sheet = sheets.at(-1) ?? null;
  const setSheet = (next: ThreadSheet | null) => setSheets(next === null ? [] : [next]);
  const pushSheet = (next: ThreadSheet) =>
    setSheets((current) => (current.at(-1) === next ? current : [...current, next]));
  const backInSheet = () => setSheets((current) => current.slice(0, -1));
  const panelNavigation = useRef<InlineSidePanelNavigation>(null);
  useHardwareBack(isAndroid && sheet !== null, () => {
    // The panel's own listener is only the newer one until the thread regains focus.
    if (panelNavigation.current?.canGoBack()) {
      panelNavigation.current.goBack();
      return true;
    }
    backInSheet();
    return true;
  });
  const [skipDismissAnimation, setSkipDismissAnimation] = useState(false);
  const [pendingDismissedAction, setPendingDismissedAction] = useState<(() => void) | null>(null);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const thread = !denied && serverConfig ? props.thread : undefined;
  const triage = useThreadListActions();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const listNow = useThreadListNow(thread ? [thread] : []);
  const gateNow = useNowAfter(threadTitleDeadline(thread ?? null));
  const now = new Date(Math.max(Date.parse(listNow), gateNow)).toISOString();
  const menu = thread && threadTitleActions(thread, now);
  const snoozeKey = thread && menu?.snooze ? `${environmentId}:${thread.id}` : null;
  if (customFor !== null && customFor !== snoozeKey) setCustomFor(null);
  const titleMenu: AppBarMenuItem[] = [];
  if (thread && menu && serverConfig) {
    const pin = menu.pin;
    titleMenu.push({
      id: pin,
      ...(pin === "pinThread"
        ? { title: gt({ context: "verb, thread action" })`Pin`, icon: "pin" }
        : { title: gt({ context: "verb, thread action" })`Unpin`, icon: "pin.slash" }),
      onPress: () => void triage[pin](thread),
    });
    if (snoozeKey) {
      const date = new Date(now);
      const choices = threadTitleSnoozes(
        date,
        serverConfig.settings.snoozePresets,
        resolveMessage,
        serverConfig.environment.capabilities.threadAutoSnooze === true,
      );
      titleMenu.push({
        id: `${snoozeKey}:${date.toDateString()}`,
        title: gt`Snooze until`,
        icon: "clock",
        items: [
          ...choices.map(({ pick, ...item }) => ({
            ...item,
            onPress: () => {
              const until = pick();
              if (until) void triage.snoozeThread(thread, until);
              else
                Dialog.alert(
                  gt`Could not snooze thread`,
                  gt`That snooze time has passed. Choose another time.`,
                );
            },
          })),
          {
            id: "custom",
            title: gt({ context: "custom snooze time" })`Custom…`,
            onPress: () => setCustomFor(snoozeKey),
          },
        ],
      });
    }
    const id = menu.primary;
    const action =
      id === "unsnoozeThread"
        ? { title: gt`Wake thread`, icon: "clock" }
        : id === "unsettleThread"
          ? {
              title: gt({ context: "verb, thread action" })`Un-settle`,
              icon: "arrow.uturn.backward",
            }
          : { title: gt({ context: "verb, thread action" })`Settle`, icon: "checkmark" };
    titleMenu.push({ id, ...action, onPress: () => void triage[id](thread) });
  }
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const threadRef = {
    environmentId: EnvironmentId.make(String(props.gitControls.environmentId)),
    threadId: ThreadId.make(String(props.gitControls.threadId)),
  };
  const sideChats = useSideChats(threadRef);
  const predecessors = useThreadPredecessors(threadRef);
  const surfaceKey = `${String(threadRef.environmentId)}:${String(threadRef.threadId)}`;
  const surfaceTabs = useMobileSidePanelTabs(surfaceKey);
  const openLinkedThread = useOpenLinkedThread();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops side-chat tabs from the external tab store when their parent no longer lists those chats
  useEffect(() => {
    const currentTabs = mobileSidePanelStore.getSnapshot(surfaceKey).tabs;
    const available = new Set(
      currentTabs.filter(
        (tab) =>
          !isMobileSideChatTab(tab) || sideChats.some((chat) => `side-chat:${chat.id}` === tab),
      ),
    );
    mobileSidePanelStore.reconcile(surfaceKey, available);
  }, [sideChats, surfaceKey]);
  // Reuse the git menu so publish/review keep their scope checks and default-branch confirmation.
  const gitItems = useThreadGitMenuDefinition(props.gitControls)?.items ?? [];
  const gitItem = (id: string) =>
    gitItems.find(
      (item): item is Extract<AppBarMenuItem, { onPress: () => void }> =>
        item.id === id && "onPress" in item,
    );
  const quickAction = gitItem("git-quick-action");
  const reviewItem = gitItem("git-review");
  const mergeBackItem = gitItem("git-merge-back");
  const runGitItem = (item: ReturnType<typeof gitItem>) =>
    item && !item.disabled
      ? () => {
          dismiss();
          item.onPress();
        }
      : undefined;
  // Reopen the thread's terminal (the terminal screen can start another one) instead of
  // spawning a new shell on every tap; this also works for read-only terminal access.
  const openTerminal = () =>
    props.gitControls.onOpenTerminal(props.gitControls.terminalSessions[0]?.terminalId ?? null);
  const sideViewAction: AppBarAction = {
    accessibilityLabel: gt`Open side view`,
    icon: "square.split.2x1",
    onPress: () => setSheet("surfaces"),
  };
  // Leads the actions, the nearest the bar has to the left of the project label.
  const homeAction: AppBarAction = {
    accessibilityLabel: "Home",
    icon: "house",
    onPress: openHome,
  };
  const actions: AppBarAction[] = isAndroid
    ? [homeAction, sideViewAction]
    : [
        homeAction,
        {
          accessibilityLabel: gt`Thread details`,
          icon: "list.number",
          onPress: () => setSheet("details"),
        },
        {
          accessibilityLabel: gt`Open terminal`,
          icon: "terminal",
          disabled: !props.gitControls.canOpenTerminal,
          onPress: openTerminal,
        },
        {
          ...sideViewAction,
        },
      ];
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(
            gt`Open in ${{ editor: "Devin" }}`,
            atomCommandFailureMessage(result, resolveMessage),
          );
        }
      },
    });
  }
  const menus: AppBarMenu[] = props.activityMenu ? [props.activityMenu] : [];
  const dismiss = () => setSheet(null);
  const completeDismiss = (action = pendingDismissedAction) => {
    runAfterModalDismiss(action);
    setPendingDismissedAction(null);
    setSkipDismissAnimation(false);
  };
  const openLineageAfterDismiss = () => {
    if (!props.onOpenLineage) return;
    if (isAndroid) {
      activateSurface("lineage");
      return;
    }
    setSkipDismissAnimation(true);
    const action = deferUntilModalDismiss(props.onOpenLineage);
    setPendingDismissedAction(() => action);
    dismiss();
    if (Platform.OS !== "ios") requestAnimationFrame(() => completeDismiss(action));
  };
  const openFiles = () => {
    if (isAndroid) {
      activateSurface("files");
      return;
    }
    dismiss();
    props.onOpenFilesInspector();
  };
  const openGit = () => {
    if (isAndroid) {
      activateSurface("diff");
      return;
    }
    dismiss();
    props.onOpenGitInspector();
  };
  const titleText = (
    <>
      <AppText textRole="title" numberOfLines={1} className="text-header-foreground">
        {props.title}
      </AppText>
      {props.subtitle ? (
        <AppText textRole="label" numberOfLines={1} className="text-foreground-muted">
          {props.subtitle}
        </AppText>
      ) : null}
    </>
  );
  const surfaceRow = (label: string, icon: string, onPress?: () => void, reason?: string) => (
    <Pressable
      key={label}
      disabled={!onPress}
      onPress={onPress}
      className={`flex-row items-center gap-3 rounded-xl px-4 py-3 ${onPress ? "active:bg-card-alt" : "opacity-40"}`}
      accessibilityRole="button"
      accessibilityState={{ disabled: !onPress }}
    >
      <SymbolView name={icon as never} size={19} tintColorClassName="accent-icon-muted" />
      <View className="flex-1">
        <AppText className="text-sm text-foreground">{label}</AppText>
        {reason ? <AppText className="text-xs text-foreground-muted">{reason}</AppText> : null}
      </View>
    </Pressable>
  );
  const surfaceAvailability = mobileThreadSurfaces({
    resolve: resolveMessage,
    canOpenTerminal: props.gitControls.canOpenTerminal,
    canOpenFiles: props.gitControls.canOpenFiles,
    canOpenBrowser: props.canOpenBrowser === true && props.onOpenBrowserPreview !== undefined,
    isGitRepo: props.gitControls.gitStatus?.isRepo ?? false,
    hasPullRequest: Boolean(props.gitControls.gitStatus?.pr),
    hasSideChat: sideChats.length > 0,
    isAndroid: isAndroid,
  });
  const surfaceIcons = {
    browser: "globe",
    terminal: "terminal",
    files: "folder",
    diff: "arrow.left.arrow.right",
    "pull-request": "arrow.up.right",
    "linked-pull-requests": "link",
    device: "iphone",
    "side-chat": "bubble.left.and.bubble.right",
    lineage: "person.2",
  } as const;
  const surfaceHandlers: Partial<Record<MobileSurfaceTabId, () => void>> = {
    browser: () => props.onOpenBrowserPreview?.(),
    terminal: () => {
      dismiss();
      openTerminal();
    },
    files: openFiles,
    diff: runGitItem(reviewItem) ?? openGit,
    "pull-request": openGit,
    "linked-pull-requests": openGit,
  };
  const surfaceLabels: Record<MobileSurfaceTabId, string> = {
    browser: "Browser",
    terminal: "Terminal",
    files: "Files",
    diff: "Diff",
    "pull-request": "Pull request",
    "linked-pull-requests": "Linked pull requests",
    device: "Device",
    lineage: "Previous agents",
  };
  const surfaceLabel = (tab: MobileSidePanelTabId) => {
    if (isMobileSideChatTab(tab))
      return sideChats.find((chat) => `side-chat:${chat.id}` === tab)?.title ?? gt`Side chat`;
    if (isMobileAgentTab(tab))
      return (
        mobileSidePanelThreadLabel(tab, String(props.gitControls.environmentId), resolveMessage) ??
        gt`Agent`
      );
    return surfaceLabels[tab];
  };
  const activateSurface = (id: MobileSidePanelTabId) => {
    mobileSidePanelStore.open(surfaceKey, id);
    if (isAndroid) {
      setSheet("surfaces");
      return;
    }
    dismiss();
    if (isMobileSideChatTab(id)) {
      const sideChat = sideChats.find((chat) => `side-chat:${chat.id}` === id);
      if (sideChat)
        openLinkedThread({
          environmentId: String(props.gitControls.environmentId),
          threadId: String(sideChat.id),
        });
    } else if (isMobileAgentTab(id)) {
      const target = mobileAgentTabTarget(id)!;
      openLinkedThread({ environmentId: target.environmentId, threadId: target.threadId });
      return;
    }
    if (isMobileSurfaceTab(id)) surfaceHandlers[id]?.();
  };

  const panelContent = (
    <View
      className="flex-1 bg-screen"
      style={isAndroid ? undefined : { paddingTop: insets.top + 20 }}
    >
      {sheet === "surfaces" || (isAndroid && sheet === "surface-list") ? (
        <View className="flex-row items-center gap-2 border-b border-border pb-3 pl-4 pr-3">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="flex-1"
            contentContainerClassName="items-center gap-2"
          >
            {surfaceTabs.tabs.map((tab) => (
              <View key={tab} className="flex-row items-center rounded-full bg-subtle">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open ${{ surfaceLabel: surfaceLabel(tab) }}`}
                  accessibilityState={{ selected: surfaceTabs.activeTab === tab }}
                  onPress={() => {
                    mobileSidePanelStore.select(surfaceKey, tab);
                    if (isAndroid) {
                      setSheet("surfaces");
                      return;
                    }
                    dismiss();
                    if (isMobileSideChatTab(tab)) {
                      const sideChat = sideChats.find((chat) => `side-chat:${chat.id}` === tab);
                      if (sideChat)
                        openLinkedThread({
                          environmentId: String(props.gitControls.environmentId),
                          threadId: String(sideChat.id),
                        });
                    } else if (isMobileAgentTab(tab)) {
                      const target = mobileAgentTabTarget(tab)!;
                      openLinkedThread({
                        environmentId: target.environmentId,
                        threadId: target.threadId,
                      });
                    } else if (isMobileSurfaceTab(tab)) {
                      surfaceHandlers[tab]?.();
                    }
                  }}
                  className="py-2 pl-3 pr-1.5 active:opacity-70"
                >
                  <AppText className="text-xs font-t3-medium text-foreground">
                    {surfaceLabel(tab)}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Close ${{ surfaceLabel: surfaceLabel(tab) }} tab`}
                  onPress={() => mobileSidePanelStore.close(surfaceKey, tab)}
                  className="px-2 py-2 active:opacity-70"
                  hitSlop={8}
                >
                  <SymbolView name="xmark" size={11} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Add a surface`}
            onPress={() => pushSheet("surface-list")}
            className="h-9 w-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
          >
            <SymbolView name="plus" size={17} tintColorClassName="accent-icon-muted" />
          </Pressable>
          {isAndroid ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Return to chat`}
              onPress={dismiss}
              className="h-9 w-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <View className="flex-row items-center justify-between border-b border-border px-5 pb-4">
          <AppText className="text-lg font-semibold text-foreground">
            {sheet === "details"
              ? gt`Thread details`
              : sheet === "predecessors"
                ? gt`Earlier threads`
                : sheet === "surface-list"
                  ? gt`Open a surface`
                  : gt`Surfaces`}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Close`}
            onPress={dismiss}
            className="p-2"
          >
            <SymbolView name="xmark" size={18} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </View>
      )}
      {sheet === "surfaces" && isAndroid && surfaceTabs.activeTab ? (
        <View className="flex-1">
          <InlineSidePanelNavigator
            navigationRef={panelNavigation}
            identity={`${surfaceKey}:${surfaceTabs.activeTab}`}
            environmentId={String(props.gitControls.environmentId)}
            threadId={String(props.gitControls.threadId)}
          >
            {props.renderSidePanelSurface?.(
              surfaceTabs.activeTab,
              sideChats[0] ? String(sideChats[0].id) : undefined,
            ) ?? (
              <View className="flex-1 items-center justify-center px-6">
                <AppText className="text-center text-sm text-foreground-muted">
                  <T>
                    <Var>{surfaceLabel(surfaceTabs.activeTab)}</Var> is unavailable in this view.
                  </T>
                </AppText>
              </View>
            )}
          </InlineSidePanelNavigator>
        </View>
      ) : (
        <ScrollView contentContainerClassName="gap-1 p-3">
          {sheet === "details" ? (
            <>
              {surfaceRow(
                props.environmentLabel ?? "Environment",
                "desktopcomputer",
                props.gitControls.canOpenFiles ? openFiles : undefined,
                "Open folder and files",
              )}
              {props.gitControls.projectScripts.map((script) =>
                surfaceRow(
                  script.name,
                  "play",
                  () => {
                    dismiss();
                    void props.gitControls.onRunProjectScript(script);
                  },
                  script.command,
                ),
              )}
              {surfaceRow(
                "Add project script",
                "plus",
                undefined,
                "Script editing is not available on mobile yet",
              )}
              {surfaceRow(
                `Branch · ${props.gitControls.gitStatus?.refName ?? props.gitControls.currentBranch ?? "Detached HEAD"}`,
                "arrow.triangle.branch",
                openGit,
              )}
              {surfaceRow(
                quickAction?.title ?? "Publish repository",
                "arrow.up",
                runGitItem(quickAction),
                quickAction?.subtitle ?? "Commit, push or open a pull request",
              )}
              {surfaceRow(
                `Changes · +${props.gitControls.gitStatus?.workingTree?.insertions ?? 0} / −${props.gitControls.gitStatus?.workingTree?.deletions ?? 0}`,
                "arrow.left.arrow.right",
                runGitItem(reviewItem),
                reviewItem?.subtitle,
              )}
              {mergeBackItem
                ? surfaceRow(
                    mergeBackItem.title,
                    PullRequestGlyph.merged,
                    runGitItem(mergeBackItem),
                    mergeBackItem.subtitle,
                  )
                : null}
              {predecessors.length > 0
                ? surfaceRow(
                    `Show predecessors · ${predecessors.length}`,
                    "bubble.left",
                    () => pushSheet("predecessors"),
                    "Earlier threads this one continues",
                  )
                : null}
              {surfaceRow(
                `Previous agents · ${props.previousAgentCount ?? 0}`,
                "person.2",
                props.onOpenLineage ? openLineageAfterDismiss : undefined,
                "Lineage",
              )}
              <View className="flex-row items-center gap-3 rounded-xl px-4 py-3">
                <SymbolView
                  name="chart.bar.xaxis"
                  size={19}
                  tintColorClassName="accent-icon-muted"
                />
                <View className="flex-1 gap-2">
                  <View className="flex-row justify-between">
                    <AppText className="text-sm text-foreground">
                      <T>Context</T>
                    </AppText>
                    <AppText className="text-xs text-foreground-muted">
                      {props.contextUsage
                        ? formatContextUsage(
                            props.contextUsage.usedTokens,
                            props.contextUsage.maxTokens,
                          )
                        : gt`No context usage reported`}
                    </AppText>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
                    <View
                      className="h-full rounded-full bg-accent"
                      style={{
                        width: `${Math.max(0, Math.min(100, props.contextPercentage ?? 0))}%`,
                      }}
                    />
                  </View>
                </View>
              </View>
            </>
          ) : sheet === "predecessors" ? (
            <ThreadPredecessorSheetList
              predecessors={predecessors}
              renderRow={(label, detail, onPress) =>
                surfaceRow(label, "bubble.left", onPress, detail)
              }
              onPick={(entry) => {
                dismiss();
                openLinkedThread({
                  environmentId: String(entry.environmentId),
                  threadId: String(entry.threadId),
                });
              }}
            />
          ) : sheet === "surface-list" ? (
            <>
              {surfaceRow("Thread details", "list.number", () => pushSheet("details"))}
              {surfaceAvailability.map((item) =>
                surfaceRow(
                  item.label,
                  surfaceIcons[item.id],
                  item.available &&
                    (isAndroid || (item.id !== "linked-pull-requests" && item.id !== "device"))
                    ? () => {
                        if (item.id === "side-chat") {
                          const sideChat = sideChats[0];
                          if (sideChat) activateSurface(`side-chat:${sideChat.id}`);
                        } else {
                          activateSurface(item.id);
                        }
                      }
                    : undefined,
                  item.available ? undefined : item.reason,
                ),
              )}
              {sideChats.map((sideChat) =>
                surfaceRow(sideChat.title, surfaceIcons["side-chat"], () =>
                  activateSurface(`side-chat:${sideChat.id}`),
                ),
              )}
              {isAndroid
                ? surfaceRow("Previous agents", surfaceIcons.lineage, () =>
                    activateSurface("lineage"),
                  )
                : null}
              {props.onStartNewSideChat
                ? surfaceRow("New side chat", "plus", async () => {
                    const tab = await props.onStartNewSideChat?.();
                    if (tab) activateSurface(tab);
                  })
                : null}
            </>
          ) : surfaceTabs.tabs.length === 0 ? (
            <AppText className="px-4 py-6 text-center text-sm text-foreground-muted">
              <T>No surfaces open. Add one to get started.</T>
            </AppText>
          ) : (
            <AppText className="px-4 py-6 text-center text-sm text-foreground-muted">
              <T>Choose an open surface above or add another.</T>
            </AppText>
          )}
        </ScrollView>
      )}
    </View>
  );

  // The header's way to the thread's options: Android's title opens them, iOS has a native title
  // and gets a header menu instead.
  const renderHeader = (options: ThreadHeaderOptionsMenu | null) => {
    const optionActions = options
      ? [
          ...(isAndroid
            ? [{ id: "thread-details", title: gt`Thread details`, image: "list.number" }]
            : []),
          ...(predecessors.length > 0
            ? [{ id: "show-predecessors", title: gt`Show predecessors`, image: "bubble.left" }]
            : []),
          ...options.menuActions,
        ]
      : [];
    const onOption = (id: string) => {
      if (id === "thread-details") setSheet("details");
      else if (id === "show-predecessors") setSheet("predecessors");
      else options?.handleMenuAction({ nativeEvent: { event: id } });
    };
    const titleContent = !isAndroid ? undefined : options ? (
      <Menu
        accessibilityLabel={`${props.title}. ${gt`Thread options`}`}
        actions={optionActions}
        onPressAction={({ nativeEvent }) => onOption(nativeEvent.event)}
        className="active:opacity-70"
      >
        <View>{titleText}</View>
      </Menu>
    ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.title}. ${gt`Thread details`}`}
        onPress={() => setSheet("details")}
        className="active:opacity-70"
      >
        {titleText}
      </Pressable>
    );
    return (
      <AppBar
        title={props.title}
        titleContent={titleContent}
        subtitle={props.subtitle}
        subtitleAccent={props.subtitleAccent}
        onBackToList={isAndroid && sheet !== null ? backInSheet : goBack}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: gt`Return to chat`,
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        actions={actions}
        menus={
          options && !isAndroid
            ? [
                ...menus,
                {
                  title: gt`Thread options`,
                  icon: "ellipsis",
                  items: appBarMenuItemsFromActions(optionActions, onOption),
                },
              ]
            : menus
        }
        hideBottomBorder
      />
    );
  };

  const bar = (
    <>
      {thread && !props.draft ? (
        <ThreadHeaderOptions thread={thread}>{renderHeader}</ThreadHeaderOptions>
      ) : (
        renderHeader(null)
      )}
      {isAndroid ? (
        <ThreadScreenOverlay>{sheet === null ? null : panelContent}</ThreadScreenOverlay>
      ) : (
        <Modal
          visible={sheet !== null}
          animationType={skipDismissAnimation ? "none" : "slide"}
          presentationStyle="pageSheet"
          onRequestClose={dismiss}
          onDismiss={() => completeDismiss()}
        >
          {panelContent}
        </Modal>
      )}
    </>
  );
  if (!thread || !customFor || customFor !== snoozeKey) return bar;
  return (
    <>
      {bar}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 1 }}>
        <CustomSnoozeSheet
          onClose={() => setCustomFor(null)}
          onSnooze={(until) => void triage.snoozeThread(thread, until)}
        />
      </View>
    </>
  );
}
