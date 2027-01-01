import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { toServerClock } from "../clock.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "./runtime.ts";
import { createUserInputDraftSync, type UserInputDraftSyncPorts } from "./userInputDraftSync.ts";

/**
 * One client's link to the environment's shared question answer drafts. The app supplies where its
 * local drafts live; the server writes, the live snapshot and the sync rules are shared.
 */
export function createUserInputDraftSyncClient<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly registry: AtomRegistry.AtomRegistry;
    /** Names this app session on every write, so its own echo is skipped. */
    readonly sourceId: string;
    readonly readLocal: UserInputDraftSyncPorts["readLocal"];
    readonly writeLocal: UserInputDraftSyncPorts["writeLocal"];
    readonly portOverrides?: Partial<UserInputDraftSyncPorts>;
  },
) {
  // One lane per environment keeps a field's writes in the order they were made.
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  const atoms = {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:user-input-drafts:snapshot",
      tag: WS_METHODS.userInputDraftsSubscribe,
    }),
    set: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:user-input-drafts:set",
      tag: WS_METHODS.userInputDraftsSet,
      scheduler,
      concurrency,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:user-input-drafts:save",
      tag: WS_METHODS.userInputDraftsSave,
      scheduler,
      concurrency,
    }),
    clear: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:user-input-drafts:clear",
      tag: WS_METHODS.userInputDraftsClear,
      scheduler,
      concurrency,
    }),
  };
  const { registry, sourceId } = options;
  const sync = createUserInputDraftSync({
    sourceId,
    readLocal: options.readLocal,
    writeLocal: options.writeLocal,
    push: async (target, answer) => {
      const result = await runAtomCommand(
        registry,
        atoms.set,
        {
          environmentId: target.environmentId,
          input: {
            threadId: target.threadId,
            requestId: target.requestId,
            questionId: target.questionId,
            answer,
            sourceId,
          },
        },
        // A server that cannot take drafts is simply not synced; the local draft still works.
        { reportFailure: false },
      );
      // The command resolves with its failure; the sync must know the write did not arrive.
      if (result._tag === "Failure") throw result.cause;
    },
    save: async ({ environmentId, threadId, requestId, questionId }, answer, stamp) => {
      const result = await runAtomCommand(
        registry,
        atoms.save,
        {
          environmentId,
          input: {
            threadId,
            requestId,
            questionId,
            answer,
            typedAt: stamp.typedAt,
            sourceId: stamp.sourceId,
          },
        },
        { reportFailure: false },
      );
      if (result._tag === "Failure") throw result.cause;
      return result.value;
    },
    clear: (environmentId, threadId, requestId) =>
      runAtomCommand(
        registry,
        atoms.clear,
        { environmentId, input: { threadId, requestId } },
        { reportFailure: false },
      ),
    schedule: (run, ms) => {
      // oxlint-disable-next-line effecttsgo/global-timers -- UI debounce, outside an Effect runtime.
      const handle = setTimeout(run, ms);
      return () => clearTimeout(handle);
    },
    // oxlint-disable-next-line effecttsgo/global-date -- UI edit time, outside an Effect runtime.
    now: () => Date.now(),
    toHostTime: toServerClock,
    ...options.portOverrides,
  });
  return { atoms, sync };
}
