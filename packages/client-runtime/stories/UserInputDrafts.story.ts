import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  UserInputDraftsSnapshot,
  type UserInputDraftAnswer,
} from "@t3tools/contracts/userInputDrafts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { createUserInputDraftSyncClient } from "../src/state/userInputDrafts.ts";
import {
  awaitAtom,
  makeAtomRuntime,
  reconnectHost,
  recordRpcStream,
} from "../testkit/story/Runner.ts";
import * as Story from "../testkit/story/Story.ts";

const encodeSnapshot = Schema.encodeSync(UserInputDraftsSnapshot);
const updatedAt = "2026-12-05T10:00:00.000Z";
const snapshot = (customAnswer: string): UserInputDraftsSnapshot => ({
  drafts: [
    {
      threadId: ThreadId.make("thread-1"),
      requestId: "request-1",
      updatedAt,
      questions: { note: { answer: { customAnswer }, sourceId: "pc", updatedAt } },
    },
  ],
});

describe("Spec: Shared Survey Answers Across Reconnects", () => {
  it.effect("delivers the answers again after a reconnect, also when nothing changed", () => {
    const box = Story.Rpc.box("env-survey-drafts");
    return Story.make({ name: "survey-drafts-reconnect", hosts: [box] })(
      Story.Client.registerBearer(box),
      Story.Client.awaitConnected(box),
      Story.do("read the shared answers across two reconnects", (state) =>
        Effect.gen(function* () {
          const environmentId = EnvironmentId.make(box.environmentId);
          const stream = yield* recordRpcStream<UserInputDraftsSnapshot>(
            state.host(box),
            WS_METHODS.userInputDraftsSubscribe,
            { encode: encodeSnapshot },
          );
          const local = new Map<string, UserInputDraftAnswer>();
          const registry = state.atomRegistry;
          const { atoms } = createUserInputDraftSyncClient(yield* makeAtomRuntime(state), {
            registry,
            sourceId: "phone",
            readLocal: (target) => local.get(target.questionId),
            writeLocal: (target, answer) => void local.set(target.questionId, answer),
          });
          const answers = atoms.snapshot({ environmentId, input: {} });
          yield* AtomRegistry.mount(registry, answers);

          (yield* stream.take()).send(snapshot("before"));
          // The stream stays open, so the atom never stops waiting for more.
          const next = (previous?: UserInputDraftsSnapshot) =>
            awaitAtom(
              registry,
              answers,
              (result) => AsyncResult.isSuccess(result) && result.value !== previous,
            ).pipe(Effect.map(AsyncResult.getOrThrow));
          const first = yield* next();
          expect(first).toEqual(snapshot("before"));

          // The app waits for a new object, so the same answers must still arrive as one.
          yield* reconnectHost(state, box);
          (yield* stream.take()).send(snapshot("before"));
          const second = yield* next(first);
          expect(second).toEqual(first);

          yield* reconnectHost(state, box);
          (yield* stream.take()).send(snapshot("changed meanwhile"));
          const third = yield* next(second);
          expect(third).toEqual(snapshot("changed meanwhile"));
          expect(stream.all).toHaveLength(3);
        }),
      ),
    );
  });
});
