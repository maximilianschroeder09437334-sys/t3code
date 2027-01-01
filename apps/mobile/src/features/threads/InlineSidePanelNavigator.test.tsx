import { act, createContext, use, useState, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  createNavigationContainerRef,
  NavigationContainer,
  StackActions,
  useNavigation,
  useRoute,
  type ParamListBase,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";

interface PanelNavigation {
  canGoBack(): boolean;
  goBack(): void;
}
const backHandlers = vi.hoisted(() => new Set<() => boolean>());
const threadFocus = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    value: true,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(value: boolean) {
      this.value = value;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("@react-navigation/native", async () => {
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const localRequire = createRequire(import.meta.url);
  const navigationRequire = createRequire(localRequire.resolve("@react-navigation/native"));
  const core = await import(
    /* @vite-ignore */ pathToFileURL(navigationRequire.resolve("@react-navigation/core")).href
  );
  const routers = await import(
    /* @vite-ignore */ pathToFileURL(navigationRequire.resolve("@react-navigation/routers")).href
  );
  const { createElement, use, useEffect, useImperativeHandle, useRef, useSyncExternalStore } =
    await import("react");
  // The native container's own Android Back listener, registered once when it mounts.
  function NavigationContainer({ ref, ...props }: { ref?: Ref<PanelNavigation | null> }) {
    const own = useRef<PanelNavigation>(null);
    useImperativeHandle<PanelNavigation | null, PanelNavigation | null>(ref, () => own.current);
    useEffect(() => {
      const onBack = () => {
        if (!own.current?.canGoBack()) return false;
        own.current.goBack();
        return true;
      };
      backHandlers.add(onBack);
      return () => void backHandlers.delete(onBack);
    }, []);
    return createElement(core.BaseNavigationContainer, { ...props, ref: own });
  }
  return {
    ...core,
    ...routers,
    NavigationContainer,
    // Tests that mount the header without a navigator set its focus themselves.
    useIsFocused: () => {
      const standalone = useSyncExternalStore(threadFocus.subscribe, () => threadFocus.value);
      return use(core.NavigationContext) ? core.useIsFocused() : standalone;
    },
  };
});
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Keyboard: { isVisible: () => false, dismiss: () => {} },
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      backHandlers.add(handler);
      return { remove: () => backHandlers.delete(handler) };
    },
  },
  Pressable: (props: {
    children: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <button aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  View: ({ children, testID }: { children: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));
vi.mock("../../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => undefined,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("./ThreadDetailScreen", () => ({ ThreadDetailScreen: () => <div>parent body</div> }));
vi.mock("../files/thread-file-navigator-pane", () => ({ ThreadFileNavigatorPane: () => null }));
// Only the native presentation is replaced. Real navigation builder, router,
// route contexts and independent-tree forwarding run below.
vi.mock("@react-navigation/native-stack", async () => {
  const { createNavigatorFactory, useNavigationBuilder, StackRouter } =
    await import("@react-navigation/native");
  function Navigator(props: Parameters<typeof useNavigationBuilder>[1]) {
    const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
    return (
      <NavigationContent>
        {state.routes.map((route, index) => (
          <div key={route.key} hidden={index !== state.index}>
            {descriptors[route.key]!.render()}
          </div>
        ))}
      </NavigationContent>
    );
  }
  return { createNativeStackNavigator: createNavigatorFactory(Navigator) };
});
const screens = Object.fromEntries(
  [
    "ThreadQueue",
    "ThreadAgents",
    "ThreadBackgroundWork",
    "ThreadBrowserPreview",
    "ThreadDevicePreview",
    "Connections",
    "GitCommit",
    "GitBranches",
    "GitConfirm",
    "PullRequest",
  ].map((name) => [name, { screen: Destination }]),
);
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({}) }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: (ref: { environmentId: string; threadId: string } | null) =>
    ref ? { ...ref, id: ref.threadId, projectId: "repo" } : null,
  useProject: (ref: object) => ref,
  useSideChats: () => [],
  useThreadPredecessors: () => [],
}));
vi.mock("../../state/threads", () => ({
  useEnvironmentThread: () => ({ data: { _tag: "None" } }),
}));
vi.mock("../../state/pending-thread-creation", () => ({
  pendingThreadCreationOutcomesAtom: {},
  selectThreadCreationDetail: ({ threadRef }: { threadRef: object }) => ({
    pendingCreation: null,
    detailRef: threadRef,
  }),
  resolvePendingThreadCreation: () => null,
}));
vi.mock("../../state/use-thread-outbox", () => ({ useThreadOutboxMessages: () => ({}) }));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnection: (id: string) => ({ environmentId: id }),
  useRemoteEnvironmentRuntime: (id: string) => ({ environmentId: id, readOnly: true }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: object[];
    renderItem: (input: { item: object; index: number }) => ReactNode;
  }) =>
    props.data.map((item, index) => (
      <div key={JSON.stringify(item)}>{props.renderItem({ item, index })}</div>
    )),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("./LinkedPullRequestList", () => ({
  useLinkedPullRequestLines: () => [{ link: { snapshot: { state: "open" } } }],
  linkedPullRequestKey: () => "pr",
  LinkedPullRequestRow: ({ openPullRequest }: { openPullRequest: (url: string) => void }) => (
    <button onClick={() => openPullRequest("https://example.com/pr/1")}>linked PR</button>
  ),
}));
vi.mock("./useLinkedPullRequestActions", () => ({
  useLinkedPullRequestActions: () => ({
    terminology: { singular: "pull request", plural: "pull requests" },
  }),
}));
// Replace remote PR URL resolution only; exercise the actual list's push/replace decision.
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: (options: { replace?: boolean }) => {
    const navigation = useNavigation();
    return () =>
      navigation.dispatch(
        (options.replace ? StackActions.replace : StackActions.push)("PullRequest", { number: 1 }),
      );
  },
}));
import { ThreadPullRequestsSheet } from "./ThreadPullRequestsSheet";
import { useThreadSelection } from "../../state/use-thread-selection";
import {
  InlineRouteScreens,
  InlineSidePanelNavigator,
  type InlineSidePanelNavigation,
} from "./InlineSidePanelNavigator";
import { ThreadPreviewRoute } from "./thread-preview-route";
import { ThreadScreenHost, ThreadScreenFallback, ThreadScreenOverlay } from "./ThreadScreenHost";

function Destination() {
  const route = useRoute();
  const navigation = useNavigation();
  return (
    <section>
      <output>{JSON.stringify({ name: route.name, params: route.params })}</output>
      <button onClick={() => navigation.goBack()}>back</button>
    </section>
  );
}
function Scope({ child = false }: { child?: boolean }) {
  const selected = useThreadSelection();
  const navigation = useNavigation();
  return (
    <article>
      <output>
        {JSON.stringify({
          ref: selected.selectedThreadRef,
          project: selected.selectedThreadProject,
          runtime: selected.selectedEnvironmentRuntime,
        })}
      </output>
      {(child
        ? [
            "ThreadQueue",
            "ThreadAgents",
            "ThreadBackgroundWork",
            "ThreadBrowserPreview",
            "ThreadDevicePreview",
            "Connections",
          ]
        : ["GitCommit", "GitBranches", "GitConfirm", "PullRequest"]
      ).map((name) => (
        <button
          key={name}
          onClick={() =>
            navigation.dispatch(
              StackActions.push(name, {
                environmentId: selected.selectedThreadRef!.environmentId,
                threadId: selected.selectedThreadRef!.threadId,
              }),
            )
          }
        >
          {name}
        </button>
      ))}
    </article>
  );
}
function mount(children: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  act(() => root.render(children));
  return {
    container,
    close: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}
function press(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (el) => el.textContent === text && !el.closest("[hidden]"),
  );
  expect(button).toBeTruthy();
  act(() => button!.click());
}
function pane(children: ReactNode) {
  return (
    <InlineRouteScreens value={screens}>
      <InlineSidePanelNavigator
        identity="remote:parent:surface"
        environmentId="remote"
        threadId="parent"
      >
        {children}
      </InlineSidePanelNavigator>
    </InlineRouteScreens>
  );
}

it("resolves real root selection and read-only remote context through detail pushes and return", () => {
  const screen = mount(pane(<Scope />));
  try {
    for (const name of ["GitCommit", "GitBranches", "GitConfirm", "PullRequest"]) {
      const before = screen.container.querySelector("article output")!.textContent!;
      expect(JSON.parse(before)).toEqual({
        ref: { environmentId: "remote", threadId: "parent" },
        project: { environmentId: "remote", projectId: "repo" },
        runtime: { environmentId: "remote", readOnly: true },
      });
      press(screen.container, name);
      expect(JSON.parse(screen.container.querySelector("section output")!.textContent!)).toEqual({
        name,
        params: { environmentId: "remote", threadId: "parent" },
      });
      press(screen.container, "back");
      expect(screen.container.querySelector("section")).toBeNull();
      expect(screen.container.querySelector("article output")!.textContent).toBe(before);
    }
  } finally {
    screen.close();
  }
});
it("forwards child destinations into the pane with child scope and returns without changing parent", () => {
  const screen = mount(
    pane(
      <>
        <Scope />
        <ThreadPreviewRoute environmentId="linked-remote" threadId="child">
          {() => <Scope child />}
        </ThreadPreviewRoute>
      </>,
    ),
  );
  try {
    for (const name of [
      "ThreadQueue",
      "ThreadAgents",
      "ThreadBackgroundWork",
      "ThreadBrowserPreview",
      "ThreadDevicePreview",
      "Connections",
    ]) {
      press(screen.container, name);
      expect(JSON.parse(screen.container.querySelector("section output")!.textContent!)).toEqual({
        name,
        params: { environmentId: "linked-remote", threadId: "child" },
      });
      press(screen.container, "back");
      expect(screen.container.querySelectorAll("article")).toHaveLength(2);
      expect(screen.container.querySelector("article output")!.textContent).toContain(
        '"threadId":"parent"',
      );
      expect(screen.container.querySelectorAll("article output")[1]!.textContent).toContain(
        '"threadId":"child"',
      );
    }
  } finally {
    screen.close();
  }
});
it("hosts overlay within actual host content bounds after the header while retaining parent body", () => {
  const screen = mount(
    <ThreadScreenHost>
      <ThreadScreenFallback
        header={
          <header>
            <button>parent action</button>
            <ThreadScreenOverlay>
              <aside>tabs and pane</aside>
            </ThreadScreenOverlay>
          </header>
        }
      >
        <input defaultValue="parent draft" />
      </ThreadScreenFallback>
    </ThreadScreenHost>,
  );
  try {
    const header = screen.container.querySelector("header")!;
    const body = screen.container.querySelector('[data-testid="thread-content-area"]')!;
    expect(header.nextElementSibling).toBe(body);
    expect(body.querySelector('[data-testid="thread-content-overlay"] aside')!.textContent).toBe(
      "tabs and pane",
    );
    expect(header.contains(screen.container.querySelector("aside"))).toBe(false);
    expect(screen.container.querySelector("input")!.value).toBe("parent draft");
    press(screen.container, "parent action");
  } finally {
    screen.close();
  }
});

it("opens from actual inline linked PR list and returns to that list", () => {
  const screen = mount(
    pane(
      <ThreadPullRequestsSheet
        route={{ params: { environmentId: "remote", threadId: "parent" } }}
        onCloseInline={() => {}}
      />,
    ),
  );
  try {
    press(screen.container, "linked PR");
    expect(screen.container.querySelector("section")).toBeTruthy();
    press(screen.container, "back");
    expect(screen.container.querySelector("section")).toBeNull();
    expect(screen.container.textContent).toContain("linked PR");
  } finally {
    screen.close();
  }
});

vi.mock("../../components/ui/Pane", () => ({ usePaneRole: () => "detail" }));
vi.mock("../../native/v5-workspace-context", async () => ({
  NativeWorkspaceTabActivityContext: (await import("react")).createContext(null),
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ actions }: { actions: Array<{ accessibilityLabel: string; onPress: () => void }> }) =>
    actions.map((a) => (
      <button key={a.accessibilityLabel} onClick={a.onPress}>
        {a.accessibilityLabel}
      </button>
    )),
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { configValueAtom: () => ({}) } }));
vi.mock("../../state/shell", () => ({ shellEnvironment: {} }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  useEnvironmentScopeDenied: () => false,
}));
vi.mock("../../lib/clock", () => ({ useNowAfter: () => 0 }));
vi.mock("../home/useThreadListActions", () => ({ useThreadListActions: () => ({}) }));
vi.mock("./CustomSnoozeSheet", () => ({}));
vi.mock("./use-thread-list-now", () => ({ useThreadListNow: () => "2026-01-01T00:00:00Z" }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWorkspaceBackNavigation: () => vi.fn(),
}));
vi.mock("./ThreadGitControls", () => ({ useThreadGitMenuDefinition: () => null }));
vi.mock("./ThreadPredecessorSheetList", () => ({}));
vi.mock("./ThreadHeaderOptions", () => ({}));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => vi.fn() }));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({}));
vi.mock("../home/open-home", () => ({ useOpenHome: () => vi.fn() }));
import { useHardwareBack } from "../../lib/backHandler";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { goBackInSheet } from "./sheetBack";
import { ThreadHeader } from "./ThreadHeader";
import { mobileSidePanelStore } from "./mobileSidePanelStore";

// The mobile babel pipeline inlines Platform.OS, and iOS shows these panels in a sheet instead.
const itOnAndroid = it.skipIf(process.env.T3_MOBILE_TEST_PLATFORM !== "android");
const PANEL_KEY = "remote:parent";

function PanelSurface({ tab }: { tab: string }) {
  const navigation = useNavigation();
  return (
    <>
      <output data-surface={tab} />
      <button onClick={() => navigation.dispatch(StackActions.push("PullRequest"))}>
        open page
      </button>
    </>
  );
}

function mountThreadWithPanel() {
  mobileSidePanelStore.open(PANEL_KEY, "browser");
  mobileSidePanelStore.open(PANEL_KEY, "files");
  const screen = mount(
    <InlineRouteScreens value={screens}>
      <ThreadScreenHost>
        <ThreadScreenFallback
          header={
            <ThreadHeader
              title="Parent"
              subtitle=""
              cwd={null}
              hasThreadCwd={false}
              inspectorMode={null}
              onOpenFilesInspector={() => {}}
              onOpenGitInspector={() => {}}
              gitControls={{
                environmentId: "remote",
                threadId: "parent",
                currentBranch: null,
                gitStatus: null,
                gitOperationLabel: null,
                canOpenTerminal: true,
                canOpenFiles: true,
                canOperateTerminal: true,
                projectScripts: [],
                terminalSessions: [],
                onPull: async () => {},
                onRunAction: async () => null,
                onOpenTerminal: () => {},
                onOpenNewTerminal: () => {},
                onRunProjectScript: async () => {},
              }}
              renderSidePanelSurface={(tab) => <PanelSurface tab={tab} />}
            />
          }
        >
          <input defaultValue="parent draft" />
        </ThreadScreenFallback>
      </ThreadScreenHost>
    </InlineRouteScreens>,
  );
  const find = (selector: string) => screen.container.querySelector<HTMLElement>(selector);
  return {
    screen,
    find,
    tap: (label: string) => act(() => find(`[aria-label="${label}"]`)!.click()),
    // Android asks the newest listener first.
    back: () => {
      let consumed = false;
      act(() => {
        consumed = [...backHandlers].toReversed().some((handler) => handler());
      });
      expect(consumed).toBe(true);
    },
    close: () => {
      screen.close();
      mobileSidePanelStore.reconcile(PANEL_KEY, new Set());
    },
  };
}

itOnAndroid("walks Android Back from details to picker to panel to thread", () => {
  const { screen, find, tap, back, close } = mountThreadWithPanel();
  try {
    press(screen.container, "Open side view");
    expect(find('[data-surface="files"]')).not.toBeNull();
    tap("Add a surface");
    expect(find("[data-surface]")).toBeNull();
    press(screen.container, "Thread details");
    back();
    expect(find('[aria-label="Add a surface"]')).not.toBeNull();
    expect(find("[data-surface]")).toBeNull();
    back();
    expect(find('[data-surface="files"]')).not.toBeNull();
    back();
    expect(find('[data-testid="thread-content-overlay"]')).toBeNull();
    expect(backHandlers.size).toBe(0);
  } finally {
    close();
  }
});

itOnAndroid("returns to the selected Android panel when tapping its tab in the picker", () => {
  const { screen, find, tap, close } = mountThreadWithPanel();
  try {
    press(screen.container, "Open side view");
    tap("Add a surface");
    tap("Open Browser");
    expect(mobileSidePanelStore.getSnapshot(PANEL_KEY).activeTab).toBe("browser");
    expect(find('[data-surface="browser"]')).not.toBeNull();
    expect(screen.container.querySelector("input")!.value).toBe("parent draft");
  } finally {
    close();
  }
});

itOnAndroid(
  "steps Android Back out of a page inside the panel first, also after returning to the thread",
  () => {
    const { screen, find, back, close } = mountThreadWithPanel();
    try {
      press(screen.container, "Open side view");
      for (const leaves of [false, true]) {
        press(screen.container, "open page");
        expect(find("section")).not.toBeNull();
        if (leaves) {
          act(() => threadFocus.set(false));
          act(() => threadFocus.set(true));
        }
        back();
        expect(find("section")).toBeNull();
        expect(find('[data-surface="files"]')).not.toBeNull();
      }
      back();
      expect(find('[data-testid="thread-content-overlay"]')).toBeNull();
    } finally {
      close();
    }
  },
);

// The same panel inside a real stack, so the real focus events decide which Back listener is newest.
const Stack = createNativeStackNavigator<ParamListBase>();
const root = createNavigationContainerRef<ParamListBase>();
let panel: InlineSidePanelNavigation | null = null;
const panelPages = {
  PlainPage: {
    screen: function PlainPage() {
      return <output data-page="plain" />;
    },
  },
  BackPage: {
    screen: function BackPage() {
      useAndroidWorkspaceBack();
      const [layer, setLayer] = useState(false);
      useHardwareBack(layer, () => {
        setLayer(false);
        return true;
      });
      return (
        <>
          <output data-page="back" data-layer={layer} />
          <button onClick={() => setLayer(true)}>open layer</button>
        </>
      );
    },
  },
};

const PanelSurfaceContext = createContext<ReactNode>(null);

// The thread header: it sits below the thread screen and owns Back while its panel is open.
function Header() {
  const [open, setOpen] = useState(false);
  useHardwareBack(open, () => goBackInSheet(panel, () => setOpen(false)));
  if (!open) return <button onClick={() => setOpen(true)}>open panel</button>;
  return (
    <InlineSidePanelNavigator
      navigationRef={(ref) => {
        panel = ref;
      }}
      identity="files"
      environmentId="local"
      threadId="one"
    >
      <output data-panel />
      {use(PanelSurfaceContext)}
    </InlineSidePanelNavigator>
  );
}
function Thread() {
  useAndroidWorkspaceBack();
  return <Header />;
}
function EmptyPage() {
  return null;
}

function mountPanelOverThread(surface: ReactNode = null) {
  const screen = mount(
    <PanelSurfaceContext value={surface}>
      <InlineRouteScreens value={panelPages}>
        <NavigationContainer ref={root}>
          <Stack.Navigator>
            <Stack.Screen name="Home" component={EmptyPage} />
            <Stack.Screen name="Thread" component={Thread} />
            <Stack.Screen name="Terminal" component={EmptyPage} />
          </Stack.Navigator>
        </NavigationContainer>
      </InlineRouteScreens>
    </PanelSurfaceContext>,
  );
  act(() => root.dispatch(StackActions.push("Thread")));
  const { container } = screen;
  press(container, "open panel");
  return {
    ...screen,
    panelOpen: () => container.querySelector("[data-panel]") !== null,
    panelPage: () => container.querySelector("[data-page]"),
  };
}

const page = () => root.getCurrentRoute()?.name;
const openPanelPage = (name: string) => act(() => panel!.dispatch(StackActions.push(name)));
const cover = () => act(() => root.dispatch(StackActions.push("Terminal")));
const pressBack = () => act(() => void [...backHandlers].toReversed().some((handler) => handler()));

itOnAndroid("steps Back from the panel's page to the panel, the thread and Home", () => {
  const { panelOpen, panelPage, close } = mountPanelOverThread();
  try {
    openPanelPage("PlainPage");
    pressBack();
    expect([page(), panelOpen(), panelPage()]).toEqual(["Thread", true, null]);
    pressBack();
    expect([page(), panelOpen()]).toEqual(["Thread", false]);
    pressBack();
    expect(page()).toBe("Home");
  } finally {
    close();
  }
});

itOnAndroid("closes the open panel first after a covering page was closed", () => {
  const { panelOpen, close } = mountPanelOverThread();
  try {
    cover();
    act(() => root.goBack());
    expect([page(), panelOpen()]).toEqual(["Thread", true]);
    pressBack();
    expect([page(), panelOpen()]).toEqual(["Thread", false]);
    pressBack();
    expect(page()).toBe("Home");
  } finally {
    close();
  }
});

for (const name of ["PlainPage", "BackPage"]) {
  itOnAndroid(`leaves a covered panel alone and closes the page on top: ${name}`, () => {
    const { container, panelOpen, panelPage, close } = mountPanelOverThread();
    try {
      openPanelPage(name);
      if (name === "BackPage") press(container, "open layer");
      const before = panelPage()!.outerHTML;
      cover();
      pressBack();
      expect(page()).toBe("Thread");
      expect(panelPage()!.outerHTML).toBe(before);
      if (name === "BackPage") {
        pressBack();
        expect(panelPage()!.getAttribute("data-layer")).toBe("false");
      }
      pressBack();
      expect([page(), panelOpen(), panelPage()]).toEqual(["Thread", true, null]);
      pressBack();
      expect([page(), panelOpen()]).toEqual(["Thread", false]);
    } finally {
      close();
    }
  });
}

// A side chat or agent tab draws a whole thread page in the panel, in a tree of its own. It is
// picked in the open panel, so its Back listener is newer than the header's.
function SideChatTab() {
  const [picked, setPicked] = useState(false);
  if (!picked) return <button onClick={() => setPicked(true)}>pick side chat</button>;
  return (
    <ThreadPreviewRoute environmentId="local" threadId="side-chat">
      {() => <panelPages.BackPage.screen />}
    </ThreadPreviewRoute>
  );
}

itOnAndroid("closes the panel on Back while it shows a side chat", () => {
  const { container, panelOpen, close } = mountPanelOverThread(<SideChatTab />);
  try {
    press(container, "pick side chat");
    cover();
    pressBack();
    expect([page(), panelOpen()]).toEqual(["Thread", true]);
    pressBack();
    expect([page(), panelOpen()]).toEqual(["Thread", false]);
    pressBack();
    expect(page()).toBe("Home");
  } finally {
    close();
  }
});

itOnAndroid("closes a page over the side chat before anything open in the side chat", () => {
  const { container, panelOpen, close } = mountPanelOverThread(<SideChatTab />);
  const layer = () => container.querySelector('[data-page="back"]')?.getAttribute("data-layer");
  try {
    press(container, "pick side chat");
    press(container, "open layer");
    openPanelPage("PlainPage");
    pressBack();
    expect([container.querySelector('[data-page="plain"]'), layer()]).toEqual([null, "true"]);
    pressBack();
    expect([panelOpen(), layer()]).toEqual([true, "false"]);
    pressBack();
    expect([page(), panelOpen()]).toEqual(["Thread", false]);
  } finally {
    close();
  }
});
