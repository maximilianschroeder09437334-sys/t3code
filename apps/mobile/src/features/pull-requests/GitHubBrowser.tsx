import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  filterGitHubRows,
  gitHubChangesStep,
  gitHubDatedInput,
  gitHubDefaultBranch,
  gitHubNextStep,
  gitHubPatchOf,
  gitHubProjects,
  gitHubRepositoryName,
  gitHubRepositoryOwner,
  type GitHubRow as Row,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Fragment, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useProjects } from "../../state/entities";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useWorkspaceState } from "../../state/workspace";
import { SourceFileSurface } from "../files/SourceFileSurface";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  GITHUB_ROOT,
  gitHubLeadsBack,
  gitHubOpenPatches,
  gitHubProjectActions,
  gitHubProjectsLabel,
  gitHubRepositorySteps,
  gitHubStepsTo,
  gitHubStepsToPage,
  gitHubStepsUp,
  toggleGitHubPatch,
  type GitHubOpenPatches,
  type GitHubPatchHeights,
  type GitHubSteps,
} from "./gitHubPage";
import { GitHubPatch } from "./GitHubPatch";
import { GitHubPath } from "./GitHubPath";
import { GitHubChangedFileRow, GitHubRow, RowTime } from "./GitHubRow";

const BRANCH_MAX = 1024;

function RepositoryList({
  environmentId,
  server,
  header,
}: {
  environmentId: EnvironmentId;
  server: ReactNode;
  header: ReactNode;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls()!;
  const { themeAppearance } = useAppearancePreferences();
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
    listed.flatMap((row) => (row.kind === "commit" ? [row.detail ?? ""] : [])),
  );
  const typedBranch = query.trim();
  const branch = typedBranch || (view === "branches" ? gitHubDefaultBranch(data) : undefined);

  const openerOf = (row: Row) => {
    const step = gitHubNextStep(row, input.repository);
    return step ? () => go([...steps, step]) : undefined;
  };

  const toolbar = (
    <>
      {header}
      <View className="flex-row items-center px-4">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="min-w-0 flex-1"
          contentContainerClassName="items-center gap-2"
        >
          {server}
          <ListFilterMenu
            label={gitHubProjectsLabel(input.repository, gt`Projects`)}
            active={inside}
            accessibilityLabel={
              inside
                ? gt`${{ label: gt`Projects` }}: ${{ value: gitHubRepositoryName(input.repository) }}`
                : gt`Projects`
            }
            actions={gitHubProjectActions(projects, input.repository, gt`All repositories`)}
            onSelect={(id) => {
              const project = projects.find((p) => p.id === id);
              go(project ? gitHubRepositorySteps(project.repository) : GITHUB_ROOT);
            }}
          />
          {branch && view === "branches" ? (
            <Chip
              label={typedBranch ? gt`Open branch` : gt`Open ${{ branch }}`}
              disabled={branch.length > BRANCH_MAX}
              glass
              colorScheme={themeAppearance}
              onPress={() =>
                go([
                  ...steps,
                  {
                    title: branch,
                    input: { ...input, view: "commits", revision: branch, page: 1 },
                  },
                ])
              }
            />
          ) : null}
          {tree ? (
            <Chip
              label={gt`Browse files`}
              icon="folder"
              glass
              colorScheme={themeAppearance}
              onPress={() =>
                go([
                  ...steps,
                  { title: "", input: { ...input, view: "tree", revision: tree.sha, page: 1 } },
                ])
              }
            />
          ) : null}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Refresh`}
          onPress={refresh}
          className="-mr-3 size-11 items-center justify-center active:opacity-70"
        >
          <SymbolView name="arrow.clockwise" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </View>
      {inside ? (
        <View className="px-4">
          <GitHubPath steps={steps} onOpen={(level) => go(gitHubStepsTo(steps, level))} />
        </View>
      ) : null}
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
        <Text className="px-4 py-8 text-center text-foreground-muted">{data.notice}</Text>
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
      <View className="pt-2 pb-4">
        {result._tag === "Failure" ? (
          <EmptyState
            variant="plain"
            title={gt`Couldn’t load GitHub`}
            detail={gt`Check your connection and account access, then refresh.`}
          />
        ) : null}
        {result._tag === "Initial" ? <LoadingRows /> : null}
        {data?.notice ? (
          <Text className="px-4 py-2 text-sm text-foreground-muted">{data.notice}</Text>
        ) : null}
        {view === "changes" && data?.text ? (
          <CommitMessage text={data.text} author={tree?.detail} date={tree?.date} />
        ) : null}
        {data && !data.notice && !rows.length ? (
          <Text className="px-4 py-8 text-center text-foreground-muted">
            {query ? gt`No matches on this page.` : gt`No entries.`}
          </Text>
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
          rows.map((row, index) => (
            <Fragment key={`${row.kind}:${row.name}:${row.sha}`}>
              {index > 0 ? <RowLine /> : null}
              <GitHubRow
                row={row}
                showOwner={showOwner}
                showAuthor={showAuthor}
                onOpen={openerOf(row)}
              />
            </Fragment>
          ))
        )}
        {data && (data.more || input.page > 1) ? (
          <View className="flex-row items-center justify-between px-4 pt-4">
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

const FILE_CLASS = "mx-4 mt-2 flex-1 overflow-hidden rounded-lg border border-border-subtle";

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
    <>
      <View className="px-4 pt-1">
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
      <View className={FILE_CLASS}>
        {mode === "changes" ? <GitHubPatch path={file.title} patch={patch} /> : whole}
      </View>
    </>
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
  return rows.map((row, index) => (
    <Fragment key={`${row.kind}:${row.name}:${row.sha}`}>
      {index > 0 ? <RowLine /> : null}
      <GitHubChangedFileRow
        row={row}
        lines={open.get(row.name)}
        heights={heights}
        onToggle={(patch) => onToggle(row.name, patch)}
        onOpen={openerOf(row)}
      />
    </Fragment>
  ));
}

function RowLine() {
  return <View className="mx-4 border-b border-border-subtle" />;
}

function CommitMessage({
  text,
  author,
  date,
}: {
  text: string;
  author: string | undefined;
  date: string | undefined;
}) {
  const [subject = "", ...rest] = text.split("\n");
  const details = rest.join("\n").trim();
  return (
    <View className="gap-1 px-4 pb-3">
      <Text selectable className="font-t3-medium text-foreground">
        {subject}
      </Text>
      {date ? (
        <View className="flex-row items-center gap-3">
          {author ? (
            <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
              {author}
            </Text>
          ) : null}
          <RowTime date={date} />
        </View>
      ) : null}
      {details ? (
        <Text selectable className="text-sm text-foreground-muted">
          {details}
        </Text>
      ) : null}
    </View>
  );
}

const LOADING_WIDTHS = ["40%", "55%", "35%", "60%", "30%", "65%"] as const;

function LoadingRows() {
  const gt = useGT();
  return (
    <View accessibilityLabel={gt`Loading…`} accessibilityState={{ busy: true }}>
      {LOADING_WIDTHS.map((width) => (
        <View key={width} className="min-h-11 flex-row items-center px-4">
          <View className="h-3.5 rounded bg-subtle-strong" style={{ width }} />
          <View className="ml-auto h-2.5 w-10 rounded bg-subtle-strong" />
        </View>
      ))}
    </View>
  );
}

export function GitHubBrowser({ header }: { header: ReactNode }) {
  const gt = useGT();
  const { environments } = useWorkspaceState();
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const active = environments.find((e) => e.environmentId === selected) ?? environments[0];
  const workspace = useWorkspaceTabControls()!;
  const top = useContentTopInset();
  if (!active)
    return (
      <View style={{ paddingTop: top }}>
        {header}
        <Text className="px-4 text-foreground-muted">{gt`Environment offline`}</Text>
      </View>
    );
  return (
    <RepositoryList
      key={active.environmentId}
      header={header}
      environmentId={active.environmentId}
      server={
        environments.length > 1 ? (
          <ListFilterMenu
            label={active.environmentLabel}
            accessibilityLabel={gt`Server`}
            actions={environments.map((e) => ({
              id: e.environmentId,
              title: e.environmentLabel,
              state: e.environmentId === active.environmentId ? "on" : "off",
            }))}
            onSelect={(id) => {
              workspace.cancelSearch("pullRequests");
              setSelected(environments.find((e) => e.environmentId === id)?.environmentId ?? null);
            }}
          />
        ) : null
      }
    />
  );
}
