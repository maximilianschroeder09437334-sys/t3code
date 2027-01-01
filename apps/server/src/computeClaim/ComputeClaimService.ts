import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ComputeClaimError,
  type ComputeClaimSetGamingInput,
  type ComputeClaimSnapshot,
  type ComputeClaimStopInput,
  type ComputeClaimStopResult,
} from "@t3tools/contracts/computeClaim";
import {
  readComputeClaimSnapshot,
  resolveComputeClaimPaths,
  STOP_HOLD_MINUTES,
  updateHoldFile,
  type ComputeClaimPaths,
} from "./ComputeClaimFile.ts";
import { computeClaimSnapshotStream } from "./ComputeClaimStream.ts";

const isComputeClaimError = Schema.is(ComputeClaimError);

export class ComputeClaimService extends Context.Service<
  ComputeClaimService,
  {
    /** The claim as it is now, then again on every change of the claim tool's files. */
    readonly snapshots: Stream.Stream<ComputeClaimSnapshot>;
    readonly current: Effect.Effect<ComputeClaimSnapshot>;
    /** Notify each holder and queued thread once, with holders first. */
    readonly stop: (
      input: ComputeClaimStopInput,
    ) => Effect.Effect<ComputeClaimStopResult, ComputeClaimError>;
    /** Gaming window: the running claim finishes, then nothing new starts until switched off. */
    readonly setGaming: (
      input: ComputeClaimSetGamingInput,
    ) => Effect.Effect<void, ComputeClaimError>;
  }
>()("t3/computeClaim/ComputeClaimService") {}

/** Clock time as the user reads it: 12-hour with AM or PM. */
export function formatClaimClock(epochMs: number): string {
  // oxlint-disable-next-line effecttsgo/global-date -- formatting a time for a message, not reading the clock.
  return new Date(epochMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function claimerStopMessage(input: {
  readonly mode: ComputeClaimStopInput["mode"];
  readonly what: string;
  readonly holdUntil: number;
}): string {
  const hold = `Do not claim compute again before ${formatClaimClock(input.holdUntil)}.`;
  return input.mode === "now"
    ? `The user pressed "Stop now" on the compute claim "${input.what}". Stop that run right away, release the claim, and save or push what is safe to keep. ${hold}`
    : `The user pressed "Stop after next save point" on the compute claim "${input.what}". Finish the step you are on up to its next save point (commit, push or checkpoint), then stop the run and release the claim. ${hold}`;
}

export function waiterStopMessage(input: { readonly holdUntil: number }): string {
  return `The user asked the running compute jobs to stop. Your queued compute run must not start before ${formatClaimClock(input.holdUntil)}. Keep working on anything that does not need heavy compute; ask again after that time.`;
}

export function computeStopTargets(
  snapshot: ComputeClaimSnapshot,
  mode: ComputeClaimStopInput["mode"],
  holdUntil: number,
) {
  const targets = new Map<string, string>();
  if (!snapshot.claim) return targets;
  const jobs = new Map<string, string[]>();
  for (const holder of snapshot.claims ?? [snapshot.claim]) {
    if (!holder.threadId) continue;
    const names = jobs.get(holder.threadId) ?? [];
    names.push(holder.what || holder.owner);
    jobs.set(holder.threadId, names);
  }
  for (const [thread, names] of jobs) {
    targets.set(thread, claimerStopMessage({ mode, what: names.join(", "), holdUntil }));
  }
  for (const waiter of snapshot.queue) {
    if (waiter.threadId && !targets.has(waiter.threadId)) {
      targets.set(waiter.threadId, waiterStopMessage({ holdUntil }));
    }
  }
  return targets;
}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagement.ThreadManagementService;

  const resolvePaths: Effect.Effect<ComputeClaimPaths | null> = settings.getSettings.pipe(
    Effect.map((value) => resolveComputeClaimPaths({ computeClaimFile: value.computeClaimFile })),
    Effect.orElseSucceed(() => null),
  );

  const current = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return readComputeClaimSnapshot(yield* resolvePaths, now);
  });

  const notify = Effect.fn("ComputeClaimService.notify")(function* (
    targetThreadId: string,
    key: string,
    message: string,
  ) {
    const threadId = ThreadId.make(targetThreadId);
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return false;
    yield* threads.sendToThread({
      projectId: shell.projectId,
      threadId,
      commandId: CommandId.make(`compute-claim:${key}`),
      messageId: MessageId.make(`compute-claim:${key}`),
      text: message,
      attachments: [],
      mode: "auto",
      createdBy: "user",
      creationSource: "web",
    });
    return true;
  });

  const stop: (
    input: ComputeClaimStopInput,
  ) => Effect.Effect<ComputeClaimStopResult, ComputeClaimError> = Effect.fn(
    "ComputeClaimService.stop",
  )(function* (input) {
    const paths = yield* resolvePaths;
    const now = yield* Clock.currentTimeMillis;
    const snapshot = readComputeClaimSnapshot(paths, now);
    if (snapshot.claim === null) {
      return yield* new ComputeClaimError({
        reason: "no_claim",
        message: "No compute claim is running.",
      });
    }
    const holdUntil = now + STOP_HOLD_MINUTES * 60_000;
    yield* Effect.try({
      try: () =>
        updateHoldFile(paths, {
          stop: { mode: input.mode, requestedMs: now, holdUntilMs: holdUntil },
        }),
      catch: (cause) =>
        isComputeClaimError(cause)
          ? cause
          : new ComputeClaimError({ reason: "write_failed", message: String(cause) }),
    });
    const targets = computeStopTargets(snapshot, input.mode, holdUntil);
    const notified: string[] = [];
    for (const [targetThreadId, message] of targets) {
      // One thread that cannot be reached must not keep the others from hearing about the Stop.
      const delivered = yield* notify(targetThreadId, `${now}:${targetThreadId}`, message).pipe(
        Effect.orElseSucceed(() => false),
      );
      if (delivered) notified.push(targetThreadId);
    }
    return { notifiedThreadIds: notified, holdUntil };
    // Once the hold is written, a client that disconnects must not keep later threads from hearing it.
  }, Effect.uninterruptible);

  const setGaming: (input: ComputeClaimSetGamingInput) => Effect.Effect<void, ComputeClaimError> =
    Effect.fn("ComputeClaimService.setGaming")(function* (input) {
      const paths = yield* resolvePaths;
      yield* Effect.try({
        try: () =>
          updateHoldFile(paths, {
            gaming: {
              enabled: input.enabled,
              untilMs: input.enabled ? (input.until ?? null) : null,
            },
          }),
        catch: (cause) =>
          isComputeClaimError(cause)
            ? cause
            : new ComputeClaimError({ reason: "write_failed", message: String(cause) }),
      });
    });

  return {
    snapshots: computeClaimSnapshotStream(resolvePaths),
    current,
    stop,
    setGaming,
  };
});

export const layer = Layer.effect(ComputeClaimService, make);
