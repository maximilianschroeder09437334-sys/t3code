import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { surveyRootRequestId } from "@t3tools/client-runtime/state/pending-user-input";
import { workflowInlinePlain } from "@t3tools/client-runtime/workflows";

export type HomeNotificationEvent = {
  readonly kind: "needs" | "done";
  readonly body: string;
  readonly runId: string;
  readonly askKey?: string | null;
};

/** Recheck after the OS permission lookup in case quiet mode changed during the request. */
export async function scheduleHomeNotification(
  event: HomeNotificationEvent,
  notifyOnCompletion: () => boolean | null,
  getPermission: () => Promise<{ readonly granted: boolean }>,
  schedule: () => Promise<string>,
): Promise<void> {
  const allowed = () => event.kind === "needs" || notifyOnCompletion() === true;
  if (!allowed() || !(await getPermission()).granted || !allowed()) return;
  await schedule();
}

export function isNewHomeNotificationEntry(
  previous: HomeNotificationEvent | null,
  next: HomeNotificationEvent | null,
  hasPreviousSnapshot: boolean,
): boolean {
  if (!hasPreviousSnapshot || next === null) return false;
  if (next.kind === "needs") {
    return previous?.kind !== "needs" || (next.askKey != null && previous.askKey !== next.askKey);
  }
  return previous?.kind !== "done" || previous.runId !== next.runId;
}

/** `<scope>:<text hash>`, where a waiting copy's scope counts as the question it replaced. */
function rootAskKey(key: string | null | undefined): string | null {
  if (key == null) return null;
  const hashAt = key.lastIndexOf(":");
  return hashAt < 0 ? key : surveyRootRequestId(key.slice(0, hashAt)) + key.slice(hashAt);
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
  const askKey = rootAskKey(thread.homeAskKey);
  if (askKey !== null && rootAskKey(thread.homeAskReadKey) === askKey) return null;
  const runId = thread.latestRun?.runId ?? thread.id;
  if (thread.homeNeedsYou || thread.homeDashboardSection === "needs") {
    return {
      kind: "needs",
      askKey,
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
