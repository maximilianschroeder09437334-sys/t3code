// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import { normalizePreviewUrl } from "@t3tools/shared/preview";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PREVIEW_RECORDING_STOP_TIMEOUT_MS,
  PreviewAutomationRecordingTransferError,
  PreviewAutomationRecordingDesktopUpdateRequiredError,
  PreviewAutomationRecordingArtifact,
  PreviewAutomationActInputs,
  OrchestratorMcpFailure,
  type ToolActivityIcon,
  type ThreadId,
  type OrchestrationV2AppThread,
  type PreviewAutomationOperation,
  type PreviewAutomationOpenInput,
  type PreviewAutomationRecordingStatus,
  type PreviewAutomationResizeResult,
  type PreviewAutomationSetColorSchemeResult,
  type PreviewAutomationSnapshot,
  type PreviewAutomationStatus,
  type PreviewTabId,
} from "@t3tools/contracts";

import {
  parseAttachmentUuid,
  parseAttachmentFileExtension,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  toSafeThreadAttachmentSegment,
} from "../../../attachmentStore.ts";
import { resolveAttachmentRelativePath } from "../../../attachmentPaths.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { assertLiveCaller, loadCaller } from "../../threadAccess.ts";
import * as HookRegistry from "../../../hooks/HookRegistry.ts";
import * as HookOverrideService from "../../../hooks/HookOverrideService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { BrowserRecoveryTracker } from "./BrowserRecovery.ts";
import { PreviewSnapshotToolkit, PreviewStandardToolkit, PreviewToolkit } from "./tools.ts";

const browserRecovery = new BrowserRecoveryTracker();
const browserActionLocks = new Map<
  ThreadId,
  { readonly semaphore: Semaphore.Semaphore; users: number }
>();
const withBrowserActionLock = <A, E, R>(threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    let entry = browserActionLocks.get(threadId);
    if (!entry) {
      entry = { semaphore: Semaphore.makeUnsafe(1), users: 0 };
      browserActionLocks.set(threadId, entry);
    }
    entry.users += 1;
    const acquired = entry;
    return acquired.semaphore
      .withPermits(1)(effect)
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            acquired.users -= 1;
            if (acquired.users === 0 && browserActionLocks.get(threadId) === acquired)
              browserActionLocks.delete(threadId);
          }),
        ),
      );
  });

/** Whether a preview the agent
 * said nothing about surfaces is the user's `browserAutoShowFloatingPreview`
 * preference, which is desktop-local and unreadable from here — filling in
 * `true` would silently override it for every `preview_open`.
 */
function normalizePreviewOpenInput(input: PreviewAutomationOpenInput): PreviewAutomationOpenInput {
  const open = input.open ?? input.show;
  return {
    ...input,
    ...(open === undefined ? {} : { open, show: open }),
    reuseExistingTab: input.reuseExistingTab ?? true,
  };
}

const invoke = Effect.fn("PreviewToolkit.invoke")(function* <A>(
  operation: PreviewAutomationOperation,
  input: unknown,
  timeoutMs?: number,
  tabId?: PreviewTabId,
): Effect.fn.Return<
  { result: A; toolIcon?: ToolActivityIcon },
  import("@t3tools/contracts").PreviewAutomationError,
  McpInvocationContext.McpInvocationContext | PreviewAutomationBroker.PreviewAutomationBroker
> {
  const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  let targetTabId = tabId;
  const result = yield* broker.invoke<A>({
    onTargetTab: (resolvedTabId) => {
      targetTabId = resolvedTabId;
    },
    scope,
    operation,
    input,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(tabId === undefined ? {} : { tabId }),
  });
  if (["status", "open", "navigate", "snapshot"].includes(operation)) return { result };
  const statusTabId =
    (operation !== "evaluate" && typeof result === "object" && result !== null
      ? (result as { tabId?: PreviewTabId }).tabId
      : undefined) ?? targetTabId;
  const page = yield* broker
    .invoke<PreviewAutomationStatus>({
      scope,
      operation: "status",
      input: {},
      timeoutMs: 500,
      updateCurrentTab: false,
      ...(statusTabId === undefined ? {} : { tabId: statusTabId }),
    })
    .pipe(Effect.orElseSucceed(() => null));
  return {
    result,
    ...(page?.url && /^https?:\/\//i.test(page.url) && page.url.length <= 4096
      ? { toolIcon: { _tag: "website" as const, pageUrl: page.url } }
      : {}),
  };
});

const invokeTargeted = <A extends object>(
  operation: PreviewAutomationOperation,
  input: {
    readonly tabId?: PreviewTabId | undefined;
    readonly [key: string]: unknown;
  },
  timeoutMs?: number,
) => {
  const { tabId, ...operationInput } = input;
  return invoke<A>(operation, operationInput, timeoutMs, tabId).pipe(
    Effect.map(({ result, toolIcon }) => ({
      ...result,
      ...(toolIcon ? { toolIcon } : {}),
    })),
  );
};

const decodeActInput = Record.map(PreviewAutomationActInputs, (schema) =>
  Schema.decodeUnknownEffect(schema),
);

const UploadedRecordingArtifact = Schema.Struct({
  ...PreviewAutomationRecordingArtifact.fields,
  uploadedAttachmentId: Schema.optional(Schema.String),
});
const decodeUploadedRecordingArtifact = Schema.decodeUnknownEffect(UploadedRecordingArtifact);

export const claimPreviewRecording = Effect.fn("PreviewToolkit.claimRecording")(function* (
  threadId: ThreadId,
  response: unknown,
) {
  const artifact = yield* decodeUploadedRecordingArtifact(response).pipe(
    Effect.mapError(
      (cause) =>
        new PreviewAutomationRecordingTransferError({
          threadId,
          cause,
        }),
    ),
  );
  if (!artifact.uploadedAttachmentId) {
    return yield* new PreviewAutomationRecordingDesktopUpdateRequiredError({ threadId });
  }
  const config = yield* ServerConfig.ServerConfig;
  const uuid = parseAttachmentUuid(artifact.uploadedAttachmentId);
  const extension = parseAttachmentFileExtension(artifact.uploadedAttachmentId);
  const threadSegment = toSafeThreadAttachmentSegment(threadId);
  const pendingId = `${PENDING_ATTACHMENT_THREAD_SEGMENT}-${uuid}-${extension}`;
  if (!uuid || !extension || !threadSegment || artifact.uploadedAttachmentId !== pendingId) {
    return yield* new PreviewAutomationRecordingTransferError({
      threadId,
    });
  }
  const finalId = `${threadSegment}-${uuid}-${extension}`;
  const currentPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${pendingId}.${extension}`,
  });
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${finalId}.${extension}`,
  });
  if (!currentPath || !finalPath) {
    return yield* new PreviewAutomationRecordingTransferError({ threadId });
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const validateFile = (filePath: string) =>
    fileSystem.stat(filePath).pipe(
      Effect.filterOrFail(
        (stat) =>
          stat.type === "File" &&
          Number(stat.size) === artifact.sizeBytes &&
          artifact.sizeBytes > 0 &&
          artifact.sizeBytes <= PROVIDER_SEND_TURN_MAX_FILE_BYTES,
        () => new PreviewAutomationRecordingTransferError({ threadId }),
      ),
    );
  yield* Effect.gen(function* () {
    yield* validateFile(currentPath);
    yield* fileSystem.rename(currentPath, finalPath);
  }).pipe(
    Effect.catchIf(
      (cause) =>
        cause._tag !== "PreviewAutomationRecordingTransferError" &&
        cause.reason._tag === "NotFound",
      () => validateFile(finalPath),
    ),
    Effect.mapError((cause) => new PreviewAutomationRecordingTransferError({ threadId, cause })),
  );
  const { uploadedAttachmentId: _uploadedAttachmentId, ...recording } = artifact;
  return { ...recording, id: finalId, path: finalPath };
});

type BrowserHookBlocker = Parameters<
  HookOverrideService.HookOverrideService["Service"]["recordDenial"]
>[0]["hook"] & { readonly name: string };

const failBrowserHook = Effect.fn("PreviewToolkit.failBrowserHook")(function* (input: {
  readonly caller: McpInvocationContext.McpThreadCaller;
  readonly runId?: string | undefined;
  readonly attemptId?: string | undefined;
  readonly messages: ReadonlyArray<string>;
  readonly blocker?: BrowserHookBlocker | undefined;
  readonly description: string;
  readonly fallback: string;
  readonly actionId?: string | undefined;
  readonly overridable?: boolean | undefined;
}) {
  const overrides = yield* Effect.serviceOption(HookOverrideService.HookOverrideService);
  let message = HookRegistry.hookDenialInstruction(input.messages, input.fallback);
  if (Option.isSome(overrides) && input.runId !== undefined && input.blocker !== undefined) {
    const denial = yield* overrides.value.recordDenial({
      threadId: input.caller.threadId,
      runId: input.runId,
      attemptId: input.attemptId,
      providerSessionId: input.caller.providerSessionId,
      caller: input.caller.subagent === true ? "subagent" : "root_or_native_subagent",
      hook: input.blocker,
      hookName: input.blocker.name,
      actionId: input.actionId ?? input.description,
      actionDescription: input.description,
      reason: input.messages.join("\n") || input.fallback,
      overridable: input.overridable === true,
    });
    message +=
      input.overridable === true
        ? `\nIf an exception is genuinely necessary, request human approval with t3_hook_request_override using denialId ${denial.id}.`
        : `\nT3 hook correction reference: ${denial.id}.`;
  }
  return yield* new OrchestratorMcpFailure({ code: "invalid_request", message });
});

function browserNavigationOrigin(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(normalizePreviewUrl(url)).origin;
  } catch {
    return null;
  }
}

const verifiedBrowserHookAncestors = Effect.fn("PreviewToolkit.verifiedHookAncestors")(function* (
  thread: OrchestrationV2AppThread,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const ancestors: string[] = [];
  const seen = new Set<string>([thread.id]);
  let current = thread;
  while (
    current.lineage?.relationshipToParent === "subagent" &&
    current.lineage.parentThreadId !== null
  ) {
    const parent = current.lineage.parentThreadId;
    if (seen.has(parent) || ancestors.length >= 32) return [];
    seen.add(parent);
    ancestors.push(parent);
    const record = yield* threads
      .getThreadRecords(parent, [])
      .pipe(Effect.orElseSucceed(() => null));
    if (record === null) return [];
    current = record.thread;
  }
  return ancestors;
});

function reviewableBrowserUrl(url: string | undefined): string | undefined {
  if (url === undefined) return;
  try {
    const parsed = new URL(normalizePreviewUrl(url));
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.href === `${parsed.origin}/`
    )
      return parsed.href;
  } catch {
    return;
  }
}

const checkBrowserNavigationHook = Effect.fn("PreviewToolkit.checkBrowserNavigationHook")(
  function* (input: {
    readonly operation: "open" | "navigate";
    readonly url?: string | undefined;
    readonly request: unknown;
    readonly canReview: boolean;
    readonly tabDescription: string;
  }) {
    const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
    const threadId = scope.thread.threadId;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projection = yield* threads.getThreadRecords(threadId, ["runs"]).pipe(
      Effect.mapError(
        () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Could not load this thread's browser safeguard.",
          }),
      ),
    );
    const origin = browserNavigationOrigin(input.url);
    const reviewableUrl = input.canReview ? reviewableBrowserUrl(input.url) : undefined;
    const latestRun = projection.runs?.at(-1);
    const runId = latestRun?.status === "running" ? latestRun.id : undefined;
    const attemptId = latestRun?.status === "running" ? latestRun.activeAttemptId : undefined;
    const overrides = yield* Effect.serviceOption(HookOverrideService.HookOverrideService);
    // @effect-diagnostics-next-line preferSchemaOverJson:off - bind the grant to the decoded request.
    const encodedAction = JSON.stringify([input.operation, input.request, attemptId]);
    const actionId = NodeCrypto.createHash("sha256").update(encodedAction).digest("hex");
    const verifiedSubagentAncestors =
      scope.thread.subagent === true ? yield* verifiedBrowserHookAncestors(projection.thread) : [];
    const actor =
      runId === undefined || !attemptId
        ? undefined
        : {
            threadId,
            runId,
            providerSessionId: scope.thread.providerSessionId,
            caller:
              scope.thread.subagent === true
                ? ("subagent" as const)
                : ("root_or_native_subagent" as const),
            actionId,
            verifiedSubagentAncestors,
          };
    const hooks = yield* HookRegistry.HookRegistry;
    const decision = yield* hooks
      .runEvent({
        projectId: projection.thread.projectId,
        event: "before_browser_navigation",
        payload: { threadId, operation: input.operation, origin },
        includeBlocker: true,
        ...(actor !== undefined && Option.isSome(overrides)
          ? { authorizeApprovedOverride: (hook) => overrides.value.authorize({ ...actor, hook }) }
          : {}),
      })
      .pipe(
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "The browser navigation safeguard could not run.",
            }),
        ),
      );
    if (!decision.allowed)
      return yield* failBrowserHook({
        caller: scope.thread,
        runId,
        attemptId: attemptId ?? undefined,
        messages: decision.messages,
        blocker: decision.blocker,
        actionId,
        overridable: reviewableUrl !== undefined && actor !== undefined,
        description: `Browser ${input.operation}${reviewableUrl === undefined ? (origin === null ? "" : ` ${origin}`) : ` ${reviewableUrl}`} in ${input.tabDescription}`,
        fallback: "A browser navigation safeguard blocked this action.",
      });
  },
);

const handlers = {
  preview_dialog: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationStatus>("dialog", input),
  ),
  preview_status: McpToolAccess.readsAsCaller(
    Effect.fn("PreviewToolkit.statusWithRecovery")(function* (input) {
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const generation = browserRecovery.generation(scope.thread.threadId);
      const result = yield* invokeTargeted<PreviewAutomationStatus>("status", input ?? {});
      browserRecovery.checkedStatus(scope.thread.threadId, generation);
      return result;
    }),
  ),
  // Models often pass a dev server as both `url` and `target`; the target knows the environment.
  preview_open: McpToolAccess.actsAsCaller(({ target, url, ...input }) =>
    Effect.gen(function* () {
      yield* checkBrowserNavigationHook({
        operation: "open",
        url: target === undefined ? url : undefined,
        request: { target, url, ...input },
        canReview: target === undefined,
        tabDescription:
          input.reuseExistingTab === false
            ? "a new tab"
            : input.tabId === undefined
              ? "the current tab"
              : `tab ${input.tabId}`,
      });
      const opened = yield* invokeTargeted<PreviewAutomationStatus>(
        "open",
        normalizePreviewOpenInput(
          target === undefined && url !== undefined ? { ...input, url } : input,
        ),
      );
      if (target === undefined || opened.tabId === null) return opened;
      return yield* invokeTargeted<PreviewAutomationStatus>("navigate", {
        target,
        tabId: opened.tabId,
      });
    }),
  ),
  preview_navigate: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const url = input.url ?? (input.target?.kind === "url" ? input.target.url : undefined);
      yield* checkBrowserNavigationHook({
        operation: "navigate",
        url,
        request: input,
        canReview: true,
        tabDescription: input.tabId === undefined ? "the current tab" : `tab ${input.tabId}`,
      });
      return yield* invokeTargeted<PreviewAutomationStatus>("navigate", input, input.timeoutMs);
    }),
  ),
  preview_resize: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationResizeResult>("resize", input, input.timeoutMs),
  ),
  preview_set_appearance: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationSetColorSchemeResult>("setColorScheme", input),
  ),
  preview_snapshot: McpToolAccess.readsAsCaller(
    Effect.fn("PreviewToolkit.snapshotWithRecovery")(function* (input) {
      const { includeImage, save, ...operationInput } = input ?? {};
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const generation = browserRecovery.generation(scope.thread.threadId);
      const result = yield* invokeTargeted<PreviewAutomationSnapshot>("snapshot", {
        ...operationInput,
        captureImage: includeImage === true || save === true,
      });
      browserRecovery.checkedSnapshot(scope.thread.threadId, generation);
      return result;
    }),
  ),
  preview_act: McpToolAccess.actsAsCaller(({ action, ...input }) =>
    Effect.gen(function* () {
      const decoded = yield* decodeActInput[action](input).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorMcpFailure({ code: "invalid_request", message: cause.message }),
        ),
      );
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const threadId = scope.thread.threadId;
      return yield* withBrowserActionLock(
        threadId,
        Effect.gen(function* () {
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const projection = yield* threads.getThreadRecords(threadId, ["runs"]).pipe(
            Effect.mapError(
              () =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: "Could not load this thread's browser safeguard.",
                }),
            ),
          );
          const hooks = yield* HookRegistry.HookRegistry;
          const decision = yield* hooks
            .runEvent({
              projectId: projection.thread.projectId,
              event: "before_browser_action",
              payload: { threadId, action, ...browserRecovery.state(threadId) },
              includeBlocker: true,
            })
            .pipe(
              Effect.mapError(
                () =>
                  new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: "The browser safeguard could not run.",
                  }),
              ),
            );
          if (!decision.allowed)
            return yield* failBrowserHook({
              caller: scope.thread,
              runId: projection.runs?.findLast((run) => run.status === "running")?.id,
              messages: decision.messages,
              blocker: decision.blocker,
              description: `Browser action ${action}`,
              fallback: "A browser safeguard blocked this action.",
            });
          yield* loadCaller().pipe(Effect.tap(assertLiveCaller));
          const generation = browserRecovery.generation(threadId);
          const result = yield* invokeTargeted<object>(
            action,
            decoded,
            "timeoutMs" in decoded ? decoded.timeoutMs : undefined,
          ).pipe(Effect.tapError(() => Effect.sync(() => browserRecovery.failed(threadId))));
          browserRecovery.succeeded(threadId, generation);
          return result;
        }),
      );
    }),
  ),
  preview_evaluate: McpToolAccess.actsAsCaller(({ tabId, ...input }) =>
    invoke<unknown>("evaluate", input, undefined, tabId).pipe(
      Effect.map(({ result, toolIcon }) => ({
        value: result ?? null,
        ...(toolIcon ? { toolIcon } : {}),
      })),
    ),
  ),
  preview_wait_for: McpToolAccess.readsAsCaller((input) =>
    invokeTargeted<object>("waitFor", input, input.timeoutMs),
  ),
  preview_recording_start: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationRecordingStatus>("recordingStart", input ?? {}),
  ),
  preview_recording_stop: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const { tabId, ...operationInput } = input;
      const response = yield* invoke<unknown>(
        "recordingStop",
        { ...operationInput, transferToEnvironment: true },
        PREVIEW_RECORDING_STOP_TIMEOUT_MS,
        tabId,
      );
      const artifact = yield* claimPreviewRecording(scope.thread.threadId, response.result);
      return { ...artifact, ...(response.toolIcon ? { toolIcon: response.toolIcon } : {}) };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof PreviewToolkit.tools>;

const { preview_snapshot, ...standardHandlers } = handlers;

export const layerStandard = McpToolAccess.toLayer(PreviewStandardToolkit, standardHandlers);

export const layerSnapshot = McpToolAccess.toLayer(PreviewSnapshotToolkit, {
  preview_snapshot,
});
