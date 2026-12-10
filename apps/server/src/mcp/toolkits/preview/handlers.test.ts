import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  PreviewTabId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  PreviewAutomationNoAvailableHostError,
  type PreviewAutomationRequest,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import {
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as HookRegistry from "../../../hooks/HookRegistry.ts";
import * as HookOverrideService from "../../../hooks/HookOverrideService.ts";
import { claimPreviewRecording, layerStandard } from "./handlers.ts";
import * as PreviewHandlers from "./handlers.ts";
import { PreviewStandardToolkit, PreviewSnapshotToolkit } from "./tools.ts";

it.effect("preview_open navigates the opened tab to a dev server in one tool call", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      const connected = yield* Deferred.make<void>();
      const tabId = PreviewTabId.make("opened-tab");
      const target = {
        kind: "environment-port" as const,
        port: 3000,
        path: "/settings?tab=account",
      };
      const requests: PreviewAutomationRequest[] = [];
      const status = {
        available: true,
        visible: false,
        tabId,
        url: "http://localhost:3000/settings?tab=account",
        title: "Settings",
        loading: false,
      };
      const events = yield* broker.connect({
        clientId: "client-1",
        environmentId: scope.environmentId,
      });
      yield* Stream.runForEach(events, (event) => {
        if (event.type === "connected") return Deferred.succeed(connected, undefined);
        requests.push(event.request);
        return broker.respond({
          clientId: "client-1",
          connectionId: event.connectionId,
          requestId: event.request.requestId,
          ok: true,
          result: event.request.operation === "open" ? { ...status, url: "about:blank" } : status,
        });
      }).pipe(Effect.forkScoped);
      yield* Deferred.await(connected);
      const toolkit = yield* PreviewStandardToolkit.pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(layerStandard)),
      );
      const results = yield* toolkit
        .handle("preview_open", {
          url: "http://localhost:3000",
          target,
          open: false,
          reuseExistingTab: false,
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(results.at(-1)?.result).toEqual(status);
      expect(requests.map(({ operation, input }) => ({ operation, input }))).toEqual([
        { operation: "open", input: { open: false, show: false, reuseExistingTab: false } },
        { operation: "navigate", input: { target } },
      ]);
      expect(requests[1]?.tabId).toBe(tabId);
      expect(requests[1]?.tabIdExplicit).toBe(true);
    }).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment-1"),
        requestNamespace: "provider-session-1",
        thread: {
          threadId: ThreadId.make("thread-1"),
          providerSessionId: "provider-session-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["preview"] as const),
        issuedAt: 1,
      }),
      Effect.provide(
        Layer.mergeAll(
          PreviewAutomationBroker.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
            getThreadRecords: () =>
              Effect.succeed({ thread: { projectId: ProjectId.make("preview-project") } } as never),
          }),
          Layer.mock(HookRegistry.HookRegistry)({
            runEvent: () => Effect.succeed({ allowed: true, messages: [] }),
          }),
        ).pipe(Layer.provide(NodeServices.layer)),
      ),
    ),
  ),
);

it.effect("checks a navigation hook before opening or navigating a tab", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("notion-navigation-fixture");
    const projectId = ProjectId.make("notion-navigation-project");
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId: EnvironmentId.make("notion-navigation-env"),
      requestNamespace: "notion-navigation",
      thread: {
        threadId,
        providerSessionId: "notion-navigation",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["preview"]),
      issuedAt: 0,
    };
    const seen: unknown[] = [];
    const operations: string[] = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
        getThreadRecords: () => Effect.succeed({ thread: { projectId } } as never),
      }),
      Layer.mock(HookRegistry.HookRegistry)({
        runEvent: (input) => {
          seen.push(input);
          const payload = input.payload as { origin?: string | null };
          return Effect.succeed(
            payload.origin === "https://www.notion.so"
              ? { allowed: false, messages: ["Use app.notion.com."] }
              : { allowed: true, messages: [] },
          );
        },
      }),
      Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
        invoke: (request) => {
          operations.push(request.operation);
          return Effect.succeed({
            available: true,
            visible: false,
            tabId: PreviewTabId.make("fixture-tab"),
            url: "https://app.notion.com",
            title: "Notion",
            loading: false,
          } as never);
        },
      }),
    );
    const toolkit = yield* PreviewStandardToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard).pipe(
          Layer.provide(dependencies),
        ),
      ),
    );
    for (const tool of ["preview_open", "preview_navigate"] as const) {
      const result = yield* toolkit
        .handle(tool, { url: "https://www.notion.so/private?token=fixture#fragment" })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies), Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure")
        expect(result.failure.message).toContain("Use app.notion.com.");
    }
    const viaTarget = yield* toolkit
      .handle("preview_navigate", { target: { kind: "url", url: "https://www.notion.so/other" } })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies), Effect.result);
    expect(viaTarget._tag).toBe("Failure");
    const bareHost = yield* toolkit
      .handle("preview_open", { url: "www.notion.so/private" })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies), Effect.result);
    expect(bareHost._tag).toBe("Failure");
    expect(operations).toEqual([]);
    expect(seen).toEqual([
      expect.objectContaining({
        projectId,
        event: "before_browser_navigation",
        payload: { threadId, operation: "open", origin: "https://www.notion.so" },
      }),
      expect.objectContaining({
        projectId,
        event: "before_browser_navigation",
        payload: { threadId, operation: "navigate", origin: "https://www.notion.so" },
      }),
      expect.objectContaining({
        projectId,
        event: "before_browser_navigation",
        payload: { threadId, operation: "navigate", origin: "https://www.notion.so" },
      }),
      expect.objectContaining({
        projectId,
        event: "before_browser_navigation",
        payload: { threadId, operation: "open", origin: "https://www.notion.so" },
      }),
    ]);
    yield* toolkit
      .handle("preview_open", { url: "https://app.notion.com/private?token=fixture" })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    expect(operations).toEqual(["open"]);
  }),
);

it.effect(
  "records a browser hook denial for steering without granting an unreviewable override",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("browser-steer-thread");
      const scope: McpInvocationContext.McpInvocationScope = {
        environmentId: EnvironmentId.make("browser-steer-env"),
        requestNamespace: "browser-steer",
        thread: {
          threadId,
          providerSessionId: "browser-steer-session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["preview"]),
        issuedAt: 0,
      };
      const blocker = {
        id: "browser-guard",
        name: "Browser guard",
        projectId: ProjectId.make("browser-project"),
        scope: "project" as const,
        event: "before_browser_navigation" as const,
        scriptSha256: "a".repeat(64),
      };
      let invoked = false;
      const dependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
          getThreadRecords: () =>
            Effect.succeed({
              thread: { projectId: blocker.projectId },
              runs: [{ id: "browser-run", status: "running" }],
            } as never),
        }),
        Layer.mock(HookRegistry.HookRegistry)({
          runEvent: () =>
            Effect.succeed({ allowed: false, messages: ["Use app.notion.com."], blocker }),
        }),
        Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
          invoke: () => {
            invoked = true;
            return Effect.succeed({} as never);
          },
        }),
        HookOverrideService.layer,
      );
      const toolkit = yield* PreviewStandardToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard).pipe(
            Layer.provide(dependencies),
          ),
        ),
      );
      const result = yield* toolkit
        .handle("preview_navigate", { url: "https://notion.so/private?secret=example" })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies), Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag !== "Failure") throw new Error("Expected blocked navigation");
      const id = /hook correction reference: ([0-9a-f-]+)/.exec(result.failure.message)?.[1];
      expect(id).toBeDefined();
      expect(invoked).toBe(false);
      const overrides = yield* HookOverrideService.HookOverrideService;
      const actor = {
        threadId,
        runId: "browser-run",
        providerSessionId: "browser-steer-session",
        caller: "root_or_native_subagent" as const,
      };
      expect((yield* overrides.prepare(id!, actor).pipe(Effect.exit))._tag).toBe("Failure");
      expect(yield* overrides.claimSteer(id!, threadId, "browser-run")).toBe("Use app.notion.com.");
    }).pipe(Effect.provide(HookOverrideService.layer)),
);

it.effect("allows only the reviewed browser action once", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("browser-approval-thread");
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId: EnvironmentId.make("browser-approval-env"),
      requestNamespace: "browser-approval",
      thread: {
        threadId,
        providerSessionId: "browser-approval-session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["preview"]),
      issuedAt: 0,
    };
    const blocker = {
      id: "browser-guard",
      name: "Browser guard",
      projectId: ProjectId.make("browser-project"),
      scope: "project" as const,
      event: "before_browser_navigation" as const,
      scriptSha256: "a".repeat(64),
    };
    const operations: string[] = [];
    let latestFinished = false;
    const childId = ThreadId.make("browser-approval-child");
    const unrelatedId = ThreadId.make("browser-unrelated-child");
    const sharedDependencies = Layer.mergeAll(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
        getThreadRecords: (id) =>
          Effect.succeed({
            thread: {
              id,
              projectId: blocker.projectId,
              lineage:
                id === childId
                  ? { relationshipToParent: "subagent", parentThreadId: threadId }
                  : id === unrelatedId
                    ? { relationshipToParent: "subagent", parentThreadId: "another-parent" }
                    : null,
            },
            runs: [
              { id: "browser-run", status: "running", activeAttemptId: "browser-attempt" },
              ...(latestFinished ? [{ id: "newer-run", status: "completed" }] : []),
            ],
          } as never),
      }),
      Layer.mock(HookRegistry.HookRegistry)({
        runEvent: (input) =>
          Effect.succeed(
            input.authorizeApprovedOverride?.(blocker)
              ? { allowed: true, messages: [] }
              : { allowed: false, messages: ["Use app.notion.com."], blocker },
          ),
      }),
      Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
        invoke: (request) => {
          operations.push(request.operation);
          return Effect.succeed({
            available: true,
            visible: false,
            tabId: PreviewTabId.make("fixture-tab"),
            url: "https://notion.so/",
            title: "Notion",
            loading: false,
          } as never);
        },
      }),
      HookOverrideService.layer,
    );
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      sharedDependencies,
    );
    const toolkit = yield* PreviewStandardToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard).pipe(
          Layer.provide(dependencies),
        ),
      ),
    );
    const open = (url: string, tabId?: string) =>
      toolkit
        .handle("preview_navigate", { url, ...(tabId === undefined ? {} : { tabId }) })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies), Effect.result);
    const denied = yield* open("https://notion.so/");
    expect(denied._tag).toBe("Failure");
    if (denied._tag !== "Failure") throw new Error("Expected blocked navigation");
    const id = /using denialId ([0-9a-f-]+)/.exec(denied.failure.message)?.[1];
    expect(id).toBeDefined();
    const overrides = yield* HookOverrideService.HookOverrideService;
    const actor = {
      threadId,
      runId: "browser-run",
      attemptId: "browser-attempt",
      providerSessionId: "browser-approval-session",
      caller: "root_or_native_subagent" as const,
    };
    const pending = yield* overrides.prepare(id!, actor);
    expect(pending.denial.actionDescription).toContain("https://notion.so/");
    expect(pending.denial.actionDescription).toContain("current tab");
    expect(pending.options).toEqual(["once", "chat_and_subagents", "decline"]);
    yield* overrides.resolve(pending.id, "once");
    expect((yield* open("https://other.example/"))._tag).toBe("Failure");
    expect((yield* open("https://notion.so/", "other-tab"))._tag).toBe("Failure");
    latestFinished = true;
    expect((yield* open("https://notion.so/"))._tag).toBe("Failure");
    latestFinished = false;
    expect((yield* open("https://notion.so/"))._tag).toBe("Success");
    const again = yield* open("https://notion.so/");
    expect(again._tag).toBe("Failure");
    if (again._tag !== "Failure") throw new Error("Expected blocked navigation");
    const familyId = /using denialId ([0-9a-f-]+)/.exec(again.failure.message)?.[1];
    const familyRequest = yield* overrides.prepare(familyId!, actor);
    yield* overrides.resolve(familyRequest.id, "chat_and_subagents");
    const childOpen = (id: ThreadId) =>
      Effect.gen(function* () {
        const childScope = { ...scope, thread: { ...scope.thread!, threadId: id, subagent: true } };
        const childDependencies = Layer.mergeAll(
          Layer.succeed(McpInvocationContext.McpInvocationContext, childScope),
          sharedDependencies,
        );
        const childToolkit = yield* PreviewStandardToolkit.pipe(
          Effect.provide(
            McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard).pipe(
              Layer.provide(childDependencies),
            ),
          ),
        );
        return yield* childToolkit
          .handle("preview_navigate", { url: "https://another.example/" })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(childDependencies), Effect.result);
      });
    expect((yield* childOpen(childId))._tag).toBe("Success");
    expect((yield* childOpen(unrelatedId))._tag).toBe("Failure");
    expect(operations).toEqual(["navigate", "navigate"]);
  }).pipe(Effect.provide(HookOverrideService.layer)),
);

it.effect("blocks a browser retry until status and snapshot have been inspected", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("browser-recovery-integration");
    const environmentId = EnvironmentId.make("browser-recovery-env");
    const providerInstanceId = ProviderInstanceId.make("codex");
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId,
      requestNamespace: "browser-recovery",
      thread: { threadId, providerSessionId: "browser-recovery", providerInstanceId },
      client: undefined,
      capabilities: new Set(["preview"]),
      issuedAt: 0,
    };
    const status = {
      available: true,
      visible: true,
      tabId: null,
      url: null,
      title: null,
      loading: false,
    };
    const snapshot = {
      url: "https://example.com",
      title: "Example",
      loading: false,
      visibleText: "",
      interactiveElements: [],
      accessibilityTree: {},
      consoleEntries: [],
      networkEntries: [],
      actionTimeline: [],
      screenshot: { mimeType: "image/png" as const, data: "", width: 1, height: 1 },
    };
    let clicks = 0;
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
        getThreadRecords: () =>
          Effect.succeed({ thread: { projectId: ProjectId.make("browser-project") } } as never),
      }),
      Layer.mock(HookRegistry.HookRegistry)({
        runEvent: (input) => {
          const payload = input.payload as {
            recoveryRequired: boolean;
            statusChecked: boolean;
            snapshotChecked: boolean;
          };
          return Effect.succeed(
            payload.recoveryRequired && !(payload.statusChecked && payload.snapshotChecked)
              ? { allowed: false, messages: ["Inspect browser status and snapshot first."] }
              : { allowed: true, messages: [] },
          );
        },
      }),
      Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
        invoke: (request) => {
          if (request.operation === "click" && ++clicks === 1)
            return Effect.fail(
              new PreviewAutomationNoAvailableHostError({
                operation: "click",
                environmentId,
                threadId,
                providerSessionId: "browser-recovery",
                providerInstanceId,
              }),
            );
          return Effect.succeed(
            (request.operation === "status"
              ? status
              : request.operation === "snapshot"
                ? snapshot
                : {}) as never,
          );
        },
      }),
    );
    const standard = yield* PreviewStandardToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard).pipe(
          Layer.provide(dependencies),
        ),
      ),
    );
    const snapshots = yield* PreviewSnapshotToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerSnapshot).pipe(
          Layer.provide(dependencies),
        ),
      ),
    );
    const act = () =>
      standard
        .handle("preview_act", { action: "click", locator: "aria-ref=1" })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    const [first, blocked] = yield* Effect.all(
      [act().pipe(Effect.result), act().pipe(Effect.result)],
      { concurrency: "unbounded" },
    );
    expect(first._tag).toBe("Failure");
    expect(blocked._tag).toBe("Failure");
    if (first._tag === "Failure" && blocked._tag === "Failure") {
      expect([first.failure._tag, blocked.failure._tag].sort()).toEqual([
        "OrchestratorMcpFailure",
        "PreviewAutomationNoAvailableHostError",
      ]);
      const denial =
        first.failure._tag === "OrchestratorMcpFailure" ? first.failure : blocked.failure;
      expect(denial.message).toContain("Inspect browser status and snapshot first.");
      expect(denial.message).toContain("Do not repeat or bypass");
    }
    expect(clicks).toBe(1);
    yield* standard
      .handle("preview_status", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    yield* snapshots
      .handle("preview_snapshot", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    yield* act();
    expect(clicks).toBe(2);
  }),
);

describe("claimPreviewRecording", () => {
  it.effect("overlapping and repeated claims return the same retained recording", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const uploadedAttachmentId = createPendingAttachmentId(".webm");
      const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
      yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fileSystem.writeFileString(pendingPath, "video!");
      const response = {
        id: "desktop-recording",
        tabId: "tab-1",
        path: "/desktop/recording.webm",
        mimeType: "video/webm",
        sizeBytes: 6,
        createdAt: "2026-09-07T00:00:00.000Z",
        uploadedAttachmentId,
      };
      const claim = claimPreviewRecording(ThreadId.make("thread-1"), response);
      const [first, second] = yield* Effect.all([claim, claim], { concurrency: "unbounded" });
      expect(first).toEqual(second);
      expect(yield* claim).toEqual(first);
      expect(yield* fileSystem.readFileString(first.path)).toBe("video!");
      expect(yield* fileSystem.exists(pendingPath)).toBe(false);
      const wrongThread = yield* claimPreviewRecording(ThreadId.make("thread-2"), response).pipe(
        Effect.result,
      );
      expect(wrongThread._tag).toBe("Failure");
      const wrongPath = yield* claimPreviewRecording(ThreadId.make("thread-1"), {
        ...response,
        uploadedAttachmentId: `../${uploadedAttachmentId}`,
      }).pipe(Effect.result);
      expect(wrongPath._tag).toBe("Failure");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-recording-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.effect.each([6, 5])(
    "claims only a complete uploaded recording (reported bytes: %s)",
    (sizeBytes) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const uploadedAttachmentId = createPendingAttachmentId(".webm");
        const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
        yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fileSystem.writeFileString(pendingPath, "video!");
        const response = {
          id: "desktop-recording",
          tabId: "tab-1",
          path: "/desktop/recording.webm",
          mimeType: "video/webm",
          sizeBytes,
          createdAt: "2026-09-07T00:00:00.000Z",
          uploadedAttachmentId,
        };
        const result = yield* claimPreviewRecording(ThreadId.make("thread-1"), response).pipe(
          Effect.result,
        );
        if (sizeBytes === 6) {
          expect(result._tag).toBe("Success");
          if (result._tag !== "Success") return;
          expect(result.success.path).not.toBe(response.path);
          expect(parseThreadSegmentFromAttachmentId(result.success.id)).toBe("thread-1");
          expect(yield* fileSystem.readFileString(result.success.path)).toBe("video!");
          expect(yield* fileSystem.exists(pendingPath)).toBe(false);
        } else {
          expect(result._tag).toBe("Failure");
          if (result._tag !== "Failure") return;
          expect(result.failure._tag).toBe("PreviewAutomationRecordingTransferError");
          expect(yield* fileSystem.exists(pendingPath)).toBe(true);
        }
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-recording-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );
});

it.effect("requests screenshot capture only when an image is requested or saved", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("snapshot-capture-fixture");
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId: EnvironmentId.make("snapshot-capture-env"),
      requestNamespace: "capture-fixture",
      thread: {
        threadId,
        providerSessionId: "capture-fixture",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["preview"]),
      issuedAt: 0,
    };
    const captured: unknown[] = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
      }),
      Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
        invoke: (request) => {
          captured.push(request.input);
          return Effect.succeed({
            url: "https://example.test",
            title: "test",
            loading: false,
            visibleText: "",
            interactiveElements: [],
            accessibilityTree: "",
            consoleEntries: [],
            networkEntries: [],
            actionTimeline: [],
            screenshot: { mimeType: "image/png", data: "", width: 1, height: 1 },
          } as never);
        },
      }),
    );
    const snapshots = yield* PreviewSnapshotToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerSnapshot).pipe(
          Layer.provide(dependencies),
        ),
      ),
    );
    for (const input of [{}, { includeImage: true }, { save: true }]) {
      yield* snapshots
        .handle("preview_snapshot", input)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    }
    expect(captured).toEqual([
      { captureImage: false },
      { captureImage: true },
      { captureImage: true },
    ]);
  }),
);
