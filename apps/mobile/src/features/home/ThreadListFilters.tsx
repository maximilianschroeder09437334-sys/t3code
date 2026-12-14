import { useGT } from "gt-react-native";
import { Pressable, ScrollView } from "react-native";
import {
  isEveryProjectSelected,
  toggleAllProjects,
  toggleProjectSelection,
} from "@t3tools/client-runtime/state/home-project-selection";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";

/**
 * Home's filter row: the environment menu (where the native toolbar has none), the project
 * pills. Project pills are multi-select and a selected one glows; "All"
 * selects every project and clears them on a second tap.
 */
export function ThreadListFilters(props: {
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<
    HomeListFilterMenuProject & { readonly project?: EnvironmentProject }
  >;
  /** iOS shows the environment menu in this row; Android keeps it in the app bar. */
  readonly showEnvironmentMenu: boolean;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKeys: ReadonlyArray<string>;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectKeysChange: (projectKeys: ReadonlyArray<string>) => void;
  /** List padding the scroller bleeds through so pills start where row content does. */
  readonly gutter: number;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const selectedEnvironment = props.environments.find(
    (environment) => environment.environmentId === props.selectedEnvironmentId,
  );
  const projectKeys = props.projects.map((project) => project.key);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
    >
<<<<<<< ours
      {props.showEnvironmentMenu ? (
        <ListFilterMenu
          label={selectedEnvironment?.label ?? gt`All environments`}
          accessibilityLabel={gt`Filter threads by environment`}
          active={selectedEnvironment !== undefined}
          actions={[
            {
              id: "all",
              title: gt`All environments`,
              state: props.selectedEnvironmentId === null ? "on" : "off",
            },
            ...props.environments.map((environment) => ({
              id: JSON.stringify(environment.environmentId),
              title: environment.label,
              state:
                environment.environmentId === props.selectedEnvironmentId
                  ? ("on" as const)
                  : ("off" as const),
            })),
          ]}
          onSelect={(id) => {
            if (id === "all") props.onEnvironmentChange(null);
            else {
              const environment = props.environments.find(
                (candidate) => JSON.stringify(candidate.environmentId) === id,
              );
              if (environment) props.onEnvironmentChange(environment.environmentId);
            }
          }}
        />
      ) : null}
      <Chip
        label={gt`All`}
        accessibilityLabel={gt`Select all projects`}
        selected={isEveryProjectSelected(props.selectedProjectKeys, projectKeys)}
        selectedStyle="glow"
        glass
        colorScheme={themeAppearance}
        onPress={() =>
          props.onProjectKeysChange(toggleAllProjects(props.selectedProjectKeys, projectKeys))
        }
||||||| base
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
=======
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        selectionIcon={selectedEnvironment?.icon}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            image: environment.icon,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
>>>>>>> theirs
      />
      {props.projects.map((project) => (
        <Chip
          key={project.key}
          label={project.label}
          accessibilityLabel={gt`Filter threads by project ${{ project: project.label }}`}
          selected={props.selectedProjectKeys.includes(project.key)}
          selectedStyle="glow"
          glass
          colorScheme={themeAppearance}
          leading={
            project.project ? (
              <ProjectFavicon
                environmentId={project.project.environmentId}
                projectTitle={project.project.title}
                workspaceRoot={project.project.workspaceRoot}
                faviconPath={project.project.faviconPath}
                projectIcon={project.project.projectIcon}
                size={16}
              />
            ) : undefined
          }
          onPress={() =>
            props.onProjectKeysChange(
              toggleProjectSelection(props.selectedProjectKeys, project.key),
            )
          }
        />
      ))}
      {props.selectedEnvironmentId !== null || props.selectedProjectKeys.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reset thread filters`}
          className="h-8 w-8 items-center justify-center"
          onPress={() => {
            props.onEnvironmentChange(null);
            props.onProjectKeysChange([]);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
