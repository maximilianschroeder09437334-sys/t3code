import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Outbox from "./EffectOutbox.ts";
import * as Producer from "./HandoffApprovalProducer.ts";
import * as Projects from "./ProjectStore.ts";
import * as Sessions from "./ProviderSessionManager.ts";
import * as Threads from "./ThreadManagementService.ts";
import { assert, it } from "@effect/vitest";
import { automaticHandoffDeclaration } from "@t3tools/contracts/orchestrationV2";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { automaticHandoffAuthority } from "./AutomaticHandoffAuthority.ts";

const sourceId = ThreadId.make("producer-source");
const requestId = RuntimeRequestId.make("producer-review");
const parkedAt = "2026-12-05T10:00:00.000Z";

const pendingReview = (manualReview: ReadonlyArray<string>) => ({
  id: requestId,
  status: "pending",
  createdAt: DateTime.makeUnsafe("2026-12-05T10:05:00.000Z"),
  responseCapability: {
    type: "handoff",
    requestId,
    sourceThreadId: sourceId,
    successorThreadId: ThreadId.make(`core-handoff:${sourceId}:successor`),
    generation: "a".repeat(64),
    declaration: automaticHandoffDeclaration,
    blockers: [],
    unknowns: [],
    manualReview,
  },
});

const run = (manualReview: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const dispatched: Array<{ readonly command: unknown; readonly authority: unknown }> = [];
    const layer = Producer.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          NodeCrypto.layer,
          Layer.mock(Outbox.EffectOutboxV2)({
            get: () => Effect.succeedSome({ createdAt: parkedAt } as never),
          }),
          Layer.mock(Threads.ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: { handoffStopCommandId: undefined, handoffTransfer: undefined },
                runtimeRequests: [pendingReview(manualReview)],
              } as never),
            getThreadShell: () => Effect.succeed(null),
            dispatch: (command) =>
              Effect.gen(function* () {
                dispatched.push({ command, authority: yield* automaticHandoffAuthority });
                return undefined as never;
              }),
          }),
          Layer.mock(Projects.ProjectStoreV2)({}),
          Layer.mock(Sessions.ProviderSessionManagerV2)({}),
        ),
      ),
    );
    const result = yield* Effect.gen(function* () {
      const producer = yield* Producer.HandoffApprovalProducer;
      return yield* producer.requestIfReady(sourceId);
    }).pipe(Effect.provide(layer));
    return { result, dispatched };
  });

it.effect("finishes a recorded automatic review that was cut off before its accept", () =>
  Effect.gen(function* () {
    const { result, dispatched } = yield* run([]);
    assert.equal(result, "accepted");
    assert.equal(dispatched.length, 1);
    assert.deepInclude(dispatched[0]?.command as object, {
      type: "runtime-request.respond",
      commandId: `${requestId}:automatic-accept`,
      threadId: sourceId,
      requestId,
      decision: "accept",
      handoffGeneration: "a".repeat(64),
    });
    assert.deepEqual(dispatched[0]?.authority, {
      threadId: sourceId,
      requestId,
      generation: "a".repeat(64),
    });
  }),
);

it.effect("never auto-accepts a review that needs manual review", () =>
  Effect.gen(function* () {
    const { result, dispatched } = yield* run(["Native work needs a human look"]);
    assert.isUndefined(result);
    assert.equal(dispatched.length, 0);
  }),
);
