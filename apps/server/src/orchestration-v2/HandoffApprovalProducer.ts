import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Digest from "effect/crypto/Digest";
import * as Git from "../git/GitManager.ts";
import * as Terminals from "../terminal/Manager.ts";
import * as Projects from "./ProjectStore.ts";
import * as Sessions from "./ProviderSessionManager.ts";
import * as Outbox from "./EffectOutbox.ts";
import * as Threads from "./ThreadManagementService.ts";
import { automaticHandoffDeclaration } from "@t3tools/contracts/orchestrationV2";
import { CommandId, type RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { HandoffParked } from "./CoreHandoff.ts";
import { queryHandoffReadiness } from "./CoreHandoffReadiness.ts";
import { requestHandoffApproval } from "./HandoffApproval.ts";
import { withAutomaticHandoffAuthority } from "./AutomaticHandoffAuthority.ts";

export class HandoffApprovalProducer extends Context.Service<
  HandoffApprovalProducer,
  {
    readonly requestIfReady: (
      sourceId: ThreadId,
    ) => Effect.Effect<"accepted" | void, HandoffParked>;
  }
>()("t3/orchestration-v2/HandoffApprovalProducer") {}

const make = Effect.gen(function* () {
  const threads = yield* Threads.ThreadManagementService;
  const projects = yield* Projects.ProjectStoreV2;
  const sessions = yield* Sessions.ProviderSessionManagerV2;
  const outbox = yield* Outbox.EffectOutboxV2;
  const digest = yield* Digest.Digest;
  const git = yield* Effect.serviceOption(Git.GitManager);
  const terminals = yield* Effect.serviceOption(Terminals.TerminalManager);
  const requestIfReady = Effect.fn("HandoffApprovalProducer.requestIfReady")(
    function* (sourceId: ThreadId) {
      const parked = yield* outbox.get(`core-handoff:${sourceId}`);
      const records = yield* threads.getThreadRecords(sourceId, ["runtimeRequests"]);
      const acceptAutomatic = (requestId: RuntimeRequestId, generation: string) =>
        withAutomaticHandoffAuthority(
          { threadId: sourceId, requestId, generation },
          threads.dispatch({
            type: "runtime-request.respond",
            commandId: CommandId.make(`${requestId}:automatic-accept`),
            threadId: sourceId,
            requestId,
            decision: "accept",
            handoffGeneration: generation,
          }),
        );
      if (
        records.thread.handoffStopCommandId === undefined &&
        records.thread.handoffTransfer === undefined
      ) {
        // An earlier attempt can be cut off (execution timeout) after it recorded the automatic
        // review but before it accepted it. Finish that accept instead of leaving it open forever;
        // the accept path revalidates the roster and uses the same command id, so this is idempotent.
        const unaccepted = records.runtimeRequests.find(
          (request) =>
            request.status === "pending" &&
            request.responseCapability.type === "handoff" &&
            request.responseCapability.declaration === automaticHandoffDeclaration &&
            request.responseCapability.manualReview.length === 0 &&
            (Option.isNone(parked) ||
              DateTime.toEpochMillis(request.createdAt) >= Date.parse(parked.value.createdAt)),
        );
        if (unaccepted !== undefined && unaccepted.responseCapability.type === "handoff") {
          const review = unaccepted.responseCapability;
          yield* acceptAutomatic(review.requestId, review.generation);
          return "accepted" as const;
        }
      }
      if (
        records.thread.handoffStopCommandId !== undefined ||
        records.thread.handoffTransfer !== undefined ||
        records.runtimeRequests.some(
          (request) =>
            request.responseCapability.type === "handoff" &&
            (Option.isNone(parked) ||
              DateTime.toEpochMillis(request.createdAt) >= Date.parse(parked.value.createdAt)),
        )
      )
        return;
      if (Option.isNone(git) || Option.isNone(terminals))
        return yield* new HandoffParked({
          message: "Physical readiness owners unavailable; request remains parked.",
        });
      const successor = yield* threads.getThreadShell(
        ThreadId.make(`core-handoff:${sourceId}:successor`),
      );
      if (successor !== null) return;
      return yield* Effect.gen(function* () {
        const observed = yield* queryHandoffReadiness(sourceId);
        if (
          !observed.stable ||
          (observed.classification !== "manual_review" &&
            observed.classification !== "automatically_eligible")
        )
          return yield* new HandoffParked({
            message: "Source is not ready for handoff; the request remains parked.",
          });
        if (observed.classification === "manual_review") {
          yield* requestHandoffApproval(sourceId, observed.generation);
          return;
        }
        const review = yield* requestHandoffApproval(sourceId, observed.generation, "automatic");
        yield* acceptAutomatic(review.requestId, review.generation);
        return "accepted" as const;
      }).pipe(
        Effect.provideService(Threads.ThreadManagementService, threads),
        Effect.provideService(Projects.ProjectStoreV2, projects),
        Effect.provideService(Sessions.ProviderSessionManagerV2, sessions),
        Effect.provideService(Outbox.EffectOutboxV2, outbox),
        Effect.provideService(Digest.Digest, digest),
        Effect.provideService(Git.GitManager, git.value),
        Effect.provideService(Terminals.TerminalManager, terminals.value),
      );
    },
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- a parked request only needs the fixed reason, whatever the review failure was
        new HandoffParked({
          message: "Review observation changed or was unavailable; request remains parked.",
        }),
    ),
  );
  return HandoffApprovalProducer.of({ requestIfReady });
});
export const layer = Layer.effect(HandoffApprovalProducer, make);
