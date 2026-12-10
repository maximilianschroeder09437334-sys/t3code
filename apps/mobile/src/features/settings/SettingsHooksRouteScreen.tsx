import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  supportedHookEvents,
  type EnvironmentId,
  type HookDefinition,
  type ProjectId,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useEffect, useState } from "react";
import { hookSummary } from "@t3tools/shared/hookSummary";
import { Alert, AppState, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { hooksList, hookApprove, hookSetEnabled, hookUpdateDraft } from "../../state/hooks";
import {
  AndroidSettingsEnvironmentFilter,
  SettingsEnvironmentFilterHeader,
} from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { hooksForSection, sharedHookTargets, visibleHookTargets } from "./hooks-overview.logic";

const EVENT_LABELS: Readonly<Record<HookDefinition["event"], string>> = {
  before_file_write: "Before T3 file write",
  before_provider_turn_start: "Before provider starts",
  turn_end: "After agent turn",
  before_github_push: "Before T3 branch push",
  before_browser_action: "Before T3 preview_act action",
  before_browser_navigation: "Before T3 browser navigation",
};

export function SettingsHooksRouteScreen() {
  const { availableTargets, selectedTargets, projectGroups, selectedProjectKey } =
    useSettingsEnvironmentFilter();
  const insets = useSafeAreaInsets();
  const environmentIds = new Set(selectedTargets.map((target) => target.environmentId));
  const groups = projectGroups.filter(
    (group) => selectedProjectKey === null || group.key === selectedProjectKey,
  );
  const projects = groups.flatMap((group) =>
    group.members
      .filter((member) => environmentIds.has(member.project.environmentId))
      .map((member) => ({ project: member.project, groupLabel: group.label })),
  );
  const visibleProjects = visibleHookTargets(projects, selectedProjectKey !== null);
  const sharedProjects = sharedHookTargets([...visibleProjects, ...projects]);

  return (
    <>
      <SettingsEnvironmentFilterHeader />
      <SettingsScreen title="Hooks and safeguards" trailing={<AndroidSettingsEnvironmentFilter />}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-5 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          {projects.length === 0 ? (
            <Text className="text-foreground-muted">
              {availableTargets.length === 0
                ? "Connect an environment with a project to manage hooks."
                : "Select a project with a connected environment to manage its hooks."}
            </Text>
          ) : (
            <>
              {sharedProjects.map(({ project }) => {
                const environment = selectedTargets.find(
                  (target) => target.environmentId === project.environmentId,
                );
                if (!environment) return null;
                return (
                  <HookProjectSection
                    key={`shared:${environment.environmentId}`}
                    environmentId={environment.environmentId}
                    environmentLabel={environment.label}
                    supportsNavigationHook={
                      environment.serverConfig?.environment?.capabilities?.hookBrowserNavigation ===
                      true
                    }
                    projectId={project.id as ProjectId}
                    projectLabel="All projects"
                    hookScope="all-projects"
                  />
                );
              })}
              {visibleProjects.map(({ project, groupLabel }) => {
                const environment = selectedTargets.find(
                  (target) => target.environmentId === project.environmentId,
                );
                if (!environment) return null;
                return (
                  <HookProjectSection
                    key={`${environment.environmentId}:${project.id}`}
                    environmentId={environment.environmentId}
                    environmentLabel={environment.label}
                    supportsNavigationHook={
                      environment.serverConfig?.environment?.capabilities?.hookBrowserNavigation ===
                      true
                    }
                    projectId={project.id as ProjectId}
                    projectLabel={`${project.title || groupLabel}${project.archivedAt == null ? "" : " (archived)"}`}
                    hookScope="project"
                  />
                );
              })}
            </>
          )}
        </ScrollView>
      </SettingsScreen>
    </>
  );
}

function HookProjectSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly supportsNavigationHook: boolean;
  readonly projectId: ProjectId;
  readonly projectLabel: string;
  readonly hookScope: "all-projects" | "project";
}) {
  const query = useEnvironmentQuery(
    hooksList({
      environmentId: props.environmentId,
      input: {
        projectId: props.projectId,
        supportedEvents: supportedHookEvents(props.supportsNavigationHook),
      },
    }),
  );
  const { refresh } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hook state may change on another client while the app is backgrounded
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);
  const hooks = hooksForSection(query.data ?? [], props.hookScope);
  return (
    <SettingsSection title={`${props.projectLabel} · ${props.environmentLabel}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Refresh hooks for ${props.projectLabel}`}
        onPress={refresh}
        className="self-end px-4 py-3"
      >
        <Text className="text-foreground">Refresh hooks</Text>
      </Pressable>
      {props.hookScope === "all-projects" ? (
        <View className="gap-1 border-b border-border/50 px-4 py-3">
          <Text className="font-t3-medium text-foreground">Codex staged-write safeguard</Text>
          <Text className="text-sm text-foreground-muted">
            When staged changes are installed, T3 checks the manifest and original file hashes.
            Codex uses the permission mode selected for the chat.
          </Text>
          <Text className="pt-1 text-sm text-foreground-muted">
            Agents can draft hooks for all projects in this environment or for one project. You must
            review and approve each exact script and its hash before it can run. A provider-start
            script can require a T3-managed worktree by returning{" "}
            <Text className="font-t3-medium text-foreground">
              {'{ decision: "allow", enforcement: "managed-worktree" }'}
            </Text>
            . Turn-end scripts can block staged installation or request continuation.
          </Text>
          <Text className="pt-1 text-sm text-foreground-muted">
            Hooks cover supported T3 actions. They do not intercept native file writes, external
            Git, Notion, browser actions outside T3, or system process checks.
          </Text>
        </View>
      ) : null}
      {query.error ? (
        <Text className="p-4 text-danger">{query.error}</Text>
      ) : query.isPending ? (
        <Text className="p-4 text-foreground-muted">Loading hooks…</Text>
      ) : hooks.length === 0 ? (
        <Text className="p-4 text-foreground-muted">
          {props.hookScope === "all-projects"
            ? "No shared hooks yet. Agents can propose scripts; they stay inactive until you approve them."
            : "No project-specific hooks."}
        </Text>
      ) : (
        <View className="gap-3">
          {hooks.map((hook) => (
            <HookCard
              key={hook.id}
              environmentId={props.environmentId}
              projectId={props.projectId}
              hook={hook}
              refresh={query.refresh}
            />
          ))}
        </View>
      )}
    </SettingsSection>
  );
}

function HookCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly hook: HookDefinition;
  readonly refresh: () => void;
}) {
  const { hook } = props;
  const approve = useAtomCommand(hookApprove, {
    label: "approve hook draft",
    reportFailure: false,
  });
  const updateDraft = useAtomCommand(hookUpdateDraft, {
    label: "edit hook draft",
    reportFailure: false,
  });
  const setEnabled = useAtomCommand(hookSetEnabled, {
    label: "change hook status",
    reportFailure: false,
  });
  const [editing, setEditing] = useState(false);
  const [script, setScript] = useState(hook.script);
  const [pending, setPending] = useState(false);
  const hasScope = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const canApprove = useAtomValue(hookApprove.permissionAtom(props.environmentId)) && hasScope;
  const canEdit = useAtomValue(hookUpdateDraft.permissionAtom(props.environmentId)) && hasScope;
  const canToggle = useAtomValue(hookSetEnabled.permissionAtom(props.environmentId)) && hasScope;

  const showFailure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Alert.alert(title, String(squashAtomCommandFailure(result)));
    }
  };

  const save = async () => {
    if (
      !canEdit ||
      !readEnvironmentScope(props.environmentId, AuthSettingsWriteScope) ||
      pending ||
      script === hook.script
    )
      return;
    setPending(true);
    const result = await updateDraft({
      environmentId: props.environmentId,
      input: { projectId: props.projectId, hookId: hook.id, script },
    });
    setPending(false);
    showFailure("Could not save draft", result);
    if (result._tag === "Success") {
      setEditing(false);
      props.refresh();
    }
  };

  const reviewAndApprove = () => {
    if (
      !canApprove ||
      !readEnvironmentScope(props.environmentId, AuthSettingsWriteScope) ||
      pending ||
      editing
    )
      return;
    Alert.alert(
      "Approve this exact script?",
      `Event: ${EVENT_LABELS[hook.event]}\nScope: ${hook.scope === "all-projects" ? "all projects in this environment" : "this project"}\nSHA-256: ${hook.scriptSha256}\n\nReview the full script above. Approval activates and enables this exact version.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Approve",
          onPress: () => {
            if (!readEnvironmentScope(props.environmentId, AuthSettingsWriteScope)) {
              Alert.alert(
                "Could not approve hook",
                "This connection no longer grants settings write access.",
              );
              return;
            }
            setPending(true);
            void approve({
              environmentId: props.environmentId,
              input: {
                projectId: props.projectId,
                hookId: hook.id,
                reviewedSha256: hook.scriptSha256,
                reviewedEvent: hook.event,
                reviewedScope: hook.scope ?? "project",
              },
            }).then((result) => {
              setPending(false);
              showFailure("Could not approve hook", result);
              if (result._tag === "Success") props.refresh();
            });
          },
        },
      ],
    );
  };

  const toggle = async (enabled: boolean) => {
    if (!canToggle || !readEnvironmentScope(props.environmentId, AuthSettingsWriteScope) || pending)
      return;
    setPending(true);
    const result = await setEnabled({
      environmentId: props.environmentId,
      input: { projectId: props.projectId, hookId: hook.id, enabled },
    });
    setPending(false);
    showFailure("Could not update hook", result);
    if (result._tag === "Success") props.refresh();
  };

  return (
    <View className="gap-3 rounded-2xl border border-border/60 p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-t3-medium text-foreground">{hook.name}</Text>
          <Text className="text-sm text-foreground-muted">
            {EVENT_LABELS[hook.event]} ·{" "}
            {hook.scope === "all-projects" ? "All projects" : "This project"} ·{" "}
            {hook.status === "draft" ? "Needs review" : hook.enabled ? "Active" : "Disabled"}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {hookSummary(hook) ?? "No description provided. Review the script for its behavior."}
          </Text>
        </View>
        {hook.status === "active" ? (
          <Switch
            value={hook.enabled}
            disabled={!canToggle || pending}
            onValueChange={(value) => void toggle(value)}
            accessibilityLabel={`${hook.enabled ? "Disable" : "Enable"} ${hook.name}`}
          />
        ) : null}
      </View>
      <Text selectable className="text-xs text-foreground-muted">
        SHA-256 · {hook.scriptSha256}
      </Text>
      <TextInput
        accessibilityLabel={`${hook.name} script`}
        editable={hook.status === "draft" && editing && canEdit && !pending}
        multiline
        scrollEnabled
        selectTextOnFocus={false}
        value={editing ? script : hook.script}
        onChangeText={setScript}
        textAlignVertical="top"
        className="max-h-72 min-h-36 rounded-xl bg-subtle p-3 font-mono text-xs text-foreground"
      />
      {hook.status === "draft" ? (
        <View className="flex-row justify-end gap-2">
          {editing ? (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={pending}
                onPress={() => {
                  setScript(hook.script);
                  setEditing(false);
                }}
                className="rounded-full border border-border px-4 py-2"
              >
                <Text className="text-foreground">Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!canEdit || pending || script === hook.script}
                onPress={() => void save()}
                className="rounded-full bg-prominent px-4 py-2 disabled:opacity-50"
              >
                <Text className="text-prominent-foreground">
                  {pending ? "Saving…" : "Save draft"}
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={!canEdit || pending}
                onPress={() => setEditing(true)}
                className="rounded-full border border-border px-4 py-2 disabled:opacity-50"
              >
                <Text className="text-foreground">Edit draft</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Review and approve ${hook.name}`}
                disabled={!canApprove || pending}
                onPress={reviewAndApprove}
                className="rounded-full bg-prominent px-4 py-2 disabled:opacity-50"
              >
                <Text className="text-prominent-foreground">
                  {pending ? "Approving…" : "Review and approve"}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}
      {!hasScope ? (
        <Text className="text-xs text-foreground-muted">
          This connection does not grant settings write access.
        </Text>
      ) : null}
      {hook.status === "draft" && hasScope && !canApprove ? (
        <Text className="text-xs text-foreground-muted">
          Approval is unavailable until this connection permits hook changes.
        </Text>
      ) : null}
    </View>
  );
}
