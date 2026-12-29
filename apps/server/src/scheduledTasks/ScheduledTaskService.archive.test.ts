import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { expect, it } from "@effect/vitest";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { ServerActivation } from "../serverActivation.ts";

const dependencies = Layer.mergeAll(
  NodeCrypto.layer,
  Scheduler.layer,
  ManagedPolicy.layerTest(),
  Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    launch: () => Effect.die("synthetic dispatch failure"),
    isNonGitProject: () => Effect.succeed(false),
  }),
  Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "/projects",
    isScratchProject: () => Effect.succeed(false),
  }),
  Layer.mock(ThreadManagementService.ThreadManagementService)({}),
  Layer.mock(SecretRequests.SecretRequests)({}),
);
const serviceLayer = ScheduledTaskService.layer.pipe(Layer.provide(dependencies));
const decodeInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);
const input = {
  commandId: "archive-flag",
  title: "Archive flag",
  prompt: "Review the open pull requests.",
  enabled: true,
  projectId: "project-archive-flag",
  schedule: { type: "interval", everyMs: 3_600_000 },
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
};

const withService = <A, E>(
  body: (
    service: ScheduledTaskService.ScheduledTaskService["Service"],
  ) => Effect.Effect<A, E, never>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-06T10:00:00.000Z"));
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      yield* body(service);
    }).pipe(Effect.provide(serviceLayer));
  }).pipe(
    Effect.provideService(ServerActivation, Effect.never),
    Effect.provide(SqlitePersistence.layerMemory),
  );

it.effect("archiving stops a running task, persists, and unarchiving leaves it paused", () =>
  withService((service) =>
    Effect.gen(function* () {
      const created = yield* service.upsert(yield* decodeInput(input));
      expect(created.task.archived).toBeUndefined();
      expect(created.task.enabled).toBe(true);
      expect(created.task.nextRunAt).not.toBeNull();

      const archived = yield* service.setArchived({ id: created.task.id, archived: true });
      expect(archived.task.archived).toBe(true);
      expect(archived.task.enabled).toBe(false);
      expect(archived.task.nextRunAt).toBeNull();
      const stored = (yield* service.list()).tasks[0];
      expect(stored?.archived).toBe(true);
      expect(stored?.enabled).toBe(false);
      expect(stored?.nextRunAt).toBeNull();

      const restored = yield* service.setArchived({ id: created.task.id, archived: false });
      expect(restored.task.archived).toBeUndefined();
      expect(restored.task.enabled).toBe(false);
      expect(restored.task.nextRunAt).toBeNull();
      const restoredStored = (yield* service.list()).tasks[0];
      expect(restoredStored?.archived).toBeUndefined();
      expect(restoredStored?.enabled).toBe(false);
    }),
  ),
);

it.effect("turning an archived task on or saving it enabled brings it back from the archive", () =>
  withService((service) =>
    Effect.gen(function* () {
      const created = yield* service.upsert(yield* decodeInput(input));
      yield* service.setArchived({ id: created.task.id, archived: true });
      const enabled = yield* service.setEnabled({ id: created.task.id, enabled: true });
      expect(enabled.task.archived).toBeUndefined();
      expect(enabled.task.enabled).toBe(true);
      expect((yield* service.list()).tasks[0]?.archived).toBeUndefined();

      yield* service.setArchived({ id: created.task.id, archived: true });
      // An edit that keeps the task off leaves it archived.
      const edited = yield* service.upsert(
        yield* decodeInput({ ...input, id: created.task.id, enabled: false, title: "Renamed" }),
      );
      expect(edited.task.archived).toBe(true);
      const saved = yield* service.upsert(
        yield* decodeInput({ ...input, id: created.task.id, enabled: true }),
      );
      expect(saved.task.archived).toBeUndefined();
      expect(saved.task.enabled).toBe(true);
    }),
  ),
);
