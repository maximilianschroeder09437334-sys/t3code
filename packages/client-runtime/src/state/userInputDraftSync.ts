import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  compareUserInputDraftEdits,
  UserInputDraftAnswer,
  type UserInputDraftQuestion,
  type UserInputDraftSaveResult,
  type UserInputDraftsSnapshot,
} from "@t3tools/contracts/userInputDrafts";
import { surveyRootRequestId } from "./pendingUserInput.ts";

/** Typing is pushed once the field has been quiet this long; option taps go out at once. */
export const USER_INPUT_NOTE_DEBOUNCE_MS = 300;
/** A sent field ignores remote answers until the server echoes it back, or for at most this long. */
export const USER_INPUT_ECHO_TIMEOUT_MS = 5_000;
/** Another device's write this close to an unsent local edit does not count as the newer one. */
const USER_INPUT_CLOCK_MARGIN_MS = 5_000;
// Persisted by yieldToShared. This text was restored, never edited on this device.
const RESTORED_NOTE_TIME = 0;

export interface UserInputDraftTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly questionId: string;
}

/** Names one edit, from its first send through every retry and app restart. */
export interface UserInputDraftEditStamp {
  /** When it was typed, in epoch ms on the environment's clock. */
  readonly typedAt: number;
  readonly sourceId: string;
}

export interface UserInputDraftSyncPorts {
  readonly storage?: () => {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  /** Names this client session; the server echoes it so a client can skip its own writes. */
  readonly sourceId: string;
  readonly readLocal: (target: UserInputDraftTarget) => UserInputDraftAnswer | undefined;
  readonly writeLocal: (target: UserInputDraftTarget, answer: UserInputDraftAnswer) => void;
  /**
   * Resolves once the server has the write, so a stale snapshot cannot revert it meanwhile.
   * Rejects when the write did not arrive.
   */
  readonly push: (target: UserInputDraftTarget, answer: UserInputDraftAnswer) => Promise<unknown>;
  /**
   * `push` for an environment that orders edits by when they were typed: it keeps the later one
   * whatever arrives first and says what became of this one. Rejects when no answer came back.
   */
  readonly save: (
    target: UserInputDraftTarget,
    answer: UserInputDraftAnswer,
    stamp: UserInputDraftEditStamp,
  ) => Promise<UserInputDraftSaveResult>;
  readonly clear: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    requestId: string,
  ) => Promise<unknown>;
  /** Runs `run` after `ms`; the returned function cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  /** This device's clock in epoch ms. */
  readonly now: () => number;
  /** A time on this device's clock as the environment's clock reads it. */
  readonly toHostTime: (environmentId: EnvironmentId, clientMs: number) => number;
}

export type UserInputDraftEditKind = "option" | "note";

const fieldKey = (target: UserInputDraftTarget) =>
  JSON.stringify([target.environmentId, target.threadId, target.requestId, target.questionId]);
/** A survey and the waiting copy that replaces it are one field. */
const rootFieldKey = (target: UserInputDraftTarget) =>
  fieldKey({ ...target, requestId: surveyRootRequestId(target.requestId) });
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

const STORAGE_KEY = "t3:pending-survey-edits:v1";
// Apart from the edits still to be sent: an app version that does not know these would send them.
const SAVED_STORAGE_KEY = "t3:saved-survey-edits:v1";
// Without the wire limits: a note too long to share must still survive a reload.
const StoredEdit = Schema.Struct({
  target: Schema.Struct({
    environmentId: EnvironmentId,
    threadId: ThreadId,
    requestId: Schema.String,
    questionId: Schema.String,
  }),
  answer: Schema.Struct({
    selectedOptionValues: Schema.optionalKey(Schema.Array(Schema.String)),
    customAnswer: Schema.optionalKey(Schema.String),
  }),
  editedAt: Schema.Finite,
  baseline: Schema.optionalKey(Schema.String),
  // The edit's stamp, once it was sent to an environment that orders edits.
  typedAt: Schema.optionalKey(Schema.Finite),
  sourceId: Schema.optionalKey(Schema.String),
});
const isStoredEdit = Schema.is(StoredEdit);
/** False for an answer over the wire limits. It stays on this device until it is shortened. */
const isShareable = Schema.is(UserInputDraftAnswer);

type PendingWrite = typeof StoredEdit.Type & {
  cancel: (() => void) | null;
};

const stampOf = ({ typedAt, sourceId }: UserInputDraftEditStamp) => ({
  updatedAt: DateTime.formatIso(DateTime.makeUnsafe(typedAt)),
  sourceId,
});

/**
 * Keeps one client's answer drafts level with the environment's shared drafts. Local edits go up
 * (notes debounced, options at once); the server's snapshots come down unless they would clobber
 * what this client is typing or has not finished sending.
 */
export function createUserInputDraftSync(ports: UserInputDraftSyncPorts) {
  const enabled = new Set<EnvironmentId>();
  /** Environments that order edits themselves, so a retry needs no guess about which is newer. */
  const ordered = new Set<EnvironmentId>();
  /** This session's newest edit per `rootFieldKey` for those. Nothing older replaces it. */
  const newestStamps = new Map<string, UserInputDraftEditStamp>();
  /** Answers the environment has no room for. They stay here until they change. */
  const noRoom = new WeakSet<UserInputDraftAnswer>();
  const snapshots = new Map<EnvironmentId, UserInputDraftsSnapshot>();
  const writes = new Map<string, PendingWrite>();
  const inFlight = new Map<string, number>();
  // Writes that did not arrive, by `rootFieldKey`. Their text stays until the server is heard again.
  const unsent = new Map<string, PendingWrite>();
  // Keep the latest edit through debounce, transport failure and reload, until acknowledged.
  const pending = new Map<string, PendingWrite>();
  // Moving to a waiting copy preserves the answer object. A new edit replaces it.
  // Keep the original edit time for conflict resolution and the marker off disk.
  const restored = new WeakSet<UserInputDraftAnswer>();
  /**
   * Edits an environment that orders them has stored, by `rootFieldKey`, until their survey ends.
   * It keeps drafts in memory only, so after its restart this is the one copy left.
   */
  const saved = new Map<string, PendingWrite>();
  /** Saved edits from an earlier app run that the environment was not asked about yet. */
  const toOffer = new Set<string>();

  /** What this session last read or wrote, per storage key and then per `rootFieldKey`. */
  const inStorage = new Map<string, ReadonlyMap<string, string>>();

  function readStored(key: string): ReadonlyArray<typeof StoredEdit.Type> {
    try {
      const edits: unknown = JSON.parse(ports.storage?.().getItem(key) ?? "[]");
      return Array.isArray(edits) ? edits.filter((edit) => isStoredEdit(edit)) : [];
    } catch {
      return [];
    }
  }

  /** Another window of the app can use the same storage, so only this session's changes go in. */
  function store(key: string, edits: ReadonlyMap<string, PendingWrite>) {
    if (!ports.storage) return;
    const known = inStorage.get(key);
    const mine = new Map(
      [...edits].map(([field, { cancel: _, ...edit }]) => [field, JSON.stringify(edit)]),
    );
    const merged = new Map<string, string>();
    const editedAt = new Map<string, number>();
    for (const edit of readStored(key)) {
      merged.set(rootFieldKey(edit.target), JSON.stringify(edit));
      editedAt.set(rootFieldKey(edit.target), edit.editedAt);
    }
    for (const [field, text] of known ?? [])
      if (!mine.has(field) && merged.get(field) === text) merged.delete(field);
    for (const [field, text] of mine) {
      if (known?.get(field) === text) continue;
      const newerThere =
        merged.get(field) !== known?.get(field) &&
        (editedAt.get(field) ?? 0) > (edits.get(field)?.editedAt ?? 0);
      if (!newerThere) merged.set(field, text);
    }
    try {
      const storage = ports.storage();
      if (merged.size === 0) storage.removeItem(key);
      else storage.setItem(key, `[${[...merged.values()].join(",")}]`);
      inStorage.set(key, mine);
    } catch {
      // Storage can be blocked or full. In-memory sync still works.
    }
  }
  const persist = () => store(STORAGE_KEY, pending);

  function keepSaved(key: string, edit: PendingWrite) {
    saved.set(key, edit);
    store(SAVED_STORAGE_KEY, saved);
  }

  function dropSaved(key: string) {
    toOffer.delete(key);
    if (saved.delete(key)) store(SAVED_STORAGE_KEY, saved);
  }

  function forget(write: PendingWrite) {
    const key = rootFieldKey(write.target);
    if (pending.get(key)?.answer !== write.answer) return;
    restored.delete(write.answer);
    pending.delete(key);
    unsent.delete(key);
    persist();
  }

  function restore() {
    const remember = (key: string) => {
      const edits = readStored(key);
      inStorage.set(
        key,
        new Map(edits.map((edit) => [rootFieldKey(edit.target), JSON.stringify(edit)])),
      );
      return edits;
    };
    for (const edit of remember(STORAGE_KEY)) {
      const write = { ...edit, cancel: null };
      restored.add(write.answer);
      const key = rootFieldKey(write.target);
      pending.set(key, write);
      unsent.set(key, write);
      if (write.typedAt !== undefined) newestStamps.set(key, stamp(write));
      ports.writeLocal(write.target, shareableAnswer(write.answer));
    }
    // Not shown: the survey may have closed, or another device may have answered since.
    for (const edit of remember(SAVED_STORAGE_KEY)) {
      const key = rootFieldKey(edit.target);
      saved.set(key, { ...edit, cancel: null });
      toOffer.add(key);
    }
  }
  restore();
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

  /** An environment that orders edits sends one for a survey on to its waiting copy. */
  const syncKey = (target: UserInputDraftTarget) =>
    ordered.has(target.environmentId) ? rootFieldKey(target) : fieldKey(target);

  const isBusy = (target: UserInputDraftTarget) => {
    const key = syncKey(target);
    return (
      writes.has(key) ||
      (inFlight.get(key) ?? 0) > 0 ||
      awaitingEcho.has(key) ||
      focused.has(key) ||
      unsent.has(rootFieldKey(target))
    );
  };

  /** The newest shared answer to the question, under the survey or its waiting copy. */
  function sharedAnswer(target: UserInputDraftTarget) {
    const rootId = surveyRootRequestId(target.requestId);
    let newest: { requestId: string; entry: UserInputDraftQuestion } | undefined;
    for (const draft of snapshots.get(target.environmentId)?.drafts ?? []) {
      if (draft.threadId !== target.threadId) continue;
      if (surveyRootRequestId(draft.requestId) !== rootId) continue;
      const entry = draft.questions[target.questionId];
      if (entry && (!newest || compareUserInputDraftEdits(entry, newest.entry) > 0)) {
        newest = { requestId: draft.requestId, entry };
      }
    }
    return newest;
  }

  /** Sends a write that did not arrive again, unless another device has written since. */
  function resend(write: PendingWrite): void {
    const { environmentId } = write.target;
    if (!enabled.has(environmentId)) return;
    const shared = sharedAnswer(write.target);
    // This device has the only copy of text it cannot share, so a newer answer does not replace
    // it. Text that yields to the shared answer still does.
    if (!isShareable(write.answer) && !(shared && write.editedAt === RESTORED_NOTE_TIME)) return;
    if (ordered.has(environmentId)) return resendOrdered(write, shared?.entry);
    unsent.delete(rootFieldKey(write.target));
    const fromDisk = restored.has(write.answer);
    if (shared && write.editedAt === RESTORED_NOTE_TIME) {
      // Going back can focus the field again. Focus protects typing, not restored text.
      forget(write);
      ports.writeLocal(write.target, shared.entry.answer);
      return;
    }
    if (shared && sameAnswer(shared.entry.answer, write.answer)) return forget(write);
    if (
      shared &&
      shared.entry.sourceId !== ports.sourceId &&
      shared.entry.updatedAt !== write.baseline &&
      Date.parse(shared.entry.updatedAt) >
        ports.toHostTime(environmentId, write.editedAt) + USER_INPUT_CLOCK_MARGIN_MS
    ) {
      // Focusing a restored field before the first snapshot is not a new edit.
      if (fromDisk) ports.writeLocal(write.target, shared.entry.answer);
      return forget(write);
    }
    // A waiting copy the thread has not announced yet already shows in its drafts.
    const target =
      shared && surveyRootRequestId(shared.requestId) !== shared.requestId
        ? { ...write.target, requestId: shared.requestId }
        : write.target;
    send(fieldKey(target), { ...write, target });
  }

  function stamp(write: PendingWrite): UserInputDraftEditStamp {
    const { typedAt, sourceId } = write;
    if (typedAt !== undefined && sourceId !== undefined) return { typedAt, sourceId };
    if (write.editedAt === RESTORED_NOTE_TIME)
      return { typedAt: RESTORED_NOTE_TIME, sourceId: ports.sourceId };
    // A clock that is behind must not put an edit before the text it changed.
    const previous = newestStamps.get(rootFieldKey(write.target))?.typedAt ?? 0;
    const seen = write.baseline === undefined ? 0 : Date.parse(write.baseline);
    const typed = Math.round(ports.toHostTime(write.target.environmentId, write.editedAt));
    return { typedAt: Math.max(typed, previous + 1, seen + 1), sourceId: ports.sourceId };
  }

  function resendOrdered(write: PendingWrite, shared: UserInputDraftQuestion | undefined): void {
    if (noRoom.has(write.answer)) return;
    const order = shared ? compareUserInputDraftEdits(shared, stampOf(stamp(write))) : -1;
    if (!shared || order < 0) return sendOrdered(write);
    const notTypedNow = restored.has(write.answer) || write.editedAt === RESTORED_NOTE_TIME;
    forget(write);
    if (order === 0) keepSaved(rootFieldKey(write.target), write);
    // Focus protects typing. Otherwise `reconcile` applies the newer answer.
    if (order > 0 && notTypedNow) ports.writeLocal(write.target, shared.answer);
  }

  /** Safe to call again for the same edit, also while an earlier send of it is on its way. */
  function sendOrdered(write: PendingWrite): void {
    const key = rootFieldKey(write.target);
    const { environmentId } = write.target;
    const edit = { ...write, ...stamp(write), cancel: null };
    newestStamps.set(key, { typedAt: edit.typedAt, sourceId: edit.sourceId });
    unsent.delete(key);
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    // Before the send: after a restart a retry must still be this edit, not a newer one.
    pending.set(key, edit);
    if (write.typedAt === undefined) persist();
    const snapshotAtSend = snapshots.get(environmentId);
    // The edit as it is now, unless a newer one replaced it or the survey closed.
    const current = () => {
      const latest = pending.get(key);
      return latest?.answer === edit.answer ? latest : undefined;
    };
    let failed = false;
    void ports
      .save(edit.target, edit.answer, edit)
      .then(
        ({ refused, typedAt }) => {
          const latest = current();
          if (!latest) return;
          if (refused === "full") {
            noRoom.add(edit.answer);
            unsent.set(key, latest);
          } else if (refused === "unreadable") {
            unsent.set(key, latest);
            ports.schedule(() => {
              const waiting = unsent.get(key);
              if (waiting && waiting === current()) resend(waiting);
            }, USER_INPUT_ECHO_TIMEOUT_MS);
          } else {
            if (typedAt !== undefined) newestStamps.set(key, { typedAt, sourceId: edit.sourceId });
            forget(latest);
            if (refused === undefined)
              keepSaved(key, { ...latest, typedAt: typedAt ?? edit.typedAt });
          }
        },
        () => {
          const latest = current();
          if (!latest) return;
          failed = true;
          unsent.set(key, latest);
        },
      )
      .finally(() => {
        const remaining = (inFlight.get(key) ?? 1) - 1;
        if (remaining === 0) inFlight.delete(key);
        else inFlight.set(key, remaining);
        // The server was heard again while this write was failing: no later snapshot may come.
        const latest = failed ? unsent.get(key) : undefined;
        if (latest && snapshots.get(environmentId) !== snapshotAtSend) resend(latest);
        reconcile(environmentId);
      });
  }

  /**
   * Drops saved edits another device has replaced. After a restart of this app it also gives the
   * environment the ones it lacks. Accepted ones come back in its next snapshot, which shows them
   * here like anyone's answer.
   */
  function checkSaved(environmentId: EnvironmentId): void {
    if (!ordered.has(environmentId)) return;
    for (const [key, edit] of saved) {
      if (edit.target.environmentId !== environmentId) continue;
      const shared = sharedAnswer(edit.target)?.entry;
      const order = shared ? compareUserInputDraftEdits(shared, stampOf(stamp(edit))) : -1;
      if (order > 0) dropSaved(key);
      if (!toOffer.delete(key) || order === 0) continue;
      const again = () => {
        if (saved.get(key) === edit) toOffer.add(key);
      };
      void ports.save(edit.target, edit.answer, stamp(edit)).then(({ refused }) => {
        if (refused === "unreadable") again();
        else if ((refused === "closed" || refused === "superseded") && saved.get(key) === edit)
          dropSaved(key);
      }, again);
    }
  }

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
        if (isBusy(target)) continue;
        if (ordered.has(environmentId)) {
          const newest = newestStamps.get(rootFieldKey(target));
          if (sharedAnswer(target)?.entry !== entry) continue;
          if (newest && compareUserInputDraftEdits(entry, stampOf(newest)) <= 0) continue;
        }
        if (sameAnswer(ports.readLocal(target), entry.answer)) continue;
        ports.writeLocal(target, entry.answer);
      }
    }
  }

  function send(key: string, write: PendingWrite): void {
    write.cancel?.();
    writes.delete(key);
    if (ordered.has(write.target.environmentId)) return sendOrdered(write);
    unsent.delete(rootFieldKey(write.target));
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    const sequence = ++sendSequence;
    lastSent.set(key, sequence);
    const answer = write.answer;
    const { environmentId, threadId, requestId } = write.target;
    const snapshotAtSend = snapshots.get(environmentId);
    let failed = false;
    void ports
      .push(write.target, answer)
      .then(
        () => {
          forget(write);
          // Only the newest send for a field waits for its echo; older acks may land later.
          if (lastSent.get(key) === sequence) awaitEcho(key, write.target, answer);
        },
        () => {
          // A newer edit or send of the field replaces this one.
          if (
            lastSent.get(key) !== sequence ||
            pending.get(rootFieldKey(write.target))?.answer !== answer
          )
            return;
          if (isResolved(environmentId, threadId, requestId)) return;
          failed = true;
          unsent.set(rootFieldKey(write.target), write);
        },
      )
      .finally(() => {
        if (lastSent.get(key) === sequence) lastSent.delete(key);
        const remaining = (inFlight.get(key) ?? 1) - 1;
        if (remaining === 0) inFlight.delete(key);
        else inFlight.set(key, remaining);
        // The server was heard again while this write was failing: no later snapshot may come.
        if (failed && snapshots.get(environmentId) !== snapshotAtSend) resend(write);
        reconcile(environmentId);
      });
  }

  return {
    /** Sync only runs against environments whose server offers it, and so does ordering. */
    setEnabled(environmentId: EnvironmentId, value: boolean, ordering = false): void {
      if (value && ordering) ordered.add(environmentId);
      else ordered.delete(environmentId);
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
      const key = syncKey(target);
      unsent.delete(rootFieldKey(target));
      writes.get(key)?.cancel?.();
      const baseline = sharedAnswer(target)?.entry.updatedAt;
      const write: PendingWrite = {
        target,
        answer: shareableAnswer(answer),
        cancel: null,
        editedAt: ports.now(),
        ...(baseline === undefined ? {} : { baseline }),
      };
      pending.set(rootFieldKey(target), write);
      persist();
      dropSaved(rootFieldKey(target));
      if (!enabled.has(target.environmentId) || !isShareable(write.answer)) {
        writes.delete(key);
        unsent.set(rootFieldKey(target), write);
        return;
      }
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

    /**
     * Puts the server's answer to a question into the local draft and returns its note, also for
     * a focused field or a cleared note, which `reconcile` leaves alone. Only for a question
     * without a local note, so nothing typed here is replaced. A survey and its waiting copy ask
     * the same question, so an answer under either id counts.
     */
    takeSharedNote(target: UserInputDraftTarget): string | undefined {
      const shared = sharedAnswer(target);
      const note = shared?.entry.answer.customAnswer;
      if (!shared || note === undefined) return undefined;
      ports.writeLocal(target, shared.entry.answer);
      return note;
    },

    /**
     * The edit just made is text from an earlier app run the user moved on with, not new typing.
     * It waits for the server's answers, and any answer another device shared replaces it.
     */
    yieldToShared(target: UserInputDraftTarget): void {
      const rootKey = rootFieldKey(target);
      const write = pending.get(rootKey);
      if (!write) return;
      write.cancel?.();
      writes.delete(syncKey(target));
      const { baseline: _, typedAt: _typedAt, sourceId: _sourceId, ...edit } = write;
      const yielding = { ...edit, editedAt: RESTORED_NOTE_TIME, cancel: null };
      pending.set(rootKey, yielding);
      unsent.set(rootKey, yielding);
      persist();
    },

    /** Also follows a waiting copy, a remount or an app restart until receive or a real edit. */
    isAwaitingSharedNote(target: UserInputDraftTarget): boolean {
      const write = unsent.get(rootFieldKey(target));
      return (
        write !== undefined && (write.editedAt === RESTORED_NOTE_TIME || restored.has(write.answer))
      );
    },

    /** A focused field keeps its text; its pending edit goes out on blur and remote catches up. */
    setFocused(target: UserInputDraftTarget, isFocused: boolean): void {
      const key = syncKey(target);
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
      // A new snapshot means the server is reachable.
      for (const write of unsent.values()) {
        if (write.target.environmentId === environmentId) resend(write);
      }
      checkSaved(environmentId);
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
      for (const [key, { target }] of saved) {
        const rootId = surveyRootRequestId(target.requestId);
        if (
          target.environmentId === environmentId &&
          target.threadId === threadId &&
          resolvedRequestIds.some((id) => surveyRootRequestId(id) === rootId) &&
          !pendingRequestIds.some((id) => surveyRootRequestId(id) === rootId)
        ) {
          dropSaved(key);
        }
      }
      for (const [key, write] of pending) {
        const { target } = write;
        if (
          target.environmentId !== environmentId ||
          target.threadId !== threadId ||
          !resolved.has(target.requestId)
        ) {
          continue;
        }
        const rootId = surveyRootRequestId(target.requestId);
        const copy = pendingRequestIds.find((id) => surveyRootRequestId(id) === rootId);
        if (copy) {
          const moved = { ...write, target: { ...target, requestId: copy }, cancel: null };
          pending.set(key, moved);
          unsent.set(key, moved);
          ports.writeLocal(moved.target, moved.answer);
          // No later snapshot has to come, and a second send of an edit changes nothing.
          if (ordered.has(environmentId)) resend(moved);
        } else {
          unsent.delete(key);
          pending.delete(key);
        }
        persist();
      }
      reconcile(environmentId);
    },
  };
}

export type UserInputDraftSync = ReturnType<typeof createUserInputDraftSync>;
