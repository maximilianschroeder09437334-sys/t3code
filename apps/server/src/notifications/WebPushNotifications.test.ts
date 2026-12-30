// oxlint-disable effecttsgo/node-builtin-import -- Generates test-only Web Push client keys.
import * as NodeCrypto from "node:crypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { AUTO_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { makeRun, makeThread } from "../../testkit/PersistenceFixtures.ts";
import * as WebPush from "web-push";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { presentThreadShell } from "../../../../packages/client-runtime/src/state/models.ts";
import {
  createHomeNotificationTracker,
  directPushCoversHomeAsk,
  scheduleHomeNotification,
} from "../../../../packages/client-runtime/src/state/homeNotificationState.ts";
import * as Secrets from "../auth/ServerSecretStore.ts";
import * as Environment from "../environment/ServerEnvironment.ts";
import { deriveHomeShellFields } from "../orchestration-v2/homeShellFields.ts";
import * as Ref from "effect/Ref";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Sessions from "../persistence/AuthSessions.ts";
import Migration from "../persistence/Migrations/083_WebPushNotifications.ts";
import WaitTables from "../persistence/Migrations/097_HomeAutoWaits.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Fcm from "./FcmTransport.ts";
import * as Notifications from "./WebPushNotifications.ts";
import * as Transport from "./WebPushTransport.ts";
import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  CommandId,
  EventId,
  MessageId,
  ProviderTurnId,
  TurnItemId,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { WebPushError, WebPushSubscription } from "@t3tools/contracts/webPush";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createEncryptedPushRequest } from "./WebPushTransport.ts";

const HomeAutoWaitsMigration = Effect.gen(function* () {
  yield* WaitTables;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS orchestration_v2_projection_turn_items
    (thread_id TEXT, run_id TEXT, type TEXT, status TEXT)`;
});

function isValidVapidSignature(authorization: string, publicKey: string): boolean {
  const token = /^vapid t=([^,]+), k=([^,]+)$/u.exec(authorization)?.[1];
  if (token === undefined) return false;
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature) return false;
  const point = Buffer.from(publicKey, "base64url");
  const key = NodeCrypto.createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  return NodeCrypto.verify(
    "sha256",
    Buffer.from(`${header}.${payload}`),
    { key, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
}

const sessionId = AuthSessionId.make("push-session");
const threadId = ThreadId.make("push-thread");
const targetThreadId = ThreadId.make("push-target");
const pushEnvironmentId = EnvironmentId.make("push-environment");
const subscription = {
  endpoint: "https://web.push.apple.com/test-device",
  keys: { p256dh: "public-key", auth: "auth-key" },
};
function fixture(
  events: Stream.Stream<OrchestrationV2DomainEvent> = Stream.never,
  onSend?: (
    input: Parameters<Transport.WebPushTransport["Service"]["send"]>[0],
  ) => Effect.Effect<number, WebPushError>,
  vapidKeys = { publicKey: "vapid-public", privateKey: "vapid-private" },
  beforeWake?: (
    input: Threads.ThreadManagementSendInput,
  ) => Effect.Effect<void, Orchestrator.OrchestratorDispatchError>,
) {
  let savedKeys: Uint8Array | undefined;
  let fcmAccount: Uint8Array | undefined;
  let fcmStatus = 200;
  let fcmRejected = false;
  const fcmSent: Array<Parameters<Fcm.FcmTransport["Service"]["send"]>[0]> = [];
  const sent: string[] = [];
  const autoWaitMessages: Array<{ readonly text: string; readonly threadId: ThreadId }> = [];
  let status = 201;
  let revoked = false;
  const thread = {
    id: threadId,
    projectId: ProjectId.make("push-project"),
    title: "Quiet thread",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-test" },
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    status: "running",
    latestRunId: RunId.make("push-run"),
    latestRunHumanAuthored: false,
    pendingRuntimeRequest: null as {
      id: string;
      kind: "command" | "user_input" | "permission";
      createdAt: DateTime.Utc;
    } | null,
    snoozedAt: null as DateTime.Utc | null,
    homeAskKey: null as string | null,
    homeAskReadKey: null as string | null,
    archivedAt: null,
    settledOverride: null,
    updatedAt: DateTime.makeUnsafe(0),
    latestRunCompletedAt: null as DateTime.Utc | null,
    homeNeedsYou: false,
    homeAskText: null as string | null,
    homeDoneText: null as string | null,
    homeFirstNextStep: null as string | null,
    homeDashboardSection: "running" as "needs" | "waiting" | "done" | "running",
    homeAutoWaitActive: false,
    blockedOnThreadWait: false,
    activityRunStatus: "running" as "preparing" | "running" | "starting" | "waiting" | null,
    pendingBackgroundTasks: [] as ReadonlyArray<never>,
    snoozedUntil: null as DateTime.Utc | null,
    deletedAt: null,
  };
  const shells = new Map<string, typeof thread | Record<string, unknown>>([[threadId, thread]]);
  const dependencies = Layer.mergeAll(
    Layer.mock(Secrets.ServerSecretStore)({
      get: (name) =>
        Effect.sync(() =>
          Option.fromUndefinedOr(name === "fcm-service-account" ? fcmAccount : savedKeys),
        ),
      create: (_, value) =>
        Effect.sync(() => {
          savedKeys = value;
        }),
    }),
    Layer.mock(Sessions.AuthSessionRepository)({
      getById: () =>
        Effect.sync(() =>
          Option.some({
            revokedAt: revoked ? DateTime.makeUnsafe(0) : null,
            expiresAt: DateTime.makeUnsafe(86_400_000),
            scopes: [AuthOrchestrationReadScope],
          } as never),
        ),
    }),
    Layer.mock(Threads.ThreadManagementService)({
      getAgentAwarenessSnapshot: (id) =>
        Effect.succeed({ threads: [shells.get(id ?? threadId) ?? thread] } as never),
      getThreadShell: (id) => Effect.succeed((shells.get(id) ?? null) as never),
      getThreadProjection: () => Effect.succeed({ turnItems: [] } as never),
      sendToThread: (input) =>
        Effect.gen(function* () {
          if (beforeWake) yield* beforeWake(input);
          autoWaitMessages.push({ text: input.text, threadId: input.threadId });
          return {} as never;
        }),
      streamDomainEvents: events,
    }),
    Layer.mock(Projects.ProjectService)({
      getById: () => Effect.succeedSome({ title: "T3" } as never),
    }),
    Layer.succeed(Environment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(pushEnvironmentId),
    }),
    Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
    Layer.succeed(Fcm.FcmTransport, {
      send: (input) =>
        Effect.sync(() => {
          fcmSent.push(input);
          return { status: fcmStatus, deviceRejected: fcmRejected };
        }),
    }),
    Layer.succeed(Transport.WebPushTransport, {
      generateKeys: Effect.succeed(vapidKeys),
      send: (input) =>
        onSend?.(input) ??
        Effect.sync(() => {
          sent.push(input.payload);
          return status;
        }),
    }),
  );
  return {
    makeLayer: () => Notifications.layer.pipe(Layer.provide(dependencies)),
    layer: Notifications.layer.pipe(Layer.provide(dependencies)),
    sent,
    fcmSent,
    setFcmAccount: (value: Fcm.FcmServiceAccount | undefined) => {
      fcmAccount =
        value === undefined ? undefined : new TextEncoder().encode(JSON.stringify(value));
    },
    setFcmStatus: (value: number, deviceRejected = value === 404 || value === 410) => {
      fcmStatus = value;
      fcmRejected = deviceRejected;
    },
    thread,
    shells,
    autoWaitMessages,
    setStatus: (value: number) => {
      status = value;
    },
    revoke: () => {
      revoked = true;
    },
  };
}

it.effect(
  "deduplicates and bounds delivery retries, removes expired subscriptions, and rejects revoked sessions",
  () =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        const device = yield* service.subscribe(sessionId, subscription);
        const other = AuthSessionId.make("other-session");
        expect((yield* Effect.exit(service.test(other, device.id)))._tag).toBe("Failure");
        yield* service.test(sessionId, device.id);
        expect((yield* Effect.exit(service.test(sessionId, device.id)))._tag).toBe("Failure");
        test.setStatus(503);
        yield* service.deliverDue();
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
        expect(JSON.parse(test.sent[0]!).path).toBe("/");
        yield* TestClock.adjust("11 seconds");
        test.setStatus(201);
        yield* service.deliverDue();
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(2);
        yield* TestClock.adjust("61 seconds");
        yield* service.test(sessionId, device.id);
        test.setStatus(410);
        yield* service.deliverDue();
        expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(false);
        yield* TestClock.adjust("61 seconds");
        yield* service.subscribe(sessionId, subscription);
        yield* service.test(sessionId, device.id);
        test.revoke();
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(3);
        expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(false);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

const androidDevice = {
  deviceId: "android-device",
  userId: "self-hosted",
  token: "fcm-token",
  packageName: "com.example.t3",
};

it.effect("delivers to a registered Android device only once an FCM credential exists", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const first = yield* service.registerAndroid(sessionId, androidDevice);
      expect(first.pushConfigured).toBe(false);
      expect((yield* service.registerAndroid(sessionId, androidDevice)).id).toBe(first.id);
      expect((yield* service.info(sessionId)).subscriptions).toHaveLength(1);
      yield* service.test(sessionId, first.id);
      yield* service.deliverDue();
      expect(test.fcmSent).toHaveLength(0);
      test.setFcmAccount({ project_id: "p", client_email: "e@p.iam", private_key: "key" });
      expect(yield* service.registerAndroid(sessionId, androidDevice)).toMatchObject({
        pushConfigured: true,
        sendsUserHash: true,
      });
      yield* service.deliverDue();
      expect(test.fcmSent).toHaveLength(1);
      expect(test.sent).toHaveLength(0);
      expect(test.fcmSent[0]).toMatchObject({
        token: "fcm-token",
        packageName: "com.example.t3",
        data: {
          t3_kind: "agent_activity",
          device_id: "android-device",
          user_id: "self-hosted",
          user_hash: NodeCrypto.createHash("sha256")
            .update("self-hosted:android-device")
            .digest("hex"),
        },
      });
      yield* TestClock.adjust("61 seconds");
      yield* service.test(sessionId, first.id);
      test.setFcmStatus(404);
      yield* service.deliverDue();
      expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(false);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "honors Android and Home Screen completion preferences per device, including during grace",
  () =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      test.setFcmAccount({ project_id: "p", client_email: "e@p.iam", private_key: "key" });
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        const browser = yield* service.subscribe(sessionId, {
          ...subscription,
          notifyOnCompletion: false,
        });
        yield* service.registerAndroid(sessionId, androidDevice);
        yield* service.registerAndroid(sessionId, {
          ...androidDevice,
          deviceId: "normal-device",
          token: "normal-token",
        });
        yield* service.publishThread(threadId);
        test.thread.status = "completed";
        test.thread.activityRunStatus = null;
        test.thread.homeDashboardSection = "done";
        test.thread.latestRunCompletedAt = yield* DateTime.now;
        yield* service.publishThread(threadId);
        yield* service.registerAndroid(sessionId, { ...androidDevice, notifyOnCompletion: false });
        yield* TestClock.adjust("6 seconds");
        yield* service.deliverDue();
        expect(test.fcmSent).toMatchObject([{ token: "normal-token" }]);
        expect(test.sent).toHaveLength(0);
        const change = { id: browser.id, notifyOnCompletion: true };
        expect(
          (yield* Effect.exit(service.subscribe(AuthSessionId.make("other-session"), change)))._tag,
        ).toBe("Failure");
        yield* service.subscribe(sessionId, change);
        test.thread.latestRunId = RunId.make("next-run");
        test.thread.latestRunCompletedAt = yield* DateTime.now;
        test.thread.updatedAt = test.thread.latestRunCompletedAt;
        yield* service.publishThread(threadId);
        yield* TestClock.adjust("6 seconds");
        yield* service.deliverDue();
        expect(test.fcmSent).toMatchObject([{ token: "normal-token" }, { token: "normal-token" }]);
        expect(test.sent).toHaveLength(1);
        yield* service.subscribe(sessionId, { id: browser.id, notifyOnCompletion: false });
        test.thread.homeNeedsYou = true;
        test.thread.homeDashboardSection = "needs";
        test.thread.homeAskText = "Ready to continue?";
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(
          test.fcmSent
            .slice(2)
            .map((push) => push.token)
            .sort(),
        ).toEqual(["fcm-token", "normal-token"]);
        expect(test.sent).toHaveLength(2);
        yield* service.unsubscribe(sessionId, browser.id);
        expect((yield* Effect.exit(service.subscribe(sessionId, change)))._tag).toBe("Failure");
        expect(
          (yield* service.info(sessionId)).subscriptions.find((device) => device.id === browser.id)
            ?.enabled,
        ).toBe(false);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("retires an Android device only when FCM rejects its token", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      test.setFcmAccount({ project_id: "p", client_email: "e@p.iam", private_key: "key" });
      const device = yield* service.registerAndroid(sessionId, androidDevice);
      const enabled = () =>
        service.info(sessionId).pipe(Effect.map((info) => info.subscriptions[0]?.enabled));
      const attempt = Effect.fnUntraced(function* (status: number, deviceRejected: boolean) {
        yield* TestClock.adjust("61 seconds");
        yield* service.test(sessionId, device.id);
        test.setFcmStatus(status, deviceRejected);
        yield* service.deliverDue();
      });
      // Our own credential being refused fails the push but keeps the device.
      yield* attempt(403, false);
      expect(yield* enabled()).toBe(true);
      // A payload that cannot be shown fails only that delivery.
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      yield* sql`INSERT INTO web_push_deliveries (id, subscription_id, event_key, thread_id, payload_json, created_at, next_at, expires_at) VALUES ('unshowable', ${device.id}, 'unshowable', NULL, '{', ${now}, ${now}, ${now + 120_000})`;
      test.setFcmStatus(200, false);
      yield* service.deliverDue();
      expect(yield* enabled()).toBe(true);
      // A rejected token (FCM 400 INVALID_ARGUMENT / 403 SENDER_ID_MISMATCH) retires the device.
      yield* attempt(400, true);
      expect(yield* enabled()).toBe(false);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("stops pushing to a device after it is unregistered, for its own session only", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      test.setFcmAccount({ project_id: "p", client_email: "e@p.iam", private_key: "key" });
      yield* service.registerAndroid(sessionId, androidDevice);
      yield* service.unregisterAndroid(AuthSessionId.make("other-session"), androidDevice.deviceId);
      expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(true);
      yield* service.unregisterAndroid(sessionId, androidDevice.deviceId);
      expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(false);
      // Registering again after leaving T3 Connect re-enables it.
      yield* service.registerAndroid(sessionId, androidDevice);
      expect((yield* service.info(sessionId)).subscriptions[0]?.enabled).toBe(true);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("does not let rows without a credential starve deliverable ones", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      // 60 Android devices wait for an FCM credential that does not exist, queued before the web push.
      for (let index = 0; index < 60; index += 1) {
        const device = yield* service.registerAndroid(sessionId, {
          ...androidDevice,
          deviceId: `android-${index}`,
        });
        yield* service.test(sessionId, device.id);
      }
      yield* TestClock.adjust("1 second");
      const web = yield* service.subscribe(sessionId, subscription);
      yield* service.test(sessionId, web.id);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
      expect(test.fcmSent).toHaveLength(0);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it("shapes the Android push for the native receiver", () => {
  const data = Notifications.androidPushData({
    registration: { deviceId: "d", userId: "u" },
    payload: JSON.stringify({ title: "Done", body: "Build finished", path: "/env/thread" }),
    eventKey: "event",
    now: 1234,
  });
  expect(data).toMatchObject({
    t3_kind: "agent_activity",
    device_id: "d",
    user_id: "u",
    user_hash: NodeCrypto.createHash("sha256").update("u:d").digest("hex"),
    updated_at: "1234",
    alert_path: "/threads/env/thread",
    alert_title: "Done",
  });
  expect(
    Notifications.androidPushData({
      registration: { deviceId: "d", userId: "u" },
      payload: "{",
      eventKey: "e",
      now: 1,
    }),
  ).toBeNull();
});

it.effect("keeps one endpoint owner after reconnecting with a new authenticated session", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      const original = yield* service.subscribe(sessionId, subscription);
      const replacementSession = AuthSessionId.make("replacement-session");
      const reconnected = yield* service.subscribe(replacementSession, subscription);
      expect(reconnected.id).toBe(original.id);
      expect((yield* service.info(sessionId)).subscriptions).toHaveLength(0);
      expect((yield* service.info(replacementSession)).subscriptions).toHaveLength(1);
      expect((yield* Effect.exit(service.test(sessionId, original.id)))._tag).toBe("Failure");
      yield* service.test(replacementSession, original.id);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("pushes one server-derived Needs you entry with the ask and thread target", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      yield* TestClock.adjust("1 second");
      test.thread.homeNeedsYou = true;
      test.thread.homeAskText = "Review the **new** [build](https://example.com)";
      test.thread.updatedAt = yield* DateTime.now;
      yield* service.publishThread(threadId);
      test.thread.homeAskText = "Updated wording while still needing Maxi";
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
      expect(JSON.parse(test.sent[0]!)).toMatchObject({
        title: "Quiet thread",
        body: "Quiet thread: Review the new build",
        path: "/push-environment/push-thread",
      });
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

const decodeEvent = Schema.decodeUnknownEffect(Schema.toType(OrchestrationV2DomainEvent));
const directAlerts = Effect.gen(function* () {
  yield* Migration;
  yield* HomeAutoWaitsMigration;
  const events = yield* Queue.unbounded<Stream.Stream<OrchestrationV2DomainEvent>>();
  const test = fixture(Stream.fromQueue(events).pipe(Stream.flatten));
  test.setFcmAccount({ project_id: "p", client_email: "fixture", private_key: "key" });
  const service = Context.get(yield* Layer.build(test.layer), Notifications.WebPushNotifications);
  yield* service.registerAndroid(sessionId, { ...androidDevice, notifyOnCompletion: false });
  const thread = Object.assign(test.thread, {
    latestRunHumanAuthored: true,
    latestUserMessageAt: null,
    settledAt: null,
    createdAt: DateTime.makeUnsafe(0),
    pendingGuestMessageCount: 0,
    homeOtherAskKeys: [] as readonly string[],
  });
  let saved: string | null = null;
  const storage = {
    getItemSync: () => saved,
    setItemSync: (_key: string, value: string) => {
      saved = value;
    },
  };
  let collect = createHomeNotificationTracker(storage);
  let child: "approval" | "user_input" | null = null;
  let local = 0;
  const refresh = Effect.gen(function* () {
    const row = presentThreadShell(pushEnvironmentId, { ...thread } as never, child);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const { event } of collect([row], now)) {
      yield* Effect.promise(() =>
        scheduleHomeNotification(
          event,
          () => false,
          async () => ({ granted: true }),
          async () => String(++local),
          () => directPushCoversHomeAsk(row, event),
        ),
      );
    }
  });
  let sequence = 0;
  const share = {
    id: "share",
    host: "fixture",
    createdAt: DateTime.formatIso(thread.createdAt),
    expiresAt: DateTime.formatIso(DateTime.makeUnsafe(86_400_000)),
  };
  const emit = Effect.fnUntraced(function* (
    type: OrchestrationV2DomainEvent["type"],
    fields: object = {},
  ) {
    const occurredAt = yield* DateTime.now;
    thread.updatedAt = occurredAt;
    const payload =
      type === "run.updated" || type === "run.created"
        ? makeRun(threadId, thread.latestRunId, thread.createdAt, {
            status: thread.status === "completed" ? "completed" : "running",
            completedAt: thread.latestRunCompletedAt,
          })
        : type === "runtime-request.updated"
          ? {
              nodeId: "node",
              providerTurnId: null,
              nativeRequestRef: null,
              responseCapability: { type: "message" },
              status: "pending",
              resolvedAt: null,
              ...thread.pendingRuntimeRequest,
              ...fields,
            }
          : { ...makeThread(threadId, thread.createdAt), ...thread, ...fields };
    const event = yield* decodeEvent({
      id: String(++sequence),
      type,
      threadId,
      occurredAt,
      payload,
    });
    const consumed = yield* Deferred.make<void>();
    // The next pull proves the subscriber has handled even an ignored event.
    yield* Queue.offer(
      events,
      Stream.concat(
        Stream.succeed(event),
        Stream.fromEffectDrain(Deferred.succeed(consumed, undefined)),
      ),
    );
    yield* Deferred.await(consumed);
    yield* service.drain;
    yield* service.deliverDue();
    yield* refresh;
  });
  const complete = Effect.gen(function* () {
    thread.status = "completed";
    thread.activityRunStatus = null;
    thread.latestRunCompletedAt = yield* DateTime.now;
  });
  const report = Effect.gen(function* () {
    yield* complete;
    thread.homeFirstNextStep = "Maxi: Review the report";
    project([]);
    yield* emit("run.updated");
  });
  const request = Effect.fnUntraced(function* (
    id: string | null,
    kind: "command" | "permission" | "user_input" = "user_input",
    others: readonly string[] = [],
  ) {
    const previous = thread.pendingRuntimeRequest;
    thread.pendingRuntimeRequest =
      id === null ? null : { id, kind, createdAt: yield* DateTime.now };
    project([], others);
    yield* emit(
      "runtime-request.updated",
      thread.pendingRuntimeRequest ?? {
        ...previous,
        status: "resolved",
        resolvedAt: yield* DateTime.now,
      },
    );
  });
  function project(
    messages: Array<{ id: string; text: string; submittedAt: string }>,
    others: readonly string[] = [],
  ) {
    thread.pendingGuestMessageCount = messages.length;
    thread.homeOtherAskKeys = [];
    Object.assign(
      thread,
      deriveHomeShellFields({
        reportTexts: thread.homeFirstNextStep
          ? ["**Next steps in order**\n1. " + thread.homeFirstNextStep]
          : [],
        reportRunId: thread.latestRunId,
        reportCompletedAt: thread.latestRunCompletedAt,
        pendingRuntimeRequest: thread.pendingRuntimeRequest as never,
        pendingRequestIds: others,
        pendingRequestAskText: null,
        pendingGuests: messages,
        pendingGuestMessageCount: messages.length,
        hasActivityRun: thread.activityRunStatus !== null,
        blockedOnThreadWait: false,
        pendingBackgroundTasks: [],
        handedOff: false,
      }),
    );
  }
  const guest = Effect.fnUntraced(function* (id: string | null, joined = true) {
    const submittedAt = DateTime.formatIso(yield* DateTime.now);
    const messages = id ? [{ id, text: "Guest asks", status: "pending", submittedAt }] : [];
    project(messages);
    yield* emit("thread.guest-share-updated", {
      guestShare: { ...share, guestName: joined ? "guest" : null, messages },
    });
  });
  return {
    test,
    thread,
    emit,
    refresh,
    complete,
    report,
    request,
    guest,
    share,
    service,
    setChild: (kind: typeof child) => {
      child = kind;
    },
    restart: () => {
      collect = createHomeNotificationTracker(storage);
    },
    count: () => test.fcmSent.length + local,
  };
});

const directDatabase = NodeSqliteClient.layer({ filename: ":memory:" });

it.effect.each([true, false])(
  "only new guest messages alert on a long-idle human run (baseline: %s)",
  (baseline) =>
    Effect.gen(function* () {
      const { guest, share, complete, emit, count, test, service, refresh } = yield* directAlerts;
      yield* complete;
      if (baseline) yield* emit("run.updated");
      else yield* refresh;
      yield* TestClock.adjust("5 minutes");
      yield* guest(null, false);
      yield* guest(null);
      expect(count()).toBe(0);
      yield* guest("one");
      expect(count()).toBe(1);
      expect(test.fcmSent[0]?.data.alert_body).toContain("Guest asks");
      yield* TestClock.adjust("1 second");
      yield* emit("thread.guest-share-updated", {
        guestShare: {
          ...share,
          guestName: "renamed",
          messages: [
            {
              id: "one",
              text: "Guest asks",
              status: "pending",
              submittedAt: DateTime.formatIso(DateTime.makeUnsafe(300_000)),
            },
          ],
        },
      });
      expect(count()).toBe(1);
      yield* guest("two");
      expect(count()).toBe(2);
      yield* guest(null);
      yield* emit("thread.guest-share-updated", { guestShare: null });
      yield* TestClock.adjust("6 seconds");
      yield* service.deliverDue();
      expect(count()).toBe(2);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect.each([60_000, 300_000])(
  "direct report wakes once after %i ms, even with late server events",
  (deadline) =>
    Effect.gen(function* () {
      const { thread, emit, refresh, report, count, test, restart } = yield* directAlerts;
      yield* emit("run.created");
      thread.snoozedAt = yield* DateTime.now;
      thread.snoozedUntil = DateTime.makeUnsafe(deadline);
      yield* emit("thread.snoozed");
      yield* TestClock.adjust(1000);
      yield* report;
      yield* TestClock.adjust(deadline - 1001);
      yield* refresh;
      expect(count()).toBe(0);
      yield* TestClock.adjust(1);
      yield* refresh;
      expect(count()).toBe(1);
      expect(test.fcmSent).toHaveLength(0);
      yield* emit("thread.metadata-updated");
      restart();
      yield* emit("run.updated");
      expect(count()).toBe(1);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect.each(["user_input", "command", "permission", "guest"] as const)(
  "direct stream delivers a report, newer %s and no repeat on return",
  (kind) =>
    Effect.gen(function* () {
      const { emit, request, report, count, guest } = yield* directAlerts;
      yield* emit("run.created");
      yield* report;
      expect(count()).toBe(1);
      yield* TestClock.adjust(1000);
      if (kind === "guest") yield* guest("new");
      else yield* request("new", kind);
      expect(count()).toBe(2);
      if (kind === "guest") yield* guest(null);
      else yield* request(null);
      yield* emit("thread.metadata-updated");
      expect(count()).toBe(2);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect.each([true, false])("direct stream reports over an older survey (read: %s)", (read) =>
  Effect.gen(function* () {
    const { emit, request, report, count, thread, service } = yield* directAlerts;
    if (read)
      yield* service.registerAndroid(sessionId, { ...androidDevice, notifyOnCompletion: true });
    yield* emit("run.created");
    yield* request("survey");
    expect(count()).toBe(1);
    if (read) {
      thread.homeAskReadKey = thread.homeAskKey;
      yield* emit("thread.ask-read-updated");
    }
    yield* TestClock.adjust(1000);
    yield* report;
    expect(count()).toBe(2);
    yield* request(null);
    yield* TestClock.adjust(6000);
    yield* service.deliverDue();
    expect(count()).toBe(2);
  }).pipe(Effect.provide(directDatabase)),
);

it.effect.each(["user_input", "command", "permission"] as const)(
  "direct stream wakes for %s and stays quiet on read, waiting copy and replay",
  (kind) =>
    Effect.gen(function* () {
      const { emit, request, count, thread, restart } = yield* directAlerts;
      yield* emit("run.created");
      thread.snoozedAt = yield* DateTime.now;
      thread.snoozedUntil = DateTime.makeUnsafe(60_000);
      yield* emit("thread.snoozed");
      yield* TestClock.adjust(1000);
      yield* request("first", kind);
      expect(count()).toBe(1);
      thread.homeAskReadKey = thread.homeAskKey;
      yield* emit("thread.ask-read-updated");
      thread.homeAskText = "Updated wording";
      thread.homeAskKey = "request-first:changed";
      yield* emit("runtime-request.updated");
      yield* request("first:waiting", kind);
      expect(count()).toBe(1);
      yield* request("next", kind, ["first"]);
      expect(count()).toBe(2);
      restart();
      yield* emit("thread.metadata-updated");
      yield* request("first", kind);
      thread.snoozedAt = yield* DateTime.now;
      yield* emit("thread.snoozed");
      yield* TestClock.adjust(60_000);
      yield* emit("thread.metadata-updated");
      expect(count()).toBe(2);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect.each(["user_input", "command"] as const)(
  "direct stream adds a second %s without repeating the older unread question",
  (kind) =>
    Effect.gen(function* () {
      const { emit, request, restart, count } = yield* directAlerts;
      yield* emit("run.created");
      yield* request("older");
      expect(count()).toBe(1);
      yield* request("newer", kind, ["older"]);
      expect(count()).toBe(2);
      restart();
      yield* emit("thread.metadata-updated");
      yield* request("older");
      expect(count()).toBe(2);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect("direct stream quietly adopts an open pre-update ask", () =>
  Effect.gen(function* () {
    const { request, count } = yield* directAlerts;
    const sql = yield* SqlClient.SqlClient;
    const legacy = `push-run:needs:${threadId}:push-run`;
    yield* sql`UPDATE web_push_thread_state SET identity = ${legacy} WHERE thread_id = ${threadId}`;
    yield* request("old");
    expect(count()).toBe(0);
    yield* request("next", "command");
    expect(count()).toBe(1);
  }).pipe(Effect.provide(directDatabase)),
);

it.effect.each(["unread ping", "read ping", "approval", "user_input", "background"] as const)(
  "direct stream adds one question after %s",
  (prior) =>
    Effect.gen(function* () {
      const { thread, request, emit, count, setChild } = yield* directAlerts;
      yield* emit("run.created");
      if (prior === "approval" || prior === "user_input") setChild(prior);
      else if (prior === "background")
        Object.assign(thread, { pendingBackgroundTasks: [{ needsUserAction: true }] });
      else
        Object.assign(thread, {
          agentPing: { id: "ping", at: 1, title: "Check", message: "Ready" },
          lastVisitedAt: prior === "read ping" ? DateTime.makeUnsafe(2) : null,
        });
      yield* emit("thread.metadata-updated");
      const before = count();
      yield* request("question");
      expect(count()).toBe(before + 1);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect(
  "direct stream wakes for an automatic snooze and never repeats after a later snooze",
  () =>
    Effect.gen(function* () {
      const { thread, emit, report, count, test, refresh } = yield* directAlerts;
      yield* emit("run.created");
      thread.snoozedAt = yield* DateTime.now;
      thread.snoozedUntil = DateTime.makeUnsafe(AUTO_SNOOZE_UNTIL);
      yield* emit("thread.snoozed");
      yield* TestClock.adjust(1000);
      yield* report;
      expect(test.fcmSent).toHaveLength(1);
      expect(count()).toBe(1);
      yield* TestClock.adjust(1000);
      thread.snoozedAt = yield* DateTime.now;
      thread.snoozedUntil = DateTime.makeUnsafe(60000);
      yield* emit("thread.snoozed");
      yield* TestClock.adjust(60000);
      yield* refresh;
      yield* emit("thread.metadata-updated");
      expect(count()).toBe(1);
    }).pipe(Effect.provide(directDatabase)),
);

it.effect.each(["question", "second", "approval", "guest", "handoff", "report"] as const)(
  "direct Android delivery across a restart and card changes: %s",
  (kind) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const { thread } = test;
      test.setFcmAccount({ project_id: "p", client_email: "e@p.iam", private_key: "key" });
      const publish = Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
      });
      const stacked = kind === "second" || kind === "approval";
      const runtime = kind !== "guest" && kind !== "report";
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.registerAndroid(sessionId, androidDevice);
        yield* publish;
        if (stacked) {
          showRequest(test, "first", "user_input");
          yield* publish;
          thread.homeAskReadKey = thread.homeAskKey;
        }
        if (runtime) showRequest(test, kind, kind === "approval" ? "command" : "user_input");
        else {
          thread.homeAskKey = kind === "guest" ? "guest-1:abc" : "push-run:abc";
          thread.homeAskText = kind;
          thread.homeNeedsYou = true;
        }
        yield* publish;
        if (runtime)
          showRequest(test, `${kind}:waiting`, kind === "approval" ? "command" : "user_input");
        thread.homeAskText = "Updated wording";
        yield* publish;
      }).pipe(Effect.provide(test.layer));
      yield* Effect.gen(function* () {
        yield* publish;
        thread.snoozedAt = DateTime.makeUnsafe(1);
        thread.snoozedUntil = DateTime.makeUnsafe(60_000);
        yield* publish;
        thread.snoozedUntil = null;
        thread.homeAskReadKey = null;
        if (stacked) showRequest(test, "first", "user_input");
        yield* publish;
        expect(test.fcmSent).toHaveLength(stacked ? 2 : 1);
        for (const push of test.fcmSent) {
          expect(push.data.user_hash).toBe(
            NodeCrypto.createHash("sha256").update("self-hosted:android-device").digest("hex"),
          );
        }
      }).pipe(Effect.provide(test.makeLayer()));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("pushes a report once on the first update after a timed snooze", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      yield* TestClock.adjust("2 seconds");
      Object.assign(test.thread, {
        status: "completed",
        activityRunStatus: null,
        homeNeedsYou: true,
        homeAskText: "Review",
        homeAskKey: "push-run:abc",
        latestRunCompletedAt: DateTime.makeUnsafe(2000),
        snoozedAt: DateTime.makeUnsafe(1000),
        snoozedUntil: DateTime.makeUnsafe(60000),
      });
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(0);
      yield* TestClock.adjust("60 seconds");
      yield* service.publishThread(threadId);
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

function showRequest(test: ReturnType<typeof fixture>, id: string, kind: "command" | "user_input") {
  test.thread.pendingRuntimeRequest = { id, kind, createdAt: DateTime.makeUnsafe(0) };
  test.thread.homeNeedsYou = true;
  test.thread.homeAskText = kind === "command" ? "Approval needed" : "Answer a question";
  test.thread.homeAskKey = `request-${id}:abc`;
}

it.effect.each(["user_input", "command"] as const)(
  "alerts once when a %s wakes a working thread during its snooze",
  (kind) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* TestClock.adjust("2 seconds");
        test.thread.snoozedAt = DateTime.makeUnsafe(1_000);
        test.thread.snoozedUntil = DateTime.makeUnsafe(60_000);
        yield* service.publishThread(threadId);
        showRequest(test, "old", "user_input");
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(0);
        showRequest(test, "wake", kind);
        test.thread.pendingRuntimeRequest!.createdAt = yield* DateTime.now;
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
        yield* service.publishThread(threadId);
        test.thread.snoozedUntil = null;
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each(["user_input", "command"] as const)(
  "alerts once per distinct %s in the same run across waiting copies and restarts",
  (kind) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const publish = Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
      });
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* publish;
        // A follow-up can carry the same waiting request over the original report.
        Object.assign(test.thread, { homeOtherAskKeys: ["push-run:abc"] });
        showRequest(test, "item:1", kind);
        yield* publish;
        expect(test.sent).toHaveLength(1);
        test.thread.title = "Renamed";
        test.thread.homeAskKey = "request-item:1:def";
        yield* publish;
        test.thread.snoozedUntil = DateTime.makeUnsafe(60_000);
        yield* publish;
        test.thread.snoozedUntil = null;
        yield* publish;
        showRequest(test, "item:1:waiting", kind);
        yield* publish;
        expect(test.sent).toHaveLength(1);
      }).pipe(Effect.provide(test.layer));
      yield* Effect.gen(function* () {
        yield* publish;
        expect(test.sent).toHaveLength(1);
        showRequest(test, "item:2", kind);
        yield* publish;
        yield* publish;
        expect(test.sent).toHaveLength(2);
        test.thread.latestRunId = RunId.make("follow-up");
        showRequest(test, "item:2:waiting", kind);
        yield* publish;
        expect(test.sent).toHaveLength(2);
        test.thread.pendingRuntimeRequest = null;
        test.thread.homeAskKey = "push-run:abc";
        test.thread.homeAskText = "Review the report";
        yield* publish;
        expect(test.sent).toHaveLength(2);
        test.thread.homeAskKey = "follow-up:abc";
        yield* publish;
        yield* publish;
        expect(test.sent).toHaveLength(3);
        expect(test.sent[2]).toContain("Review the report");
      }).pipe(Effect.provide(test.makeLayer()));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each([false, true])(
  "alerts once for a report over an open survey (survey read: %s), even after it closes",
  (read) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* service.publishThread(threadId);
        showRequest(test, "survey", "user_input");
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
        if (read) test.thread.homeAskReadKey = test.thread.homeAskKey;
        const publishReport = Effect.gen(function* () {
          const home = deriveHomeShellFields({
            reportTexts: ["**Next steps in order**\n1. Maxi: Review the report"],
            reportRunId: test.thread.latestRunId,
            pendingRuntimeRequest: test.thread.pendingRuntimeRequest as never,
            pendingRequestAskText: null,
            reportCompletedAt: DateTime.makeUnsafe(100),
            pendingGuestMessageCount: 0,
            hasActivityRun: false,
            blockedOnThreadWait: false,
            pendingBackgroundTasks: [],
            handedOff: false,
          });
          test.thread.homeAskKey = home.homeAskKey ?? null;
          test.thread.homeAskText = home.homeAskText ?? null;
          yield* service.publishThread(threadId);
          yield* service.deliverDue();
        });
        yield* publishReport;
        expect(test.sent).toHaveLength(2);
        expect(test.sent[1]).toContain("Review the report");
        const reportKey = test.thread.homeAskKey;
        test.thread.pendingRuntimeRequest = null;
        yield* publishReport;
        expect(test.thread.homeAskKey).toBe(reportKey);
        expect(test.sent).toHaveLength(2);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each(["guest", "guest over read report", "permission", "user_input", "command"] as const)(
  "alerts for a newer %s above a report and restores the report quietly",
  (scenario) =>
    Effect.gen(function* () {
      const kind = scenario === "guest over read report" ? "guest" : scenario;
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const { thread } = test;
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* service.publishThread(threadId);
        const publish = Effect.fnUntraced(function* (id: string | null) {
          thread.pendingRuntimeRequest =
            id === null || kind === "guest"
              ? null
              : { id, kind, createdAt: DateTime.makeUnsafe(200) };
          const guests =
            kind === "guest" && id !== null
              ? [{ id, text: "Guest asks", submittedAt: "1970-01-01T00:00:00.200Z" }]
              : [];
          const home = deriveHomeShellFields({
            reportTexts: ["**Next steps in order**\n1. Maxi: Review the report"],
            reportRunId: thread.latestRunId,
            reportCompletedAt: DateTime.makeUnsafe(100),
            pendingRuntimeRequest: thread.pendingRuntimeRequest as never,
            pendingRequestAskText: null,
            pendingGuests: guests,
            pendingGuestMessageCount: guests.length,
            hasActivityRun: false,
            blockedOnThreadWait: false,
            pendingBackgroundTasks: [],
            handedOff: false,
          });
          thread.homeNeedsYou = true;
          thread.homeAskKey = home.homeAskKey ?? null;
          thread.homeAskText = home.homeAskText ?? null;
          Object.assign(thread, { homeOtherAskKeys: home.homeOtherAskKeys });
          yield* service.publishThread(threadId);
          yield* service.deliverDue();
          return home;
        });
        const report = yield* publish(null);
        if (scenario === "guest over read report") thread.homeAskReadKey = thread.homeAskKey;
        const newer = yield* publish("new");
        expect(test.sent).toHaveLength(2);
        expect(newer.homeAskKey).not.toEqual(report.homeAskKey);
        expect(newer.homeOtherAskKeys).toContain(report.homeAskKey);
        expect(newer.homeAskText).not.toBe(report.homeAskText);
        yield* publish("new");
        if (kind === "guest") yield* publish("same-wording");
        expect((yield* publish(null)).homeAskKey).toBe(report.homeAskKey);
        expect(test.sent).toHaveLength(kind === "guest" ? 3 : 2);
        {
          yield* publish("another");
          yield* publish("stacked");
          const before = test.sent.length;
          // The worker never observes the answer without the following report.
          thread.latestRunId = RunId.make("fresh-report");
          yield* publish(null);
          yield* publish(null);
          expect(test.sent).toHaveLength(before + 1);
        }
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("a read question stays quiet even in the waiting phase and on its waiting copy", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      showRequest(test, "first", "user_input");
      yield* service.publishThread(threadId);
      test.thread.homeAskReadKey = test.thread.homeAskKey;
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(0);
      showRequest(test, "first:waiting", "user_input");
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(0);
      showRequest(test, "second", "user_input");
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each(["survey", "guest"] as const)(
  "keeps the same %s quiet across two report replies",
  (kind) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const { thread } = test;
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* service.publishThread(threadId);
        const publish = Effect.fnUntraced(function* (run: number, done: boolean, id: string) {
          thread.latestRunId = RunId.make(`run-${run}`);
          thread.status = done ? "completed" : "running";
          thread.activityRunStatus = done ? null : "running";
          thread.latestRunCompletedAt = done ? DateTime.makeUnsafe(run * 100) : null;
          thread.pendingRuntimeRequest =
            kind === "survey"
              ? { id, kind: "user_input", createdAt: DateTime.makeUnsafe(50) }
              : null;
          const guests =
            kind === "guest"
              ? [{ id, text: "Guest asks", submittedAt: "1970-01-01T00:00:00.050Z" }]
              : [];
          const home = deriveHomeShellFields({
            reportTexts: done ? [`**Next steps in order**\n1. Maxi: Review picture ${run}`] : [],
            reportRunId: thread.latestRunId,
            reportCompletedAt: thread.latestRunCompletedAt,
            pendingRuntimeRequest: thread.pendingRuntimeRequest as never,
            pendingRequestIds: kind === "survey" ? [id] : [],
            pendingRequestAskText: "Which colour?",
            pendingGuests: guests,
            pendingGuestMessageCount: guests.length,
            hasActivityRun: !done,
            blockedOnThreadWait: false,
            pendingBackgroundTasks: [],
            handedOff: false,
          });
          Object.assign(thread, home);
          yield* service.publishThread(threadId);
          yield* service.deliverDue();
        });
        yield* publish(1, false, "first");
        expect(test.sent).toHaveLength(1);
        const waiting = kind === "survey" ? "first:waiting" : "first";
        yield* publish(2, false, waiting);
        expect(test.sent).toHaveLength(1);
        for (const run of [2, 3]) {
          yield* publish(run, true, waiting);
          expect(test.sent.at(-1)).toContain(`Review picture ${run}`);
          yield* publish(run + 1, false, waiting);
          expect(test.sent).toHaveLength(run);
        }
        yield* publish(4, false, "second");
        expect(test.sent).toHaveLength(4);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each(["snoozed", "legacy", "legacy guest", "legacy, then guest"] as const)(
  "restores a %s report after the covering ask is answered",
  (kind) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const { thread } = test;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        const publish = Effect.gen(function* () {
          yield* service.publishThread(threadId);
          yield* service.deliverDue();
        });
        yield* publish;
        const report = {
          status: "completed",
          activityRunStatus: null,
          latestRunCompletedAt: DateTime.makeUnsafe(100),
          homeAskText: "Review the picture",
          homeAskKey: "push-run:picture",
          homeNeedsYou: true,
          pendingRuntimeRequest: null,
          homeOtherAskKeys: [],
        };
        Object.assign(thread, report);
        if (kind === "snoozed") {
          thread.snoozedAt = DateTime.makeUnsafe(1);
          thread.snoozedUntil = DateTime.makeUnsafe(60_000);
          yield* publish;
          expect(test.sent).toHaveLength(0);
          thread.snoozedUntil = null;
          thread.homeAskKey = "guest-g1:abc";
          thread.homeAskText = "Guest asks";
          Object.assign(thread, { homeOtherAskKeys: [report.homeAskKey] });
          yield* publish;
          expect(test.sent).toHaveLength(1);
        } else if (kind !== "legacy") {
          const oldReport = `push-run:needs:${threadId}:push-run:general`;
          const guest = { homeAskKey: "guest-g1:abc", homeAskText: "Guest asks" };
          const oldGuest = `needs-guest:${threadId}:${NodeCrypto.createHash("sha256").update(guest.homeAskKey).digest("base64url")}`;
          const adopt = (identity: string) =>
            Effect.gen(function* () {
              yield* sql`UPDATE web_push_thread_state SET identity = ${identity} WHERE thread_id = ${threadId}`;
              yield* sql`UPDATE web_push_deliveries SET id = 'old-' || id, event_key = CASE WHEN event_key LIKE 'needs-guest%' THEN ${oldGuest} ELSE ${oldReport} END`;
            });
          yield* publish;
          expect(test.sent).toHaveLength(1);
          // The guest opens after the upgrade, or was already open above the report.
          if (kind === "legacy, then guest") yield* adopt(oldReport);
          Object.assign(thread, guest, { homeOtherAskKeys: [report.homeAskKey] });
          yield* publish;
          expect(test.sent).toHaveLength(2);
          if (kind === "legacy guest") {
            yield* adopt(oldGuest);
            yield* publish;
            expect(test.sent).toHaveLength(2);
          }
        } else {
          yield* publish;
          showRequest(test, "later", "user_input");
          yield* publish;
          expect(test.sent).toHaveLength(2);
          const oldKey = `needs-request:${threadId}:${NodeCrypto.createHash("sha256").update("later").digest("base64url")}`;
          const oldReport = `push-run:needs:${threadId}:push-run:general`;
          yield* sql`UPDATE web_push_thread_state SET identity = ${oldKey} WHERE thread_id = ${threadId}`;
          yield* sql`UPDATE web_push_deliveries SET id = 'old-' || id, event_key = CASE WHEN event_key LIKE 'needs-request%' THEN ${oldKey} ELSE ${oldReport} END`;
        }
        Object.assign(thread, report);
        yield* publish;
        expect(test.sent).toHaveLength(2);
        expect(test.sent.filter((payload) => payload.includes("Review the picture"))).toHaveLength(
          1,
        );
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("delivers a queued question once when its covered report metadata changes", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      showRequest(test, "first", "user_input");
      yield* service.publishThread(threadId);
      yield* sql`UPDATE web_push_deliveries SET event_key = event_key || ':report:previous'`;
      yield* service.deliverDue();
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("upgrading a request key still delivers its queued push exactly once", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      showRequest(test, "old:open", "user_input");
      yield* service.publishThread(threadId);
      const oldKey = `needs-request:${threadId}:${NodeCrypto.createHash("sha256").update("old:open").digest("base64url")}`;
      yield* sql`UPDATE web_push_thread_state SET identity = ${oldKey} WHERE thread_id = ${threadId}`;
      yield* sql`UPDATE web_push_deliveries SET event_key = ${oldKey} WHERE thread_id = ${threadId}`;
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
      expect(
        yield* sql`SELECT event_key, status FROM web_push_deliveries WHERE thread_id = ${threadId}`,
      ).toEqual([{ event_key: oldKey, status: "accepted" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("adopts old run-only needs identities silently before alerting on the next request", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      showRequest(test, "open", "user_input");
      test.shells.set(targetThreadId, { ...test.thread, id: targetThreadId });
      for (const id of [threadId, targetThreadId]) {
        const legacy = `push-run:needs:${id}:push-run`;
        yield* sql`INSERT OR REPLACE INTO web_push_thread_state (thread_id, identity, updated_at) VALUES (${id}, ${legacy}, 0)`;
        yield* service.publishThread(id);
        yield* service.publishThread(id);
      }
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(0);
      showRequest(test, "next", "command");
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(test.sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each(["stopped", "retryable"] as const)(
  "keeps the other wake and the target notification when a wake is refused (%s)",
  (failure) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const sql = yield* SqlClient.SqlClient;
      const other = ThreadId.make("other-waiter");
      const attempts: ThreadId[] = [];
      const test = fixture(undefined, undefined, undefined, (input) =>
        Effect.gen(function* () {
          attempts.push(input.threadId);
          if (input.threadId !== threadId || attempts.length > 1) return;
          if (failure === "stopped")
            yield* sql`UPDATE home_auto_waits SET status = 'cancelled'
              WHERE waiting_thread_id = ${threadId}`.pipe(Effect.orDie);
          return yield* new Orchestrator.OrchestratorDispatchError({
            commandId: input.commandId,
            commandType: "message.dispatch",
            cause: failure,
          });
        }),
      );
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        yield* service.prepare();
        yield* service.subscribe(sessionId, { ...subscription, notifyOnCompletion: true });
        const target = { ...test.thread, id: targetThreadId, latestRunId: RunId.make("target") };
        test.shells.set(targetThreadId, target);
        yield* service.publishThread(targetThreadId);
        for (const id of [threadId, other]) {
          test.shells.set(id, {
            ...test.thread,
            id,
            status: "completed",
            activityRunStatus: null,
            homeDashboardSection: "waiting",
            homeFirstNextStep:
              "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
          });
          yield* service.publishThread(id);
        }
        yield* TestClock.adjust("1 second");
        test.shells.set(targetThreadId, {
          ...target,
          status: "completed",
          activityRunStatus: null,
          homeDashboardSection: "done",
          homeDoneText: "Build complete",
          latestRunCompletedAt: yield* DateTime.now,
          updatedAt: yield* DateTime.now,
        });
        yield* service.publishThread(targetThreadId);
        expect(attempts).toEqual([threadId, other]);
        expect(test.autoWaitMessages.map((message) => message.threadId)).toEqual([other]);
        yield* TestClock.adjust("6 seconds");
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
        expect(JSON.parse(test.sent[0]!)).toMatchObject({ path: "/push-environment/push-target" });
        yield* service.publishThread(targetThreadId);
        expect(test.autoWaitMessages.map((message) => message.threadId)).toEqual(
          failure === "stopped" ? [other] : [other, threadId],
        );
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("continues publication when an immediate wake is refused at registration", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const sql = yield* SqlClient.SqlClient;
    let attempts = 0;
    const test = fixture(undefined, undefined, undefined, (input) =>
      Effect.gen(function* () {
        attempts++;
        if (attempts === 1)
          return yield* new Orchestrator.OrchestratorDispatchError({
            commandId: input.commandId,
            commandType: "message.dispatch",
            cause: "Temporary refusal",
          });
      }),
    );
    Object.assign(test.thread, {
      status: "completed",
      activityRunStatus: null,
      homeDashboardSection: "waiting",
      homeFirstNextStep:
        "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
    });
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      latestRunId: RunId.make("finished-target"),
      homeFirstNextStep: null,
      homeDashboardSection: "done",
    });
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, subscription);
      yield* service.publishThread(threadId);
      expect(attempts).toBe(1);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "active" }]);
      expect(yield* sql`SELECT thread_id FROM web_push_thread_state`).toEqual([
        { thread_id: threadId },
      ]);
      yield* service.publishThread(threadId);
      expect(test.autoWaitMessages).toHaveLength(1);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "fired" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("passes the waiting report ID when its target is already done", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const reports: Array<RunId | undefined> = [];
    const test = fixture(undefined, undefined, undefined, (input) =>
      Effect.sync(() => {
        reports.push(input.autoWaitReportRunId);
      }),
    );
    Object.assign(test.thread, {
      status: "completed",
      activityRunStatus: null,
      homeDashboardSection: "waiting",
      homeFirstNextStep:
        "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
    });
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      latestRunId: RunId.make("different-target-run"),
      homeFirstNextStep: null,
      homeDashboardSection: "done",
    });
    yield* Notifications.WebPushNotifications.use((service) =>
      service.publishThread(threadId),
    ).pipe(Effect.provide(test.layer));
    expect(reports).toEqual([test.thread.latestRunId]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("persists one wait for a report and fires once when its target is done", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Build thread",
      status: "running",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "running",
    };
    test.shells.set(targetThreadId, target);
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.adjust("1 second");
      yield* service.publishThread(threadId);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "active" }]);
      yield* TestClock.adjust("1 second");
      test.shells.set(targetThreadId, {
        ...target,
        status: "completed",
        homeDashboardSection: "done",
        activityRunStatus: null,
        latestRunCompletedAt: DateTime.makeUnsafe(2_000),
      });
      yield* service.publishThread(targetThreadId);
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(1);
      expect(test.autoWaitMessages[0]?.text).toContain("[Auto-wait] Build thread finished (done)");
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "fired" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each([
  "Force stop",
  "Force stop before registration",
  "worker settlement",
  "Stop during compact",
  "compact",
] as const)("delivers an automatic wait only if the user did not stop the thread (%s)", (action) =>
  Effect.gen(function* () {
    const test = fixture();
    const { projectId, modelSelection } = test.thread;
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const adapter = makeCapturingCodexAdapter(turns, { modelSelection, response: "" });
    const database = SqlitePersistence.layerMemory;
    const runtime = ProviderReplayHarness.layerWithRegistry(
      { name: "auto-wait-stop" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: database, runEffectWorker: false },
    );
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const sink = yield* EventSink.EventSinkV2;
      const sql = yield* SqlClient.SqlClient;
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("wait:create"),
        threadId,
        projectId,
        title: "Waiting",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const send = (text: string) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`wait:send:${text}`),
          messageId: MessageId.make(`wait:message:${text}`),
          threadId,
          text,
          attachments: [],
          createdBy: "agent",
          creationSource: "server",
          dispatchMode: { type: "start_immediately" },
        });
      yield* send("report");
      const before = yield* store.getThreadProjection(threadId);
      const report = before.runs[0]!;
      const now = yield* DateTime.now;
      const common = { threadId, runId: report.id, occurredAt: now };
      const providerThreadId = report.providerThreadId!;
      const providerTurnId = ProviderTurnId.make("wait:turn");
      const background = action.startsWith("Force stop") || action === "worker settlement";
      if (background) {
        yield* sink.write({
          events: [
            {
              ...common,
              id: EventId.make("wait:turn"),
              type: "provider-turn.updated",
              payload: {
                id: providerTurnId,
                providerThreadId,
                nodeId: report.rootNodeId!,
                runAttemptId: report.activeAttemptId,
                nativeTurnRef: null,
                ordinal: 1,
                status: "completed",
                startedAt: now,
                completedAt: now,
              },
            },
            {
              ...common,
              id: EventId.make("wait:command"),
              type: "turn-item.updated",
              payload: {
                id: TurnItemId.make("wait:command"),
                threadId,
                runId: report.id,
                nodeId: report.rootNodeId!,
                providerThreadId,
                providerTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                status: "running",
                title: "Background command",
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                type: "command_execution",
                input: "sleep 30",
              },
            },
          ],
        });
      }
      yield* sink.write({
        events: [
          {
            ...common,
            id: EventId.make("wait:completed"),
            type: "run.updated",
            payload: { ...report, status: "completed", completedAt: now },
          },
        ],
      });
      const publishReport = Effect.gen(function* () {
        const shell = yield* store.getThreadShell(threadId);
        expect(shell?.latestRunId).toBe(report.id);
        expect(shell?.status).toBe("completed");
        test.shells.set(threadId, {
          ...shell,
          homeFirstNextStep:
            "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
        });
        yield* service.publishThread(threadId);
      });
      const target = { ...test.thread, id: targetThreadId, latestRunId: RunId.make("target") };
      test.shells.set(targetThreadId, target);
      if (action === "Force stop before registration") {
        // Keep the worker's pre-stop snapshot, with no row registered yet.
        const stale = yield* store.getThreadShell(threadId);
        test.shells.set(threadId, {
          ...stale,
          homeFirstNextStep:
            "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
        });
      } else {
        yield* publishReport;
        expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "active" }]);
      }
      if (background) {
        yield* orchestrator.dispatch({
          type: "thread.background-work.settle",
          commandId: CommandId.make("wait:settle"),
          threadId,
          providerThreadId,
          providerTurnId,
          ...(action.startsWith("Force stop") ? { reason: "Force stopped by user" } : {}),
        });
        const after = yield* store.getThreadProjection(threadId);
        expect(after.turnItems.find((item) => item.type === "command_execution")?.status).toBe(
          "interrupted",
        );
      } else {
        yield* send("/compact");
        const compact = (yield* store.getThreadProjection(threadId)).runs.at(-1)!;
        expect(compact.id).not.toBe(report.id);
        if (action === "Stop during compact") {
          yield* orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make("wait:stop"),
            threadId,
          });
          expect(yield* store.hasRunInterruptRequest(threadId, compact.id)).toBe(true);
        } else {
          yield* sink.write({
            events: [
              {
                ...common,
                id: EventId.make("wait:compacted"),
                type: "run.updated",
                runId: compact.id,
                payload: { ...compact, status: "completed", completedAt: now },
              },
            ],
          });
        }
      }
      if (action === "Force stop before registration") {
        expect((yield* store.getThreadShell(threadId))?.latestRunStopRequested).toBe(true);
        yield* service.publishThread(threadId);
      } else yield* publishReport;
      test.shells.set(targetThreadId, {
        ...target,
        status: "completed",
        homeDashboardSection: "done",
        activityRunStatus: null,
        latestRunCompletedAt: now,
      });
      yield* service.publishThread(targetThreadId);
      const stopped = action.startsWith("Force stop") || action === "Stop during compact";
      expect(test.autoWaitMessages).toHaveLength(stopped ? 0 : 1);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual(
        action === "Force stop before registration"
          ? []
          : [{ status: stopped ? "cancelled" : "fired" }],
      );
      if (stopped) {
        // A target worker already holding the old row must lose at command commit, too.
        const late = yield* Effect.flip(
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("wait:late"),
            messageId: MessageId.make("wait:late"),
            threadId,
            autoWaitReportRunId: report.id,
            text: "Late wake",
            attachments: [],
            createdBy: "system",
            creationSource: "server",
            dispatchMode: { type: "start_immediately" },
          }),
        );
        expect(late).toMatchObject({
          _tag: "OrchestratorDispatchError",
          cause: { cause: { cause: "Automatic wait is no longer active." } },
        });
        const waiting = test.shells.get(threadId)!;
        test.shells.set(threadId, {
          ...waiting,
          latestRunStopRequested: false,
          latestRunId: RunId.make("next-report"),
        });
        test.shells.set(targetThreadId, target);
        yield* service.publishThread(threadId);
        expect(
          yield* sql`SELECT status FROM home_auto_waits WHERE report_run_id = 'next-report'`,
        ).toEqual([{ status: "active" }]);
      }
    }).pipe(
      Effect.provide(Layer.mergeAll(runtime, database, test.layer.pipe(Layer.provide(database)))),
    );
  }),
);

it.effect.each(["before registration", "before delivery", "cancelled"] as const)(
  "checks Stop before an automatic wait wakes its thread (Stop %s)",
  (stop) =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const target = { ...test.thread, id: targetThreadId, latestRunId: RunId.make("target") };
      test.shells.set(targetThreadId, target);
      const waiting = {
        ...test.thread,
        status: "completed",
        activityRunStatus: null,
        homeDashboardSection: "waiting",
        latestRunStopRequested: stop === "before registration",
        homeFirstNextStep:
          "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)",
      };
      test.shells.set(threadId, waiting);
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        const sql = yield* SqlClient.SqlClient;
        yield* service.publishThread(threadId);
        // The target finishes before the waiter's checkpoint applies Stop. A cancelled
        // request is excluded from latestRunStopRequested by the shell projection.
        test.shells.set(threadId, { ...waiting, latestRunStopRequested: stop !== "cancelled" });
        test.shells.set(targetThreadId, {
          ...target,
          status: "completed",
          homeDashboardSection: "done",
          activityRunStatus: null,
          latestRunCompletedAt: yield* DateTime.now,
        });
        yield* service.publishThread(targetThreadId);
        expect(test.autoWaitMessages).toHaveLength(stop === "cancelled" ? 1 : 0);
        expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual(
          stop === "before registration"
            ? []
            : [{ status: stop === "cancelled" ? "fired" : "cancelled" }],
        );
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("waits for a newer run when the target already finished at registration", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Finished target",
      status: "completed",
      latestRunId: RunId.make("target-run"),
      latestRunCompletedAt: DateTime.makeUnsafe(1_000),
      homeDashboardSection: "done",
      activityRunStatus: null,
    };
    test.shells.set(targetThreadId, target);
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Finished target](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.adjust("2 seconds");
      yield* service.publishThread(threadId);
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(0);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "active" }]);

      yield* TestClock.adjust("1 second");
      test.shells.set(targetThreadId, {
        ...target,
        status: "running",
        latestRunId: RunId.make("target-run-2"),
        latestRunCompletedAt: null,
        homeDashboardSection: "running",
        activityRunStatus: "running",
      });
      yield* service.publishThread(targetThreadId);
      test.shells.set(targetThreadId, {
        ...target,
        latestRunId: RunId.make("target-run-2"),
        latestRunCompletedAt: DateTime.makeUnsafe(3_000),
      });
      yield* service.publishThread(targetThreadId);
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(1);
      expect(test.autoWaitMessages[0]?.text).toContain("[Auto-wait] Finished target finished");
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "fired" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("recovers a persisted auto-wait after the service is recreated", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      title: "Restart target",
      status: "running",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "running",
    });
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Restart target](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.publishThread(threadId);
    }).pipe(Effect.provide(test.layer));

    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "active" }]);
      test.shells.set(targetThreadId, {
        ...test.shells.get(targetThreadId)!,
        status: "completed",
        homeDashboardSection: "done",
        activityRunStatus: null,
      });
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(1);
    }).pipe(Effect.provide(test.makeLayer()));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("cancels an auto-wait when the waiting thread receives a user message", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const test = fixture(Stream.fromQueue(events));
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      status: "running",
      homeDashboardSection: "running",
    });
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Target](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* service.publishThread(threadId);
      yield* Queue.offer(events, {
        id: "user-message-event",
        threadId,
        occurredAt: DateTime.makeUnsafe(1),
        type: "message.updated",
        payload: { role: "user", createdBy: "user" },
      } as never);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "cancelled" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "fires immediately for an already finished target and cancels when a real wait starts",
  () =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      const target = {
        ...test.thread,
        id: targetThreadId,
        title: "Already done",
        status: "completed",
        latestRunId: RunId.make("target-run"),
        homeDashboardSection: "done",
        activityRunStatus: null,
      };
      test.shells.set(targetThreadId, target);
      test.thread.status = "completed";
      test.thread.activityRunStatus = null;
      test.thread.homeDashboardSection = "waiting";
      test.thread.homeFirstNextStep =
        "T3: WAIT on [Already done](https://app.t3.codes/threads/push-environment/push-target)";
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        const sql = yield* SqlClient.SqlClient;
        yield* service.publishThread(threadId);
        expect(test.autoWaitMessages).toHaveLength(1);

        test.thread.homeFirstNextStep =
          "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)";
        test.thread.blockedOnThreadWait = false;
        test.thread.latestRunId = RunId.make("next-report");
        test.shells.set(targetThreadId, {
          ...target,
          status: "running",
          homeDashboardSection: "running",
        });
        yield* service.publishThread(threadId);
        test.thread.blockedOnThreadWait = true;
        yield* service.publishThread(threadId);
        expect(
          yield* sql`SELECT status FROM home_auto_waits WHERE report_run_id = 'next-report'`,
        ).toEqual([{ status: "cancelled" }]);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("guards wait cycles and keeps the cycle visible as Needs you", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Cycle target](https://app.t3.codes/threads/push-environment/push-target)";
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Cycle target",
      status: "completed",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "waiting",
      activityRunStatus: null,
      homeFirstNextStep:
        "T3: WAIT on [Quiet thread](https://app.t3.codes/threads/push-environment/push-thread)",
    };
    test.shells.set(targetThreadId, target);
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* service.publishThread(targetThreadId);
      yield* service.publishThread(threadId);
      expect(yield* sql`SELECT status FROM home_auto_waits ORDER BY waiting_thread_id`).toEqual([
        { status: "active" },
        { status: "cycle" },
      ]);
      expect(test.autoWaitMessages).toHaveLength(0);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("cancels a cycle record when the waiting report is replaced", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Cycle target](https://app.t3.codes/threads/push-environment/push-target)";
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      status: "completed",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "waiting",
      activityRunStatus: null,
      homeFirstNextStep:
        "T3: WAIT on [Quiet thread](https://app.t3.codes/threads/push-environment/push-thread)",
    });
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* service.publishThread(targetThreadId);
      yield* service.publishThread(threadId);
      test.thread.latestRunId = RunId.make("replacement-run");
      test.thread.homeFirstNextStep = null;
      test.thread.homeDashboardSection = "waiting";
      yield* service.publishThread(threadId);
      expect(
        yield* sql`SELECT status FROM home_auto_waits WHERE waiting_thread_id = ${threadId}`,
      ).toEqual([{ status: "cancelled" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("cancels an active auto-wait when a newer report no longer waits", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    test.shells.set(targetThreadId, {
      ...test.thread,
      id: targetThreadId,
      status: "running",
      homeDashboardSection: "running",
    });
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Target](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* service.publishThread(threadId);
      test.thread.latestRunId = RunId.make("replacement-run");
      test.thread.homeFirstNextStep = null;
      test.thread.homeDashboardSection = "running";
      test.thread.status = "running";
      yield* service.publishThread(threadId);
      expect(yield* sql`SELECT status FROM home_auto_waits`).toEqual([{ status: "cancelled" }]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("does not fire an obsolete waiter after the waiting thread starts a newer report", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Build thread",
      status: "running",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "running",
    };
    test.shells.set(targetThreadId, target);
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      yield* service.publishThread(threadId);
      yield* sql`INSERT INTO home_auto_waits (waiting_thread_id, waiting_project_id, report_run_id, target_thread_id, target_environment_id, target_title, status, created_at, updated_at) VALUES (${threadId}, ${test.thread.projectId}, 'unrelated-waiter-run', 'other-target', ${pushEnvironmentId}, 'Other target', 'active', 0, 0)`;
      test.thread.latestRunId = RunId.make("unrelated-waiter-run");
      test.thread.homeFirstNextStep =
        "T3: WAIT on [Other target](https://app.t3.codes/threads/push-environment/other-target)";
      test.thread.homeDashboardSection = "waiting";
      test.thread.homeNeedsYou = false;
      test.shells.set(targetThreadId, {
        ...target,
        status: "completed",
        homeDashboardSection: "done",
        activityRunStatus: null,
      });
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(0);
      expect(
        yield* sql`SELECT report_run_id, status FROM home_auto_waits ORDER BY report_run_id`,
      ).toEqual([
        { report_run_id: "push-run", status: "cancelled" },
        { report_run_id: "unrelated-waiter-run", status: "active" },
      ]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("does not wake a waiter while its target is still waiting on another thread", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Chained wait",
      status: "completed",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "needs",
      activityRunStatus: null,
      homeNeedsYou: true,
      homeFirstNextStep: "Maxi: continue the build",
      homeAutoWaitActive: true,
    };
    test.shells.set(targetThreadId, target);
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Chained wait](https://app.t3.codes/threads/push-environment/push-target)";
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.publishThread(threadId);
      yield* service.publishThread(targetThreadId);
      expect(test.autoWaitMessages).toHaveLength(0);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("wakes a valid waiter when its target is settled, archived, deleted, or missing", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const test = fixture();
    test.thread.status = "completed";
    test.thread.activityRunStatus = null;
    test.thread.homeDashboardSection = "waiting";
    test.thread.homeFirstNextStep =
      "T3: WAIT on [Finished target](https://app.t3.codes/threads/push-environment/push-target)";
    const target = {
      ...test.thread,
      id: targetThreadId,
      title: "Finished target",
      status: "completed",
      latestRunId: RunId.make("target-run"),
      homeDashboardSection: "done",
      activityRunStatus: null,
    };
    test.shells.set(targetThreadId, target);
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      const sql = yield* SqlClient.SqlClient;
      for (const [index, update] of [
        { settledOverride: "settled" },
        { archivedAt: DateTime.makeUnsafe(2) },
        { deletedAt: DateTime.makeUnsafe(3) },
        null,
      ].entries()) {
        test.thread.latestRunId = RunId.make(`terminal-wait-${index}`);
        if (update === null) test.shells.delete(targetThreadId);
        else test.shells.set(targetThreadId, { ...target, ...update });
        yield* service.publishThread(threadId);
      }
      expect(test.autoWaitMessages).toHaveLength(4);
      expect(test.autoWaitMessages.map(({ text }) => text)).toEqual([
        expect.stringContaining("finished (settled)"),
        expect.stringContaining("finished (archived)"),
        expect.stringContaining("finished (deleted)"),
        expect.stringContaining("finished (deleted)"),
      ]);
      expect(yield* sql`SELECT status FROM home_auto_waits ORDER BY report_run_id`).toEqual([
        { status: "fired" },
        { status: "fired" },
        { status: "fired" },
        { status: "fired" },
      ]);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("sends a subscribed iPad Home alert as a signed and encrypted push payload", () =>
  Effect.gen(function* () {
    yield* Migration;
    yield* HomeAutoWaitsMigration;
    const requests: Array<ReturnType<typeof createEncryptedPushRequest>> = [];
    const vapidKeys = WebPush.generateVAPIDKeys();
    const test = fixture(
      Stream.never,
      (input) =>
        Effect.sync(() => {
          requests.push(createEncryptedPushRequest(input));
          return 201;
        }),
      vapidKeys,
    );
    const browserKeys = NodeCrypto.createECDH("prime256v1");
    browserKeys.generateKeys();
    const browserSubscription: WebPushSubscription = {
      endpoint: "https://web.push.apple.com/mock-home-client",
      keys: {
        p256dh: browserKeys.getPublicKey().toString("base64url"),
        auth: NodeCrypto.randomBytes(16).toString("base64url"),
      },
    };
    yield* Effect.gen(function* () {
      const service = yield* Notifications.WebPushNotifications;
      yield* service.prepare();
      yield* service.subscribe(sessionId, browserSubscription);
      yield* service.publishThread(threadId);
      test.thread.homeNeedsYou = true;
      test.thread.homeAskText = "Maxi: review the build";
      yield* service.publishThread(threadId);
      yield* service.deliverDue();
      expect(requests).toHaveLength(1);
      const authorization = requests[0]?.headers.Authorization;
      if (authorization === undefined) throw new Error("Missing VAPID authorization header");
      expect(authorization).toMatch(/^vapid t=.+, k=.+$/u);
      expect(isValidVapidSignature(authorization, vapidKeys.publicKey)).toBe(true);
      expect(requests[0]?.headers["Content-Encoding"]).toBe("aes128gcm");
      expect(requests[0]?.body.length).toBeGreaterThan(80);
    }).pipe(Effect.provide(test.layer));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "suppresses internal completions and cancels stale direct-answer notifications before delivery",
  () =>
    Effect.gen(function* () {
      yield* Migration;
      yield* HomeAutoWaitsMigration;
      const test = fixture();
      yield* Effect.gen(function* () {
        const service = yield* Notifications.WebPushNotifications;
        const sql = yield* SqlClient.SqlClient;
        yield* service.prepare();
        yield* service.subscribe(sessionId, subscription);
        yield* service.publishThread(threadId);
        yield* TestClock.adjust("1 second");
        test.thread.status = "completed";
        test.thread.homeDashboardSection = "done";
        test.thread.homeDoneText = "Work is complete";
        test.thread.updatedAt = yield* DateTime.now;
        test.thread.latestRunCompletedAt = test.thread.updatedAt;
        yield* service.publishThread(threadId);
        expect(yield* sql`SELECT id FROM web_push_deliveries`).toHaveLength(0);
        test.thread.latestRunHumanAuthored = true;
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(0);
        test.thread.status = "running";
        test.thread.homeDashboardSection = "running";
        yield* TestClock.adjust("6 seconds");
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(0);
        test.thread.status = "completed";
        test.thread.activityRunStatus = null;
        test.thread.homeDashboardSection = "done";
        test.thread.latestRunId = RunId.make("finished-run");
        test.thread.latestRunHumanAuthored = false;
        test.thread.latestRunCompletedAt = yield* DateTime.now;
        test.thread.updatedAt = test.thread.latestRunCompletedAt;
        yield* service.publishThread(threadId);
        expect(yield* sql`SELECT event_key FROM web_push_deliveries`).toHaveLength(1);
        yield* TestClock.adjust("6 seconds");
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
        yield* service.publishThread(threadId);
        yield* service.deliverDue();
        expect(test.sent).toHaveLength(1);
      }).pipe(Effect.provide(test.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it("rejects arbitrary and credential-bearing push endpoints", () => {
  expect(Notifications.supportedPushEndpoint(subscription.endpoint)).toBe(true);
  for (const endpoint of [
    "http://web.push.apple.com/test",
    "https://127.0.0.1/private",
    "https://web.push.apple.com.evil.test/",
    "https://user:password@web.push.apple.com/",
    "https://web.push.apple.com:8443/",
  ])
    expect(Notifications.supportedPushEndpoint(endpoint)).toBe(false);
});

// Waiting display slice A (plan r2 WP A4): pushes and auto-waits read no wait display field.
const completedShape = {
  status: "completed",
  activityRunStatus: null,
  latestRunCompletedAt: DateTime.makeUnsafe(1_000),
  homeDashboardSection: "done" as const,
};
const waitDisplayShapes: ReadonlyArray<
  readonly [
    string,
    Record<string, unknown>,
    { readonly waitingOn: ReadonlyArray<unknown>; readonly waitPhase: string },
  ]
> = [
  [
    "awaited command",
    {
      ...completedShape,
      pendingBackgroundTasks: [
        { taskId: "bwngue5o4", kind: "command", awaited: true, description: "vp test" },
      ],
    },
    {
      waitingOn: [
        {
          source: "awaited_child",
          environmentId: null,
          threadId: null,
          title: "vp test",
          taskId: "bwngue5o4",
        },
      ],
      waitPhase: "waiting",
    },
  ],
  [
    "PR watch",
    {
      ...completedShape,
      pendingBackgroundTasks: [
        {
          taskId: "pull-request-watch:github.com/owner/repo#42",
          kind: "monitor",
          awaited: true,
          description: "Watching pull request #42",
        },
      ],
    },
    {
      waitingOn: [
        {
          source: "awaited_child",
          environmentId: null,
          threadId: null,
          title: "PR #42 checks",
          taskId: "pull-request-watch:github.com/owner/repo#42",
        },
      ],
      waitPhase: "waiting",
    },
  ],
  // A lineage-only parent and a sender: the server's own phase is ended (clients add the edge).
  [
    "lineage-only parent",
    { ...completedShape, pendingBackgroundTasks: [] },
    { waitingOn: [], waitPhase: "ended" },
  ],
  [
    "sender",
    { ...completedShape, pendingBackgroundTasks: [], latestRunSenderThreadId: targetThreadId },
    { waitingOn: [], waitPhase: "ended" },
  ],
];

const strippedWaitDisplay = (shell: Record<string, unknown>) => {
  const { waitingOn: _on, waitPhase: _phase, latestRunSenderThreadId: _sender, ...rest } = shell;
  return rest;
};

const waitDisplayCases = waitDisplayShapes.map(([name, shape, wait]) => ({ name, shape, wait }));

describe("wait display fields", () => {
  it.effect.each(waitDisplayCases)(
    "pushes the same for the $name shape with or without the wait display fields",
    ({ shape, wait }) =>
      Effect.gen(function* () {
        const publish = (shell: Record<string, unknown>) =>
          Effect.gen(function* () {
            yield* Migration;
            yield* HomeAutoWaitsMigration;
            const test = fixture();
            Object.assign(test.thread, shell);
            return yield* Effect.gen(function* () {
              const service = yield* Notifications.WebPushNotifications;
              const sql = yield* SqlClient.SqlClient;
              yield* service.prepare();
              yield* service.subscribe(sessionId, subscription);
              yield* service.publishThread(threadId);
              yield* service.deliverDue();
              return {
                sent: [...test.sent],
                state: yield* sql`SELECT identity, phase FROM web_push_thread_state`,
                waits: yield* sql`SELECT status FROM home_auto_waits`,
              };
            }).pipe(Effect.provide(test.layer));
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
        const withFields = yield* publish({ ...shape, ...wait });
        const stripped = yield* publish(strippedWaitDisplay({ ...shape, ...wait }));
        expect(withFields).toEqual(stripped);
      }),
  );

  it.effect.each(waitDisplayCases)(
    "fires an auto-wait on the $name target the same with or without the wait display fields",
    ({ shape, wait }) =>
      Effect.gen(function* () {
        const fire = (targetShell: Record<string, unknown>) =>
          Effect.gen(function* () {
            yield* Migration;
            yield* HomeAutoWaitsMigration;
            const test = fixture();
            test.thread.status = "completed";
            test.thread.activityRunStatus = null;
            test.thread.homeDashboardSection = "waiting";
            test.thread.homeFirstNextStep =
              "T3: WAIT on [Build thread](https://app.t3.codes/threads/push-environment/push-target)";
            const target = {
              ...test.thread,
              id: targetThreadId,
              title: "Build thread",
              status: "running",
              latestRunId: RunId.make("target-run"),
              homeDashboardSection: "running",
              homeFirstNextStep: null,
              activityRunStatus: "running",
            };
            test.shells.set(targetThreadId, target);
            return yield* Effect.gen(function* () {
              const service = yield* Notifications.WebPushNotifications;
              const sql = yield* SqlClient.SqlClient;
              yield* service.publishThread(threadId);
              test.shells.set(targetThreadId, { ...target, ...targetShell });
              yield* service.publishThread(targetThreadId);
              return {
                messages: [...test.autoWaitMessages],
                waits: yield* sql`SELECT status FROM home_auto_waits`,
              };
            }).pipe(Effect.provide(test.layer));
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
        const withFields = yield* fire({ ...shape, ...wait });
        const stripped = yield* fire(strippedWaitDisplay({ ...shape, ...wait }));
        expect(withFields).toEqual(stripped);
      }),
  );
});
