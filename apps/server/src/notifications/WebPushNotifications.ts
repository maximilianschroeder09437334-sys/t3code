// oxlint-disable effecttsgo/node-builtin-import -- Digests identify private subscriptions without returning their endpoints.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as AuthSessions from "../persistence/AuthSessions.ts";
import { isSnoozed } from "../orchestration-v2/ProjectionStore.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Environment from "../environment/ServerEnvironment.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Fcm from "./FcmTransport.ts";
import * as Transport from "./WebPushTransport.ts";
import {
  AndroidPushRegistration,
  WebPushError,
  WebPushSubscription,
  type WebPushInfo,
  type WebPushSubscribeInput,
} from "@t3tools/contracts/webPush";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ThreadShell,
  WAITING_SURVEY_ID_SUFFIX,
  isListedThreadLineage,
} from "@t3tools/contracts/orchestrationV2";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import { classifyHomeNotification } from "@t3tools/shared/homeNotificationRules";
import { parseHomeNextStep } from "@t3tools/shared/homeNextStep";
import { markdownInlinePlain } from "@t3tools/shared/markdownInlinePlain";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import { forkParked } from "../serverActivation.ts";
import { shouldPublishThreadAttentionEvent } from "./threadAttentionEvents.ts";

const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest("base64url");

// Home keys end in a wording hash. Request ids can themselves contain colons.
function requestFromAskKey(key: string | null | undefined) {
  if (!key?.startsWith("request-")) return null;
  const end = key.lastIndexOf(":");
  if (end <= "request-".length) return null;
  const id = key.slice("request-".length, end);
  return id.endsWith(WAITING_SURVEY_ID_SUFFIX) ? id.slice(0, -WAITING_SURVEY_ID_SUFFIX.length) : id;
}

export function supportedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      (url.port === "" || url.port === "443") &&
      (url.hostname === "web.push.apple.com" ||
        url.hostname === "fcm.googleapis.com" ||
        url.hostname === "updates.push.services.mozilla.com" ||
        url.hostname.endsWith(".notify.windows.com"))
    );
  } catch {
    return false;
  }
}
export class WebPushNotifications extends Context.Service<
  WebPushNotifications,
  {
    readonly info: (sessionId: AuthSessionId) => Effect.Effect<WebPushInfo, WebPushError>;
    readonly prepare: () => Effect.Effect<{ readonly publicKey: string }, WebPushError>;
    readonly subscribe: (
      sessionId: AuthSessionId,
      subscription: WebPushSubscribeInput,
    ) => Effect.Effect<{ readonly id: string }, WebPushError>;
    // Android devices get FCM pushes straight from this server, through the same queue as browsers.
    readonly registerAndroid: (
      sessionId: AuthSessionId,
      registration: AndroidPushRegistration,
    ) => Effect.Effect<
      { readonly id: string; readonly pushConfigured: boolean; readonly sendsUserHash: boolean },
      WebPushError
    >;
    // Stops direct pushes to a device that is reached another way (T3 Connect) instead.
    readonly unregisterAndroid: (
      sessionId: AuthSessionId,
      deviceId: string,
    ) => Effect.Effect<void, WebPushError>;
    readonly unsubscribe: (
      sessionId: AuthSessionId,
      id: string,
    ) => Effect.Effect<void, WebPushError>;
    readonly test: (sessionId: AuthSessionId, id: string) => Effect.Effect<void, WebPushError>;
    readonly publishThread: (threadId: ThreadId) => Effect.Effect<void, WebPushError>;
    readonly deliverDue: () => Effect.Effect<void, WebPushError>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/notifications/WebPushNotifications") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sessions = yield* AuthSessions.AuthSessionRepository;
  const threads = yield* Threads.ThreadManagementService;
  const projects = yield* Projects.ProjectService;
  const environment = yield* Environment.ServerEnvironmentIdentity;
  const transport = yield* Transport.WebPushTransport;
  const fcm = yield* Fcm.FcmTransport;
  const scheduler = yield* Scheduler.Scheduler;
  const lock = yield* Semaphore.make(1);
  const deliveryLock = yield* Semaphore.make(1);
  const secretName = "web-push-vapid-keys";
  const fcmSecretName = "fcm-service-account";
  const decodeKeys = Schema.decodeUnknownEffect(Schema.fromJsonString(Transport.VapidKeys));
  const encodeKeys = Schema.encodeEffect(Schema.fromJsonString(Transport.VapidKeys));
  const keys = Effect.fn("WebPushNotifications.keys")(function* (create: boolean) {
    const existing = yield* secrets.get(secretName);
    if (Option.isSome(existing)) return yield* decodeKeys(new TextDecoder().decode(existing.value));
    if (!create) return null;
    const generated = yield* transport.generateKeys;
    yield* secrets.create(secretName, new TextEncoder().encode(yield* encodeKeys(generated)));
    return generated;
  });
  const storage = (cause: unknown) =>
    isWebPushError(cause) ? cause : new WebPushError({ reason: "storage", cause });
  const prepare = Effect.fn("WebPushNotifications.prepare")(
    () =>
      lock.withPermits(1)(
        keys(true).pipe(Effect.map((value) => ({ publicKey: value!.publicKey }))),
      ),
    Effect.mapError(storage),
  );
  const info: WebPushNotifications["Service"]["info"] = Effect.fn("WebPushNotifications.info")(
    function* (sessionId) {
      const key = yield* keys(false);
      const rows = yield* sql<{
        readonly id: string;
        readonly label: string;
        readonly enabled: number;
        readonly last_status: number | null;
      }>`SELECT id, label, enabled, last_status FROM web_push_subscriptions WHERE session_id = ${sessionId}`;
      return {
        publicKey: key?.publicKey ?? null,
        subscriptions: rows.map((row) => ({
          id: row.id,
          label: row.label,
          enabled: row.enabled === 1,
          lastStatus: row.last_status,
        })),
      };
    },
    Effect.mapError(storage),
  );
  // Enabling mid-task catches its next completion without replaying old results.
  const seedThreadState = Effect.fn("WebPushNotifications.seedThreadState")(function* (
    now: number,
  ) {
    const snapshot = yield* threads.getAgentAwarenessSnapshot();
    yield* sql.withTransaction(
      Effect.forEach(
        snapshot.threads,
        (thread) =>
          sql`INSERT OR IGNORE INTO web_push_thread_state (thread_id, identity, phase, updated_at) VALUES (${thread.id}, NULL, NULL, ${now})`,
        { discard: true },
      ),
    );
  });
  const subscribe: WebPushNotifications["Service"]["subscribe"] = Effect.fn(
    "WebPushNotifications.subscribe",
  )(function* (sessionId, subscription) {
    if ("id" in subscription) {
      const updated = yield* sql<{ readonly id: string }>`UPDATE web_push_subscriptions
        SET subscription_json = json_set(subscription_json, '$.notifyOnCompletion', json(${subscription.notifyOnCompletion ? "true" : "false"}))
        WHERE session_id = ${sessionId} AND id = ${subscription.id} AND enabled = 1
        AND json_extract(subscription_json, '$.android') IS NULL RETURNING id`;
      if (!updated[0]) return yield* new WebPushError({ reason: "not-found" });
      return { id: subscription.id };
    }
    if (!supportedPushEndpoint(subscription.endpoint))
      return yield* new WebPushError({ reason: "endpoint" });
    // One browser endpoint has one current owner, including after signing in again.
    const id = digest(subscription.endpoint);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const encoded = yield* encodeSubscription(subscription);
    yield* sql`INSERT INTO web_push_subscriptions (id, session_id, subscription_json, label, created_at) VALUES (${id}, ${sessionId}, ${encoded}, ${subscription.label ?? "Home Screen device"}, ${now}) ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, subscription_json = excluded.subscription_json, enabled = 1, label = excluded.label, created_at = excluded.created_at, last_status = NULL`;
    yield* seedThreadState(now);
    return { id };
  }, Effect.mapError(storage));
  const readFcmAccount = () =>
    secrets.get(fcmSecretName).pipe(
      Effect.flatMap((secret) =>
        Option.isSome(secret)
          ? decodeFcmAccount(new TextDecoder().decode(secret.value)).pipe(Effect.option)
          : Effect.succeedNone,
      ),
      Effect.orElseSucceed(() => Option.none<Fcm.FcmServiceAccount>()),
    );
  const registerAndroid: WebPushNotifications["Service"]["registerAndroid"] = Effect.fn(
    "WebPushNotifications.registerAndroid",
  )(function* (sessionId, registration) {
    const id = digest(`android:${registration.deviceId}`);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const encoded = yield* encodeStoredSubscription({ android: registration });
    // The app registers on every foreground; only a changed token or identity restarts the
    // "events since registration" window, so a re-registration cannot drop a pending push.
    yield* sql`INSERT INTO web_push_subscriptions (id, session_id, subscription_json, label, created_at) VALUES (${id}, ${sessionId}, ${encoded}, ${registration.label ?? "Android device"}, ${now}) ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, created_at = CASE WHEN web_push_subscriptions.subscription_json = excluded.subscription_json AND web_push_subscriptions.enabled = 1 THEN web_push_subscriptions.created_at ELSE excluded.created_at END, subscription_json = excluded.subscription_json, enabled = 1, label = excluded.label`;
    yield* seedThreadState(now);
    return { id, pushConfigured: Option.isSome(yield* readFcmAccount()), sendsUserHash: true };
  }, Effect.mapError(storage));
  const unregisterAndroid: WebPushNotifications["Service"]["unregisterAndroid"] = Effect.fn(
    "WebPushNotifications.unregisterAndroid",
  )(
    (sessionId, deviceId) =>
      sql`UPDATE web_push_subscriptions SET enabled = 0 WHERE id = ${digest(`android:${deviceId}`)} AND session_id = ${sessionId}`.pipe(
        Effect.asVoid,
      ),
    Effect.mapError(storage),
  );
  const unsubscribe: WebPushNotifications["Service"]["unsubscribe"] = Effect.fn(
    "WebPushNotifications.unsubscribe",
  )(
    (sessionId, id) =>
      sql`UPDATE web_push_subscriptions SET enabled = 0 WHERE id = ${id} AND session_id = ${sessionId}`.pipe(
        Effect.asVoid,
      ),
    Effect.mapError(storage),
  );
  const queue = Effect.fn("WebPushNotifications.queue")(function* (
    subscriptionId: string,
    eventKey: string,
    payload: {
      readonly title: string;
      readonly body: string;
      readonly path: string;
      readonly completion?: boolean;
    },
    threadId: ThreadId | null = null,
    delay = 0,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const id = digest(`${subscriptionId}:${eventKey}`);
    const body = yield* encodePushPayload({
      ...payload,
      tag: digest(eventKey).slice(0, 24),
    });
    yield* sql`INSERT OR IGNORE INTO web_push_deliveries (id, subscription_id, event_key, thread_id, payload_json, created_at, next_at, expires_at) VALUES (${id}, ${subscriptionId}, ${eventKey}, ${threadId}, ${body}, ${now}, ${now + delay}, ${now + 120_000})`;
  });
  const test: WebPushNotifications["Service"]["test"] = Effect.fn("WebPushNotifications.test")(
    function* (sessionId, id) {
      const exists =
        yield* sql`SELECT id FROM web_push_subscriptions WHERE id = ${id} AND session_id = ${sessionId} AND enabled = 1`;
      if (exists.length === 0) return yield* new WebPushError({ reason: "not-found" });
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const recent =
        yield* sql`SELECT id FROM web_push_deliveries WHERE subscription_id = ${id} AND event_key LIKE 'test:%' AND created_at > ${now - 60_000}`;
      if (recent.length > 0) return yield* new WebPushError({ reason: "rate-limited" });
      yield* queue(id, `test:${now}`, {
        title: "T3 notifications are connected",
        body: "Only direct replies, requests and important agent pings notify by default.",
        path: "/",
      });
    },
    Effect.mapError(storage),
  );
  const cancelAutoWaits = Effect.fn("WebPushNotifications.cancelAutoWaits")(function* (
    threadId: ThreadId,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    yield* sql`UPDATE home_auto_waits SET status = 'cancelled', updated_at = ${now} WHERE waiting_thread_id = ${threadId} AND status IN ('active', 'cycle')`;
  });
  const cancelAutoWaitRecord = Effect.fn("WebPushNotifications.cancelAutoWaitRecord")(function* (
    threadId: ThreadId,
    reportRunId: string,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    yield* sql`UPDATE home_auto_waits SET status = 'cancelled', updated_at = ${now} WHERE waiting_thread_id = ${threadId} AND report_run_id = ${reportRunId} AND status IN ('active', 'cycle')`;
  });
  const autoWaitTargetState = (shell: OrchestrationV2ThreadShell) => {
    if (shell.archivedAt !== null) return "archived";
    if (shell.deletedAt != null) return "deleted";
    if (shell.settledOverride === "settled") return "settled";
    const firstStep = shell.homeFirstNextStep ?? "";
    const handedOff = /^T3:\s+\[[^\]]+\]\(https:\/\/app\.t3\.codes\/threads\/[^)]+\):/iu.test(
      firstStep,
    );
    if (
      shell.blockedOnThreadWait ||
      shell.homeAutoWaitActive === true ||
      shell.homeHandedOff === true ||
      firstStep.startsWith("T3: WAIT on ") ||
      handedOff ||
      (shell.pendingBackgroundTasks?.length ?? 0) > 0
    )
      return null;
    if (shell.status === "failed") return "failed";
    if (shell.homeNeedsYou) return "needs you";
    if (shell.homeDashboardSection === "done" && shell.activityRunStatus == null) return "done";
    return null;
  };
  const autoWaitTargetStateAt = (shell: OrchestrationV2ThreadShell, state: string) => {
    const at =
      state === "archived"
        ? shell.archivedAt
        : state === "deleted"
          ? shell.deletedAt
          : state === "settled"
            ? shell.settledAt
            : shell.latestRunCompletedAt;
    return at == null ? null : DateTime.toEpochMillis(at);
  };
  const fireAutoWait = Effect.fn("WebPushNotifications.fireAutoWait")(function* (
    row: {
      readonly waiting_thread_id: string;
      readonly waiting_project_id: string;
      readonly report_run_id: string;
      readonly target_thread_id: string;
      readonly target_title: string;
      readonly created_at: number;
    },
    targetShell: OrchestrationV2ThreadShell | null,
  ) {
    const waitingThreadId = ThreadId.make(row.waiting_thread_id);
    const waitingShell = yield* threads.getThreadShell(waitingThreadId);
    if (
      waitingShell === null ||
      waitingShell.archivedAt !== null ||
      waitingShell.deletedAt != null ||
      waitingShell.settledOverride === "settled" ||
      waitingShell.blockedOnThreadWait
    ) {
      yield* cancelAutoWaits(waitingThreadId);
      return;
    }
    const waitingStep = parseHomeNextStep(waitingShell.homeFirstNextStep ?? "");
    if (
      !row.report_run_id ||
      waitingShell.latestRunId !== row.report_run_id ||
      waitingShell.status !== "completed" ||
      waitingShell.latestRunStopRequested ||
      waitingStep?.kind !== "wait" ||
      waitingStep.threadId !== row.target_thread_id ||
      waitingStep.environmentId !== (yield* environment.getEnvironmentId)
    ) {
      yield* cancelAutoWaitRecord(waitingThreadId, row.report_run_id);
      return;
    }
    const status = targetShell === null ? "deleted" : autoWaitTargetState(targetShell);
    if (status === null) return;
    // A wait on a target already in this state waits for its next run. Firing on the old state
    // loops: each notice starts a waiter run whose report registers the same wait again.
    const stateAt = targetShell === null ? null : autoWaitTargetStateAt(targetShell, status);
    if (stateAt !== null && stateAt < row.created_at) return;
    const projection =
      targetShell === null ? null : yield* threads.getThreadProjection(targetShell.id);
    const targetRunId = targetShell?.latestRunId;
    const latestReport = projection?.turnItems
      .filter(
        (item) =>
          item.runId === targetRunId &&
          item.type === "assistant_message" &&
          !item.streaming &&
          (item.phase === undefined || item.phase === "final_answer"),
      )
      .toSorted((left, right) => right.ordinal - left.ordinal)
      .find((item) => item.type === "assistant_message");
    const reportSummary =
      latestReport?.type === "assistant_message"
        ? latestReport.text
            .split(/\r?\n/u)
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 3)
            .join(" ")
            .slice(0, 500)
        : "No report text was available.";
    const eventKey = `${row.waiting_thread_id}:${row.report_run_id}`;
    yield* threads.sendToThread({
      projectId: ProjectId.make(row.waiting_project_id),
      commandId: CommandId.make(`home-auto-wait:${digest(eventKey).slice(0, 32)}`),
      threadId: waitingThreadId,
      autoWaitReportRunId: waitingShell.latestRunId,
      messageId: MessageId.make(`home-auto-wait:${digest(eventKey).slice(0, 32)}`),
      text: `[Auto-wait] ${targetShell?.title ?? row.target_title} finished (${status}). Its latest report: ${reportSummary}. Continue your work.`,
      attachments: [],
      mode: "queue",
      createdBy: "system",
      creationSource: "server",
    });
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    yield* sql`UPDATE home_auto_waits SET status = 'fired', updated_at = ${now} WHERE waiting_thread_id = ${row.waiting_thread_id} AND report_run_id = ${row.report_run_id} AND status = 'active'`;
  });
  const tryFireAutoWait = (...args: Parameters<typeof fireAutoWait>) =>
    fireAutoWait(...args).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("auto-wait.delivery-failed", {
          threadId: args[0].waiting_thread_id,
          cause,
        }),
      ),
    );
  const processAutoWaits = Effect.fn("WebPushNotifications.processAutoWaits")(function* (
    threadId: ThreadId,
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    const environmentId = yield* environment.getEnvironmentId;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (
      shell === null ||
      shell.archivedAt !== null ||
      shell.deletedAt != null ||
      shell.settledOverride === "settled" ||
      shell.blockedOnThreadWait
    ) {
      yield* cancelAutoWaits(threadId);
    }
    if (shell !== null) {
      const step = parseHomeNextStep(shell.homeFirstNextStep ?? "");
      const currentWait =
        shell.status === "completed" &&
        !shell.latestRunStopRequested &&
        !shell.blockedOnThreadWait &&
        step?.kind === "wait" &&
        step.environmentId === environmentId;
      const reportRunId = shell.latestRunId ?? "";
      yield* sql`UPDATE home_auto_waits SET status = 'cancelled', updated_at = ${now} WHERE waiting_thread_id = ${threadId} AND status IN ('active', 'cycle') AND (${currentWait ? 0 : 1} = 1 OR report_run_id <> ${reportRunId})`;
    }
    const targetWaiters = yield* sql<{
      readonly waiting_thread_id: string;
      readonly waiting_project_id: string;
      readonly report_run_id: string;
      readonly target_thread_id: string;
      readonly target_title: string;
      readonly created_at: number;
    }>`SELECT waiting_thread_id, waiting_project_id, report_run_id, target_thread_id, target_title, created_at FROM home_auto_waits WHERE target_thread_id = ${threadId} AND target_environment_id = ${environmentId} AND status = 'active'`;
    for (const waiter of targetWaiters) yield* tryFireAutoWait(waiter, shell);
    if (
      shell === null ||
      shell.status !== "completed" ||
      shell.latestRunStopRequested ||
      shell.blockedOnThreadWait ||
      shell.archivedAt !== null ||
      shell.deletedAt != null ||
      shell.settledOverride === "settled"
    )
      return;
    const firstStep = parseHomeNextStep(shell.homeFirstNextStep ?? "");
    if (firstStep?.kind !== "wait" || firstStep.environmentId !== environmentId) return;
    const reportRunId = shell.latestRunId;
    if (!reportRunId) return;
    const targetThreadId = ThreadId.make(firstStep.threadId);
    const cycle =
      targetThreadId === threadId
        ? true
        : (yield* sql<{ readonly found: number }>`WITH RECURSIVE chain(thread_id) AS (
              SELECT ${targetThreadId}
              UNION
              SELECT waits.target_thread_id FROM home_auto_waits waits
              JOIN chain ON waits.waiting_thread_id = chain.thread_id
              WHERE waits.status = 'active'
            ) SELECT 1 AS found FROM chain WHERE thread_id = ${threadId} LIMIT 1`).length > 0;
    const targetShell = yield* threads.getThreadShell(targetThreadId);
    yield* sql`INSERT OR IGNORE INTO home_auto_waits (waiting_thread_id, waiting_project_id, report_run_id, target_thread_id, target_environment_id, target_title, status, created_at, updated_at) SELECT ${threadId}, ${shell.projectId}, ${reportRunId}, ${targetThreadId}, ${firstStep.environmentId}, ${firstStep.title}, ${cycle ? "cycle" : "active"}, ${now}, ${now}
      WHERE NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND run_id = ${reportRunId}
          AND type = 'run_interrupt_request' AND status <> 'cancelled'
      )`;
    if (cycle) return;
    const inserted = yield* sql<{
      readonly waiting_thread_id: string;
      readonly waiting_project_id: string;
      readonly report_run_id: string;
      readonly target_thread_id: string;
      readonly target_title: string;
      readonly created_at: number;
    }>`SELECT waiting_thread_id, waiting_project_id, report_run_id, target_thread_id, target_title, created_at FROM home_auto_waits WHERE waiting_thread_id = ${threadId} AND report_run_id = ${reportRunId} AND status = 'active'`;
    const row = inserted[0];
    if (row && (targetShell === null || autoWaitTargetState(targetShell) !== null))
      yield* tryFireAutoWait(row, targetShell);
  });
  const publishThread = Effect.fn("WebPushNotifications.publishThread")(function* (
    threadId: ThreadId,
    newGuestMessageId?: string,
  ) {
    yield* processAutoWaits(threadId);
    const subscriptions = yield* sql<{
      readonly id: string;
      readonly created_at: number;
      readonly notify_completion: number | null;
      readonly android: number;
    }>`SELECT id, created_at, json_type(subscription_json, '$.android') IS NOT NULL AS android, coalesce(json_extract(subscription_json, '$.android.notifyOnCompletion'), json_extract(subscription_json, '$.notifyOnCompletion')) AS notify_completion FROM web_push_subscriptions WHERE enabled = 1`;
    if (subscriptions.length === 0) return;
    const thread = (yield* threads.getAgentAwarenessSnapshot(threadId)).threads[0];
    if (thread === undefined) return;
    const shell = yield* threads.getThreadShell(threadId);
    const project = yield* projects.getById(thread.projectId);
    const state =
      Option.isSome(project) && thread.archivedAt === null
        ? projectThreadAwarenessV2({
            notificationsOnly: true,
            environmentId: yield* environment.getEnvironmentId,
            project: project.value,
            thread,
          })
        : null;
    const targetEnvironmentId = state?.environmentId ?? (yield* environment.getEnvironmentId);
    const previous = yield* sql<{
      readonly identity: string | null;
      readonly phase: string | null;
    }>`SELECT identity, phase FROM web_push_thread_state WHERE thread_id = ${threadId}`;
    const shellNeedsYou = shell?.homeNeedsYou === true;
    const homeAsk = shell?.homeAskText?.trim() || null;
    const waitingStep = shell?.homeFirstNextStep?.startsWith("T3: WAIT on ") === true;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const firstStepHandoff =
      /^T3:\s+\[[^\]]+\]\(https:\/\/app\.t3\.codes\/threads\/[^)]+\):/iu.test(
        shell?.homeFirstNextStep ?? "",
      );
    const autoWait = yield* sql<{
      readonly active: number;
    }>`SELECT 1 AS active FROM home_auto_waits WHERE waiting_thread_id = ${threadId} AND status = 'active' LIMIT 1`;
    const requestId = requestFromAskKey(shell?.homeAskKey);
    const read =
      shell?.homeAskKey != null &&
      (shell.homeAskReadKey === shell.homeAskKey ||
        (requestId !== null && requestId === requestFromAskKey(shell.homeAskReadKey)));
    const quiet = read || (shell != null && isSnoozed(shell, now));
    const homeEvent = classifyHomeNotification({
      threadId,
      runId: thread.latestRunId,
      isChild: thread.lineage.relationshipToParent === "subagent",
      sideChat: !isListedThreadLineage(thread.lineage),
      // An ask the user marked as read stays quiet until the thread posts a new one.
      snoozed: quiet,
      settled: shell?.settledOverride === "settled",
      needsYou: shellNeedsYou,
      askText: homeAsk,
      turnCompleted: shell?.status === "completed" && shell.activityRunStatus == null,
      hasRunningChildren: (shell?.pendingBackgroundTasks?.length ?? 0) > 0,
      waiting: waitingStep || shell?.blockedOnThreadWait === true,
      hasAutoWait: autoWait.length > 0,
      handedOff: firstStepHandoff || shell?.homeHandedOff === true,
      doneText: shell?.homeDoneText ?? state?.detail ?? null,
    });
    const homeNeedsYou = homeEvent?.kind === "needs";
    const legacyNeeds = `${thread.latestRunId}:needs:${threadId}:${thread.latestRunId ?? "unknown"}`;
    const requestPrefix = `needs-request:${threadId}:`;
    const guestPrefix = `needs-guest:${threadId}:`;
    const guestKey = shell?.homeAskKey?.startsWith("guest-") ? shell.homeAskKey : null;
    // The guest may be the first event since subscription. Never revive a different card.
    if (
      newGuestMessageId !== undefined &&
      (!homeNeedsYou || !guestKey?.startsWith(`guest-${newGuestMessageId}:`))
    )
      return;
    // Keep the covered report fingerprint across stacked requests and worker restarts.
    const prior = previous[0]?.identity;
    const coveredKey = shell?.homeOtherAskKeys?.find(
      (key) => !key.startsWith("guest-") && !key.startsWith("request-"),
    );
    // Thread IDs may themselves contain colons. Parse only the final metadata suffix.
    const overlay = prior?.startsWith(requestPrefix) || prior?.startsWith(guestPrefix);
    const covered =
      overlay && prior != null
        ? /:report:([A-Za-z0-9_-]*)$/u.exec(prior)?.[1]
        : prior?.endsWith(":general") || prior == null
          ? undefined
          : /:general:report:([A-Za-z0-9_-]+)$/u.exec(prior)?.[1];
    const report = digest(shell?.homeAskKey ?? legacyNeeds);
    // A guest may arrive first after snooze, before the report has ever alerted.
    const behindOverlay = covered ?? (requestId !== null && coveredKey ? digest(coveredKey) : "");
    const askKey =
      requestId !== null
        ? requestPrefix + digest(requestId)
        : guestKey !== null
          ? guestPrefix + digest(guestKey)
          : null;
    const identity = homeNeedsYou
      ? askKey !== null
        ? `${askKey}:report:${behindOverlay}`
        : `${legacyNeeds}:general:report:${report}`
      : homeEvent !== null
        ? `${thread.latestRunId}:${homeEvent.key}`
        : state === null || (quiet && shellNeedsYou && state.phase.startsWith("waiting_"))
          ? null
          : `${thread.latestRunId}:${state.phase}:${thread.agentPing?.id ?? ""}:${state.phase.startsWith("waiting_") ? (thread.pendingRuntimeRequest?.id ?? "") : thread.latestRunCompletedAt == null ? "" : DateTime.formatIso(thread.latestRunCompletedAt)}`;
    if (prior === identity) return;
    // The fingerprint is metadata. Upgrading a stored key must not resend the same ask.
    const sameAsk = askKey !== null && prior === askKey;
    const sameLegacyReport =
      requestId === null && guestKey === null && prior === legacyNeeds + ":general";

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`INSERT INTO web_push_thread_state (thread_id, identity, phase, updated_at) VALUES (${threadId}, ${identity}, ${state?.phase ?? null}, ${now}) ON CONFLICT(thread_id) DO UPDATE SET identity = excluded.identity, phase = excluded.phase, updated_at = excluded.updated_at`;
        if ((previous.length === 0 && newGuestMessageId === undefined) || identity === null) return;
        if (homeNeedsYou && (sameAsk || sameLegacyReport)) return;
        // Adopt pre-upgrade open asks quietly. Returning to the report under a request
        // is not another question either.
        if (
          homeNeedsYou &&
          ((newGuestMessageId === undefined && previous[0]?.identity === legacyNeeds) ||
            (requestId === null &&
              guestKey === null &&
              shell?.pendingRuntimeRequest == null &&
              overlay &&
              covered === report))
        )
          return;
        const attention =
          homeNeedsYou ||
          state?.phase === "waiting_for_input" ||
          state?.phase === "waiting_for_approval";
        const terminal =
          state?.phase === "failed" ||
          (homeEvent?.kind === "done" && (state === null || state.phase === "completed"));
        if (!attention && !terminal) return;
        if (state !== null && Date.parse(state.updatedAt) < now - 120_000) return;
        const completion = homeEvent?.kind === "done" && !attention && state?.phase !== "failed";
        // Android announces these reports locally at wake. A later metadata event can
        // refresh updatedAt even long after the delivery window.
        const completedAt = shell?.latestRunCompletedAt;
        const localReport =
          homeNeedsYou &&
          requestId === null &&
          guestKey === null &&
          shell?.status === "completed" &&
          completedAt != null &&
          (shell.snoozedAt == null ||
            DateTime.isGreaterThanOrEqualTo(completedAt, shell.snoozedAt)) &&
          isSnoozed(shell, DateTime.toEpochMillis(completedAt));
        for (const subscription of subscriptions) {
          if (localReport && subscription.android === 1) continue;
          if (completion && subscription.notify_completion === 0) continue;
          if (state !== null && Date.parse(state.updatedAt) < subscription.created_at) continue;
          // Old asks had no fingerprint, and a guest above an old report stores an empty one.
          // Only a delivery for this run proves prior notice.
          if (homeNeedsYou && askKey === null && overlay && !covered) {
            const announced = yield* sql`SELECT 1 FROM web_push_deliveries
              WHERE subscription_id = ${subscription.id} AND event_key = ${legacyNeeds + ":general"}
                AND status IN ('accepted', 'pending') LIMIT 1`;
            if (announced.length > 0) continue;
          }
          yield* queue(
            subscription.id,
            homeNeedsYou && askKey !== null ? askKey : identity,
            {
              ...(completion ? { completion: true } : {}),
              title: homeNeedsYou ? thread.title : (state?.headline ?? thread.title),
              body: homeNeedsYou
                ? `${thread.title}${homeAsk ? `: ${markdownInlinePlain(homeAsk)}` : ": Needs you"}`
                : homeEvent?.kind === "done"
                  ? `Done: ${homeEvent.text}`
                  : `${state?.threadTitle ?? thread.title}${state?.detail ? `: ${state.detail}` : ""}`,
              path: `/${encodeURIComponent(targetEnvironmentId)}/${encodeURIComponent(threadId)}`,
            },
            threadId,
            terminal ? 5_000 : 0,
          );
        }
      }),
    );
  }, Effect.mapError(storage));
  const sendAndroid = Effect.fn("WebPushNotifications.sendAndroid")(function* (
    registration: AndroidPushRegistration,
    account: Fcm.FcmServiceAccount,
    row: { readonly payload_json: string; readonly event_key: string },
  ) {
    const data = androidPushData({
      registration,
      payload: row.payload_json,
      eventKey: row.event_key,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    });
    // A payload that cannot be shown will never become sendable; that fails this delivery only.
    if (data === null) return { status: 400, deviceRejected: false };
    return yield* fcm.send({
      account,
      token: registration.token,
      packageName: registration.packageName ?? null,
      data,
    });
  });
  const deliverDue: WebPushNotifications["Service"]["deliverDue"] = Effect.fn(
    "WebPushNotifications.deliverDue",
  )(
    function* () {
      const key = yield* keys(false);
      const fcmAccount = yield* readFcmAccount();
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      // Rows whose transport has no credential wait outside this batch so they cannot starve
      // deliverable rows; they still expire with the push.
      const due = yield* sql<{
        readonly id: string;
        readonly subscription_id: string;
        readonly payload_json: string;
        readonly attempts: number;
        readonly expires_at: number;
        readonly subscription_json: string;
        readonly session_id: string;
        readonly thread_id: string | null;
        readonly event_key: string;
      }>`SELECT d.*, s.subscription_json, s.session_id FROM web_push_deliveries d JOIN web_push_subscriptions s ON s.id = d.subscription_id WHERE d.status = 'pending' AND d.next_at <= ${now} AND s.enabled = 1 AND (d.expires_at <= ${now} OR CASE WHEN json_extract(s.subscription_json, '$.android') IS NULL THEN ${key === null ? 0 : 1} ELSE ${Option.isSome(fcmAccount) ? 1 : 0} END = 1) ORDER BY d.next_at LIMIT 50`;
      for (const row of due) {
        const session = yield* sessions.getById({ sessionId: AuthSessionId.make(row.session_id) });
        const unauthorized =
          Option.isNone(session) ||
          session.value.revokedAt !== null ||
          DateTime.toEpochMillis(session.value.expiresAt) <= now ||
          !session.value.scopes.includes(AuthOrchestrationReadScope);
        if (row.expires_at <= now || unauthorized) {
          yield* sql`UPDATE web_push_deliveries SET status = 'expired' WHERE id = ${row.id}`;
          if (unauthorized)
            yield* sql`UPDATE web_push_subscriptions SET enabled = 0 WHERE id = ${row.subscription_id}`;
          continue;
        }
        if (row.thread_id !== null) {
          // Re-project after the completion grace period; a continuation, Stop,
          // acknowledgement or answered question makes the old push obsolete.
          yield* publishThread(ThreadId.make(row.thread_id));
          const state = yield* sql<{
            readonly identity: string | null;
          }>`SELECT identity FROM web_push_thread_state WHERE thread_id = ${row.thread_id}`;
          const current = state[0]?.identity;
          // Queued asks can predate the split between delivery key and report metadata.
          const ask =
            row.event_key.startsWith(`needs-request:${row.thread_id}:`) ||
            row.event_key.startsWith(`needs-guest:${row.thread_id}:`);
          const sameAsk =
            (ask || row.event_key.endsWith(":general")) &&
            current?.replace(/:report:[A-Za-z0-9_-]*$/u, "") ===
              row.event_key.replace(/:report:[A-Za-z0-9_-]*$/u, "");
          if (current !== row.event_key && !sameAsk) {
            yield* sql`UPDATE web_push_deliveries SET status = 'obsolete' WHERE id = ${row.id}`;
            continue;
          }
        }
        const stored = yield* decodeStoredSubscription(row.subscription_json);
        // The user can turn off completions during the grace period or a retry.
        if (
          ("android" in stored ? stored.android : stored).notifyOnCompletion === false &&
          Option.getOrNull(decodePushPayload(row.payload_json))?.completion === true
        ) {
          yield* sql`UPDATE web_push_deliveries SET status = 'obsolete' WHERE id = ${row.id}`;
          continue;
        }
        // The query only returns rows whose transport has a credential.
        const delivery: Effect.Effect<Fcm.FcmSendResult, WebPushError> | null =
          "android" in stored
            ? Option.isSome(fcmAccount)
              ? sendAndroid(stored.android, fcmAccount.value, row)
              : null
            : key === null
              ? null
              : transport
                  .send({
                    subscription: stored,
                    keys: key,
                    payload: row.payload_json,
                    topic: row.id.slice(0, 24),
                  })
                  .pipe(
                    Effect.map((status) => ({
                      status,
                      deviceRejected: status === 404 || status === 410,
                    })),
                  );
        if (delivery === null) continue;
        const { status, deviceRejected: expired } = yield* delivery.pipe(
          Effect.orElseSucceed((): Fcm.FcmSendResult => ({ status: 0, deviceRejected: false })),
        );
        const accepted = status >= 200 && status < 300;
        const retry =
          !accepted &&
          !expired &&
          (status === 0 || status === 429 || status >= 500) &&
          row.attempts < 2;
        yield* sql`UPDATE web_push_deliveries SET status = ${accepted ? "accepted" : retry ? "pending" : "failed"}, attempts = attempts + 1, last_status = ${status}, next_at = ${now + 10_000} WHERE id = ${row.id}`;
        yield* sql`UPDATE web_push_subscriptions SET last_status = ${status} WHERE id = ${row.subscription_id}`;
        if (expired)
          yield* sql`UPDATE web_push_subscriptions SET enabled = 0 WHERE id = ${row.subscription_id}`;
      }
      yield* sql`DELETE FROM web_push_deliveries WHERE expires_at < ${now - 86_400_000}`;
    },
    deliveryLock.withPermits(1),
    Effect.mapError(storage),
  );
  const worker = yield* makeDrainableWorker(
    (item: ThreadId | { threadId: ThreadId; guestMessageId: string }) =>
      typeof item === "string"
        ? publishThread(item)
        : publishThread(item.threadId, item.guestMessageId),
  );
  yield* scheduler.register("web-push-deliveries", deliverDue());
  const activeAutoWaits = yield* sql<{
    readonly waiting_thread_id: string;
    readonly target_thread_id: string;
  }>`SELECT waiting_thread_id, target_thread_id FROM home_auto_waits WHERE status = 'active'`;
  for (const wait of activeAutoWaits) {
    yield* worker.enqueue(ThreadId.make(wait.waiting_thread_id));
    yield* worker.enqueue(ThreadId.make(wait.target_thread_id));
  }
  yield* worker.drain;
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) => {
      if (
        event.type === "message.updated" &&
        event.payload.role === "user" &&
        event.payload.createdBy === "user"
      )
        return cancelAutoWaits(event.threadId);
      if (event.type === "thread.guest-share-updated") {
        const latest = event.payload.guestShare?.messages.at(-1);
        return latest?.status === "pending" &&
          latest.submittedAt === DateTime.formatIso(event.occurredAt)
          ? worker.enqueue({ threadId: event.threadId, guestMessageId: latest.id })
          : Effect.void;
      }
      return shouldPublishThreadAttentionEvent(event)
        ? worker.enqueue(event.threadId)
        : Effect.void;
    }),
  );
  return WebPushNotifications.of({
    info,
    prepare,
    subscribe,
    registerAndroid,
    unregisterAndroid,
    unsubscribe,
    test,
    publishThread,
    deliverDue,
    drain: worker.drain,
  });
});
export const layer = Layer.effect(WebPushNotifications, make);

const isWebPushError = Schema.is(WebPushError);

const encodeSubscription = Schema.encodeEffect(Schema.fromJsonString(WebPushSubscription));

const AndroidStoredSubscription = Schema.Struct({ android: AndroidPushRegistration });
const encodeStoredSubscription = Schema.encodeEffect(
  Schema.fromJsonString(AndroidStoredSubscription),
);
const decodeStoredSubscription = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Union([AndroidStoredSubscription, WebPushSubscription])),
);
const decodeFcmAccount = Schema.decodeUnknownEffect(Schema.fromJsonString(Fcm.FcmServiceAccount));
const decodePushPayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      title: Schema.String,
      body: Schema.String,
      path: Schema.String,
      completion: Schema.optional(Schema.Boolean),
    }),
  ),
);

const ANDROID_ALERT_TITLE_MAX = 120;
const ANDROID_ALERT_BODY_MAX = 600;

// The native receiver shows only pushes that carry the identity it was configured with.
export function androidPushData(input: {
  readonly registration: Pick<AndroidPushRegistration, "deviceId" | "userId">;
  readonly payload: string;
  readonly eventKey: string;
  readonly now: number;
}): Record<string, string> | null {
  const payload = decodePushPayload(input.payload);
  if (Option.isNone(payload)) return null;
  const { title, body, path } = payload.value;
  // Web paths are `/<environment>/<thread>`; the app routes `/threads/...`.
  const alertPath = path === "/" ? "/" : `/threads${path}`;
  return {
    t3_kind: "agent_activity",
    device_id: input.registration.deviceId,
    user_id: input.registration.userId,
    user_hash: NodeCrypto.createHash("sha256")
      .update(`${input.registration.userId}:${input.registration.deviceId}`)
      .digest("hex"),
    updated_at: String(input.now),
    alert_id: digest(input.eventKey),
    alert_group: alertPath,
    alert_title: title.slice(0, ANDROID_ALERT_TITLE_MAX),
    alert_body: body.slice(0, ANDROID_ALERT_BODY_MAX),
    alert_path: alertPath,
    active: "false",
  };
}

const encodePushPayload = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
