import type {
  EnvironmentId,
  ThreadId,
  UserInputDraftAnswer,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts";

/** Typing is pushed once the field has been quiet this long; option taps go out at once. */
export const USER_INPUT_NOTE_DEBOUNCE_MS = 300;
/** A sent field ignores remote answers until the server echoes it back, or for at most this long. */
export const USER_INPUT_ECHO_TIMEOUT_MS = 5_000;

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

interface AwaitedEcho {
  readonly target: UserInputDraftTarget;
  readonly answer: UserInputDraftAnswer;
  readonly cancel: () => void;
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
  // Accepted writes whose echo has not arrived: the snapshot held when the ack lands can predate
  // the write, and applying it would put another device's older answer back for good.
  const awaitingEcho = new Map<string, AwaitedEcho>();
  const lastSent = new Map<string, number>();
  let sendSequence = 0;
  const focused = new Set<string>();
  // Requests thread sync has seen end, by thread. An unknown request may be one it has not
  // announced yet, so its drafts stay.
  const resolvedRequests = new Map<string, Set<string>>();
  // Clears asked for and not yet reflected in a snapshot, so one resolved request clears once.
  const clearing = new Set<string>();

  const isResolved = (environmentId: string, threadId: string, requestId: string) =>
    resolvedRequests.get(threadKey(environmentId, threadId))?.has(requestId) === true;

  const isBusy = (key: string) =>
    writes.has(key) || (inFlight.get(key) ?? 0) > 0 || awaitingEcho.has(key) || focused.has(key);

  const echoArrived = (snapshot: UserInputDraftsSnapshot, echo: AwaitedEcho) => {
    const draft = snapshot.drafts.find(
      (candidate) =>
        candidate.threadId === echo.target.threadId &&
        candidate.requestId === echo.target.requestId,
    );
    const entry = draft?.questions[echo.target.questionId];
    return entry?.sourceId === ports.sourceId && sameAnswer(entry.answer, echo.answer);
  };

  function releaseEcho(key: string): void {
    awaitingEcho.get(key)?.cancel();
    awaitingEcho.delete(key);
  }

  function awaitEcho(key: string, target: UserInputDraftTarget, answer: UserInputDraftAnswer) {
    releaseEcho(key);
    const echo: AwaitedEcho = {
      target,
      answer,
      cancel: ports.schedule(() => {
        if (awaitingEcho.get(key) !== echo) return;
        awaitingEcho.delete(key);
        reconcile(target.environmentId);
      }, USER_INPUT_ECHO_TIMEOUT_MS),
    };
    const snapshot = snapshots.get(target.environmentId);
    if (snapshot && echoArrived(snapshot, echo)) {
      echo.cancel();
      return;
    }
    awaitingEcho.set(key, echo);
  }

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
    const sequence = ++sendSequence;
    lastSent.set(key, sequence);
    const answer = write.answer;
    void ports
      .push(write.target, answer)
      .then(
        () => {
          // Only the newest send for a field waits for its echo; older acks may land later.
          if (lastSent.get(key) === sequence) awaitEcho(key, write.target, answer);
        },
        () => undefined,
      )
      .finally(() => {
        if (lastSent.get(key) === sequence) lastSent.delete(key);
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
      for (const [key, echo] of awaitingEcho) {
        if (echo.target.environmentId === environmentId && echoArrived(snapshot, echo)) {
          releaseEcho(key);
        }
      }
      reconcile(environmentId);
    },

    /** Some of the thread's requests ended: their drafts are done with. */
    requestsResolved(
      environmentId: EnvironmentId,
      threadId: ThreadId,
      pendingRequestIds: ReadonlyArray<string>,
      resolvedRequestIds: ReadonlyArray<string>,
    ): void {
      const key = threadKey(environmentId, threadId);
      const resolved = resolvedRequests.get(key) ?? new Set<string>();
      for (const requestId of resolvedRequestIds) resolved.add(requestId);
      for (const requestId of pendingRequestIds) resolved.delete(requestId);
      resolvedRequests.set(key, resolved);
      for (const [key, write] of writes) {
        if (
          write.target.environmentId === environmentId &&
          write.target.threadId === threadId &&
          resolved.has(write.target.requestId)
        ) {
          write.cancel?.();
          writes.delete(key);
        }
      }
      for (const [key, echo] of awaitingEcho) {
        if (
          echo.target.environmentId === environmentId &&
          echo.target.threadId === threadId &&
          resolved.has(echo.target.requestId)
        ) {
          releaseEcho(key);
        }
      }
      reconcile(environmentId);
    },
  };
}

export type UserInputDraftSync = ReturnType<typeof createUserInputDraftSync>;
