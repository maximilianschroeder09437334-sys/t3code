import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  filterGitHubRows,
  gitHubNextStep,
  gitHubProjects,
  type GitHubStep,
  type GitHubRow,
} from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useProjects } from "../../state/entities";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useWorkspaceState } from "../../state/workspace";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";

function Code({ text }: { text: string }) {
  return (
    <ScrollView horizontal>
      <Text selectable className="font-mono text-xs text-foreground">
        {text}
      </Text>
    </ScrollView>
  );
}

function Entry({
  row,
  step,
  open,
}: {
  row: GitHubRow;
  step: GitHubStep | null;
  open: (next: GitHubStep) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const detail = [
    row.detail,
    row.date &&
      new Date(row.date).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        hour12: true,
      }),
    row.sha.slice(0, 8),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className="border-b border-border-subtle py-2.5">
      <Pressable
        disabled={!step}
        accessibilityRole={step ? "button" : "text"}
        onPress={() => step && open(step)}
        className="min-h-11 flex-row items-center gap-2 active:opacity-70"
      >
        <View className="flex-1 gap-1">
          <Text className="font-t3-medium text-foreground">{row.name}</Text>
          {detail ? <Text className="text-xs text-foreground-muted">{detail}</Text> : null}
        </View>
        {step ? (
          <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
        ) : null}
      </Pressable>
      {row.patch ? (
        <>
          <Button
            tone="text"
            size="compact"
            label={expanded ? gt`Hide changes` : gt`Show changes`}
            onPress={() => setExpanded(!expanded)}
          />
          {expanded ? <Code text={row.patch} /> : null}
        </>
      ) : null}
    </View>
  );
}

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
  const query = useWorkspaceTabsSelector((s) => s.tabs.pullRequests.query) ?? "";
  const projects = gitHubProjects(useProjects(), environmentId);
  const root: GitHubStep = {
    title: gt`Repositories`,
    input: { repository: "", view: "repositories", revision: "", page: 1 },
  };
  const [steps, setSteps] = useState<readonly GitHubStep[]>([]);
  const current = steps.at(-1) ?? root;
  const { input } = current;
  const selected = projects.find((p) => p.repository === input.repository);
  const atom = sourceControlEnvironment.gitHubBrowse({ environmentId, input });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const data = result._tag === "Success" ? result.value : null;
  const rows = filterGitHubRows(data?.rows ?? [], query);
  const insets = useSafeAreaInsets();
  const top = useContentTopInset();
  const bottom = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  function go(path: readonly GitHubStep[]) {
    workspace.cancelSearch("pullRequests");
    setSteps(path);
  }
  const inside = steps.length > 0;
  const { registerTabBack } = workspace;
  const stepBack = useEffectEvent(() => go(steps.slice(0, -1)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Android Back for as long as a repository page is open
  useEffect(() => {
    if (inside) return registerTabBack("pullRequests", () => stepBack());
  }, [inside, registerTabBack]);
  function page(delta: number) {
    go([...steps.slice(0, -1), { ...current, input: { ...input, page: input.page + delta } }]);
  }
  const branch = query.trim() || "main";
  return (
    <NativeScrollView
      key={JSON.stringify(input)}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top } : undefined}
      contentOffset={Platform.OS === "ios" ? { x: 0, y: -top } : undefined}
      contentContainerStyle={{ paddingBottom: Math.max(bottom, workspace.bottomClearance) }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={result.waiting} onRefresh={refresh} />}
    >
      {header}
      <View className="gap-2 px-4 pb-4">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="items-center gap-2"
        >
          {server}
          <ListFilterMenu
            label={selected?.name ?? (input.repository || gt`All repositories`)}
            active={Boolean(input.repository)}
            accessibilityLabel={gt`Jump to project`}
            actions={[
              { id: "all", title: gt`All repositories` },
              ...projects.map((p) => ({ id: p.id, title: p.name + " · " + p.repository })),
            ]}
            onSelect={(id) => {
              const p = projects.find((p) => p.id === id);
              go(
                p
                  ? [
                      {
                        title: p.repository,
                        input: {
                          view: "branches",
                          repository: p.repository,
                          revision: "",
                          page: 1,
                        },
                      },
                    ]
                  : [],
              );
            }}
          />
        </ScrollView>
        <View className="flex-row items-center gap-2">
          {steps.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Back`}
              className="min-h-11 min-w-11 items-center justify-center"
              onPress={() => go(steps.slice(0, -1))}
            >
              <SymbolView name="chevron.left" size={16} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
          <Text numberOfLines={2} className="flex-1 font-t3-medium text-foreground">
            {current.title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh`}
            onPress={refresh}
            className="min-h-11 min-w-11 items-center justify-center"
          >
            <SymbolView name="arrow.clockwise" size={18} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </View>
        {input.view === "branches" ? (
          <Button
            size="compact"
            label={query.trim() ? gt`Open branch` : gt`Open main`}
            disabled={branch.length > 1024}
            onPress={() =>
              go([
                ...steps,
                { title: branch, input: { ...input, view: "commits", revision: branch, page: 1 } },
              ])
            }
          />
        ) : null}
        {result._tag === "Failure" ? (
          <Text className="text-foreground-muted">{gt`Couldn’t load GitHub. Check your connection and account access, then refresh.`}</Text>
        ) : null}
        {result._tag === "Initial" ? (
          <Text className="text-foreground-muted">{gt`Loading…`}</Text>
        ) : null}
        {data?.notice ? <Text className="text-foreground-muted">{data.notice}</Text> : null}
        {data?.text !== undefined ? <Code text={data.text} /> : null}
        {data && !data.notice && input.view !== "blob" && !rows.length ? (
          <Text className="text-foreground-muted">
            {query ? gt`No matches on this page.` : gt`No entries.`}
          </Text>
        ) : null}
        {rows.map((row) => (
          <Entry
            key={row.kind + ":" + row.name + ":" + row.sha}
            row={row}
            step={gitHubNextStep(row, input.repository)}
            open={(next) => go([...steps, next])}
          />
        ))}
        {data && (data.more || input.page > 1) ? (
          <View className="flex-row justify-between">
            <Button
              size="compact"
              label={gt`Previous`}
              disabled={input.page === 1}
              onPress={() => page(-1)}
            />
            <Button size="compact" label={gt`Next`} disabled={!data.more} onPress={() => page(1)} />
          </View>
        ) : null}
      </View>
    </NativeScrollView>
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
            actions={environments.map((e) => ({ id: e.environmentId, title: e.environmentLabel }))}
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
