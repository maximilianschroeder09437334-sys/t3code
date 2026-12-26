import {
  CommandId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ShellSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
} from "./orchestrationCache.ts";
import { decodeStoredShellSnapshot } from "../state/shellPullRequests.ts";
import { makeStoredShellSnapshotEncoder } from "./shellCacheEncoding.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const PROJECT_ID = ProjectId.make("project-1");
const THREAD_ID = ThreadId.make("thread-1");
const PROVIDER_INSTANCE_ID = ProviderInstanceId.make("codex");
const NOW = DateTime.makeUnsafe("2026-07-29T12:00:00.000Z");
const SHELL_SNAPSHOT: OrchestrationV2ShellSnapshot = {
  schemaVersion: 1,
  snapshotSequence: 3,
  projects: [
    {
      id: PROJECT_ID,
      title: "Project",
      workspaceRoot: "/repo",
      repositoryIdentity: null,
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-07-29T12:00:00.000Z",
      updatedAt: "2026-07-29T12:00:00.000Z",
    },
  ],
  threads: [
    {
      id: THREAD_ID,
      projectId: PROJECT_ID,
      title: "Thread",
      providerInstanceId: PROVIDER_INSTANCE_ID,
      modelSelection: {
        instanceId: PROVIDER_INSTANCE_ID,
        model: "gpt-5.4",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: {
        rootThreadId: THREAD_ID,
        parentThreadId: null,
        relationshipToParent: null,
      },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "mobile",
      latestRunId: null,
      activeRunId: null,
      status: "idle",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: NOW,
      activityRunStartedAt: NOW,
      activityRunStatus: "running",
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
      settledOverride: null,
      settledAt: NOW,
      unsettledAt: NOW,
      lastVisitedAt: null,
      titleRegeneration: {
        requestId: CommandId.make("title-regeneration-1"),
        startedAt: NOW,
      },
      deletedAt: null,
    },
  ],
  archivedThreads: [],
};

describe("cooperative shell cache encoding", () => {
  // A fresh encoder per call keeps these cases cold; the cache has its own cases below.
  const encodeStoredShellSnapshot = (stored: typeof StoredOrchestrationShellSnapshot.Type) =>
    makeStoredShellSnapshotEncoder()(stored);
  const encodeOriginal = Schema.encodeEffect(
    Schema.fromJsonString(StoredOrchestrationShellSnapshot),
  );
  const stored = {
    schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
    environmentId: ENVIRONMENT_ID,
    snapshot: {
      ...SHELL_SNAPSHOT,
      projects: SHELL_SNAPSHOT.projects.map((project) => ({
        ...project,
        title: "  Project  ",
        unexpected: "drop this field",
      })),
      threads: Array.from({ length: 64 }, (_, index) => ({
        ...SHELL_SNAPSHOT.threads[0]!,
        id: ThreadId.make(`thread-${index}`),
        branch: "  main  ",
        activityRunStartedAt: index % 2 === 0 ? NOW : null,
        unsettledAt: index % 2 === 0 ? NOW : null,
        modelSelection: {
          instanceId: PROVIDER_INSTANCE_ID,
          model: "  gpt-5.4  ",
          unexpected: "drop this field",
        },
        unexpected: "drop this field",
      })),
      archivedThreads: [{ ...SHELL_SNAPSHOT.threads[0]!, archivedAt: NOW }],
      unexpected: "drop this field",
    },
    unexpected: "drop this field",
  };

  it.effect("preserves exact JSON, transforms, nulls, dates, and unknown-field stripping", () =>
    Effect.gen(function* () {
      const expected = yield* encodeOriginal(stored);
      const actual = yield* encodeStoredShellSnapshot(stored);
      expect(actual).toBe(expected);
      const parsed = JSON.parse(actual);
      expect(parsed).not.toHaveProperty("unexpected");
      expect(parsed.snapshot).not.toHaveProperty("unexpected");
      expect(parsed.snapshot.projects[0]).not.toHaveProperty("unexpected");
      expect(parsed.snapshot.projects[0].title).toBe("Project");
      expect(parsed.snapshot.threads[0]).not.toHaveProperty("unexpected");
      expect(parsed.snapshot.threads[0].branch).toBe("main");
      expect(parsed.snapshot.threads[0].modelSelection).toEqual({
        instanceId: "codex",
        model: "gpt-5.4",
      });
      expect(parsed.snapshot.threads[0].activityRunStartedAt).toBe(DateTime.formatIso(NOW));
      expect(parsed.snapshot.threads[1].activityRunStartedAt).toBeNull();
      expect(parsed.snapshot.archivedThreads[0].archivedAt).toBe(DateTime.formatIso(NOW));
    }),
  );

  const origin = {
    serverVersion: "1",
    databaseMigration: null,
    omitIdleSubagents: false,
    omitOlderSettled: false,
    snapshotAt: 1_000,
  };
  const link = {
    host: "github.com",
    repository: "pingdotgg/t3code",
    number: 42,
    url: "https://github.com/pingdotgg/t3code/pull/42",
    source: "agent",
    linkedAt: "2026-07-29T12:00:00.000Z",
    snapshot: null,
    stack: null,
  };

  it.effect("keeps readable rows and their own links but never resumes an incomplete list", () =>
    Effect.gen(function* () {
      const raw = JSON.parse(yield* encodeOriginal({ ...stored, origin }));
      raw.snapshot.threads[0].updatedAt = "broken";
      raw.snapshot.threads[1].pullRequests = [link];
      raw.snapshot.archivedThreads.unshift(null);
      raw.snapshot.projects.push({});
      const decoded = yield* decodeStoredShellSnapshot(JSON.stringify(raw));
      expect(decoded.origin).toBeUndefined();
      expect(decoded.snapshot.threads).toHaveLength(63);
      expect(decoded.snapshot.archivedThreads).toHaveLength(1);
      expect(decoded.snapshot.projects).toHaveLength(1);
      const links = yield* Effect.forkChild(decoded.snapshot.loadPullRequests!);
      yield* TestClock.adjust("1 millis");
      expect([...(yield* Fiber.join(links)).linksByThreadId]).toEqual([["thread-1", [link]]]);
    }),
  );

  it.effect("reports unreadable deferred links so a resume can be replaced", () =>
    Effect.gen(function* () {
      const raw = JSON.parse(yield* encodeOriginal({ ...stored, origin }));
      raw.snapshot.threads[0].pullRequests = [null, link];
      const decoded = yield* decodeStoredShellSnapshot(JSON.stringify(raw));
      const links = yield* Effect.forkChild(decoded.snapshot.loadPullRequests!);
      yield* TestClock.adjust("1 millis");
      const result = yield* Fiber.join(links);
      expect(result.incomplete).toBe(true);
      expect(result.linksByThreadId.get(ThreadId.make("thread-0"))).toEqual([link]);
    }),
  );

  it.effect("keeps archived rows and readable links when one archived link is corrupt", () =>
    Effect.gen(function* () {
      const raw = JSON.parse(yield* encodeOriginal({ ...stored, origin }));
      raw.snapshot.archivedThreads[0].pullRequests = [null, link];
      const decoded = yield* decodeStoredShellSnapshot(JSON.stringify(raw));
      expect(decoded.origin).toBeUndefined();
      expect(decoded.snapshot.archivedThreads[0]?.pullRequests).toEqual([link]);
      expect(decoded.snapshot.threads).toHaveLength(64);
    }),
  );

  it.effect("reads back a handed-off thread with its successor link", () =>
    Effect.gen(function* () {
      const supersededBy = { threadId: ThreadId.make("thread-successor"), at: NOW };
      const encoded = yield* encodeStoredShellSnapshot({
        ...stored,
        snapshot: {
          ...SHELL_SNAPSHOT,
          threads: [
            { ...SHELL_SNAPSHOT.threads[0]!, supersededBy },
            { ...SHELL_SNAPSHOT.threads[0]!, id: ThreadId.make("thread-2"), supersededBy: null },
          ],
        },
      });
      const decoded = yield* decodeStoredShellSnapshot(encoded);
      expect(decoded.snapshot.threads[0]!.supersededBy).toEqual(supersededBy);
      expect(decoded.snapshot.threads[1]!.supersededBy).toBeNull();
    }),
  );

  it.effect("encodes replaced, added, and moved-to-archive rows on a warm encoder", () =>
    Effect.gen(function* () {
      const encode = makeStoredShellSnapshotEncoder();
      yield* encode(stored);
      const [first, second, ...rest] = stored.snapshot.threads;
      const next = {
        ...stored,
        snapshot: {
          ...stored.snapshot,
          threads: [
            { ...first!, title: "Renamed", itemCount: 9 },
            ...rest,
            { ...first!, id: ThreadId.make("thread-new"), branch: "  feature  " },
          ],
          archivedThreads: [
            ...stored.snapshot.archivedThreads,
            { ...second!, archivedAt: DateTime.add(NOW, { hours: 1 }) },
          ],
        },
      };
      const actual = yield* encode(next);
      expect(actual).toBe(yield* encodeOriginal(next));
      const parsed = JSON.parse(actual);
      expect(parsed.snapshot.threads[0].title).toBe("Renamed");
      expect(parsed.snapshot.threads.at(-1).branch).toBe("feature");
      expect(parsed.snapshot.archivedThreads).toHaveLength(2);
    }),
  );
});
