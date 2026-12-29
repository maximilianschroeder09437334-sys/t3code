import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { surveyRootRequestId } from "@t3tools/client-runtime/state/pending-user-input";
import { workflowInlinePlain } from "@t3tools/client-runtime/workflows";

export type HomeNotificationEvent = {
  readonly kind: "needs" | "done";
  readonly body: string;
  readonly runId: string;
  readonly requestId?: string | null;
};

function requestFromAskKey(key: string | null | undefined) {
  if (!key?.startsWith("request-")) return null;
  const end = key.lastIndexOf(":");
  return end > "request-".length ? surveyRootRequestId(key.slice("request-".length, end)) : null;
}

/** Recheck after the OS permission lookup in case quiet mode changed during the request. */
export async function scheduleHomeNotification(
  event: HomeNotificationEvent,
  notifyOnCompletion: () => boolean | null,
  getPermission: () => Promise<{ readonly granted: boolean }>,
  schedule: () => Promise<string>,
  pushCoversRequest: () => boolean = () => false,
): Promise<void> {
  const allowed = () =>
    event.kind === "needs"
      ? event.requestId == null || !pushCoversRequest()
      : notifyOnCompletion() === true;
  if (!allowed() || !(await getPermission()).granted || !allowed()) return;
  await schedule();
}

export function isNewHomeNotificationEntry(
  previous: HomeNotificationEvent | null,
  next: HomeNotificationEvent | null,
  hasPreviousSnapshot: boolean,
): boolean {
  if (!hasPreviousSnapshot || next === null) return false;
  if (next.kind === "needs")
    return (
      previous?.kind !== "needs" ||
      (next.requestId != null && previous.requestId !== next.requestId)
    );
  return previous?.kind !== "done" || previous.runId !== next.runId;
}

export function classifyHomeThreadNotification(
  thread: EnvironmentThreadShell,
  now: number,
): HomeNotificationEvent | null {
  if (
    thread.archivedAt !== null ||
    thread.deletedAt != null ||
    thread.settledOverride === "settled" ||
    thread.lineage.relationshipToParent === "subagent" ||
    thread.lineage.sideChat === true
  )
    return null;
  if (thread.snoozedUntil != null && Date.parse(thread.snoozedUntil) > now) return null;
  // An ask marked as read stays quiet until the thread posts a new one.
  if (thread.homeAskKey != null && thread.homeAskReadKey === thread.homeAskKey) return null;
  const requestId = requestFromAskKey(thread.homeAskKey);
  if (requestId !== null && requestId === requestFromAskKey(thread.homeAskReadKey)) return null;
  const runId = thread.latestRun?.runId ?? thread.id;
  if (thread.homeNeedsYou || thread.homeDashboardSection === "needs") {
    return {
      kind: "needs",
      requestId,
      body: thread.homeAskText ? workflowInlinePlain(thread.homeAskText) : "Needs you",
      runId,
    };
  }
  const firstStep = thread.homeFirstNextStep ?? "";
  const handedOff = /^T3:\s+\[[^\]]+\]\(https:\/\/app\.t3\.codes\/threads\/[^)]+\):/iu.test(
    firstStep,
  );
  const waiting =
    firstStep.startsWith("T3: WAIT on ") ||
    thread.blockedOnThreadWait === true ||
    thread.homeAutoWaitActive === true;
  if (
    thread.homeDashboardSection === "done" &&
    thread.latestRun?.status === "completed" &&
    !waiting &&
    !handedOff &&
    thread.homeHandedOff !== true &&
    (thread.pendingBackgroundTasks?.length ?? 0) === 0
  )
    return { kind: "done", body: `Done: ${thread.homeDoneText ?? "Task finished"}`, runId };
  return null;
}
