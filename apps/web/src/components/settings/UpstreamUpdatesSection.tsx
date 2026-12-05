import { useAtomValue } from "@effect/atom-react";
import {
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  clampManagedRuntimeMode,
  type EnvironmentId,
  type UpstreamUpdateStatus,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  buildUpstreamUpdatePrompt,
  upstreamUpdateThreadTitle,
} from "@t3tools/shared/upstreamUpdatePrompt";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { newMessageId, newThreadId } from "../../lib/utils";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { upstreamUpdatesCheck } from "../../state/upstreamUpdates";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { searchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { scheduledTaskDefaultModel } from "./scheduledTasksSettings.logic";
import {
  canStartUpdateThread,
  featureDetail,
  localDateStamp,
  providerRowText,
  startConfirmMessage,
  upstreamPromptInput,
  upstreamProviderRows,
  upstreamSummary,
  visibleFeatures,
} from "./UpstreamUpdatesSection.logic";

function reportFailure(title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : String(error),
    }),
  );
}

/** Checks the T3 Code source checkout against upstream and starts, on request, the thread that merges it. */
export function UpstreamUpdatesSection() {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) return null;
  return <UpstreamUpdatesRows environmentId={environmentId} />;
}

function UpstreamUpdatesRows({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const navigate = useNavigate();
  const environment = useEnvironment(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projects = useProjects();
  const canCheck = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const canStart = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const checkUpstream = useAtomCommand(upstreamUpdatesCheck, { reportFailure: false });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [status, setStatus] = useState<UpstreamUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const project =
    status?.source == null
      ? null
      : (projects.find(
          (candidate) =>
            candidate.environmentId === environmentId && candidate.id === status.source?.projectId,
        ) ?? null);
  const providerRows = upstreamProviderRows(
    providerInstanceEntriesFor(providers, settings, project?.id ?? null),
  );

  const check = async () => {
    if (checking) return;
    setChecking(true);
    const result = await checkUpstream({ environmentId, input: {} });
    setChecking(false);
    if (result._tag === "Success") {
      setStatus(result.value);
      setExpanded(false);
    } else if (!isAtomCommandInterrupted(result)) {
      reportFailure("Could not check upstream", squashAtomCommandFailure(result));
    }
  };

  const startUpdateThread = async () => {
    if (starting || status === null || project === null) return;
    const promptInput = upstreamPromptInput(status, providerRows, localDateStamp(new Date()));
    if (promptInput === null) return;
    const modelSelection = scheduledTaskDefaultModel(
      settings,
      project,
      providerInstanceEntriesFor(providers, settings, project.id),
    );
    if (modelSelection === null) {
      reportFailure("No model available", "Set up a provider and model, then try again.");
      return;
    }
    setStarting(true);
    try {
      const confirmed = await ensureLocalApi().dialogs.confirm(startConfirmMessage(status), {
        initialFocus: "cancel",
      });
      if (!confirmed) return;
      const threadId = newThreadId();
      const title = upstreamUpdateThreadTitle(promptInput.date);
      const createdAt = new Date().toISOString();
      const runtimeMode =
        clampManagedRuntimeMode(environment?.serverConfig?.managedPolicy, "full-access") ??
        "full-access";
      const result = await startThreadTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: buildUpstreamUpdatePrompt(promptInput),
            attachments: [],
          },
          modelSelection,
          runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection,
              runtimeMode,
              interactionMode: DEFAULT_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag === "Success") {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
        });
      } else if (!isAtomCommandInterrupted(result)) {
        reportFailure("Could not start the update thread", squashAtomCommandFailure(result));
      }
    } catch (error) {
      reportFailure("Could not start the update thread", error);
    } finally {
      setStarting(false);
    }
  };

  const shownFeatures = status === null ? [] : visibleFeatures(status.features, expanded);
  const hiddenCount = status === null ? 0 : status.featureCount - shownFeatures.length;

  return (
    <SettingsSection id="upstream-updates" title="Upstream updates">
      <SettingsRow
        {...searchableSetting("upstream-updates")}
        description={
          status === null ? (
            "Compares your T3 Code source checkout with upstream. Nothing runs until you start the update thread."
          ) : (
            <>
              {upstreamSummary(status)} Checked <RelativeTime timestamp={status.checkedAt} />.
            </>
          )
        }
        control={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={checking || !canCheck}
              onClick={() => void check()}
            >
              {checking ? "Checking…" : "Check now"}
            </Button>
            <Button
              size="sm"
              disabled={!canStartUpdateThread(status) || !canStart || starting || project === null}
              onClick={() => void startUpdateThread()}
            >
              Start update thread
            </Button>
          </div>
        }
      >
        {status !== null && shownFeatures.length > 0 ? (
          <div className="mt-3 flex flex-col gap-1.5 text-xs">
            {shownFeatures.map((feature) => (
              <div key={feature.key} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  {feature.title}
                  {feature.prNumber === null ? "" : ` (#${feature.prNumber})`}
                </span>
                <span className="shrink-0 text-muted-foreground">{featureDetail(feature)}</span>
              </div>
            ))}
            {hiddenCount > 0 || expanded ? (
              <div>
                <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)}>
                  {expanded ? "Show fewer" : `Show all ${status.features.length}`}
                </Button>
                {status.featureCount > status.features.length ? (
                  <span className="text-muted-foreground">
                    {" "}
                    {status.featureCount - status.features.length} smaller features not listed.
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </SettingsRow>
      {providerRows.map((row) => (
        <SettingsRow
          key={row.instanceId}
          title={row.label}
          description={providerRowText(row)}
          status={row.behind ? "Update available" : undefined}
        />
      ))}
    </SettingsSection>
  );
}
