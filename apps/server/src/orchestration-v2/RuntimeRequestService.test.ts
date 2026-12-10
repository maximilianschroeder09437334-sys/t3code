import { assert, it, vi } from "@effect/vitest";
import {
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as RuntimeRequestService from "./RuntimeRequestService.ts";
import * as HookOverrideService from "../hooks/HookOverrideService.ts";

it.effect.each(["expired", "resolved"] as const)(
  "responds only to resolved requests and preserves feedback (%s)",
  (status) => {
    const threadId = ThreadId.make("thread-runtime-request-expired");
    const providerSessionId = ProviderSessionId.make("provider-session-runtime-request-expired");
    const requestId = RuntimeRequestId.make("request-expired");
    const respondToRuntimeRequest = vi.fn(
      (_input: ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput) => Effect.void,
    );
    const getSession = vi.fn(() =>
      Effect.succeedSome({
        respondToRuntimeRequest,
      } as never),
    );
    const projection = {
      runtimeRequests: [
        {
          id: requestId,
          nodeId: NodeId.make("node-runtime-request-expired"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "command",
          status,
          responseCapability: {
            type: "live",
            providerSessionId,
          },
          createdAt: DateTime.makeUnsafe("2026-07-29T00:00:00.000Z"),
          resolvedAt: DateTime.makeUnsafe("2026-07-29T00:00:01.000Z"),
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    const layerTest = RuntimeRequestService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getRuntimeRequest: (_threadId, requestId) =>
              Effect.succeed(
                projection.runtimeRequests.find((request) => request.id === requestId),
              ),
          }),
          Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
            get: getSession,
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
      const response = service.respond({
        threadId,
        providerSessionId,
        requestId,
        decision: "decline",
        feedback: "Use an explicit path.",
      });
      if (status === "resolved") {
        yield* response;
        assert.deepEqual(respondToRuntimeRequest.mock.calls, [
          [
            {
              requestId,
              decision: "decline",
              feedback: "Use an explicit path.",
            },
          ],
        ]);
        return;
      }
      const error = yield* response.pipe(Effect.flip);

      assert.equal(error.reason, "request-not-ready");
      assert.equal(
        error.message,
        `Runtime request ${requestId} on thread ${threadId} is not ready for response execution.`,
      );
      assert.isUndefined(error.cause);
      assert.equal(getSession.mock.calls.length, 0);
      assert.equal(respondToRuntimeRequest.mock.calls.length, 0);
    }).pipe(Effect.provide(layerTest));
  },
);

it.effect.each([
  { decision: "accept" as const, choice: "once" },
  { decision: "acceptForSession" as const, choice: "chat" },
  { decision: "acceptAlways" as const, choice: "chat_and_subagents" },
  { decision: "decline" as const, choice: "decline" },
  { decision: "cancel" as const, choice: "decline" },
])("routes a resolved hook approval to the host: $decision", ({ decision, choice }) => {
  const threadId = ThreadId.make("hook-approval-thread");
  const providerSessionId = ProviderSessionId.make("hook-approval-session");
  const requestId = RuntimeRequestId.make("hook-approval-request");
  const providerRespond = vi.fn(() => Effect.void);
  const hookResolve = vi.fn(() => Effect.void);
  const layerTest = RuntimeRequestService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getRuntimeResponseContext: () => Effect.succeed({ node: { runId: "run" } } as never),
          getThreadRecords: () =>
            Effect.succeed({
              runs: [{ id: "run", status: "running", activeAttemptId: "attempt" }],
              turnItems: [],
            } as never),
          getRuntimeRequest: () =>
            Effect.succeed({
              id: requestId,
              nodeId: NodeId.make("node"),
              providerTurnId: null,
              nativeRequestRef: null,
              hookOverride: true,
              hookOverrideAttemptId: "attempt" as never,
              kind: "permission",
              status: "resolved",
              decision,
              responseCapability: { type: "live", providerSessionId },
              createdAt: DateTime.makeUnsafe("2026-07-29T00:00:00Z"),
              resolvedAt: DateTime.makeUnsafe("2026-07-29T00:00:01Z"),
            }),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          get: () => Effect.succeedSome({ respondToRuntimeRequest: providerRespond } as never),
        }),
        Layer.mock(HookOverrideService.HookOverrideService)({
          resolve: hookResolve,
          authorize: () => false,
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
    yield* service.respond({ threadId, providerSessionId, requestId, decision });
    assert.deepEqual(hookResolve.mock.calls, [[requestId, choice]]);
    assert.equal(providerRespond.mock.calls.length, 0);
  }).pipe(Effect.provide(layerTest));
});

it.effect("a mismatched persisted hook decision cannot grant a broader override", () => {
  const threadId = ThreadId.make("hook-mismatch-thread");
  const providerSessionId = ProviderSessionId.make("hook-mismatch-session");
  const requestId = RuntimeRequestId.make("hook-mismatch-request");
  const hookResolve = vi.fn(() => Effect.void);
  const providerRespond = vi.fn(() => Effect.void);
  const layerTest = RuntimeRequestService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getRuntimeRequest: () =>
            Effect.succeed({
              id: requestId,
              nodeId: NodeId.make("node"),
              providerTurnId: null,
              nativeRequestRef: null,
              hookOverride: true,
              kind: "permission",
              status: "resolved",
              decision: "accept",
              responseCapability: { type: "live", providerSessionId },
              createdAt: DateTime.makeUnsafe("2026-07-29T00:00:00Z"),
              resolvedAt: DateTime.makeUnsafe("2026-07-29T00:00:01Z"),
            }),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          get: () => Effect.succeedSome({ respondToRuntimeRequest: providerRespond } as never),
        }),
        Layer.mock(HookOverrideService.HookOverrideService)({
          resolve: hookResolve,
          authorize: () => false,
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
    const result = yield* service
      .respond({ threadId, providerSessionId, requestId, decision: "acceptAlways" })
      .pipe(Effect.exit);
    assert.equal(result._tag, "Failure");
    assert.equal(hookResolve.mock.calls.length, 0);
    assert.equal(providerRespond.mock.calls.length, 0);
  }).pipe(Effect.provide(layerTest));
});

it.effect.each([
  { label: "stopped", status: "running", attempt: "attempt", interrupted: true },
  { label: "finished", status: "completed", attempt: "attempt", interrupted: false },
  { label: "retried", status: "running", attempt: "new-attempt", interrupted: false },
])("does not apply an approval after its run is $label", ({ status, attempt, interrupted }) => {
  const threadId = ThreadId.make("hook-stopped-thread");
  const providerSessionId = ProviderSessionId.make("hook-stopped-session");
  const requestId = RuntimeRequestId.make("hook-stopped-request");
  const hookResolve = vi.fn(() => Effect.void);
  const layerTest = RuntimeRequestService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getRuntimeRequest: () =>
            Effect.succeed({
              id: requestId,
              nodeId: NodeId.make("node"),
              providerTurnId: null,
              nativeRequestRef: null,
              hookOverride: true,
              hookOverrideAttemptId: "attempt" as never,
              kind: "permission",
              status: "resolved",
              decision: "accept",
              responseCapability: { type: "live", providerSessionId },
              createdAt: DateTime.makeUnsafe("2026-07-29T00:00:00Z"),
              resolvedAt: DateTime.makeUnsafe("2026-07-29T00:00:01Z"),
            }),
          getRuntimeResponseContext: () => Effect.succeed({ node: { runId: "run" } } as never),
          getThreadRecords: () =>
            Effect.succeed({
              runs: [{ id: "run", status, activeAttemptId: attempt }],
              turnItems: interrupted ? [{ type: "run_interrupt_request", runId: "run" }] : [],
            } as never),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          get: () => Effect.succeedNone,
        }),
        Layer.mock(HookOverrideService.HookOverrideService)({
          resolve: hookResolve,
          authorize: () => false,
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
    const result = yield* service
      .respond({ threadId, providerSessionId, requestId, decision: "accept" })
      .pipe(Effect.exit);
    assert.equal(result._tag, "Failure");
    assert.equal(hookResolve.mock.calls.length, 0);
  }).pipe(Effect.provide(layerTest));
});
