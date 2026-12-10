import { useAtomValue } from "@effect/atom-react";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AuthSettingsWriteScope,
  supportedHookEvents,
  type HookDefinition,
  type ProjectId,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useSettingsScope } from "./SettingsScopeContext";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { resolveHookSetupConfiguration } from "./hookSetup";
import { hookSummary } from "@t3tools/shared/hookSummary";
import {
  hookEnvironmentRepresentatives,
  hookProjectsForScope,
  hooksInScope,
  visibleHookProjects,
} from "./hookProjects";
import { useEnvironmentQuery } from "~/state/query";
import { hooksList, hookApprove, hookSetEnabled, hookUpdateDraft } from "~/state/hooks";
import { readEnvironmentScope } from "~/state/session";
import { requestConfirmDialog } from "~/confirmDialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Switch } from "../ui/switch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useComposerDraftStore } from "~/composerDraftStore";
import { newMessageId, newThreadId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentServerConfigsAtom } from "~/state/server";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";

const hookSetupPrompt = (scope: "all-projects" | "project", supportsNavigation: boolean) =>
  `Help the user create a hook. Use the t3-hook-authoring skill if available. Begin by asking what the hook should do and when it should run; ask only the questions needed to define its behavior and scope. The user started this setup from the ${scope === "all-projects" ? "all-projects section, so default to all projects in this environment" : "project-specific section, so default to this project"}; change scope if they request it. Available events are before T3-managed file writes, before a provider starts, at turn end, before a T3-managed branch push, before a T3 preview_act action${supportsNavigation ? ", and before explicit T3 browser navigation" : ""}. The browser-action event supplies recoveryRequired, statusChecked, and snapshotChecked; its failure tracking resets on server restart.${supportsNavigation ? " The browser-navigation event supplies only the destination origin and does not cover redirects, page clicks, evaluation, or external browsers." : ""} At turn end a script may return continueWork: true when input.payload.firstNextStepOwner is codex; T3 preserves staged files and respects Stop, requests, queued messages and a retry limit. This does not prove completion. These hooks do not intercept arbitrary shell commands or native file writes; do not suggest unsupported triggers as available. Start the script with a single-line comment beginning // Description: and explain its behavior and important limits in plain English. Once the user has described the desired behavior, use the T3 hook draft tool to propose an inactive script with the requested scope. Explain the complete script, event, scope, and exact SHA-256 and direct the user to Hooks and safeguards to review and approve it. Never approve, enable, or replace a hook on the user's behalf. Do not change existing hooks. If the tool or permissions are unavailable, explain the actual limitation.`;

const EVENT_LABELS: Readonly<Record<HookDefinition["event"], string>> = {
  before_file_write: "Before T3 file write",
  before_provider_turn_start: "Before provider starts",
  turn_end: "After agent turn",
  before_github_push: "Before T3 branch push",
  before_browser_action: "Before T3 preview_act action",
  before_browser_navigation: "Before T3 browser navigation",
};

export function HooksSettingsPanel() {
  const { scope, groups } = useSettingsScope();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const supportedFor = (environmentId: SidebarProjectGroupMember["environmentId"]) =>
    supportedHookEvents(
      serverConfigs.get(environmentId)?.environment.capabilities.hookBrowserNavigation === true,
    );
  const projects = hookProjectsForScope(scope, groups);
  const visibleProjects = visibleHookProjects(scope, groups, projects);
  const environments = hookEnvironmentRepresentatives([...visibleProjects, ...projects]);

  if (projects.length === 0) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="hooks-manager" title="Hooks and safeguards">
          <SettingsRow
            title={scope.kind === "unavailable" ? "Selection unavailable" : "No projects available"}
            description={
              scope.kind === "unavailable"
                ? scope.message
                : "Add or reconnect a project to view its hooks."
            }
            role="status"
          />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  return (
    <SettingsPageContainer>
      {environments.map((project, index) => (
        <HookProjectPanel
          key={`environment:${project.environmentId}`}
          project={project}
          supportedEvents={supportedFor(project.environmentId)}
          sectionId={index === 0 ? "hooks-manager" : `hooks-manager-${index}`}
          showIntro={index === 0}
          panelScope="all-projects"
          onChanged={() => {
            for (const member of projects) {
              if (member.environmentId === project.environmentId) {
                appAtomRegistry.refresh(
                  hooksList({
                    environmentId: member.environmentId,
                    input: {
                      projectId: member.id,
                      supportedEvents: supportedFor(member.environmentId),
                    },
                  }),
                );
              }
            }
          }}
        />
      ))}
      {visibleProjects.map((project, index) => (
        <HookProjectPanel
          key={`project:${project.physicalProjectKey}`}
          project={project}
          supportedEvents={supportedFor(project.environmentId)}
          sectionId={`hooks-project-${index}`}
          showIntro={false}
          panelScope="project"
          onChanged={() => {
            for (const member of projects) {
              if (member.environmentId === project.environmentId) {
                appAtomRegistry.refresh(
                  hooksList({
                    environmentId: member.environmentId,
                    input: {
                      projectId: member.id,
                      supportedEvents: supportedFor(member.environmentId),
                    },
                  }),
                );
              }
            }
          }}
        />
      ))}
    </SettingsPageContainer>
  );
}

function HookProjectPanel({
  project,
  supportedEvents,
  panelScope,
  onChanged,
  sectionId,
  showIntro,
}: {
  project: SidebarProjectGroupMember;
  supportedEvents: ReturnType<typeof supportedHookEvents>;
  panelScope: "all-projects" | "project";
  onChanged: () => void;
  sectionId: string;
  showIntro: boolean;
}) {
  const navigate = useNavigate();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [startingHook, setStartingHook] = useState(false);
  const hookStartInFlight = useRef(false);
  const environmentId = project.environmentId;
  const projectId = project.id as ProjectId;
  const listAtom =
    environmentId !== undefined && projectId !== undefined
      ? hooksList({ environmentId, input: { projectId, supportedEvents } })
      : null;
  const query = useEnvironmentQuery(listAtom);
  const approve = useAtomCommand(hookApprove, "approve hook draft");
  const setEnabled = useAtomCommand(hookSetEnabled, "change hook status");
  const updateDraft = useAtomCommand(hookUpdateDraft, "edit hook draft");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftScript, setDraftScript] = useState("");

  const startHookSetup = async () => {
    if (!project || hookStartInFlight.current) return;
    hookStartInFlight.current = true;
    setStartingHook(true);
    try {
      const config = appAtomRegistry.get(environmentServerConfigsAtom).get(project.environmentId);
      if (!config) throw new Error("Reconnect the selected environment and try again.");
      const drafts = useComposerDraftStore.getState();
      const existingDraft = drafts.getDraftSessionByProjectRef(
        scopeProjectRef(project.environmentId, project.id),
      );
      const composer = existingDraft ? drafts.getComposerDraft(existingDraft.draftId) : null;
      const draftSelection =
        composer?.modelSelectionExplicit && composer.activeProvider
          ? (composer.modelSelectionByProvider[composer.activeProvider] ?? null)
          : null;
      const { modelSelection, runtimeMode } = resolveHookSetupConfiguration({
        draftSelection,
        project,
        settings: config.settings,
        providers: config.providers,
        stickyProvider: drafts.stickyActiveProvider,
        stickySelection: drafts.stickyActiveProvider
          ? drafts.stickyModelSelectionByProvider[drafts.stickyActiveProvider]
          : undefined,
      });
      const threadId = newThreadId();
      const createdAt = new Date().toISOString();
      const title = "Create a hook";
      const result = await startTurn({
        environmentId: project.environmentId,
        input: {
          threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: hookSetupPrompt(
              panelScope,
              supportedEvents.includes("before_browser_navigation"),
            ),
            attachments: [],
          },
          modelSelection,
          runtimeMode,
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection,
              runtimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return;
        throw squashAtomCommandFailure(result);
      }
      try {
        await navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(project.environmentId, threadId)),
        });
      } catch {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: "Hook setup started",
            description:
              "The chat started but could not be opened. Find Create a hook in the sidebar.",
          }),
        );
      }
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not start hook setup",
          description: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      hookStartInFlight.current = false;
      setStartingHook(false);
    }
  };

  const act = async (hook: HookDefinition, action: "approve" | "toggle") => {
    if (environmentId === undefined || projectId === undefined || busyId !== null) return;
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Hook access denied",
          description: "This environment does not grant settings write access.",
        }),
      );
      return;
    }
    if (action === "approve") {
      const confirmed = await requestConfirmDialog(
        `Approve this exact script for ${hook.scope === "all-projects" ? "all projects in this environment" : "this project"}? SHA-256: ${hook.scriptSha256}`,
      );
      if (!confirmed) return;
    }
    setBusyId(hook.id);
    const result =
      action === "approve"
        ? await approve({
            environmentId,
            input: {
              projectId,
              hookId: hook.id,
              reviewedSha256: hook.scriptSha256,
              reviewedEvent: hook.event,
              reviewedScope: hook.scope ?? "project",
            },
          })
        : await setEnabled({
            environmentId,
            input: { projectId, hookId: hook.id, enabled: !hook.enabled },
          });
    setBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: action === "approve" ? "Could not approve hook" : "Could not update hook",
          description: String(squashAtomCommandFailure(result)),
        }),
      );
      return;
    }
    onChanged();
  };

  const saveDraft = async (hook: HookDefinition) => {
    if (environmentId === undefined || projectId === undefined || busyId !== null) return;
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Hook access denied",
          description: "This environment does not grant settings write access.",
        }),
      );
      return;
    }
    setBusyId(hook.id);
    const result = await updateDraft({
      environmentId,
      input: { projectId, hookId: hook.id, script: draftScript },
    });
    setBusyId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not save hook draft",
          description: String(squashAtomCommandFailure(result)),
        }),
      );
      return;
    }
    setEditingId(null);
    onChanged();
  };

  const hooks = hooksInScope(query.data ?? [], panelScope).filter((hook) => {
    const needle = search.trim().toLowerCase();
    return (
      needle.length === 0 ||
      hook.name.toLowerCase().includes(needle) ||
      (hookSummary(hook)?.toLowerCase().includes(needle) ?? false) ||
      EVENT_LABELS[hook.event].toLowerCase().includes(needle) ||
      hook.status.includes(needle) ||
      hook.scriptSha256.includes(needle)
    );
  });

  return (
    <SettingsSection
      id={sectionId}
      title={
        panelScope === "all-projects"
          ? `All projects · ${project.environmentLabel ?? "Environment"}`
          : `${project.title} · ${project.environmentLabel ?? "Environment"}`
      }
      headerAction={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Input
            aria-label="Search hooks"
            placeholder="Search hooks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full sm:w-48"
          />
          <Button size="sm" disabled={startingHook} onClick={() => void startHookSetup()}>
            {startingHook ? "Starting…" : "Add new hook"}
          </Button>
        </div>
      }
    >
      {showIntro ? (
        <SettingsRow
          title="Codex staged-write safeguard"
          description={
            <>
              When staged changes are installed, T3 checks the manifest and original file hashes.
              Codex uses the permission mode selected for the chat.
              <span className="mt-2 block">
                Agents can draft hooks. You must review and approve each exact script and its hash
                before it can run. Descriptions summarize the script; the script controls what
                happens.
              </span>
              <span className="mt-2 block">
                Hooks cover supported T3 actions. They do not intercept native file writes, external
                Git, Notion, browser actions outside T3, or system process checks.
              </span>
            </>
          }
          role="status"
        />
      ) : null}
      {query.error !== null ? (
        <SettingsRow
          title="Hooks could not be loaded"
          description={query.error}
          control={
            <Button variant="outline" size="sm" onClick={query.refresh}>
              Retry
            </Button>
          }
          role="alert"
        />
      ) : query.isPending ? (
        <SettingsRow
          title="Loading hooks"
          description="Reading this project's hook registry."
          role="status"
        />
      ) : hooks.length === 0 ? (
        <SettingsRow
          title={search.trim() ? "No matching hooks" : "No hooks yet"}
          description={
            search.trim()
              ? "Try another name, event, status, or script hash."
              : panelScope === "all-projects"
                ? "No hooks for all projects in this environment yet."
                : "No hooks specific to this project yet. All-project hooks appear above."
          }
          role="status"
        />
      ) : (
        <div className="divide-y divide-border/50 rounded-xl border border-border/60">
          {hooks.map((hook) => (
            <article key={hook.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="font-medium">{hook.name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {EVENT_LABELS[hook.event]} ·{" "}
                    {hook.scope === "all-projects" ? "All projects" : "This project"} ·{" "}
                    {hook.status === "draft"
                      ? "Needs review"
                      : hook.enabled
                        ? "Active"
                        : "Disabled"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {hookSummary(hook) ??
                      "No description provided. Review the script for its behavior."}
                  </p>
                </div>
                {hook.status === "draft" ? (
                  <Button
                    size="sm"
                    disabled={busyId !== null || editingId === hook.id}
                    onClick={() => void act(hook, "approve")}
                  >
                    {busyId === hook.id ? "Approving…" : "Review and approve"}
                  </Button>
                ) : (
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm text-muted-foreground">
                      {hook.enabled ? "Enabled" : "Disabled"}
                    </span>
                    <Switch
                      checked={hook.enabled}
                      disabled={busyId !== null}
                      onCheckedChange={() => void act(hook, "toggle")}
                      aria-label={`${hook.enabled ? "Disable" : "Enable"} ${hook.name}`}
                    />
                  </div>
                )}
              </div>
              <p className="break-all text-xs text-muted-foreground">
                SHA-256 · {hook.scriptSha256}
              </p>
              {hook.status === "draft" ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    Review the script and hash. Approval applies only to this exact version.
                  </p>
                  {editingId === hook.id ? (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={busyId !== null || draftScript === hook.script}
                        onClick={() => void saveDraft(hook)}
                      >
                        {busyId === hook.id ? "Saving…" : "Save draft"}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => {
                        setDraftScript(hook.script);
                        setEditingId(hook.id);
                      }}
                    >
                      Edit draft
                    </Button>
                  )}
                </div>
              ) : null}
              {editingId === hook.id ? (
                <Textarea
                  aria-label={`Edit ${hook.name} script`}
                  value={draftScript}
                  onChange={(event) => setDraftScript(event.target.value)}
                  className="min-h-56 font-mono text-xs leading-relaxed"
                />
              ) : (
                <details open={hook.status === "draft" ? true : undefined}>
                  <summary className="cursor-pointer text-sm text-muted-foreground">
                    View script
                  </summary>
                  <pre className="mt-2 max-h-72 overflow-auto rounded-md border border-border/60 bg-muted/30 p-3 font-mono text-xs leading-relaxed">
                    <code>{hook.script}</code>
                  </pre>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </SettingsSection>
  );
}
