import * as Dialog from "../../components/ui/Dialog";
import * as Option from "effect/Option";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAppForeground } from "../../lib/appState";
import {
  previewEnvironment,
  refreshThreadServerBrowserTabs,
  useThreadServerBrowserTabs,
} from "../../state/preview";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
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
import { FILL_PREVIEW_VIEWPORT, type PreviewSessionSnapshot } from "@t3tools/contracts/preview";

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
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader
        title={gt({ context: "screen title" })`Browser`}
        onClose={onClose}
        accessibilityLabel={gt`Close browser`}
      />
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
  const gt = useGT();
  const resolveMessage = useMessages();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const [selectedTabId, setSelectedTabId] = useState(initialTabId);
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [streaming, setStreaming] = useState(false);
  // Hides the browser bar so the page fills the screen.
  const [fullScreen, setFullScreen] = useState(false);
  const [controlledTabId, setControlledTabId] = useState<string | null>(null);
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
  const canControl = tabId !== null && controlledTabId === tabId;
  // A closed tab ends full screen, so the next tab does not open in it.
  if (fullScreen && (tabId === null || tabId !== selectedTabId)) setFullScreen(false);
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
      Dialog.alert(
        resolveMessage(msg("Could not open this address")),
        resolveMessage(msg("Enter a web address or a search.")),
      );
      return false;
    }
    streamRef.current?.command({ type: "navigate", url });
    return true;
  };
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert(resolveMessage(msg("Picture in picture is unavailable")), detail);
  };
  const selectTab = (next: string) => {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(next);
  };
  const live = (focused && foreground) || pictureInPicture.active;

  // The address stays typed until the server accepts it.
  const [typedAddress, setTypedAddress] = useState("");
  const ready = streaming && canControl;
  const command: PreviewStreamRef["command"] = (input) => streamRef.current?.command(input);
  const showPictureInPicture =
    // Android WebView cannot play video in picture in picture.
    Platform.OS === "ios" &&
    pictureInPicture.supported &&
    (pictureInPicture.active || pdfUri === null);

  const streamView = (onScrollDirection?: (direction: "up" | "down") => void) =>
    tab ? (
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
        onScrollDirection={onScrollDirection}
        onControl={(control) =>
          setControlledTabId(control?.controller === "you" ? tab.tabId : null)
        }
      />
    ) : null;

  return (
    // The route spans the Duo's rail, so the screen insets its own sides.
    <SafeAreaView
      edges={["left", "right"]}
      style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        key={tab ? `address:${tab.tabId}` : "address"}
        scrollsUnderBar={false}
        embedded={embedded}
        bar={{
          url: tab ? browserTabUrl(tab) : typedAddress,
          // Without a tab the bar opens one; with a tab it navigates once the stream accepts input.
          editable: tab ? ready : !openingTab,
          search: true,
          canGoBack: ready && (tab?.canGoBack ?? false),
          onClose: embedded ? undefined : onClose,
          onBack: () => command({ type: "history", delta: -1 }),
          onReload: () => command({ type: "reload" }),
          onSubmit: (value) => {
            if (tab === null) setTypedAddress(value);
            void submitAddress(value).then((accepted) => {
              if (accepted) setTypedAddress("");
            });
          },
          trailing: (
            <>
              {showPictureInPicture ? (
                <ControlPill
                  icon={{
                    ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
                    android: "visibility",
                  }}
                  accessibilityLabel={
                    pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`
                  }
                  onPress={() => streamRef.current?.togglePictureInPicture()}
                />
              ) : null}
              {tabs.length > 1 ? (
                <Menu
                  accessible
                  accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  accessibilityRole="button"
                  actions={tabs.map((entry) => ({
                    id: entry.tabId,
                    title: browserTabTitle(entry, resolveMessage),
                    subtitle: browserTabUrl(entry),
                    state: entry.tabId === tabId ? "on" : "off",
                  }))}
                  onPressAction={({ nativeEvent }) => selectTab(nativeEvent.event)}
                >
                  <ControlPill
                    icon="square.on.square"
                    accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  />
                </Menu>
              ) : null}
              {tab ? (
                <BrowserTabMenu
                  environmentId={environmentId}
                  tab={tab}
                  streaming={streaming}
                  onPaste={ready ? () => streamRef.current?.paste() : undefined}
                  onReleaseControl={ready ? () => command({ type: "releaseControl" }) : undefined}
                  onFullScreen={() => setFullScreen(true)}
                />
              ) : null}
            </>
          ),
        }}
      >
        {({ onScrollDirection }) =>
          tab ? (
            // The stream mounts once: in the full-screen modal while it is open, otherwise here.
            live && !fullScreen ? (
              streamView(onScrollDirection)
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
                  ? gt`Opening page…`
                  : loaded
                    ? gt`Enter a web address or a search to open a browser tab. Tabs stay in sync with the desktop browser.`
                    : listError !== null || connectTimedOut
                      ? gt`Could not reach the browser.`
                      : gt`Connecting to the browser…`}
              </AppText>
              {!loaded && listError !== null ? (
                <AppText selectable className="text-center text-xs text-foreground-muted">
                  {listError}
                </AppText>
              ) : null}
              {!loaded && (listError !== null || connectTimedOut) ? (
                <ControlPill
                  icon="arrow.clockwise"
                  accessibilityLabel={gt`Retry connecting to the browser`}
                  label={gt`Retry`}
                  variant="pill"
                  onPress={retryConnect}
                />
              ) : null}
              {!loaded && listError === null && !connectTimedOut && focused && foreground ? (
                <AppActivityIndicator color={themeVariables["--color-icon"]} />
              ) : null}
            </View>
          )
        }
      </BrowserChrome>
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
            {live ? streamView() : <View className="flex-1" />}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Exit full screen`}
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
    </SafeAreaView>
  );
}
