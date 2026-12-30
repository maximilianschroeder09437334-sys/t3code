import type { EnvironmentThreadShell } from "./models.ts";
import { surveyRootRequestId } from "./pendingUserInput.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { workflowInlinePlain } from "../workflows.ts";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";

export type HomeNotificationEvent = {
  readonly kind: "needs" | "done";
  readonly body: string;
  readonly runId: string;
  readonly requestId?: string | null;
  readonly followsWait?: boolean;
};

function requestFromAskKey(key: string | null | undefined) {
  if (!key?.startsWith("request-")) return null;
  const end = key.lastIndexOf(":");
  return end > "request-".length ? surveyRootRequestId(key.slice("request-".length, end)) : null;
}

function relayPhase(thread: EnvironmentThreadShell) {
  // The phone only receives the child's wait kind. Either kind holds the card
  // in attention regardless of the parent's own phase.
  if (thread.pendingSubagentRequest != null)
    return thread.pendingSubagentRequest === "user_input"
      ? "waiting_for_input"
      : "waiting_for_approval";
  return projectThreadAwarenessV2({
    notificationsOnly: true,
    environmentId: thread.environmentId,
    thread: thread.source,
    project: { title: "" },
  })?.phase;
}

function relayWasWaiting(thread: EnvironmentThreadShell) {
  const phase = relayPhase(thread);
  return phase === "waiting_for_input" || phase === "waiting_for_approval";
}

function completedWhileSnoozed(thread: EnvironmentThreadShell): boolean {
  const completedAt = thread.latestRun?.completedAt;
  return (
    completedAt != null &&
    (thread.snoozedAt == null || Date.parse(completedAt) >= Date.parse(thread.snoozedAt)) &&
    effectiveSnoozed(thread, { now: completedAt })
  );
}

export function directPushCoversHomeAsk(
  thread: EnvironmentThreadShell,
  event: HomeNotificationEvent,
): boolean {
  return (
    event.requestId != null ||
    thread.homeAskKey == null ||
    thread.homeAskKey.startsWith("guest-") ||
    thread.source?.status !== "completed" ||
    !completedWhileSnoozed(thread)
  );
}

// With the card enabled Connect only alerts on entering a wait. A report
// can be covered by its completion alert, but a guest message has no relay phase.
export function relayCoversHomeAsk(
  thread: EnvironmentThreadShell,
  event: HomeNotificationEvent,
  notifyOnCompletion: boolean | null,
  transitionsOnly = true,
): boolean {
  if (event.requestId != null) return !transitionsOnly || !event.followsWait;
  if (
    notifyOnCompletion !== true ||
    thread.homeAskKey == null ||
    thread.homeAskKey.startsWith("guest-") ||
    thread.source?.status !== "completed"
  )
    return false;
  return !completedWhileSnoozed(thread) && relayPhase(thread) === "completed";
}

/** Recheck after the OS permission lookup in case quiet mode changed during the request. */
export async function scheduleHomeNotification(
  event: HomeNotificationEvent,
  notifyOnCompletion: () => boolean | null,
  getPermission: () => Promise<{ readonly granted: boolean }>,
  schedule: () => Promise<string>,
  pushCoversEvent: () => boolean = () => false,
): Promise<void> {
  // A registration completed during permission lookup cannot cover an earlier finish.
  const allowed = () =>
    event.kind === "needs" ? !pushCoversEvent() : notifyOnCompletion() === true;
  if (event.kind === "done" && pushCoversEvent()) return;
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

function askIdentity(key: string): string {
  const request = requestFromAskKey(key);
  return request === null ? key : `request-${request}`;
}

function askWasRead(thread: EnvironmentThreadShell) {
  return (
    thread.homeAskKey != null &&
    thread.homeAskReadKey != null &&
    askIdentity(thread.homeAskKey) === askIdentity(thread.homeAskReadKey)
  );
}

const HISTORY_KEY = "t3code.home.open-asks";

/** Save only identities. A reconnect may start with an empty list before any shell arrives. */
export function createHomeNotificationTracker(storage: {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
}) {
  const wakePrefix = "\u0000wake:";
  const seen = new Map<string, string[]>();
  try {
    const saved: unknown = JSON.parse(storage.getItemSync(HISTORY_KEY) ?? "[]");
    if (Array.isArray(saved)) {
      for (const row of saved) {
        if (Array.isArray(row) && typeof row[0] === "string" && Array.isArray(row[1])) {
          seen.set(
            row[0],
            row[1].filter((id): id is string => typeof id === "string"),
          );
        }
      }
    }
  } catch {
    // Continue with in-memory deduplication if device storage is unavailable.
  }
  let previous = new Map<
    string,
    { event: HomeNotificationEvent | null; thread: EnvironmentThreadShell }
  >();
  return (threads: ReadonlyArray<EnvironmentThreadShell>, now: number) => {
    const next: typeof previous = new Map();
    const alerts: Array<{ thread: EnvironmentThreadShell; event: HomeNotificationEvent }> = [];
    const environments = new Set<string>();
    let changed = false;
    for (const thread of threads) {
      environments.add(thread.environmentId);
      const key = `${thread.environmentId}\u0001${thread.id}`;
      const event = classifyHomeThreadNotification(thread, now);
      const prior = previous.get(key);
      next.set(key, { event, thread });
      const ask =
        thread.homeNeedsYou && thread.homeAskKey && thread.deletedAt == null
          ? askIdentity(thread.homeAskKey)
          : null;
      const history = seen.get(key);
      const known = ask !== null && history?.includes(ask);
      // Pending wakes share the persisted thread entry but never count as seen asks.
      const wake = wakePrefix + ask;
      const deferred = ask !== null && history?.includes(wake) === true;
      if (ask === null) {
        if (seen.delete(key)) changed = true;
      } else {
        const hidden = thread.source?.homeOtherAskKeys ?? [];
        const open =
          history?.filter(
            (id) =>
              id === ask ||
              (id !== wake &&
                hidden.some(
                  (other) =>
                    (id.startsWith(wakePrefix) ? id.slice(wakePrefix.length) : id) ===
                    (other.startsWith("request-")
                      ? `request-${surveyRootRequestId(other.slice("request-".length))}`
                      : other),
                )),
          ) ?? [];
        const snoozed =
          thread.snoozedUntil != null &&
          effectiveSnoozed(thread, { now: DateTime.formatIso(DateTime.makeUnsafe(now)) });
        const defer =
          !known &&
          !askWasRead(thread) &&
          event === null &&
          (deferred || (snoozed && prior !== undefined));
        const remember = !known && !defer && (!prior || event !== null || askWasRead(thread));
        if (defer) open.push(wake);
        if (remember) open.push(ask);
        if (open.length !== (history?.length ?? 0) || open.some((id, i) => id !== history?.[i])) {
          if (open.length === 0) seen.delete(key);
          else seen.set(key, open);
          changed = true;
        }
      }
      if (event === null || known || (!prior && !deferred)) continue;
      if (ask !== null || isNewHomeNotificationEntry(prior?.event ?? null, event, true)) {
        alerts.push({
          thread,
          event:
            event.requestId == null
              ? event
              : { ...event, followsWait: prior !== undefined && relayWasWaiting(prior.thread) },
        });
      }
    }
    for (const key of seen.keys()) {
      if (!next.has(key) && environments.has(key.slice(0, key.indexOf("\u0001")))) {
        // A partial reconnect can bring back a sibling before the pending thread.
        // Wait for that thread's own shell to show a read, removal or replacement.
        if (seen.get(key)?.some((id) => id.startsWith(wakePrefix))) continue;
        seen.delete(key);
        changed = true;
      }
    }
    previous = next;
    if (changed) {
      try {
        storage.setItemSync(HISTORY_KEY, JSON.stringify([...seen]));
      } catch {
        // A failed save must not prevent scheduling.
      }
    }
    return alerts;
  };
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
  if (
    thread.snoozedUntil != null &&
    effectiveSnoozed(thread, { now: DateTime.formatIso(DateTime.makeUnsafe(now)) })
  )
    return null;
  // An ask marked as read stays quiet until the thread posts a new one.
  if (askWasRead(thread)) return null;
  const requestId = requestFromAskKey(thread.homeAskKey);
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
