import { useAtomValue } from "@effect/atom-react";
import {
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts/auth";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  UpstreamRollbackPoint,
  UpstreamRollbackPoints,
  UpstreamUpdateSource,
  UpstreamUpdateStatus,
} from "@t3tools/contracts/upstreamUpdates";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  buildUpstreamRollbackPrompt,
  buildUpstreamUpdatePrompt,
  upstreamRollbackThreadTitle,
  upstreamUpdateThreadTitle,
} from "@t3tools/shared/upstreamUpdatePrompt";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useState } from "react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { ensureLocalApi } from "../../localApi";
import { newMessageId, newThreadId } from "../../lib/utils";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import {
  upstreamUpdatesCached,
  upstreamUpdatesCheck,
  upstreamUpdatesRollbackPoints,
} from "../../state/upstreamUpdates";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import {
  behindBadge,
  canStartRollbackThread,
  canStartUpdateThread,
  featureDetail,
  isUpstreamStatusFresh,
  localDateStamp,
  mergeButtonLabel,
  providerRowText,
  rollbackConfirmMessage,
  rollbackPointDetail,
  rollbackPointLabel,
  rollbackPromptInput,
  rollbackSummary,
  startConfirmMessage,
  upstreamPromptInput,
  upstreamProviderRows,
  upstreamSummary,
  visibleFeatures,
} from "./UpstreamUpdatesSection.logic";

const todayStamp = () => localDateStamp(new Date());
const nowIso = () => new Date().toISOString();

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
  const gt = useGT();
  const resolveMessage = useMessages();
  const setting = useSearchableSetting();
  const navigate = useNavigate();
  const environment = useEnvironment(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projects = useProjects();
  const canCheck = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const canStart = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const checkUpstream = useAtomCommand(upstreamUpdatesCheck, { reportFailure: false });
  const readCachedStatus = useAtomCommand(upstreamUpdatesCached, { reportFailure: false });
  const listRollbackPoints = useAtomCommand(upstreamUpdatesRollbackPoints, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [status, setStatus] = useState<UpstreamUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [rollback, setRollback] = useState<UpstreamRollbackPoints | null>(null);
  const [listing, setListing] = useState(false);

  const projectFor = (source: UpstreamUpdateSource | null) =>
    source === null
      ? null
      : (projects.find(
          (candidate) =>
            candidate.environmentId === environmentId && candidate.id === source.projectId,
        ) ?? null);
  const project = projectFor(status?.source ?? null);
  const rollbackProject = projectFor(rollback?.source ?? null);
  const providerRows = upstreamProviderRows(
    providerInstanceEntriesFor(providers, settings, project?.id ?? null),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's stored status from the environment each time the section opens
  useEffect(() => {
    if (!canCheck) return;
    let cancelled = false;
    void readCachedStatus({ environmentId, input: {} }).then(async (result) => {
      if (cancelled || result._tag !== "Success") return;
      const cached = result.value;
      // A check the user started meanwhile is newer than the stored one.
      if (cached !== null) setStatus((current) => current ?? cached);
      if (cached !== null && isUpstreamStatusFresh(cached, Date.now())) return;
      // Missing or old: check again so a merge since the last automatic check shows up.
      setChecking(true);
      const fresh = await checkUpstream({ environmentId, input: {} });
      setChecking(false);
      if (cancelled) return;
      if (fresh._tag === "Success") setStatus(fresh.value);
    });
    return () => {
      cancelled = true;
    };
  }, [canCheck, checkUpstream, environmentId, readCachedStatus]);

  const check = async () => {
    if (checking) return;
    setChecking(true);
    const result = await checkUpstream({ environmentId, input: {} });
    setChecking(false);
    if (result._tag === "Success") {
      setStatus(result.value);
      setExpanded(false);
    } else if (!isAtomCommandInterrupted(result)) {
      reportFailure(m(msg("Could not check upstream")), squashAtomCommandFailure(result));
    }
  };

  /** Confirms, then opens a new thread in the source project with a fixed first message. */
  const launchThread = async (launch: {
    readonly project: NonNullable<typeof project>;
    readonly title: string;
    readonly prompt: string;
    readonly confirmMessage: string;
    readonly failureTitle: string;
  }) => {
    const modelSelection = scheduledTaskDefaultModel(
      { settings, providers, managedPolicy: environment?.serverConfig?.managedPolicy },
      launch.project,
    );
    if (modelSelection === null) {
      reportFailure(
        m(msg("No model available")),
        m(msg("Set up a provider and model, then try again.")),
      );
      return;
    }
    setStarting(true);
    const start = async () => {
      const confirmed = await ensureLocalApi().dialogs.confirm(launch.confirmMessage, {
        initialFocus: "cancel",
      });
      if (!confirmed) return;
      const threadId = newThreadId();
      const createdAt = nowIso();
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
            text: launch.prompt,
            attachments: [],
          },
          modelSelection,
          runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: launch.project.id,
              title: launch.title,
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
        reportFailure(launch.failureTitle, squashAtomCommandFailure(result));
      }
    };
    await start()
      .catch((error: unknown) => reportFailure(launch.failureTitle, error))
      .finally(() => setStarting(false));
  };

  const startUpdateThread = async () => {
    if (starting || status === null || project === null) return;
    const promptInput = upstreamPromptInput(status, providerRows, todayStamp());
    if (promptInput === null) return;
    await launchThread({
      project,
      title: upstreamUpdateThreadTitle(promptInput.date),
      prompt: buildUpstreamUpdatePrompt(promptInput),
      confirmMessage: startConfirmMessage(status),
      failureTitle: m(msg("Could not start the update thread")),
    });
  };

  const showRollbackPoints = async () => {
    if (listing) return;
    setListing(true);
    const result = await listRollbackPoints({ environmentId, input: {} });
    setListing(false);
    if (result._tag === "Success") {
      setRollback(result.value);
    } else if (!isAtomCommandInterrupted(result)) {
      reportFailure(m(msg("Could not list rollback points")), squashAtomCommandFailure(result));
    }
  };

  const startRollbackThread = async (point: UpstreamRollbackPoint) => {
    if (starting || rollback === null || rollbackProject === null) return;
    const promptInput = rollbackPromptInput(rollback, point, todayStamp());
    if (promptInput === null) return;
    await launchThread({
      project: rollbackProject,
      title: upstreamRollbackThreadTitle(point.tag),
      prompt: buildUpstreamRollbackPrompt(promptInput),
      confirmMessage: rollbackConfirmMessage(rollback, point),
      failureTitle: m(msg("Could not start the go-back thread")),
    });
  };

  const shownFeatures = status === null ? [] : visibleFeatures(status.features, expanded);
  const hiddenCount = status === null ? 0 : status.featureCount - shownFeatures.length;

  return (
    <SettingsSection id="upstream-updates" title={gt`Upstream updates`}>
      <SettingsRow
        {...setting("upstream-updates")}
        status={behindBadge(status, resolveMessage)}
        description={
          status === null ? (
            gt`Compares your T3 Code source checkout with upstream. The server checks on its own; nothing is merged until you start the update thread.`
          ) : (
            <T>
              <Var>{upstreamSummary(status, resolveMessage)}</Var> Checked{" "}
              <Var>
                <RelativeTime timestamp={status.checkedAt} />
              </Var>
              .
            </T>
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
              {checking ? gt`Checking…` : gt`Check now`}
            </Button>
            <Button
              size="sm"
              disabled={!canStartUpdateThread(status) || !canStart || starting || project === null}
              onClick={() => void startUpdateThread()}
            >
              {mergeButtonLabel(status, resolveMessage)}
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
                <span className="shrink-0 text-muted-foreground">
                  {featureDetail(feature, resolveMessage)}
                </span>
              </div>
            ))}
            {hiddenCount > 0 || expanded ? (
              <div>
                <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)}>
                  {expanded ? gt`Show fewer` : gt`Show all ${{ count: status.features.length }}`}
                </Button>
                {status.featureCount > status.features.length ? (
                  <span className="text-muted-foreground">
                    {" "}
                    {gt`${{ count: status.featureCount - status.features.length }} smaller features not listed.`}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </SettingsRow>
      <SettingsRow
        title={gt`Go back`}
        description={
          rollback === null ? (
            gt`Go back to a rollback point the update thread made before an earlier merge. Listing is read-only; going back starts a thread that asks first.`
          ) : (
            <T>
              <Var>{rollbackSummary(rollback, resolveMessage)}</Var> Listed{" "}
              <Var>
                <RelativeTime timestamp={rollback.checkedAt} />
              </Var>
              .
            </T>
          )
        }
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={listing || !canCheck}
            onClick={() => void showRollbackPoints()}
          >
            {listing ? gt`Loading…` : rollback === null ? gt`Go back…` : gt`Refresh list`}
          </Button>
        }
      >
        {rollback !== null && rollback.points.length > 0 ? (
          <div className="mt-3 flex flex-col gap-1.5 text-xs">
            {rollback.points.map((point) => (
              <div key={point.tag} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate">
                  {rollbackPointLabel(point)}
                  <span className="text-muted-foreground">
                    {" "}
                    {rollbackPointDetail(point, resolveMessage)}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !canStartRollbackThread(rollback, point) ||
                    !canStart ||
                    starting ||
                    rollbackProject === null
                  }
                  onClick={() => void startRollbackThread(point)}
                >
                  <T>Go back</T>
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsRow>
      {providerRows.map((row) => (
        <SettingsRow
          key={row.instanceId}
          title={row.label}
          description={providerRowText(row)}
          status={row.behind ? gt`Update available` : undefined}
        />
      ))}
    </SettingsSection>
  );
}
