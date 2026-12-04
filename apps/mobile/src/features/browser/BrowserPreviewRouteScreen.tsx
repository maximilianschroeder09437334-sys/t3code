import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  FILL_PREVIEW_VIEWPORT,
  ThreadId,
  type PreviewSessionSnapshot,
} from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { AppText } from "../../components/ui/AppText";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAppForeground } from "../../lib/appState";

import {
  previewEnvironment,
  refreshThreadServerBrowserTabs,
  useThreadServerBrowserTabs,
} from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserTabMenu } from "./BrowserTabMenu";
import {
  browserTabTitle,
  browserTabUrl,
  latestBrowserTab,
  resolveBrowserAddressDraft,
  shouldFitTabViewportToScreen,
} from "./browserTabs";
import { openBrowserAddress } from "./openBrowserAddress";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "./PreviewStreamWebView";

const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

/** After this long without a tab list the panel offers a retry instead of spinning on. */
const BROWSER_CONNECT_TIMEOUT_MS = 12_000;

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
}>;

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  return (
    <BrowserPreviewScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialTabId={route.params.tabId ?? null}
      onClose={onClose}
      embedded={false}
    />
  );
}

export function BrowserPreviewInline(props: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  return (
    <BrowserPreviewScreen
      environmentId={EnvironmentId.make(props.environmentId)}
      threadId={ThreadId.make(props.threadId)}
      initialTabId={null}
      onClose={() => {}}
      embedded
    />
  );
}

function BrowserUnavailableScreen({ onClose }: { readonly onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader title="Browser" onClose={onClose} accessibilityLabel="Close browser" />
    </View>
  );
}

function BrowserPreviewScreen({
  environmentId,
  threadId,
  initialTabId,
  onClose,
  embedded,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTabId: string | null;
  readonly onClose: () => void;
  readonly embedded: boolean;
}) {
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const { themeVariables } = useAppearancePreferences();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const [selectedTabId, setSelectedTabId] = useState(initialTabId);
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [streaming, setStreaming] = useState(false);
  // Hides the headers, tab strip and address row so the page fills the screen.
  const [fullScreen, setFullScreen] = useState(false);
  const [canControl, setCanControl] = useState(false);
  const streamRef = useRef<PreviewStreamRef>(null);
  const openPreview = useAtomCommand(previewEnvironment.open, "open browser tab");
  const [openingTab, setOpeningTab] = useState(false);
  // State lags a render behind; the ref stops Go plus press-in from opening two tabs.
  const openingRef = useRef(false);
  const resizePreview = useAtomCommand(previewEnvironment.resize, "browser viewport change");
  // Tabs already fitted to this screen, so a Viewport the user picks afterwards stays.
  // Tabs this phone switched to "Fit to screen", with the viewport each had before. The
  // viewport is shared with the PC panel, so it goes back once the phone lets go.
  const fittedTabsRef = useRef(new Map<string, PreviewSessionSnapshot["viewport"]>());
  const [openError, setOpenError] = useState<string | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [timedOutAttempt, setTimedOutAttempt] = useState<number | null>(null);
  const connectTimedOut = timedOutAttempt === connectAttempt;
  const { tabs, loaded, listError } = useThreadServerBrowserTabs({
    environmentId,
    threadId,
    enabled: true,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a wall-clock timer in step with the tab list's first answer while mounted
  useEffect(() => {
    if (loaded) return;
    const timer = setTimeout(() => setTimedOutAttempt(connectAttempt), BROWSER_CONNECT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [loaded, connectAttempt]);
  const retryConnect = () => {
    setConnectAttempt((attempt) => attempt + 1);
    refreshThreadServerBrowserTabs({ environmentId, threadId });
  };
  const tab = tabs.find((entry) => entry.tabId === selectedTabId) ?? latestBrowserTab(tabs);
  const pdfUri =
    tab?.navStatus._tag === "Success" ? previewPdfAssetUrl(tab.navStatus.url, httpBaseUrl) : null;
  const tabId = tab?.tabId ?? null;
  // A closed tab ends full screen, so the next tab does not open in it.
  if (tab === null && fullScreen) setFullScreen(false);
  if (tabId !== null && tabId !== selectedTabId) {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(tabId);
  }
  const fitViewport = useEffectEvent(
    (fitTabId: string, previous: PreviewSessionSnapshot["viewport"]) => {
      fittedTabsRef.current.set(fitTabId, previous);
      void resizePreview({
        environmentId,
        input: { threadId, tabId: fitTabId, viewport: FILL_PREVIEW_VIEWPORT },
      });
    },
  );
  const restoreFittedViewports = useEffectEvent(() => {
    for (const [fittedTabId, previous] of fittedTabsRef.current) {
      if (previous === undefined) continue;
      void resizePreview({
        environmentId,
        input: { threadId, tabId: fittedTabId, viewport: previous },
      });
    }
    fittedTabsRef.current.clear();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the shared viewport back to the PC when the phone releases control or leaves the screen
  useEffect(() => {
    if (!canControl) restoreFittedViewports();
    return () => restoreFittedViewports();
  }, [canControl]);
  const tabViewport = tab?.viewport;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once per tab to follow this phone's size when the stream first accepts input
  useEffect(() => {
    if (
      tabId !== null &&
      shouldFitTabViewportToScreen({
        viewport: tabViewport,
        streaming,
        canControl,
        alreadyFitted: fittedTabsRef.current.has(tabId),
      })
    ) {
      fitViewport(tabId, tabViewport);
    }
  }, [tabId, tabViewport, streaming, canControl]);
  const openAddress = async (address: string): Promise<boolean> => {
    if (openingRef.current) return false;
    openingRef.current = true;
    setOpenError(null);
    setOpeningTab(true);
    const outcome = await openBrowserAddress({
      open: openPreview,
      environmentId,
      threadId,
      address,
    });
    openingRef.current = false;
    setOpeningTab(false);
    if (outcome.ok) {
      // The opened event normally lands first; this makes the tab appear even if it was missed.
      refreshThreadServerBrowserTabs({ environmentId, threadId });
      return true;
    }
    setOpenError(outcome.message);
    Dialog.alert(outcome.title, outcome.message);
    return false;
  };
  const submitAddress = async (address: string): Promise<boolean> => {
    if (tab === null) return openAddress(address);
    const url = resolveBrowserAddressDraft(address);
    if (url === null) {
      Dialog.alert("Could not open this address", "Enter a web address or a search.");
      return false;
    }
    streamRef.current?.command({ type: "navigate", url });
    return true;
  };
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert("Picture in picture is unavailable", detail);
  };
  const selectTab = (next: string) => {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(next);
  };
  const live = (focused && foreground) || pictureInPicture.active;
  const streamView = tab ? (
    <PreviewStreamWebView
      key={`stream:${tab.tabId}`}
      environmentId={environmentId}
      threadId={threadId}
      tabId={tab.tabId}
      pdfUri={pdfUri}
      ref={streamRef}
      interactive
      background={themeVariables["--color-sheet-solid"]}
      onPictureInPicture={onPictureInPicture}
      onStreamingChange={setStreaming}
      onControl={(control) => setCanControl(control?.controller === "you")}
    />
  ) : null;

  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: embedded ? 0 : contentTopInset, paddingBottom: insets.bottom }}
    >
      {embedded ? null : (
        <SheetHeader
          title={tab ? browserTabTitle(tab) : "Browser"}
          onClose={onClose}
          accessibilityLabel="Close browser"
          actions={
            // Android WebView cannot play video in picture in picture.
            Platform.OS === "ios" &&
            pictureInPicture.supported &&
            (pictureInPicture.active || pdfUri === null)
              ? [
                  {
                    accessibilityLabel: pictureInPicture.active
                      ? "Exit picture in picture"
                      : "Picture in picture",
                    icon: {
                      ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
                      android: "visibility",
                    },
                    selected: pictureInPicture.active,
                    onPress: () => streamRef.current?.togglePictureInPicture(),
                  },
                ]
              : []
          }
          menus={
            tabs.length > 1
              ? [
                  {
                    title: "Tabs",
                    icon: "square.on.square",
                    items: tabs.map((entry) => ({
                      id: entry.tabId,
                      title: browserTabTitle(entry),
                      subtitle: browserTabUrl(entry),
                      selected: entry.tabId === tabId,
                      onPress: () => selectTab(entry.tabId),
                    })),
                  },
                ]
              : []
          }
        />
      )}
      {embedded && tabs.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="max-h-12 border-b border-border"
          contentContainerClassName="items-center gap-2 px-3 py-2"
        >
          {tabs.map((entry) => (
            <Pressable
              key={entry.tabId}
              accessibilityRole="button"
              accessibilityLabel={`Show ${browserTabTitle(entry)}`}
              accessibilityState={{ selected: entry.tabId === tabId }}
              onPress={() => selectTab(entry.tabId)}
              className={`rounded-full px-3 py-1.5 ${entry.tabId === tabId ? "bg-accent" : "bg-subtle"}`}
            >
              <AppText className="max-w-48 text-xs text-foreground">
                {browserTabTitle(entry)}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <BrowserAddressBar
        key={`address:${tab?.tabId ?? "none"}`}
        environmentId={environmentId}
        tab={tab}
        streaming={streaming}
        ready={tab !== null && streaming && canControl}
        busy={openingTab}
        onSubmitAddress={submitAddress}
        onCommand={(input) => streamRef.current?.command(input)}
        onPaste={() => streamRef.current?.paste()}
        onFullScreen={() => setFullScreen(true)}
      />
      {tab ? (
        // The stream mounts once: in the full-screen modal while it is open, otherwise here.
        live && !fullScreen ? (
          streamView
        ) : (
          <View className="flex-1" />
        )
      ) : (
        <View className="flex-1 items-center gap-3 px-5 pt-6">
          {openError !== null ? (
            <AppText selectable className="text-center text-sm text-danger-foreground">
              {openError}
            </AppText>
          ) : null}
          <AppText className="text-center text-sm text-foreground-muted">
            {openingTab
              ? "Opening page…"
              : loaded
                ? "Enter a web address or a search to open a browser tab. Tabs stay in sync with the desktop browser."
                : listError !== null || connectTimedOut
                  ? "Could not reach the browser."
                  : "Connecting to the browser…"}
          </AppText>
          {!loaded && listError !== null ? (
            <AppText selectable className="text-center text-xs text-foreground-muted">
              {listError}
            </AppText>
          ) : null}
          {!loaded && (listError !== null || connectTimedOut) ? (
            <ControlPill
              icon="arrow.clockwise"
              accessibilityLabel="Retry connecting to the browser"
              label="Retry"
              variant="pill"
              onPress={retryConnect}
            />
          ) : null}
          {!loaded && listError === null && !connectTimedOut && focused && foreground ? (
            <AppActivityIndicator color={themeVariables["--color-icon"]} />
          ) : null}
        </View>
      )}
      {fullScreen && tab ? (
        <Modal
          visible
          presentationStyle="fullScreen"
          animationType="fade"
          statusBarTranslucent
          navigationBarTranslucent
          // Android Back leaves full screen before it leaves the browser.
          onRequestClose={() => setFullScreen(false)}
        >
          <View
            className="flex-1 bg-sheet"
            style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
          >
            {live ? streamView : <View className="flex-1" />}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Exit full screen"
              hitSlop={8}
              onPress={() => setFullScreen(false)}
              className="absolute right-3 size-9 items-center justify-center rounded-full bg-black/55"
              style={{ top: insets.top + 8 }}
            >
              <SymbolView
                name="arrow.down.right.and.arrow.up.left"
                size={15}
                tintColor="#ffffff"
                type="monochrome"
              />
            </Pressable>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

function BrowserAddressBar({
  environmentId,
  tab,
  ready,
  streaming,
  busy,
  onSubmitAddress,
  onCommand,
  onPaste,
  onFullScreen,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot | null;
  readonly ready: boolean;
  readonly streaming: boolean;
  readonly busy: boolean;
  /** Resolves true once the address was accepted; the typed text stays until then. */
  readonly onSubmitAddress: (address: string) => Promise<boolean>;
  readonly onCommand: PreviewStreamRef["command"];
  readonly onPaste: () => void;
  readonly onFullScreen: () => void;
}) {
  const url = tab ? browserTabUrl(tab) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const value = draft ?? url;
  // Without a tab the bar opens one; with a tab it navigates once the stream accepts input.
  const editable = tab ? ready : !busy;
  const canSubmit = editable && value.trim().length > 0;
  const submit = () => {
    if (!canSubmit) return;
    void onSubmitAddress(value).then((accepted) => {
      if (accepted) setDraft(null);
    });
  };
  // At 360dp a tab's bar is crowded; Open only shows while editing (Go on the keyboard also submits).
  const showOpen = tab === null || focused;
  return (
    <View className="flex-row items-center gap-1 px-2 pb-2">
      {tab ? (
        <>
          <ControlPill
            icon="chevron.left"
            accessibilityLabel="Back"
            disabled={!ready || !tab.canGoBack}
            onPress={() => onCommand({ type: "history", delta: -1 })}
          />
          <ControlPill
            icon="chevron.right"
            accessibilityLabel="Forward"
            disabled={!ready || !tab.canGoForward}
            onPress={() => onCommand({ type: "history", delta: 1 })}
          />
        </>
      ) : null}
      <TextInput
        accessibilityLabel="Address"
        editable={editable}
        value={value}
        onChangeText={setDraft}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          // With a tab, leaving the field shows the page's address again; without one the typed text stays.
          if (tab) setDraft(null);
        }}
        onSubmitEditing={submit}
        placeholder="Search or enter a web address"
        placeholderTextColorClassName="accent-placeholder"
        autoCapitalize="none"
        autoCorrect={false}
        // "url" keyboards can lack a space key, which a web search needs.
        keyboardType="web-search"
        returnKeyType="go"
        selectTextOnFocus
        lineBreakModeIOS="tail"
        className="h-10 min-w-0 flex-1 rounded-full border border-input-border bg-input px-4 font-sans text-sm text-foreground"
      />
      {/* Activates on press-in so the field's blur cannot discard the typed address first. */}
      {showOpen ? (
        <ControlPill
          icon="arrow.up.right"
          accessibilityLabel="Open address"
          variant="primary"
          activateOnPressIn
          disabled={!canSubmit}
          onPress={submit}
        />
      ) : null}
      {tab ? (
        <>
          <ControlPill
            icon="arrow.clockwise"
            accessibilityLabel="Reload page"
            disabled={!ready}
            onPress={() => onCommand({ type: "reload" })}
          />
          <BrowserTabMenu
            environmentId={environmentId}
            tab={tab}
            streaming={streaming}
            onPaste={ready ? onPaste : undefined}
            onFullScreen={onFullScreen}
          />
        </>
      ) : null}
    </View>
  );
}
