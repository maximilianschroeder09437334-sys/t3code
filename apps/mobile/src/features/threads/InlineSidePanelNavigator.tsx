import {
  BaseNavigationContainer,
  NavigationIndependentTree,
  type NavigationContainerRef,
  type ParamListBase,
  type RootNavigator,
  type StaticParamList,
  useNavigation,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import {
  createContext,
  use,
  type ComponentType,
  type ElementType,
  type ReactNode,
  type Ref,
} from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ThreadFileNavigatorPane } from "../files/thread-file-navigator-pane";
import { HostScreenFocusedContext, useHostScreenFocused } from "../../lib/backHandler";
import { useMobileNavigationTheme } from "../../lib/useMobileNavigationTheme";

type ThreadRef = { readonly environmentId: string; readonly threadId: string };
type InlineRoutes = StaticParamList<RootNavigator> & { Root: ThreadRef };

// The outer stack owns the screens, including the thread header that hosts this navigator.
export const InlineRouteScreens = createContext<Readonly<
  Record<string, { screen: ElementType }>
> | null>(null);

/** The panel's own page history, for the header's Android Back. */
export type InlineSidePanelNavigation = NavigationContainerRef<ParamListBase>;

const Stack = createNativeStackNavigator<InlineRoutes>();

/**
 * A thread's Files/Git/PR details stay in the inline surface's navigation history.
 *
 * The thread header steps Android Back through these pages. The native NavigationContainer would
 * add a Back listener of its own that also answers while another page covers the thread.
 */
export function InlineSidePanelNavigator(props: {
  readonly children: ReactNode;
  readonly identity: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly navigationRef?: Ref<InlineSidePanelNavigation>;
}) {
  const theme = useMobileNavigationTheme();
  const hostFocused = useHostScreenFocused();
  const screens = use(InlineRouteScreens);
  if (!screens) throw new Error("Missing inline route screens");
  return (
    <HostScreenFocusedContext value={hostFocused}>
      <NavigationIndependentTree>
        <BaseNavigationContainer ref={props.navigationRef} theme={theme}>
          <Stack.Navigator
            key={props.identity}
            initialRouteName="Root"
            screenOptions={{ headerShown: false, animation: "slide_from_right" }}
          >
            <Stack.Screen
              name="Root"
              initialParams={{ environmentId: props.environmentId, threadId: props.threadId }}
            >
              {() => props.children}
            </Stack.Screen>
            {Object.entries(screens).map(([name, config]) => (
              <Stack.Screen
                key={name}
                name={name as keyof InlineRoutes}
                component={config.screen as ComponentType<object>}
              />
            ))}
          </Stack.Navigator>
        </BaseNavigationContainer>
      </NavigationIndependentTree>
    </HostScreenFocusedContext>
  );
}

export function InlineThreadFilesPane(props: {
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly projectName: string;
}) {
  const navigation = useNavigation<NativeStackNavigationProp<InlineRoutes>>();
  return (
    <ThreadFileNavigatorPane
      cwd={props.cwd}
      environmentId={props.environmentId}
      projectName={props.projectName}
      selectedPath={null}
      onSelectFile={(path) =>
        navigation.navigate("ThreadFile", {
          environmentId: props.environmentId,
          threadId: props.threadId,
          path: path.split("/").filter(Boolean),
        })
      }
    />
  );
}
