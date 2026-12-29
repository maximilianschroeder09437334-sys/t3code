import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as AttachmentClaims from "./AttachmentClaims.ts";
import * as ThreadLaunch from "./ThreadLaunchService.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { remapComposerContextAttachments } from "@t3tools/shared/composerContextReferences";
import { appendUserInputAttachmentPaths } from "../provider/userInputAttachments.ts";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { extractedTextPath } from "../attachmentPaths.ts";
import { resolveAttachmentPath } from "../attachmentStore.ts";
import { rpcAuthorizationError } from "../auth/RpcAuthorization.ts";
import { isProviderSignOutPrompt } from "./CommandPolicy.ts";
import { ProjectionStoreThreadNotFoundError } from "./ProjectionStore.ts";
import { ComposerRoute, transferredTo } from "./ThreadTakeover.ts";

// These failures precede commitCommand; generic dispatch errors can follow commits and remain ambiguous.
function dispatchWasNotAccepted(
  error: Orchestrator.OrchestratorV2Error | ThreadManagement.ThreadManagementError,
) {
  switch (error._tag) {
    case "OrchestratorCommandRejectedError":
    case "OrchestratorThreadAlreadyExistsError":
    case "OrchestratorProjectionError":
    case "OrchestratorProviderAdapterError":
    case "OrchestratorCommandPreviouslyRejectedError":
    case "OrchestratorCommandIdConflictError":
    case "OrchestratorSubagentThreadReadOnlyError":
    case "OrchestratorThreadMovedError":
    case "OrchestratorThreadAboveModeLimitError":
    case "OrchestratorProviderSelectionBusyError":
    case "OrchestratorRuntimeModeAboveCeilingError":
    case "OrchestratorSteerBlockedByQuestionError":
    case "ThreadManagementProviderInstanceDisabledError":
    case "ThreadManagementWorktreeRestoreError":
    case "ThreadManagementAgentRuleRefusedError":
      return true;
    default:
      return false;
  }
}
const isOrchestratorError = Schema.is(Orchestrator.OrchestratorV2Error);
const isThreadManagementError = Schema.is(ThreadManagement.ThreadManagementError);

const releaseUnusedClaims = Effect.fn("ThreadMessageIntake.releaseUnusedClaims")(function* (
  claimedPaths: ReadonlyArray<string>,
  accepted: ReadonlyArray<ChatAttachment>,
) {
  if (claimedPaths.length === 0) return;
  const config = yield* ServerConfig.ServerConfig;
  const retained = new Set(
    accepted.flatMap((attachment) => {
      const path = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment,
      });
      return path ? [path, extractedTextPath(path)] : [];
    }),
  );
  yield* AttachmentClaims.releaseClaimedAttachments(
    claimedPaths.filter((path) => !retained.has(path)),
  );
});

/**
 * A guest message goes out with the files the guest attached, never ones a client names. They
 * are already the thread's attachments. A message no longer waiting gets none; the orchestrator
 * then refuses or replays the send.
 */
const withGuestAttachments = Effect.fn("ThreadMessageIntake.withGuestAttachments")(function* (
  command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
) {
  if (command.guestMessageId === undefined) return command;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { threadId } = command;
  const { thread } = yield* threads.getThreadRecords(threadId, []).pipe(
    // Record reads include deleted threads. Keep the snapshot's not-found error for them.
    Effect.filterOrFail(
      ({ thread }) => thread.deletedAt === null,
      () =>
        new Orchestrator.OrchestratorProjectionError({
          threadId,
          cause: new ProjectionStoreThreadNotFoundError({ threadId }),
        }),
    ),
    Effect.mapError(
      (cause) =>
        new AttachmentClaims.AttachmentClaimError({
          message: "Failed to read the guest message.",
          cause,
        }),
    ),
  );
  const message = thread.guestShare?.messages.find(
    (candidate) => candidate.id === command.guestMessageId && candidate.status === "pending",
  );
  return { ...command, attachments: message?.attachments ?? [] };
});

/**
 * For a caller without `providers:manage`. An edit that omits `attachments` keeps the queued
 * ones, so `/logout` signs out only when the queued message has none. The edit goes on with
 * the files read here, so an edit racing this one cannot strip them afterwards.
 */
export const withQueuedAttachmentsOnSignOutText = Effect.fn(
  "ThreadMessageIntake.withQueuedAttachmentsOnSignOutText",
)(function* (command: Extract<OrchestrationV2Command, { readonly type: "queued-run.edit" }>) {
  if (
    command.attachments !== undefined ||
    !isProviderSignOutPrompt({ text: command.text, attachments: [] })
  ) {
    return command;
  }
  const threads = yield* ThreadManagement.ThreadManagementService;
  // A retry of an accepted edit replays its receipt, even after its run left the queue.
  if (yield* threads.hasReceipt(command.commandId)) return command;
  const { runs } = yield* threads.getThreadRecords(command.threadId, ["runs"], {
    runIds: [command.runId],
  });
  const queuedRun = runs.find((run) => run.id === command.runId && run.status === "queued");
  const attachments =
    queuedRun === undefined
      ? []
      : ((yield* threads.getMessagesById(command.threadId, [queuedRun.userMessageId])).get(
          queuedRun.userMessageId,
        )?.attachments ?? []);
  if (attachments.length === 0) return yield* rpcAuthorizationError(AuthProvidersManageScope);
  return { ...command, attachments };
});

type ComposerMessage = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

function isComposerMessage(command: OrchestrationV2Command): command is ComposerMessage {
  return (
    command.type === "message.dispatch" &&
    command.createdBy === "user" &&
    (command.creationSource === "web" || command.creationSource === "mobile") &&
    command.scheduledTaskId === undefined &&
    command.notification === undefined &&
    command.guestMessageId === undefined &&
    command.idleCompaction === undefined &&
    command.delegatedCompletion === undefined &&
    command.manualContinuationOfRunId === undefined &&
    command.restartContinuationOfRunId === undefined &&
    command.hookContinuationOfRunId === undefined &&
    command.steerFollowUpOfRunId === undefined &&
    command.usageLimitContinuationOfRunId === undefined &&
    (command.dispatchMode.type === "start_immediately" ||
      command.dispatchMode.type === "queue_after_active")
  );
}

const resolveComposerRoute = Effect.fn("ThreadMessageIntake.resolveComposerRoute")(function* (
  command: ComposerMessage,
  threads: ThreadManagement.ThreadManagementServiceShape,
  followsRedirects: boolean,
) {
  const reject = () =>
    new Orchestrator.OrchestratorCommandRejectedError({
      commandId: command.commandId,
      commandType: command.type,
      cause: "Could not verify the current successor. Reopen the current thread and try again.",
    });
  const predecessors: { threadId: ThreadId; sequence: number }[] = [];
  const seen = new Set<ThreadId>();
  let { thread } = yield* threads.getThreadRecords(command.threadId, []);
  const recipient = yield* threads.messageReceiptThreadId(command.commandId);
  if (recipient !== undefined) {
    // Unsettling clears a forward link. Only replay on a recorded descendant with this message.
    if (recipient !== command.threadId) {
      if (!(yield* threads.getMessagesById(recipient, [command.messageId])).has(command.messageId))
        return yield* reject();
      let id = recipient;
      while (id !== command.threadId) {
        if (seen.has(id)) return yield* reject();
        seen.add(id);
        const { thread: delivered } = yield* threads.getThreadRecords(id, []);
        const parent =
          delivered.succeeds?.threadId ??
          delivered.handoffSourceThreadId ??
          delivered.continues?.threadId;
        if (parent == null || delivered.projectId !== thread.projectId) return yield* reject();
        id = parent;
      }
    }
    return { command: { ...command, threadId: recipient }, predecessors, replay: true };
  }
  while (followsRedirects) {
    if (thread.supersededBy == null && transferredTo(thread) === undefined) break;
    const threadId = thread.id;
    seen.add(threadId);
    const sequence = yield* threads.getThreadEventSequence(threadId);
    const source = (yield* threads.getThreadRecords(threadId, [])).thread;
    const transfer = transferredTo(source);
    const nextId = source.supersededBy?.threadId ?? transfer;
    if (
      nextId === undefined ||
      seen.has(nextId) ||
      source.deletedAt !== null ||
      (transfer !== undefined && transfer !== nextId) ||
      (source.continuedBy?.state === "effective" && source.continuedBy.threadId !== nextId)
    )
      return yield* reject();
    const next = (yield* threads.getThreadRecords(nextId, [])).thread;
    const takeover = source.continuedBy;
    const verified =
      transfer !== undefined
        ? next.handoffSourceThreadId === source.id
        : next.succeeds?.threadId === source.id ||
          (takeover?.state === "effective" &&
            next.continues?.threadId === source.id &&
            next.continues.transferId === takeover.transferId);
    if (
      !verified ||
      next.id !== nextId ||
      next.projectId !== source.projectId ||
      next.deletedAt !== null
    )
      return yield* reject();
    predecessors.push({ threadId, sequence });
    thread = next;
  }
  if (predecessors.length === 0) {
    if (command.expectsSuccessor) return yield* reject();
    return { command, predecessors, replay: false };
  }
  // A thread archived after it handed on still leads to the live end; an archived end does not.
  if (thread.archivedAt !== null) return yield* reject();
  const { modelSelection: _model, titleSeed: _title, ...message } = command;
  const redirected: ComposerMessage = {
    ...message,
    threadId: thread.id,
    ...(message.dispatchMode.type === "start_immediately" && message.deliveryIntent === undefined
      ? { deliveryIntent: "auto" as const }
      : {}),
  };
  return { command: redirected, predecessors, replay: false };
});

/**
 * `sender.managesProviders` is whether the caller holds `providers:manage`. RPC authorization
 * has already checked every command whose payload shows a provider sign-out; a queued edit
 * that keeps its attachments is the one case decided here. `sender.followsRedirects: false` is
 * a client that would not notice its reply went to another thread.
 */
export const dispatchCommand = Effect.fn("ThreadMessageIntake.dispatchCommand")(function* (
  incoming: OrchestrationV2Command,
  sender: { readonly managesProviders: boolean; readonly followsRedirects?: boolean },
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const reopens = sender.followsRedirects === false;
  const route = isComposerMessage(incoming)
    ? yield* resolveComposerRoute(incoming, threads, !reopens)
    : undefined;
  const command =
    route?.command ??
    (incoming.type === "message.dispatch"
      ? yield* withGuestAttachments(incoming)
      : incoming.type === "queued-run.edit" && !sender.managesProviders
        ? yield* withQueuedAttachmentsOnSignOutText(incoming)
        : incoming);
  if (command.type === "runtime-request.respond" && command.attachmentsByQuestionId) {
    const config = yield* ServerConfig.ServerConfig;
    const incomingByQuestionId = command.attachmentsByQuestionId;
    yield* AttachmentClaims.validateAttachmentLimits(Object.values(incomingByQuestionId).flat());
    const claimedPaths: string[] = [];
    const prepared = yield* Effect.gen(function* () {
      const attachmentsByQuestionId: import("@t3tools/contracts/providerPolicy").UserInputAttachments =
        {};
      for (const [questionId, attachments] of Object.entries(incomingByQuestionId)) {
        const claimed = yield* AttachmentClaims.claimPendingAttachments({
          threadId: command.threadId,
          attachments,
        });
        claimedPaths.push(...claimed.claimedPaths);
        Object.defineProperty(attachmentsByQuestionId, questionId, {
          value: claimed.attachments,
          enumerable: true,
        });
      }
      // An answer by message carries its files as message attachments, not paths in its text.
      const { runtimeRequests } = yield* threads
        .getThreadRecords(command.threadId, ["runtimeRequests"], {
          runtimeRequestId: command.requestId,
          runtimeRequestStatuses: ["pending", "resolved"],
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new AttachmentClaims.AttachmentClaimError({
                message: "Failed to read the question.",
                cause,
              }),
          ),
        );
      const [request] = runtimeRequests;
      // A question closed by a handoff or replaced by its waiting copy also gets its answer that way.
      const answersByMessage =
        request?.responseCapability.type === "message" || request?.status === "resolved";
      const answers = answersByMessage
        ? (command.answers ?? {})
        : yield* appendUserInputAttachmentPaths({
            answers: command.answers ?? {},
            attachmentsByQuestionId,
            attachmentsDir: config.attachmentsDir,
          }).pipe(
            Effect.mapError(
              (cause) => new AttachmentClaims.AttachmentClaimError({ message: cause.issue }),
            ),
          );
      return { answers, attachmentsByQuestionId };
    }).pipe(Effect.onError(() => AttachmentClaims.releaseClaimedAttachments(claimedPaths)));
    return yield* threads
      .dispatch({
        ...command,
        answers: prepared.answers,
        attachmentsByQuestionId: prepared.attachmentsByQuestionId,
      })
      .pipe(
        Effect.tap((result) => {
          // Replayed receipts refer to the first answer; release this attempt's unused copies only with a resolved item.
          // Missing questionAnswer means no accepted attachments; missing resolution leaves delivery ambiguous.
          const answeredItems = result.storedEvents.flatMap(({ event }) =>
            event.type === "turn-item.updated" &&
            event.payload.type === "user_input_request" &&
            event.payload.requestId === command.requestId
              ? [event.payload]
              : [],
          );
          // An answer that arrived after a handoff holds its files in the successor's message.
          const movedAnswers = result.storedEvents.flatMap(({ event }) =>
            event.type === "message.updated" &&
            event.payload.id.startsWith("message:superseded-answer:")
              ? [event.payload]
              : [],
          );
          return answeredItems.length > 0 || movedAnswers.length > 0
            ? releaseUnusedClaims(claimedPaths, [
                ...answeredItems.flatMap((item) =>
                  item.questionAnswer === undefined
                    ? []
                    : Object.values(item.questionAnswer.attachmentsByQuestionId).flat(),
                ),
                ...movedAnswers.flatMap((message) => message.attachments),
              ])
            : Effect.void;
        }),
        Effect.tapError((error) =>
          dispatchWasNotAccepted(error)
            ? AttachmentClaims.releaseClaimedAttachments(claimedPaths)
            : Effect.void,
        ),
      );
  }
  if (
    command.type !== "message.dispatch" &&
    (command.type !== "queued-run.edit" || command.attachments === undefined)
  )
    return yield* threads.dispatch(command);
  // An accepted edit's retry replays its receipt even if a later cleanup removed its files.
  if (command.type === "queued-run.edit") {
    if (yield* threads.hasReceipt(command.commandId)) {
      return yield* threads.dispatch(command);
    }
    const config = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    // A stale view can keep a file that another client's edit dropped and deleted.
    for (const attachment of command.attachments ?? []) {
      if (AttachmentClaims.attachmentIsPendingUpload(attachment)) continue;
      const path = resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment });
      if (
        path !== null &&
        !(yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false)))
      ) {
        return yield* new AttachmentClaims.AttachmentClaimError({
          message: `Attachment '${attachment.name}' cannot be sent: attachment not found.`,
        });
      }
    }
  }
  const redirected =
    route !== undefined &&
    incoming.type === "message.dispatch" &&
    incoming.threadId !== command.threadId;
  const acknowledge = (result: Orchestrator.OrchestratorV2DispatchResult) =>
    redirected ? { ...result, redirectedToThreadId: command.threadId } : result;
  if (route?.replay) return acknowledge(yield* threads.dispatch(command));
  // Register cleanup as the claim completes. A live confirmation may cancel a
  // retry before dispatch starts, or while it waits for the thread lock.
  const claim = yield* Effect.acquireRelease(
    AttachmentClaims.claimPendingAttachments({
      threadId: command.threadId,
      attachments: command.attachments ?? [],
    }),
    (claimed, exit) => {
      if (
        !Exit.hasInterrupts(exit) ||
        command.type !== "message.dispatch" ||
        claimed.claimedPaths.length === 0
      )
        return Effect.void;
      return Effect.gen(function* () {
        if (!(yield* threads.hasAcceptedReceipt(command.commandId))) return;
        const messages = yield* threads.getMessagesById(command.threadId, [command.messageId]);
        const stored = messages.get(command.messageId);
        if (stored) yield* releaseUnusedClaims(claimed.claimedPaths, stored.attachments);
      }).pipe(Effect.ignore({ log: "Warn" }));
    },
    { interruptible: true },
  ).pipe(Effect.result);
  if (claim._tag === "Failure") {
    // A retry can lose access to the upload after the first send or edit committed its own copy.
    if (yield* threads.hasReceipt(command.commandId)) {
      return acknowledge(yield* threads.dispatch(command));
    }
    return yield* claim.failure;
  }
  const claimed = claim.success;
  return yield* threads
    .dispatch({
      ...command,
      attachments: claimed.attachments,
      ...(command.context
        ? {
            context: remapComposerContextAttachments(
              command.context,
              command.attachments ?? [],
              claimed.attachments,
            ),
          }
        : {}),
    })
    .pipe(
      Effect.provideService(
        ComposerRoute,
        redirected
          ? { commandId: command.commandId, predecessors: route.predecessors }
          : reopens
            ? { commandId: command.commandId, reopens }
            : undefined,
      ),
      Effect.map(acknowledge),
      Effect.tap((result) =>
        releaseUnusedClaims(
          claimed.claimedPaths,
          result.storedEvents.flatMap(({ event }) =>
            event.type === "message.updated" ? event.payload.attachments : [],
          ),
        ),
      ),
      Effect.tapError((error) =>
        dispatchWasNotAccepted(error)
          ? AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths)
          : Effect.void,
      ),
    );
}, Effect.scoped);

class AttachmentSendConflictError extends Schema.TaggedError<AttachmentSendConflictError>()(
  "AttachmentSendConflictError",
  {},
) {
  override get message(): string {
    return "This clientRequestId was already used for another send. Use a new key for a new message.";
  }
}

const sendToThread = Effect.fn("ThreadMessageIntake.sendToThread")(function* (
  input: ThreadManagement.ThreadManagementSendInput,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const claim = yield* AttachmentClaims.claimPendingAttachments(input).pipe(Effect.result);
  if (claim._tag === "Failure") {
    // A rejected send's retry replays its rejection even after the upload is gone.
    if (yield* threads.hasReceipt(input.commandId)) return yield* threads.sendToThread(input);
    return yield* claim.failure;
  }
  const claimed = claim.success;
  return yield* threads.sendToThread({ ...input, attachments: claimed.attachments }).pipe(
    Effect.tap((result) => releaseUnusedClaims(claimed.claimedPaths, result.message.attachments)),
    Effect.tapError((error) =>
      dispatchWasNotAccepted(error)
        ? AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths)
        : Effect.void,
    ),
  );
});

export const makeAttachmentSender = Effect.gen(function* () {
  const sends = yield* KeyedLock.make<CommandId>();
  return Effect.fn("ThreadMessageIntake.sendAttachments")(function* ({
    retryable,
    ...input
  }: ThreadManagement.ThreadManagementSendInput & { readonly retryable: boolean }) {
    if (!retryable) return yield* sendToThread(input);
    // Claims happen before dispatch takes the thread lock. Only the first call needs the pending files.
    return yield* sends.withLock(
      input.commandId,
      Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        if (!(yield* threads.hasAcceptedReceipt(input.commandId)))
          return yield* sendToThread(input);
        const { runs } = yield* threads.getProjectThreadRecords(input, ["runs"], {
          runForMessageId: input.messageId,
        });
        const run = runs[0];
        if (run === undefined) return yield* new AttachmentSendConflictError();
        return { run };
      }),
    );
  });
});

export const launchThread = Effect.fn("ThreadMessageIntake.launchThread")(function* (
  input: ThreadLaunch.ThreadLaunchInput,
) {
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  yield* AttachmentClaims.validateAttachmentLimits(input.initialMessage?.attachments ?? []);
  if (!input.initialMessage?.attachments.some(AttachmentClaims.attachmentIsPendingUpload)) {
    return yield* launches.launch(input);
  }
  if (input.threadId === undefined) {
    return yield* new AttachmentClaims.AttachmentClaimError({
      message: "Uploaded attachments need a thread id at launch.",
    });
  }
  const claimed = yield* AttachmentClaims.claimPendingAttachments({
    threadId: input.threadId,
    attachments: input.initialMessage.attachments,
  });
  return yield* launches
    .launch({
      ...input,
      initialMessage: {
        ...input.initialMessage,
        attachments: claimed.attachments,
        ...(input.initialMessage.context
          ? {
              context: remapComposerContextAttachments(
                input.initialMessage.context,
                input.initialMessage.attachments,
                claimed.attachments,
              ),
            }
          : {}),
      },
    })
    .pipe(
      Effect.tap((result) =>
        releaseUnusedClaims(
          claimed.claimedPaths,
          result.projection.messages.flatMap((message) => message.attachments),
        ),
      ),
      Effect.tapError((error) => {
        if (error._tag === "ThreadManagementProviderInstanceDisabledError") {
          return AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths);
        }
        // Project/receipt reads precede dispatch; create-thread errors can wrap post-message reads and prove nothing alone.
        const notAccepted =
          error.operation === "resolve-project" ||
          error.operation === "read-receipt" ||
          ((error.operation === "create-thread" || error.operation === "dispatch-message") &&
            (isOrchestratorError(error.cause) || isThreadManagementError(error.cause)) &&
            // Projection errors under create-thread can occur after the message commit.
            (error.operation !== "create-thread" ||
              error.cause._tag !== "OrchestratorProjectionError") &&
            dispatchWasNotAccepted(error.cause));
        return notAccepted
          ? AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths)
          : Effect.void;
      }),
    );
});
