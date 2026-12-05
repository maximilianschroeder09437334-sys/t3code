import type {
  EnvironmentId,
  ThreadId,
  UserInputDraftAnswer,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts";

/** Typing is pushed once the field has been quiet this long; option taps go out at once. */
export const USER_INPUT_NOTE_DEBOUNCE_MS = 300;

export interface UserInputDraftTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly questionId: string;
}

export interface UserInputDraftSyncPorts {
  /** Names this client session; the server echoes it so a client can skip its own writes. */
  readonly sourceId: string;
  readonly readLocal: (target: UserInputDraftTarget) => UserInputDraftAnswer | undefined;
  readonly writeLocal: (target: UserInputDraftTarget, answer: UserInputDraftAnswer) => void;
  /** Resolves once the server has the write, so a stale snapshot cannot revert it meanwhile. */
  readonly push: (target: UserInputDraftTarget, answer: UserInputDraftAnswer) => Promise<unknown>;
  readonly clear: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    requestId: string,
  ) => Promise<unknown>;
  /** Runs `run` after `ms`; the returned function cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
}

export type UserInputDraftEditKind = "option" | "note";

const fieldKey = (target: UserInputDraftTarget) =>
  JSON.stringify([target.environmentId, target.threadId, target.requestId, target.questionId]);
const threadKey = (environmentId: string, threadId: string) =>
  JSON.stringify([environmentId, threadId]);

function sameAnswer(a: UserInputDraftAnswer | undefined, b: UserInputDraftAnswer): boolean {
  const left = a?.selectedOptionValues ?? [];
  const right = b.selectedOptionValues ?? [];
  return (
    (a?.customAnswer ?? "") === (b.customAnswer ?? "") &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/** Only the picks and the note travel; attachment state stays on the device. */
function shareableAnswer(answer: UserInputDraftAnswer): UserInputDraftAnswer {
  return {
    ...(answer.selectedOptionValues ? { selectedOptionValues: answer.selectedOptionValues } : {}),
    ...(answer.customAnswer !== undefined ? { customAnswer: answer.customAnswer } : {}),
  };
}

interface PendingWrite {
  readonly target: UserInputDraftTarget;
  answer: UserInputDraftAnswer;
  cancel: (() => void) | null;
}

/**
 * Keeps one client's answer drafts level with the environment's shared drafts. Local edits go up
 * (notes debounced, options at once); the server's snapshots come down unless they would clobber
 * what this client is typing or has not finished sending.
 */
export function createUserInputDraftSync(ports: UserInputDraftSyncPorts) {
  const enabled = new Set<EnvironmentId>();
  const snapshots = new Map<EnvironmentId, UserInputDraftsSnapshot>();
  const writes = new Map<string, PendingWrite>();
  const inFlight = new Map<string, number>();
  const focused = new Set<string>();
  // Requests each thread still waits on, as announced by thread sync; absent until announced.
  const pendingRequests = new Map<string, ReadonlySet<string>>();
  // Clears asked for and not yet reflected in a snapshot, so one resolved request clears once.
  const clearing = new Set<string>();

  const isResolved = (environmentId: string, threadId: string, requestId: string) => {
    const pending = pendingRequests.get(threadKey(environmentId, threadId));
    return pending !== undefined && !pending.has(requestId);
  };

  const isBusy = (key: string) =>
    writes.has(key) || (inFlight.get(key) ?? 0) > 0 || focused.has(key);

  function reconcile(environmentId: EnvironmentId): void {
    const snapshot = snapshots.get(environmentId);
    if (!snapshot || !enabled.has(environmentId)) return;
    for (const draft of snapshot.drafts) {
      if (isResolved(environmentId, draft.threadId, draft.requestId)) {
        const clearKey = fieldKey({ environmentId, ...draft, questionId: "" });
        if (!clearing.has(clearKey)) {
          clearing.add(clearKey);
          void ports.clear(environmentId, draft.threadId, draft.requestId);
        }
        continue;
      }
      for (const [questionId, entry] of Object.entries(draft.questions)) {
        if (entry.sourceId === ports.sourceId) continue;
        const target = {
          environmentId,
          threadId: draft.threadId,
          requestId: draft.requestId,
          questionId,
        };
        if (isBusy(fieldKey(target))) continue;
        if (sameAnswer(ports.readLocal(target), entry.answer)) continue;
        ports.writeLocal(target, entry.answer);
      }
    }
  }

  function send(key: string, write: PendingWrite): void {
    write.cancel?.();
    writes.delete(key);
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    void ports.push(write.target, write.answer).finally(() => {
      const remaining = (inFlight.get(key) ?? 1) - 1;
      if (remaining === 0) inFlight.delete(key);
      else inFlight.set(key, remaining);
      reconcile(write.target.environmentId);
    });
  }

  return {
    /** Sync only runs against environments whose server offers it. */
    setEnabled(environmentId: EnvironmentId, value: boolean): void {
      if (value === enabled.has(environmentId)) return;
      if (value) {
        enabled.add(environmentId);
        reconcile(environmentId);
      } else {
        enabled.delete(environmentId);
      }
    },

    /** Call after the local draft changed; `answer` is the draft the user now sees. */
    localEdit(
      target: UserInputDraftTarget,
      answer: UserInputDraftAnswer,
      kind: UserInputDraftEditKind,
    ): void {
      if (!enabled.has(target.environmentId)) return;
      const key = fieldKey(target);
      const write: PendingWrite = writes.get(key) ?? { target, answer, cancel: null };
      write.answer = shareableAnswer(answer);
      write.cancel?.();
      writes.set(key, write);
      if (kind === "option") {
        send(key, write);
        return;
      }
      write.cancel = ports.schedule(() => {
        const current = writes.get(key);
        if (current) send(key, current);
      }, USER_INPUT_NOTE_DEBOUNCE_MS);
    },

    /** A focused field keeps its text; its pending edit goes out on blur and remote catches up. */
    setFocused(target: UserInputDraftTarget, isFocused: boolean): void {
      const key = fieldKey(target);
      if (isFocused) {
        focused.add(key);
        return;
      }
      focused.delete(key);
      const write = writes.get(key);
      if (write) send(key, write);
      else reconcile(target.environmentId);
    },

    receive(environmentId: EnvironmentId, snapshot: UserInputDraftsSnapshot): void {
      if (snapshots.get(environmentId) === snapshot) return;
      snapshots.set(environmentId, snapshot);
      for (const clearKey of clearing) {
        const [clearedEnvironmentId, threadId, requestId] = JSON.parse(clearKey) as string[];
        if (
          clearedEnvironmentId === environmentId &&
          !snapshot.drafts.some(
            (draft) => draft.threadId === threadId && draft.requestId === requestId,
          )
        ) {
          clearing.delete(clearKey);
        }
      }
      reconcile(environmentId);
    },

    /** The thread's pending requests changed: drafts for any other request are done with. */
    requestsResolved(
      environmentId: EnvironmentId,
      threadId: ThreadId,
      pendingRequestIds: ReadonlyArray<string>,
    ): void {
      pendingRequests.set(threadKey(environmentId, threadId), new Set(pendingRequestIds));
      for (const [key, write] of writes) {
        if (
          write.target.environmentId === environmentId &&
          write.target.threadId === threadId &&
          !pendingRequestIds.includes(write.target.requestId)
        ) {
          write.cancel?.();
          writes.delete(key);
        }
      }
      reconcile(environmentId);
    },
  };
}

export type UserInputDraftSync = ReturnType<typeof createUserInputDraftSync>;
