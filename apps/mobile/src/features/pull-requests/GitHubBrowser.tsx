import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  filterGitHubRows,
  gitHubChangesStep,
  gitHubDatedInput,
  gitHubDefaultBranch,
  gitHubFilesSteps,
  gitHubNextStep,
  gitHubPatchOf,
  gitHubProjects,
  gitHubRepositoryName,
  gitHubRepositoryOwner,
  groupGitHubRows,
  splitGitHubPath,
  type GitHubProject,
  type GitHubRow as Row,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GitHubBrowseResult } from "@t3tools/contracts/sourceControl";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useProjects } from "../../state/entities";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useWorkspaceState } from "../../state/workspace";
import { SourceFileSurface } from "../files/SourceFileSurface";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import {
  GITHUB_ROOT,
  gitHubLeadsBack,
  gitHubOpenPatches,
  gitHubProjectActions,
  gitHubRepositorySteps,
  gitHubStepsTo,
  gitHubStepsToPage,
  gitHubStepsUp,
  toggleGitHubPatch,
  type GitHubOpenPatches,
  type GitHubPatchHeights,
  type GitHubSteps,
} from "./gitHubPage";
import {
  GITHUB_CARD_CLASS,
  GitHubChip,
  GitHubFacts,
  GitHubPageTop,
  GitHubSection,
  GitHubStartChips,
} from "./GitHubPageTop";
import { GitHubPatch } from "./GitHubPatch";
import { GitHubPath } from "./GitHubPath";
import { GitHubChangedFileRow, GitHubRow } from "./GitHubRow";

const BRANCH_MAX = 1024;

function RepositoryList({
  environmentId,
  server,
  onPullRequests,
}: {
  environmentId: EnvironmentId;
  server: ReactNode;
  onPullRequests: (project?: GitHubProject) => void;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls()!;
  const query = useWorkspaceTabsSelector((s) => s.tabs.pullRequests.query) ?? "";
  const projects = gitHubProjects(useProjects(), environmentId);
  const [steps, setSteps] = useState<GitHubSteps>(GITHUB_ROOT);
  const current = steps.at(-1)!;
  const { input } = current;
  const { view } = input;
  // Going back to a page finds it as it was left: its files unfolded, at the same height.
  // A page opened anew starts at its top.
  const place = JSON.stringify(input);
  const [openPatches, setOpenPatches] = useState<ReadonlyMap<string, GitHubOpenPatches>>(new Map());
  const scrolled = useRef(new Map<string, number>());
  const [offsets, setOffsets] = useState<ReadonlyMap<string, number>>(new Map());
  const drawn = useRef(new Map<string, number>());
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refreshListing = useAtomRefresh(atom);
  const insets = useSafeAreaInsets();
  const top = useContentTopInset();
  const safeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const bottom = Math.max(safeBottom, workspace.bottomClearance);
  function go(path: GitHubSteps) {
    workspace.cancelSearch("pullRequests");
    if (!gitHubLeadsBack(steps, path)) scrolled.current.delete(JSON.stringify(path.at(-1)!.input));
    setOffsets(new Map(scrolled.current));
    setHeights(new Map(drawn.current));
    setSteps(path);
  }
  const up = gitHubStepsUp(steps);
  const inside = up !== null;
  const { registerTabBack } = workspace;
  const stepBack = useEffectEvent(() => up && go(up));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Android Back for as long as a repository page is open
  useEffect(() => {
    if (inside) return registerTabBack("pullRequests", () => stepBack());
  }, [inside, registerTabBack]);

  // A folder shows its names at once; the same list with dates takes GitHub a few seconds longer.
  const datedInput = gitHubDatedInput(steps);
  const datedAtom = sourceControlEnvironment.gitHubBrowse({ environmentId, input: datedInput });
  const dated = useAtomValue(datedAtom);
  const refreshDated = useAtomRefresh(datedAtom);
  const refresh = () => {
    refreshListing();
    if (datedInput !== input) refreshDated();
  };
  const listing = result._tag === "Success" ? result.value : null;
  const data = view === "tree" && dated._tag === "Success" ? dated.value : listing;
  const tree = view === "changes" ? data?.rows.find((row) => row.kind === "tree") : undefined;
  const listed = data ? data.rows.filter((row) => row !== tree) : [];
  const rows = filterGitHubRows(listed, query);
  const several = (values: readonly string[]) => new Set(values).size > 1;
  const showOwner = several(
    listed.flatMap((row) => (row.kind === "repository" ? [gitHubRepositoryOwner(row.name)] : [])),
  );
  const showAuthor = several(
    listed.flatMap((row) => (row.kind === "commit" ? row.detail : row.author) ?? []),
  );
  const typedBranch = query.trim();
  const groups = groupGitHubRows(view, rows, gitHubDefaultBranch(data), projects, {
    projects: gt`T3 projects`,
    others: gt`Other repositories`,
    defaultBranch: gt`Default branch`,
    newest: gt`Newest branches`,
    today: gt`Today`,
    yesterday: gt`Yesterday`,
  });

  const openerOf = (row: Row) => {
    const step = gitHubNextStep(row, input.repository);
    return step ? () => go([...steps, step]) : undefined;
  };

  const actions = (
    <View className="-mr-2 flex-row items-center">
      <Menu
        title={gt`Projects`}
        actions={gitHubProjectActions(projects, input.repository, gt`All repositories`)}
        onPressAction={({ nativeEvent }) => {
          const project = projects.find((p) => p.id === nativeEvent.event);
          go(project ? gitHubRepositorySteps(project.repository) : GITHUB_ROOT);
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Projects`}
          className={ICON_BUTTON_CLASS}
        >
          <SymbolView name="folder" size={18} tintColorClassName="accent-icon-muted" />
          <SymbolView name="chevron.down" size={10} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </Menu>
      {server}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Refresh`}
        onPress={refresh}
        className={ICON_BUTTON_CLASS}
      >
        <SymbolView name="arrow.clockwise" size={18} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
  const toolbar = (
    <>
      {inside ? (
        <View className="flex-row items-center px-5 pt-1">
          <GitHubPath steps={steps} onOpen={(level) => go(gitHubStepsTo(steps, level))} />
          {actions}
        </View>
      ) : null}
      <PlaceTop
        steps={steps}
        data={data}
        tree={tree}
        listed={listed}
        project={projects.find(
          (p) => p.repository.toLowerCase() === input.repository.toLowerCase(),
        )}
        actions={inside ? undefined : actions}
        go={go}
        onPullRequests={onPullRequests}
      />
    </>
  );

  const changes = gitHubChangesStep(steps);
  if (view === "blob" && data && (changes || data.text !== undefined)) {
    // The file scrolls by itself, so only its lines near the screen are drawn.
    // A binary or very large file has a notice instead of its text.
    const whole =
      data.text !== undefined ? (
        <SourceFileSurface embedded contents={data.text} path={current.title} onRefresh={refresh} />
      ) : (
        <Text className="px-5 py-8 text-center text-foreground-muted">{data.notice}</Text>
      );
    return (
      <View className="flex-1" style={{ paddingTop: top, paddingBottom: bottom }}>
        {toolbar}
        {changes ? (
          <ChangedFile
            key={place}
            environmentId={environmentId}
            changes={changes}
            file={current}
            whole={whole}
          />
        ) : (
          <View className={FILE_CLASS}>{whole}</View>
        )}
      </View>
    );
  }
  const offset = offsets.get(place) ?? (Platform.OS === "ios" ? -top : 0);
  // Android applies an offset once, and the loading rows or an error are too short for it. The loaded
  // list therefore starts as a new scroll view, and what the short one reports is not kept.
  const restoring = data === null && offsets.has(place);
  const open = openPatches.get(place) ?? gitHubOpenPatches(listed);
  return (
    <NativeScrollView
      key={restoring ? `${place}:loading` : place}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top } : undefined}
      contentOffset={{ x: 0, y: offset }}
      onScroll={({ nativeEvent }) => {
        if (!restoring) scrolled.current.set(place, nativeEvent.contentOffset.y);
      }}
      scrollEventThrottle={16}
      contentContainerStyle={{ paddingBottom: bottom }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={result.waiting} onRefresh={refresh} />}
    >
      {toolbar}
      <View className="gap-6 pt-5 pb-4">
        {result._tag === "Failure" ? (
          <EmptyState
            variant="plain"
            title={gt`Couldn’t load GitHub`}
            detail={gt`Check your connection and account access, then refresh.`}
          />
        ) : null}
        {result._tag === "Initial" ? <LoadingRows /> : null}
        {data?.notice ? (
          <Text className="px-5 text-sm text-foreground-muted">{data.notice}</Text>
        ) : null}
        {view === "changes" && data?.text ? <CommitDetails text={data.text} /> : null}
        {data && !data.notice && !rows.length ? (
          <View className="items-center gap-3 px-5 py-8">
            <Text className="text-center text-foreground-muted">
              {query ? gt`No matches on this page.` : gt`No entries.`}
            </Text>
            {view === "branches" && typedBranch && typedBranch.length <= BRANCH_MAX ? (
              // A branch of another page opens by its exact name.
              <GitHubChip
                label={gt`Open ${{ branch: typedBranch }}`}
                onPress={() =>
                  go([
                    ...steps,
                    {
                      title: typedBranch,
                      input: { ...input, view: "commits", revision: typedBranch, page: 1 },
                    },
                  ])
                }
              />
            ) : null}
          </View>
        ) : null}
        {view === "changes" && data ? (
          <ChangedFiles
            rows={rows}
            open={open}
            heights={{
              page: place,
              known: heights,
              onMeasure: (key, height) => drawn.current.set(key, height),
            }}
            onToggle={(file, patch) =>
              setOpenPatches((all) =>
                new Map(all).set(place, toggleGitHubPatch(all.get(place) ?? open, file, patch)),
              )
            }
            openerOf={openerOf}
          />
        ) : (
          groups.map((group) => (
            <GitHubSection
              key={group.key}
              title={group.title}
              count={view === "branches" ? undefined : group.rows.length}
            >
              {group.rows.map((row) => (
                <GitHubRow
                  key={`${row.kind}:${row.name}:${row.sha}`}
                  row={row}
                  showOwner={showOwner}
                  showAuthor={showAuthor}
                  onOpen={openerOf(row)}
                />
              ))}
            </GitHubSection>
          ))
        )}
        {data && (data.more || input.page > 1) ? (
          <View className="flex-row items-center justify-center gap-3 px-5">
            <Button
              size="compact"
              label={gt`Previous`}
              disabled={input.page === 1}
              onPress={() => go(gitHubStepsToPage(steps, input.page - 1))}
            />
            <Text className="text-xs tabular-nums text-foreground-muted">
              {gt`Page ${{ page: input.page }}`}
            </Text>
            <Button
              size="compact"
              label={gt`Next`}
              disabled={!data.more}
              onPress={() => go(gitHubStepsToPage(steps, input.page + 1))}
            />
          </View>
        ) : null}
      </View>
    </NativeScrollView>
  );
}

const ICON_BUTTON_CLASS =
  "h-11 min-w-9 flex-row items-center justify-center gap-0.5 active:opacity-70";
const FILE_CLASS = `mx-5 mt-5 flex-1 ${GITHUB_CARD_CLASS}`;

/** Title, status and chips of the place on screen. The chips are the ways to look at it. */
function PlaceTop({
  steps,
  data,
  tree,
  listed,
  project,
  actions,
  go,
  onPullRequests,
}: {
  steps: GitHubSteps;
  data: GitHubBrowseResult | null;
  tree: Row | undefined;
  listed: readonly Row[];
  /** The T3 project on the open repository. */
  project: GitHubProject | undefined;
  actions: ReactNode;
  go: (path: GitHubSteps) => void;
  onPullRequests: (project?: GitHubProject) => void;
}) {
  const gt = useGT();
  const current = steps.at(-1)!;
  const { view, repository, page } = current.input;
  const name = gitHubRepositoryName(repository);
  const count = data && !data.more ? listed.length : undefined;
  if (view === "repositories") {
    const open = listed.reduce((sum, row) => sum + (row.about?.pullRequests ?? 0), 0);
    return (
      <GitHubPageTop
        title="GitHub"
        actions={actions}
        status={
          data ? (
            <GitHubFacts>
              {data.more || page > 1 ? null : gt`${{ count: listed.length }} repositories`}
              {open > 0 ? gt`${{ count: open }} open pull requests` : null}
            </GitHubFacts>
          ) : null
        }
        chips={
          <GitHubStartChips
            current="repositories"
            count={count}
            onSelect={(half) => half === "pulls" && onPullRequests()}
          />
        }
      />
    );
  }
  const filesChip = (commit: string | undefined) => {
    const target = gitHubFilesSteps(steps, listed, commit);
    return target ? (
      <GitHubChip label={gt`Files`} current={view === "tree"} onPress={() => go(target)} />
    ) : null;
  };
  if (view === "branches") {
    const about = data?.about;
    const first = listed.find((row) => row.name === gitHubDefaultBranch(data));
    return (
      <GitHubPageTop
        title={name}
        status={
          <GitHubFacts>
            {about?.private === undefined ? null : about.private ? gt`Private` : gt`Public`}
            {about?.fork ? gt`Fork` : null}
            {about?.branches === undefined ? null : gt`${{ count: about.branches }} branches`}
            {about?.pullRequests ? gt`${{ count: about.pullRequests }} open pull requests` : null}
          </GitHubFacts>
        }
        chips={
          <>
            <GitHubChip
              label={gt`Branches`}
              current
              count={about?.branches ?? count}
              onPress={() => go(steps)}
            />
            {filesChip(first?.sha)}
            {/* A fork's T3 project lists the pull requests of the original instead. */}
            {project && !about?.fork ? (
              <GitHubChip
                label={gt`Pull requests`}
                count={about?.pullRequests}
                onPress={() => onPullRequests(project)}
              />
            ) : about?.pullRequests ? (
              // T3 lists pull requests by project; without one, GitHub shows them.
              <GitHubChip
                label={gt`Pull requests`}
                count={about.pullRequests}
                external
                onPress={() =>
                  void tryOpenExternalUrl(`https://github.com/${repository}/pulls`, "external-link")
                }
              />
            ) : null}
          </>
        }
      />
    );
  }
  const commit = steps[3]?.input.revision;
  const chips = (
    <>
      <GitHubChip
        label={gt`Commits`}
        current={view === "commits"}
        onPress={() => go(gitHubStepsTo(steps, 2))}
      />
      {commit ? (
        <GitHubChip
          label={gt`Changes`}
          current={view === "changes"}
          count={view === "changes" ? count : undefined}
          onPress={() => go(gitHubStepsTo(steps, 3))}
        />
      ) : null}
      {filesChip(commit ?? (page === 1 ? listed[0]?.sha : undefined))}
    </>
  );
  if (view === "commits")
    return (
      <GitHubPageTop
        title={current.title}
        status={gt`Branch of ${{ repository: name }}`}
        chips={chips}
      />
    );
  if (view === "changes")
    return (
      <GitHubPageTop
        long
        title={data?.text?.split("\n")[0] || current.title}
        status={
          <GitHubFacts>
            {tree?.detail}
            {tree?.date ? <RelativeTime timestamp={tree.date} ago /> : null}
            <Text className="font-mono text-xs text-foreground-muted">{current.title}</Text>
          </GitHubFacts>
        }
        chips={chips}
      />
    );
  return (
    <GitHubPageTop
      title={current.title ? splitGitHubPath(current.title).name : gt`Files`}
      status={
        <GitHubFacts>
          {name}
          {steps[2]?.title}
          <Text className="font-mono text-xs text-foreground-muted">{steps[3]?.title}</Text>
        </GitHubFacts>
      }
      chips={chips}
    />
  );
}

/** A file opened from a commit: only what the commit changed in it, or all of it. */
function ChangedFile({
  environmentId,
  changes,
  file,
  whole,
}: {
  environmentId: EnvironmentId;
  changes: GitHubStep;
  file: GitHubStep;
  whole: ReactNode;
}) {
  const gt = useGT();
  const [mode, setMode] = useState<"changes" | "file">("changes");
  const result = useAtomValue(
    sourceControlEnvironment.gitHubBrowse({ environmentId, input: changes.input }),
  );
  const patch = gitHubPatchOf(result._tag === "Success" ? result.value : null, file);
  if (!patch)
    return result._tag === "Initial" ? (
      <LoadingRows />
    ) : (
      <View className={FILE_CLASS}>{whole}</View>
    );
  return (
    <View className={FILE_CLASS}>
      <View className="border-b border-border p-2">
        <SegmentedControl
          options={[
            { value: "changes", label: gt`Changes` },
            { value: "file", label: gt`Whole file` },
          ]}
          selected={mode}
          onSelect={setMode}
          size="compact"
        />
      </View>
      <View className="flex-1">
        {mode === "changes" ? <GitHubPatch path={file.title} patch={patch} /> : whole}
      </View>
    </View>
  );
}

/** The files of a commit. They share the room for open patches, so many large ones stay safe. */
function ChangedFiles({
  rows,
  open,
  heights,
  onToggle,
  openerOf,
}: {
  rows: readonly Row[];
  open: GitHubOpenPatches;
  heights: GitHubPatchHeights;
  onToggle: (file: string, patch: string) => void;
  openerOf: (row: Row) => (() => void) | undefined;
}) {
  if (!rows.length) return null;
  return (
    <GitHubSection>
      {rows.map((row) => (
        <GitHubChangedFileRow
          key={`${row.kind}:${row.name}:${row.sha}`}
          row={row}
          lines={open.get(row.name)}
          heights={heights}
          onToggle={(patch) => onToggle(row.name, patch)}
          onOpen={openerOf(row)}
        />
      ))}
    </GitHubSection>
  );
}

/** What a commit says below its first line, which is the title. */
function CommitDetails({ text }: { text: string }) {
  const details = text.split("\n").slice(1).join("\n").trim();
  return details ? (
    <View className={`mx-5 px-3 py-2.5 ${GITHUB_CARD_CLASS}`}>
      <Text selectable className="text-sm text-foreground-muted">
        {details}
      </Text>
    </View>
  ) : null;
}

const LOADING_WIDTHS = ["40%", "55%", "35%", "60%", "30%", "65%"] as const;

function LoadingRows() {
  const gt = useGT();
  return (
    <View accessibilityLabel={gt`Loading…`} accessibilityState={{ busy: true }}>
      <GitHubSection>
        {LOADING_WIDTHS.map((width) => (
          <View key={width} className="min-h-14 flex-row items-center px-3">
            <View className="h-3.5 rounded bg-subtle-strong" style={{ width }} />
            <View className="ml-auto h-2.5 w-10 rounded bg-subtle-strong" />
          </View>
        ))}
      </GitHubSection>
    </View>
  );
}

export function GitHubBrowser({
  selected,
  onSelect,
  onPullRequests,
}: {
  /** The chosen server. The screen keeps it, so a visit to the pull requests does not reset it. */
  selected: EnvironmentId | null;
  onSelect: (environmentId: EnvironmentId | null) => void;
  onPullRequests: (environmentId: EnvironmentId | null, project?: GitHubProject) => void;
}) {
  const gt = useGT();
  const { environments } = useWorkspaceState();
  const active = environments.find((e) => e.environmentId === selected) ?? environments[0];
  const workspace = useWorkspaceTabControls()!;
  const top = useContentTopInset();
  if (!active)
    return (
      <View style={{ paddingTop: top }}>
        <GitHubPageTop
          title="GitHub"
          status={gt`Environment offline`}
          chips={
            <GitHubStartChips
              current="repositories"
              onSelect={(half) => half === "pulls" && onPullRequests(null)}
            />
          }
        />
      </View>
    );
  return (
    <RepositoryList
      key={active.environmentId}
      onPullRequests={(project) => onPullRequests(active.environmentId, project)}
      environmentId={active.environmentId}
      server={
        environments.length > 1 ? (
          <Menu
            title={gt`Server`}
            actions={environments.map((e) => ({
              id: e.environmentId,
              title: e.environmentLabel,
              state: e.environmentId === active.environmentId ? "on" : "off",
            }))}
            onPressAction={({ nativeEvent }) => {
              workspace.cancelSearch("pullRequests");
              onSelect(
                environments.find((e) => e.environmentId === nativeEvent.event)?.environmentId ??
                  null,
              );
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Server: ${{ name: active.environmentLabel }}`}
              className={ICON_BUTTON_CLASS}
            >
              <SymbolView name="server.rack" size={18} tintColorClassName="accent-icon-muted" />
              <SymbolView name="chevron.down" size={10} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </Menu>
        ) : null
      }
    />
  );
}
