// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Intent from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";

const reserve = (value: Intent.SafeUpdateIntent) =>
  Intent.withWriter((lease) => Intent.record(value, lease));

const NOW = "2026-11-17T10:00:00.000Z";
const ISSUER = ThreadId.make("issuer");
const OTHER = ThreadId.make("other");
const PROJECT = ProjectId.make("project");

function shell(overrides: Partial<OrchestrationV2ThreadShell> = {}): OrchestrationV2ThreadShell {
  return {
    id: OTHER,
    projectId: PROJECT,
    title: "Other work",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: OTHER, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "running",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunHumanAuthored: true,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: DateTime.makeUnsafe(NOW),
    updatedAt: DateTime.makeUnsafe(NOW),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

const dispatchResult = { sequence: 1, storedEvents: [] };

const harness = Effect.fn("test.safeUpdateHarness")(function* (
  shells: ReadonlyArray<OrchestrationV2ThreadShell> = [],
  artifactVersion: Option.Option<string> = Option.some("9.9.9"),
  faults: {
    interruptAt?: number;
    dispatchAfterCommit?: boolean;
    dispatchBeforeCommit?: boolean;
    dispatchAt?: number;
    barrier?: { entered: Deferred.Deferred<void>; release: Deferred.Deferred<void> };
    continuationRun?: boolean;
    snapshot?: (
      entries: ReadonlyArray<OrchestrationV2ThreadShell>,
    ) => ReadonlyArray<OrchestrationV2ThreadShell>;
    beforeInterruptSnapshot?: boolean;
    falseLiveHint?: boolean;
    changedIndex?: boolean;
  } = {},
) {
  shells = shells.some((s) => s.id === ISSUER) ? shells : [...shells, shell({ id: ISSUER })];
  const fs = yield* FileSystem.FileSystem;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-safe-update-" });
  const path = yield* Path.Path;
  expect(path.isAbsolute(baseDir)).toBe(true);
  expect(path.resolve(baseDir)).toBe(path.normalize(baseDir));
  const receipts = new Set<string>();
  const interruptIntents: Array<Intent.SafeUpdateIntent> = [];
  let attempts = 0;
  const dispatched: Array<Intent.FrozenCommand> = [];
  const commands: Array<Intent.FrozenCommand> = [];
  const interruptCommands: Array<ThreadManagementService.ThreadManagementInterruptInput> = [];
  let snapshotReads = 0;
  const interrupted: Array<ThreadId> = [];
  const watchdogs: Array<string> = [];
  const polls = yield* Queue.unbounded<void>();
  let indexReads = 0;
  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    listActiveShellIndex: () =>
      Queue.offer(polls, undefined).pipe(
        Effect.andThen(
          Effect.sync(() => {
            indexReads++;
            const entries = shells.map((entry) => ({
              ...entry,
              mayBeLive: !faults.falseLiveHint,
              hasRemoteTasks: false,
              openRunSenderThreadId: null,
            }));
            return faults.changedIndex && indexReads > 1 ? [] : entries;
          }),
        ),
      ),
    getShellSnapshot: () =>
      Effect.sync(() => {
        snapshotReads++;
        if (faults.beforeInterruptSnapshot && snapshotReads === 2)
          shells = shells.map((s) => ({ ...s, activeRunId: RunId.make("replacement") }));
        return {
          schemaVersion: 1 as const,
          snapshotSequence: 0,
          threads: faults.snapshot ? faults.snapshot(shells) : shells,
          archivedThreads: [],
        };
      }),
    getThreadShell: (threadId) =>
      Effect.succeed(shells.find((s) => s.id === threadId) ?? shell({ id: threadId })),
    interruptThread: (input) =>
      Effect.gen(function* () {
        const saved = yield* Intent.readPending().pipe(
          Effect.provide(config),
          Effect.provide(context),
          Effect.orDie,
        );
        if (Option.isSome(saved)) interruptIntents.push(saved.value);
        interruptCommands.push(input);
        interrupted.push(input.threadId);
        if (interrupted.length === faults.interruptAt)
          return yield* Effect.die("interrupt uncertainty");
        shells = shells.map((entry) =>
          entry.id === input.threadId ? { ...entry, activeRunId: null } : entry,
        );
        return { type: "no_active_run" as const };
      }),
    hasReceipt: (commandId) => Effect.sync(() => receipts.has(commandId)),
    dispatch: (command) =>
      Effect.gen(function* () {
        attempts++;
        if (command.type !== "message.dispatch") return yield* Effect.die("Unexpected dispatch");
        commands.push(structuredClone(command) as Intent.FrozenCommand);
        if (faults.barrier) {
          yield* Deferred.succeed(faults.barrier.entered, undefined);
          yield* Deferred.await(faults.barrier.release);
        }
        if (faults.dispatchBeforeCommit && attempts === (faults.dispatchAt ?? 1))
          return yield* Effect.die("dispatch rejected");
        if (!receipts.has(command.commandId) && command.type === "message.dispatch") {
          dispatched.push(structuredClone(command) as Intent.FrozenCommand);
          if (faults.continuationRun)
            shells = [shell({ id: command.threadId, activeRunId: RunId.make("continuation") })];
          receipts.add(command.commandId);
        }
        if (faults.dispatchAfterCommit && attempts === 1)
          return yield* Effect.die("ack lost after commit");
        return dispatchResult;
      }),
  });
  const host = Layer.succeed(
    SafeUpdateService.SafeUpdateHost,
    SafeUpdateService.SafeUpdateHost.of({
      platform: "win32",
      defaultInstallDir: Option.none(),
      fileVersion: () => Effect.succeed(artifactVersion),
      launchWatchdog: (input) => Effect.sync(() => void watchdogs.push(input.planFile)),
    }),
  );
  const config = ServerConfig.layerTest(process.cwd(), baseDir);
  const reopen = SafeUpdateService.make().pipe(
    Effect.provide(Layer.mergeAll(threads, host, config)),
  );
  const service = yield* reopen;
  const inServer = <A, E>(
    effect: Effect.Effect<A, E, ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path>,
  ) => effect.pipe(Effect.provide(config));
  return {
    service,
    commands,
    receipts,
    interruptCommands,
    setShells: (next: ReadonlyArray<OrchestrationV2ThreadShell>) => {
      shells = next;
    },
    baseDir,
    dispatched,
    interrupted,
    watchdogs,
    inServer,
    polls,
    interruptIntents,
    reopen,
  };
});

const status = (overrides: Partial<Intent.WatchdogStatus> = {}): Intent.WatchdogStatus => ({
  id: "intent-1",
  phase: "health_check",
  outcome: "pending",
  targetVersion: packageJson.version,
  message: "Restored the previous build.",
  updatedAt: NOW,
  ...overrides,
});
const statusJson = (value: Intent.WatchdogStatus) => JSON.stringify(value);

const intent = (overrides: Partial<Intent.SafeUpdateIntent> = {}): Intent.SafeUpdateIntent => ({
  id: "intent-1",
  createdAt: NOW,
  method: "desktop-app",
  fromVersion: "0.0.1",
  targetVersion: packageJson.version,
  issuingThreadId: ISSUER,
  pausedThreads: [{ threadId: OTHER, title: "Other work" }],
  ...overrides,
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("SafeUpdateService", (it) => {
  describe("boot", () => {
    it.effect("consumes a resume intent exactly once", () =>
      Effect.gen(function* () {
        const { service, dispatched, inServer } = yield* harness();
        yield* inServer(reserve(intent()));

        expect(yield* service.consumePending).toEqual(Option.some("installed"));
        expect(yield* service.consumePending).toEqual(Option.none());
        expect(dispatched.map((message) => message.threadId)).toEqual([OTHER, ISSUER]);
        expect(dispatched[1]?.text).toMatch(
          new RegExp(
            `^Update to ${packageJson.version.replaceAll(".", "\\.")} finished: installed`,
          ),
        );
        expect(Option.isNone(yield* inServer(Intent.readPending()))).toBe(true);
      }),
    );

    it.effect("reports a watchdog rollback to the issuing thread", () =>
      Effect.gen(function* () {
        const { service, dispatched, inServer } = yield* harness();
        const fs = yield* FileSystem.FileSystem;
        const record = intent({ method: "installer", pausedThreads: [] });
        yield* inServer(reserve(record));
        const files = yield* inServer(Intent.paths(record.id));
        yield* fs.writeFileString(files.status, statusJson(status({ outcome: "rolled_back" })));

        expect(yield* service.consumePending).toEqual(Option.some("rolled_back"));
        expect(dispatched.map((message) => message.threadId)).toEqual([ISSUER]);
        expect(dispatched[0]?.text).toContain("finished: rolled back");
      }),
    );

    it.each([
      { name: "its own build in the health check", version: packageJson.version, expected: true },
      { name: "a different build", version: "99.0.0", expected: false },
      {
        name: "a different intent",
        version: packageJson.version,
        status: { id: "foreign" },
        expected: false,
      },
      {
        name: "a different target",
        version: packageJson.version,
        status: { targetVersion: "foreign" },
        expected: false,
      },
      {
        name: "a finished check",
        version: packageJson.version,
        status: { outcome: "installed" as const, phase: "done" as const },
        expected: false,
      },
      {
        name: "a check still installing",
        version: packageJson.version,
        status: { phase: "installing" as const },
        expected: false,
      },
    ])("health check acknowledges only $name", ({ version, status: overrides, expected }) => {
      const record = intent({ method: "installer", targetVersion: version });
      expect(
        Intent.acknowledgesHealth(record, Option.some(status(overrides)), packageJson.version),
      ).toBe(expected);
    });
  });

  describe("durable recovery", () => {
    it.effect("records the entire interrupt set before effects and retains partial failures", () =>
      Effect.gen(function* () {
        const third = ThreadId.make("third");
        const h = yield* harness(
          [
            shell({ activeRunId: RunId.make("one") }),
            shell({ id: third, activeRunId: RunId.make("two") }),
          ],
          Option.some("9.9.9"),
          { interruptAt: 2 },
        );
        const result = yield* h.service
          .prepareQuiescence(intent({ pausedThreads: [] }), Duration.zero)
          .pipe(Effect.exit);
        expect(result._tag).toBe("Failure");
        expect(h.interruptIntents).toHaveLength(2);
        expect(h.interruptIntents[0]?.pausedThreads.map((x) => x.phase)).toEqual([
          "interrupt_pending",
          "interrupt_pending",
        ]);
        const pending = yield* h.inServer(Intent.readPending());
        expect(Option.isSome(pending) && pending.value.pausedThreads.map((x) => x.phase)).toEqual([
          "interrupted",
          "interrupt_pending",
        ]);
      }),
    );
    it.effect("persists server quiescence after interrupts settle", () =>
      Effect.gen(function* () {
        const h = yield* harness([shell({ activeRunId: RunId.make("one") })]);
        const saved = yield* h.service.prepareQuiescence(
          intent({ pausedThreads: [] }),
          Duration.zero,
        );
        expect(saved.quiescedAt).toBeDefined();
        expect(saved.pausedThreads[0]?.phase).toBe("interrupted");
        expect(h.interruptCommands[0]?.runId).toBe("one");
        expect(saved.pausedThreads[0]?.interruptResult).toBe("no_active_run");
      }),
    );
    it.effect.each([false, true])(
      "retains failed dispatch and retries with stable receipt, committed=%s",
      (dispatchAfterCommit) =>
        Effect.gen(function* () {
          const h = yield* harness(
            [
              shell({
                modelSelection: {
                  instanceId: ProviderInstanceId.make("codex"),
                  model: "original",
                  options: [
                    { id: "reasoning", value: "medium" },
                    { id: "flag", value: true },
                  ],
                },
              }),
            ],
            Option.some("9.9.9"),
            {
              dispatchAfterCommit,
              dispatchBeforeCommit: !dispatchAfterCommit,
              continuationRun: dispatchAfterCommit,
            },
          );
          yield* h.inServer(reserve(intent()));
          expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          const saved = yield* h.inServer(Intent.readPending());
          expect(Option.isSome(saved) && saved.value.pausedThreads[0]?.phase).toBe(
            "dispatch_pending",
          );
          expect(Option.isSome(saved) && saved.value.frozenRecovery?.version).toBe(1);
          const first = h.commands[0];
          const before = Option.isSome(saved) ? saved.value.frozenRecovery : undefined;
          if (!dispatchAfterCommit)
            h.setShells([
              shell({
                modelSelection: {
                  instanceId: ProviderInstanceId.make("changed"),
                  model: "changed",
                  options: [{ id: "reasoning", value: "high" }],
                },
              }),
            ]);
          const driftFs = yield* FileSystem.FileSystem;
          const driftFiles = yield* h.inServer(Intent.paths("intent-1"));
          if (Option.isSome(saved))
            yield* driftFs.writeFileString(
              driftFiles.intent,
              JSON.stringify({
                ...saved.value,
                targetVersion: "changed-target",
                pausedThreads: saved.value.pausedThreads.map((s) => ({
                  ...s,
                  title: "Changed title",
                })),
              }),
            );
          yield* driftFs.writeFileString(
            driftFiles.status,
            statusJson(status({ outcome: "failed", message: "Changed status" })),
          );
          const rebooted = yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              const old = packageJson.version;
              packageJson.version = "changed-version";
              return old;
            }),
            () => h.reopen,
            (old) =>
              Effect.sync(() => {
                packageJson.version = old;
              }),
          );
          expect(yield* rebooted.consumePending).toEqual(Option.some("installed"));
          expect(h.commands[1]).toEqual(first);
          const files = yield* h.inServer(Intent.paths("intent-1"));
          const fs = yield* FileSystem.FileSystem;
          expect(JSON.parse(yield* fs.readFileString(files.consumed)).frozenRecovery).toEqual(
            before,
          );
          expect(h.dispatched.map((x) => x.threadId)).toEqual([OTHER, ISSUER]);
        }),
    );
    it.effect(
      "independent services and recordClient contend without releasing the active SQLite owner",
      () =>
        Effect.gen(function* () {
          const entered = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const h = yield* harness([], Option.some("9.9.9"), { barrier: { entered, release } });
          yield* h.inServer(reserve(intent()));
          const other = yield* h.reopen;
          const owner = yield* h.service.consumePending.pipe(Effect.forkChild);
          yield* Deferred.await(entered);
          const fs = yield* FileSystem.FileSystem;
          const files = yield* h.inServer(Intent.paths());
          const before = yield* fs.readFileString(files.intent);
          expect((yield* other.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          expect(
            (yield* other
              .prepareQuiescence(intent({ id: "contender" }), Duration.zero)
              .pipe(Effect.exit))._tag,
          ).toBe("Failure");
          expect(
            (yield* h
              .inServer(
                Intent.recordClient({ method: "service", fromVersion: "a", targetVersion: "b" }),
              )
              .pipe(Effect.exit))._tag,
          ).toBe("Failure");
          expect(yield* fs.readFileString(files.intent)).toBe(before);
          expect(h.commands).toHaveLength(1);
          yield* Deferred.succeed(release, undefined);
          expect(yield* Fiber.join(owner)).toEqual(Option.some("installed"));
          expect(yield* other.consumePending).toEqual(Option.none());
        }),
    );
    it.effect.each(["replacement", "legacy", "unknown", "nested", "collision"] as const)(
      "refuses unsupported recovery %s without acknowledgement or archive",
      (kind) =>
        Effect.gen(function* () {
          const h = yield* harness([], Option.some("9.9.9"), { dispatchBeforeCommit: true });
          yield* h.inServer(reserve(intent()));
          expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          const fs = yield* FileSystem.FileSystem;
          const files = yield* h.inServer(Intent.paths("intent-1"));
          const data = JSON.parse(yield* fs.readFileString(files.intent));
          if (kind === "replacement")
            h.setShells([shell({ activeRunId: RunId.make("replacement") })]);
          if (kind === "legacy") delete data.frozenRecovery;
          if (kind === "unknown") data.frozenRecovery.commands[0].freshContext = true;
          if (kind === "nested")
            data.frozenRecovery.commands[0].modelSelection.options = [
              { id: "x", value: true, unknown: 1 },
            ];
          if (kind === "collision") data.issuingThreadId = OTHER;
          yield* fs.writeFileString(files.intent, JSON.stringify(data));
          const before = yield* fs.readFileString(files.intent);
          const rebooted = yield* h.reopen;
          expect((yield* rebooted.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          expect(h.commands).toHaveLength(1);
          expect(yield* fs.readFileString(files.intent)).toBe(before);
          expect(yield* fs.exists(files.consumed)).toBe(false);
        }),
    );
    it.effect.each([
      "missing",
      "extra",
      "duplicate",
      "unknown",
      "issuer",
      "changed-run",
      "changed-index",
      "false-live-hint",
      "approval",
    ] as const)("rejects unsafe observation %s before interruption", (kind) =>
      Effect.gen(function* () {
        const live = shell({
          activeRunId: RunId.make("original"),
          ...(kind === "approval"
            ? { pendingRuntimeRequest: {} as OrchestrationV2ThreadShell["pendingRuntimeRequest"] }
            : {}),
        });
        const h = yield* harness(
          [kind === "issuer" ? { ...live, id: ISSUER } : live],
          Option.some("9.9.9"),
          {
            beforeInterruptSnapshot: kind === "changed-run",
            changedIndex: kind === "changed-index",
            falseLiveHint: kind === "false-live-hint",
            snapshot: (entries) =>
              kind === "missing" || kind === "false-live-hint"
                ? []
                : kind === "extra"
                  ? [...entries, shell({ id: ThreadId.make("extra") })]
                  : kind === "duplicate"
                    ? [...entries, ...entries]
                    : kind === "unknown"
                      ? [
                          {
                            ...live,
                            activeRunId: undefined,
                          } as unknown as OrchestrationV2ThreadShell,
                        ]
                      : entries,
          },
        );
        expect(
          (yield* h.service
            .prepareQuiescence(intent({ pausedThreads: [] }), Duration.zero)
            .pipe(Effect.exit))._tag,
        ).toBe("Failure");
        expect(h.interrupted).toEqual([]);
        expect(h.commands).toEqual([]);
      }),
    );
    it.effect(
      "rejects stale revisions, expired/wrong-root leases, and preserves a preexisting archive",
      () =>
        Effect.gen(function* () {
          const h = yield* harness();
          yield* h.inServer(reserve(intent()));
          let expired: Intent.WriterLease | undefined;
          yield* h.inServer(
            Intent.withWriter((lease) =>
              Effect.gen(function* () {
                expired = lease;
                const pending = yield* Intent.readPending();
                if (Option.isNone(pending)) return yield* Effect.die("missing fixture");
                yield* Intent.save(pending.value, lease);
                expect((yield* Intent.save(pending.value, lease).pipe(Effect.exit))._tag).toBe(
                  "Failure",
                );
                expect(
                  (yield* Intent.save({ ...pending.value, id: "stale-id" }, lease).pipe(
                    Effect.exit,
                  ))._tag,
                ).toBe("Failure");
                const foreign = yield* harness();
                expect(
                  (yield* foreign.inServer(Intent.record(intent(), lease)).pipe(Effect.exit))._tag,
                ).toBe("Failure");
              }),
            ),
          );
          expect(
            (yield* h
              .inServer(Intent.record(intent({ id: "expired" }), expired!))
              .pipe(Effect.exit))._tag,
          ).toBe("Failure");
          const fs = yield* FileSystem.FileSystem;
          const files = yield* h.inServer(Intent.paths("intent-1"));
          yield* fs.writeFileString(files.consumed, "prior archive");
          expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          expect(yield* fs.readFileString(files.consumed)).toBe("prior archive");
          expect(yield* fs.exists(files.intent)).toBe(true);
        }),
    );
    it.effect(
      "replays accepted continuation after acknowledgement save failure using the whole frozen command",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([], Option.some("9.9.9"), { continuationRun: true });
          const noIssuer = { ...intent() };
          delete noIssuer.issuingThreadId;
          yield* h.inServer(reserve(noIssuer));
          const fs = yield* FileSystem.FileSystem;
          let failed = false;
          const injected = {
            ...fs,
            rename: (from: string, to: string) => {
              if (!failed && h.receipts.size > 0) {
                failed = true;
                return Effect.die("save after acceptance");
              }
              return fs.rename(from, to);
            },
          };
          const first = yield* h.reopen.pipe(
            Effect.provideService(FileSystem.FileSystem, injected),
          );
          expect((yield* first.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          const saved = yield* h.inServer(Intent.readPending());
          expect(Option.isSome(saved) && saved.value.pausedThreads[0]?.phase).toBe(
            "dispatch_pending",
          );
          const rebooted = yield* h.reopen;
          expect(yield* rebooted.consumePending).toEqual(Option.some("installed"));
          expect(h.commands[1]).toEqual(h.commands[0]);
        }),
    );
    it.effect("equivalent lexical roots contend and UNC roots refuse before recording", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        const path = yield* Path.Path;
        const aliasConfig = ServerConfig.layerTest(
          process.cwd(),
          path.join(h.baseDir, "unused", ".."),
        );
        yield* h.inServer(
          Intent.withWriter(() =>
            Effect.gen(function* () {
              expect(
                (yield* Intent.withWriter(() => Effect.void).pipe(
                  Effect.provide(aliasConfig),
                  Effect.exit,
                ))._tag,
              ).toBe("Failure");
            }),
          ),
        );
        const alias = path.join(h.baseDir, "alias");
        yield* Effect.sync(() => NodeFS.symlinkSync(h.baseDir, alias, "junction"));
        const aliased = ServerConfig.layerTest(process.cwd(), alias);
        expect(
          (yield* Intent.withWriter(() => Effect.void).pipe(Effect.provide(aliased), Effect.exit))
            ._tag,
        ).toBe("Failure");
        yield* Effect.sync(() => NodeFS.unlinkSync(alias));
        const networkConfig = ServerConfig.layerTest(process.cwd(), "//untrusted-server/share");
        expect(
          (yield* Intent.recordClient({
            method: "service",
            fromVersion: "a",
            targetVersion: "b",
          }).pipe(Effect.provide(networkConfig), Effect.exit))._tag,
        ).toBe("Failure");
      }),
    );
    it.effect(
      "keeps ownership through blocked archival and retains pending after an archive failure",
      () =>
        Effect.gen(function* () {
          const h = yield* harness();
          yield* h.inServer(reserve(intent()));
          const fs = yield* FileSystem.FileSystem;
          const entered = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const injected = {
            ...fs,
            link: (from: string, to: string) =>
              to.endsWith("intent.consumed.json")
                ? Effect.gen(function* () {
                    yield* Deferred.succeed(entered, undefined);
                    yield* Deferred.await(release);
                    return yield* Effect.die("archive publication failed");
                  })
                : fs.link(from, to),
          };
          const ownerService = yield* h.reopen.pipe(
            Effect.provideService(FileSystem.FileSystem, injected),
          );
          const owner = yield* ownerService.consumePending.pipe(Effect.exit, Effect.forkChild);
          yield* Deferred.await(entered);
          const files = yield* h.inServer(Intent.paths("intent-1"));
          const before = yield* fs.readFileString(files.intent);
          const other = yield* h.reopen;
          expect((yield* other.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
          yield* Deferred.succeed(release, undefined);
          expect((yield* Fiber.join(owner))._tag).toBe("Failure");
          expect(yield* fs.readFileString(files.intent)).toBe(before);
          expect(yield* fs.exists(files.consumed)).toBe(false);
          expect(yield* other.consumePending).toEqual(Option.some("installed"));
          expect(h.dispatched).toHaveLength(2);
        }),
    );
    it.effect("unarmed installer result stays preparation failure even on the target version", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        yield* h.inServer(reserve(intent({ method: "installer", stage: "quiescent" })));
        expect(yield* h.service.consumePending).toEqual(Option.some("failed"));
        expect(h.commands[0]?.text).toContain("failed");
        expect(h.commands[1]?.text).toContain("no installation was attempted");
      }),
    );
    it.effect("retains issuer failure after paused acknowledgements across reconstruction", () =>
      Effect.gen(function* () {
        const h = yield* harness([], Option.some("9.9.9"), {
          dispatchBeforeCommit: true,
          dispatchAt: 2,
        });
        yield* h.inServer(reserve(intent()));
        expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
        const saved = yield* h.inServer(Intent.readPending());
        expect(Option.isSome(saved) && saved.value.pausedThreads[0]?.phase).toBe("acknowledged");
        expect(Option.isSome(saved) && saved.value.issuerPhase).toBe("dispatch_pending");
        const rebooted = yield* h.reopen;
        expect(yield* rebooted.consumePending).toEqual(Option.some("installed"));
        expect(h.dispatched.map((x) => x.threadId)).toEqual([OTHER, ISSUER]);
      }),
    );
    it.effect("serializes concurrent recovery without duplicate continuations", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        yield* h.inServer(reserve(intent()));
        const results = yield* Effect.all([h.service.consumePending, h.service.consumePending], {
          concurrency: 2,
        });
        expect(results).toEqual([Option.some("installed"), Option.none()]);
        expect(h.dispatched.map((x) => x.threadId)).toEqual([OTHER, ISSUER]);
      }),
    );
    it.effect("never overwrites pending evidence in a concurrent reservation", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        const results = yield* Effect.all(
          [
            h.inServer(reserve(intent({ id: "first" }))).pipe(Effect.exit),
            h.inServer(reserve(intent({ id: "second" }))).pipe(Effect.exit),
          ],
          { concurrency: 2 },
        );
        expect(results.filter((x) => x._tag === "Success")).toHaveLength(1);
        expect(Option.isSome(yield* h.inServer(Intent.readPending()))).toBe(true);
      }),
    );
    it.effect("retains uncertain interrupts while work is still active", () =>
      Effect.gen(function* () {
        const h = yield* harness(
          [shell({ activeRunId: RunId.make("live") })],
          Option.some("9.9.9"),
          { interruptAt: 1 },
        );
        yield* h.service
          .prepareQuiescence(intent({ pausedThreads: [] }), Duration.zero)
          .pipe(Effect.exit);
        expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
        expect(h.dispatched).toEqual([]);
        expect(Option.isSome(yield* h.inServer(Intent.readPending()))).toBe(true);
      }),
    );
    it.effect("preserves malformed pending evidence and refuses replacement", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        const fs = yield* FileSystem.FileSystem;
        const files = yield* h.inServer(Intent.paths());
        yield* fs.makeDirectory(files.root, { recursive: true });
        yield* fs.writeFileString(files.intent, "partial evidence");
        expect((yield* h.inServer(reserve(intent())).pipe(Effect.exit))._tag).toBe("Failure");
        expect(yield* fs.readFileString(files.intent)).toBe("partial evidence");
        expect((yield* h.service.consumePending.pipe(Effect.exit))._tag).toBe("Failure");
      }),
    );
    it.effect("requires fresh authoritative quiescence even for a nonempty receipt", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        yield* h.inServer(
          reserve(
            intent({
              quiescedAt: NOW,
              pausedThreads: [{ threadId: OTHER, title: "Other", phase: "interrupted" }],
            }),
          ),
        );
        let reads = 0;
        const layer = Layer.mock(ThreadManagementService.ThreadManagementService)({
          listActiveShellIndex: () =>
            Effect.succeed([{ ...shell(), mayBeLive: true, hasRemoteTasks: false, openRunSenderThreadId: null }]),
          getShellSnapshot: () =>
            Effect.sync(() => {
              reads++;
              return {
                schemaVersion: 1 as const,
                snapshotSequence: 0,
                threads: [shell({ activeRunId: RunId.make("live") })],
                archivedThreads: [],
              };
            }),
        });
        expect(
          (yield* h
            .inServer(Intent.requireResumeIntent().pipe(Effect.provide(layer)))
            .pipe(Effect.exit))._tag,
        ).toBe("Failure");
        expect(reads).toBe(1);
      }),
    );
    it.effect("rejects a fabricated empty client receipt", () =>
      Effect.gen(function* () {
        const h = yield* harness();
        yield* h.inServer(
          Intent.recordClient({ method: "service", fromVersion: "a", targetVersion: "b" }),
        );
        const result = yield* h
          .inServer(
            Intent.requireResumeIntent().pipe(
              Effect.provide(Layer.mock(ThreadManagementService.ThreadManagementService)({})),
            ),
          )
          .pipe(Effect.exit);
        expect(result._tag).toBe("Failure");
      }),
    );
  });

  describe("start", () => {
    const prepare = Effect.fn("test.prepareInstall")(function* (baseDir: string) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const installDir = path.join(baseDir, "install");
      yield* fs.makeDirectory(installDir, { recursive: true });
      yield* fs.writeFileString(path.join(installDir, "T3 Code (Nightly).exe"), "old build");
      const installerPath = path.join(baseDir, "T3-Code-9.9.9-x64.exe");
      yield* fs.writeFileString(installerPath, "new build");
      return { installDir, installerPath };
    });

    it.effect("refuses an artifact whose SHA-256 does not match", () =>
      Effect.gen(function* () {
        const { service, baseDir, watchdogs } = yield* harness();
        const input = yield* prepare(baseDir);
        const error = yield* service
          .start({ ...input, sha256: "00", targetVersion: "9.9.9" })
          .pipe(Effect.flip);
        expect(error.reason).toMatch(/^SHA-256 mismatch/);
        expect(watchdogs).toEqual([]);
      }),
    );

    it.effect("rejects a matching filename without verified artifact version", () =>
      Effect.gen(function* () {
        const { service, baseDir, watchdogs } = yield* harness([], Option.none());
        const input = yield* prepare(baseDir);
        const sha256 = yield* hashOf(input.installerPath);
        const error = yield* service
          .start({ ...input, sha256, targetVersion: "9.9.9" })
          .pipe(Effect.flip);
        expect(error.reason).toMatch(/does not identify itself/);
        expect(watchdogs).toEqual([]);
      }),
    );

    it.effect("denies a valid installer while rollback safety is unproven", () =>
      Effect.gen(function* () {
        const { service, baseDir, interrupted, watchdogs, inServer } = yield* harness();
        const input = yield* prepare(baseDir);
        const sha256 = yield* hashOf(input.installerPath);
        const error = yield* service
          .start({ ...input, sha256, targetVersion: "9.9.9" })
          .pipe(Effect.flip);
        expect(error.reason).toContain("rollback");
        expect(interrupted).toEqual([]);
        expect(watchdogs).toEqual([]);
        expect(yield* inServer(Intent.readPending())).toEqual(Option.none());
      }),
    );
  });
});

const hashOf = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = yield* fs.readFile(file);
    const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  });
