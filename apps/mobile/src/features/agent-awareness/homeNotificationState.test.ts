import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AUTO_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { makeAggregateState } from "../../../../../infra/relay/src/agentActivity/agentActivityAggregate";
import {
  attentionTransitionRows,
  shouldAlertForActivity,
  terminalTransitionRows,
} from "../../../../../infra/relay/src/agentActivity/agentActivityAlerts";

import {
  classifyHomeThreadNotification,
  createHomeNotificationTracker,
  relayCoversHomeAsk,
  isNewHomeNotificationEntry,
  scheduleHomeNotification,
} from "@t3tools/client-runtime/state/homeNotificationState";

type ThreadOverrides = Omit<
  Partial<EnvironmentThreadShell>,
  "latestRun" | "pendingBackgroundTasks"
> & {
  readonly latestRun?: {
    readonly runId: string;
    readonly status: string;
    readonly completedAt?: string;
  } | null;
  readonly pendingBackgroundTasks?: ReadonlyArray<unknown>;
};

function thread(overrides: ThreadOverrides = {}): EnvironmentThreadShell {
  const lineage = { rootThreadId: "thread-1", parentThreadId: null, relationshipToParent: null };
  return {
    id: "thread-1",
    environmentId: "environment-1",
    title: "Build thread",
    lineage,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    latestRun: { runId: "run-1", status: "running" },
    homeNeedsYou: false,
    homeDashboardSection: "running",
    pendingBackgroundTasks: [],
    ...overrides,
    source: {
      id: "thread-1",
      lineage,
      modelSelection: { model: "test" },
      status: "running",
      updatedAt: DateTime.makeUnsafe(0),
      pendingRuntimeRequest: null,
      ...overrides.source,
    },
  } as unknown as EnvironmentThreadShell;
}

const requests = [
  ["question", "request-first:abc"],
  ["second", "request-second:abc"],
  ["approval", "request-approval:abc"],
  ["guest", "guest-1:abc"],
  ["handoff", "request-review:abc"],
  ["report", "run-1:abc"],
] as const;

function memoryStorage() {
  let saved: string | null = null;
  return {
    getItemSync: () => saved,
    setItemSync: (_key: string, value: string) => {
      saved = value;
    },
  };
}

type Phase = RelayAgentActivityState["phase"];

// Count one published update through the same two policies as FcmDeliveries.
function connectAlerts(card: boolean, previous: Phase, phase: Phase, completion = false) {
  const preferences = {
    notificationsEnabled: true,
    liveActivitiesEnabled: card,
    notifyOnApproval: true,
    notifyOnInput: true,
    notifyOnCompletion: completion,
    notifyOnFailure: true,
  };
  const state = (value: Phase, ms: number): RelayAgentActivityState => ({
    environmentId: thread().environmentId,
    threadId: thread().id,
    threadTitle: "Thread",
    projectTitle: "Project",
    modelTitle: "Model",
    headline: "Activity",
    deepLink: "/threads/test/thread",
    updatedAt: new Date(ms).toISOString(),
    phase: value,
  });
  const nowMs = 2;
  const next = state(phase, nowMs);
  if (!card) return Number(shouldAlertForActivity({ ...next, preferences, nowMs }));
  const aggregate = (row: RelayAgentActivityState) =>
    makeAggregateState({ activeStates: [row], terminalState: null, nowMs })!;
  const input = {
    previousAggregate: aggregate(state(previous, 1)),
    nextAggregate: aggregate(next),
    preferences,
    nowMs,
  };
  return (
    attentionTransitionRows(input).length ||
    terminalTransitionRows({ ...input, includeUnobserved: true }).length
  );
}

it.each(requests)(
  "alerts once for %s across card changes and delivery modes",
  async (kind, key) => {
    const runtime = key.startsWith("request-");
    for (const delivery of ["local", "direct", "card-on", "card-off"]) {
      const connect = delivery.startsWith("card-");
      const cardEnabled = delivery === "card-on";
      const stacked = kind === "second" || kind === "approval";
      const storage = memoryStorage();
      let collect = createHomeNotificationTracker(storage);
      const sent: string[] = [];
      const show = async (ask: string, extra: ThreadOverrides = {}) => {
        const card = thread({
          homeNeedsYou: true,
          homeAskKey: ask,
          source: {
            pendingRuntimeRequest: ask.startsWith("request-") ? { kind: "user_input" } : null,
            homeOtherAskKeys: stacked && ask !== "request-first:abc" ? ["request-first"] : [],
          } as unknown as EnvironmentThreadShell["source"],
          ...extra,
        });
        for (const { event } of collect([card], 0)) {
          await scheduleHomeNotification(
            event,
            () => false,
            async () => ({ granted: true }),
            async () => {
              sent.push(ask);
              return "scheduled";
            },
            () =>
              delivery === "direct" ||
              (connect && relayCoversHomeAsk(card, event, false, cardEnabled)),
          );
        }
      };
      collect([thread()], 0);
      if (stacked) {
        await show("request-first:abc");
        await show("request-first:abc", { homeAskReadKey: "request-first:abc" });
      }
      await show(key);
      if (runtime) await show(key.replace(":abc", ":waiting:def"));
      await show(key, { homeAskReadKey: key });
      await show(key);
      collect = createHomeNotificationTracker(storage);
      collect([], 0);
      await show(key);
      if (stacked) await show("request-first:abc");
      const phase =
        kind === "approval" || kind === "handoff"
          ? "waiting_for_approval"
          : runtime
            ? "waiting_for_input"
            : kind === "report"
              ? "completed"
              : "running";
      const remote = connect
        ? (stacked ? connectAlerts(cardEnabled, "running", "waiting_for_input") : 0) +
          connectAlerts(cardEnabled, stacked ? "waiting_for_input" : "running", phase)
        : delivery === "direct"
          ? stacked
            ? 2
            : 1
          : 0;
      expect(sent.length + remote, delivery).toBe(stacked ? 2 : 1);
      if (stacked) expect(storage.getItemSync()).not.toContain(key.split(":")[0]);
      collect([thread()], 0);
      expect(storage.getItemSync()).toBe("[]");
    }
  },
);

it.each([
  [
    "unread ping",
    { agentPing: { at: 1, title: "Check", message: "Ready" } },
    null,
    "waiting_for_input",
  ],
  ["child approval", {}, "approval", "waiting_for_approval"],
  ["child question", {}, "user_input", "waiting_for_input"],
  [
    "background work",
    { pendingBackgroundTasks: [{ needsUserAction: true }] },
    null,
    "waiting_for_input",
  ],
  ["read ping", { agentPing: { at: 1 }, lastVisitedAt: DateTime.makeUnsafe(2) }, null, "running"],
] as const)(
  "alerts once for a question after %s",
  async (_, source, pendingSubagentRequest, phase) => {
    const collect = createHomeNotificationTracker(memoryStorage());
    collect(
      [thread({ source: source as EnvironmentThreadShell["source"], pendingSubagentRequest })],
      0,
    );
    const question = thread({
      homeAskKey: "request-question:abc",
      homeNeedsYou: true,
      source: { pendingRuntimeRequest: { kind: "user_input" } } as EnvironmentThreadShell["source"],
    });
    const alerts = collect([question], 1);
    for (const card of [true, false]) {
      let count = connectAlerts(card, phase, "waiting_for_input");
      for (const { event } of alerts) {
        await scheduleHomeNotification(
          event,
          () => false,
          async () => ({ granted: true }),
          async () => String(++count),
          () => relayCoversHomeAsk(question, event, false, card),
        );
      }
      expect(count, card ? "card on" : "card off").toBe(1);
    }
  },
);

it("keeps local Done if registration completes after the finish", async () => {
  let registered = false;
  let local = 0;
  await scheduleHomeNotification(
    { kind: "done", runId: "completed", body: "Finished" },
    () => true,
    async () => {
      registered = true;
      return { granted: true };
    },
    async () => String(++local),
    () => registered,
  );
  expect(local).toBe(1);
});

it.each([
  { registered: true, enabled: true, expected: 1 },
  { registered: false, enabled: true, expected: 1 },
  { registered: true, enabled: false, expected: 0 },
])(
  "schedules Done only without direct completion coverage ($registered, $enabled)",
  async ({ registered, enabled, expected }) => {
    let local = 0;
    await scheduleHomeNotification(
      { kind: "done", runId: "completed", body: "Finished" },
      () => enabled,
      async () => ({ granted: true }),
      async () => String(++local),
      () => registered && enabled,
    );
    expect(local + Number(registered && enabled)).toBe(expected);
  },
);

it("relies on a Connect completion for a report only when the relay publishes it", () => {
  const event = { kind: "needs", body: "Review", runId: "run" } as const;
  const source = {
    lineage: thread().lineage,
    id: "thread",
    modelSelection: { model: "test" },
    status: "completed",
    updatedAt: DateTime.makeUnsafe(0),
    pendingRuntimeRequest: null,
    latestRunHumanAuthored: true,
  };
  const card = (extra = {}) =>
    thread({
      homeAskKey: "run:abc",
      source: { ...source, ...extra } as unknown as EnvironmentThreadShell["source"],
    });
  expect(relayCoversHomeAsk(card(), event, true)).toBe(true);
  for (const enabled of [true, false]) {
    for (const completion of [true, false]) {
      const local = Number(!relayCoversHomeAsk(card(), event, completion, enabled));
      expect(local + connectAlerts(enabled, "running", "completed", completion)).toBe(1);
    }
  }
  expect(relayCoversHomeAsk(card(), event, false)).toBe(false);
  expect(relayCoversHomeAsk(card({ latestRunQuiet: true }), event, true)).toBe(false);
  expect(
    relayCoversHomeAsk(card({ pendingRuntimeRequest: { kind: "user_input" } }), event, true),
  ).toBe(false);
  expect(relayCoversHomeAsk({ ...card(), homeAskKey: "guest-1:abc" }, event, true)).toBe(false);
});

it.each(["guest-message:1", "request-handoff:2"])(
  "announces a report above an old survey, then %s, without repeating either card",
  (newer) => {
    const storage = memoryStorage();
    const collect = createHomeNotificationTracker(storage);
    const card = (key: string, ...hidden: string[]) =>
      thread({
        homeNeedsYou: true,
        homeAskKey: key,
        source: { homeOtherAskKeys: hidden } as unknown as EnvironmentThreadShell["source"],
      });
    collect([thread()], 0);
    expect(collect([card("request-survey:abc")], 0)).toHaveLength(1);
    expect(collect([card("run:abc", "request-survey")], 0)).toHaveLength(1);
    expect(collect([card("run:abc")], 0)).toHaveLength(0);
    expect(collect([card(newer, "run:abc")], 0)).toHaveLength(1);
    expect(collect([card("run:abc")], 0)).toHaveLength(0);
  },
);

const delayedReport = {
  homeNeedsYou: true,
  homeAskKey: "run-1:abc",
  snoozedAt: new Date(100).toISOString(),
  snoozedUntil: new Date(1000).toISOString(),
  latestRun: { runId: "run-1", status: "completed", completedAt: new Date(200).toISOString() },
  source: { status: "completed", latestRunHumanAuthored: true } as EnvironmentThreadShell["source"],
};

it.each(["local", "card-on", "card-off"])(
  "alerts once when a timed snooze ends (%s)",
  async (mode) => {
    const storage = memoryStorage();
    let collect = createHomeNotificationTracker(storage);
    const report = thread(delayedReport);
    collect([thread()], 0);
    expect(collect([report], 200)).toEqual([]);
    expect(collect([report], 999)).toEqual([]);
    expect(collect([], 999)).toEqual([]);
    const sibling = { ...thread(), id: "another" as EnvironmentThreadShell["id"] };
    expect(collect([sibling], 999)).toEqual([]);
    collect = createHomeNotificationTracker(storage);
    expect(collect([report], 999)).toEqual([]);
    // The server withholds snoozed completions, even after the clock passes the deadline.
    let sent = 0;
    for (const { event } of collect([report], 1000)) {
      await scheduleHomeNotification(
        event,
        () => true,
        async () => ({ granted: true }),
        async () => String(++sent),
        () => mode !== "local" && relayCoversHomeAsk(report, event, true, mode === "card-on"),
      );
    }
    expect(sent).toBe(1);
    expect(collect([report], 1001)).toEqual([]);
    expect(
      collect([thread({ ...delayedReport, snoozedUntil: new Date(1100).toISOString() })], 1050),
    ).toEqual([]);
    expect(collect([report], 1100)).toEqual([]);
  },
);

it.each(["request-survey:abc", "guest-message:abc"])(
  "keeps a pending snoozed report under %s across a restart",
  (homeAskKey) => {
    const storage = memoryStorage();
    const collect = createHomeNotificationTracker(storage);
    const report = thread(delayedReport);
    collect([thread()], 0);
    expect(collect([report], 200)).toEqual([]);
    const overlay = thread({
      homeNeedsYou: true,
      homeAskKey,
      source: {
        homeOtherAskKeys: [report.homeAskKey],
      } as unknown as EnvironmentThreadShell["source"],
    });
    expect(collect([overlay], 300)).toHaveLength(1);
    const restarted = createHomeNotificationTracker(storage);
    expect(restarted([report], 1000)).toHaveLength(1);
    expect(restarted([report], 1001)).toEqual([]);
  },
);

it("alerts once when a new ask first seen on a settled thread becomes visible", () => {
  const collect = createHomeNotificationTracker(memoryStorage());
  const ask = { homeNeedsYou: true, homeAskKey: "guest-1:abc" };
  collect([thread()], 0);
  expect(collect([thread({ ...ask, settledOverride: "settled" })], 1)).toEqual([]);
  expect(collect([thread(ask)], 2)).toHaveLength(1);
  expect(collect([thread(ask)], 3)).toEqual([]);
});

it.each(["initial", "read"])("keeps an %s snoozed report quiet on wake", (mode) => {
  const collect = createHomeNotificationTracker(memoryStorage());
  if (mode === "read") collect([thread()], 0);
  expect(
    collect(
      [
        thread({
          ...delayedReport,
          homeAskReadKey: mode === "read" ? delayedReport.homeAskKey : null,
        }),
      ],
      200,
    ),
  ).toEqual([]);
  expect(collect([thread(delayedReport)], 1000)).toEqual([]);
});

it("adopts the initial card quietly and remembers it while an approval covers it", () => {
  const storage = memoryStorage();
  const collect = createHomeNotificationTracker(storage);
  const question = thread({ homeNeedsYou: true, homeAskKey: "request-first:abc" });
  const approval = thread({
    homeNeedsYou: true,
    homeAskKey: "request-approval:abc",
    source: { homeOtherAskKeys: ["request-first"] } as unknown as EnvironmentThreadShell["source"],
  });
  expect(collect([question], 0)).toHaveLength(0);
  expect(collect([approval], 0)).toHaveLength(1);
  const restarted = createHomeNotificationTracker(storage);
  expect(restarted([approval], 0)).toHaveLength(0);
  expect(restarted([question], 0)).toHaveLength(0);
});

it.each(requests)("applies Home snooze and read rules to %s", (kind, key) => {
  const approval = kind === "approval" || kind === "handoff";
  const guest = kind === "guest";
  const question = kind === "question" || kind === "second";
  const at = (ms: number) => new Date(ms).toISOString();
  const card: ThreadOverrides = {
    homeNeedsYou: true,
    homeAskKey: key,
    hasPendingUserInput: question,
    pendingUserInputAt: question ? at(200) : null,
    hasPendingApprovals: approval,
    pendingGuestMessageCount: guest ? 1 : 0,
    snoozedAt: at(100),
    snoozedUntil: at(1000),
    latestRun: { runId: "run-1", status: "completed", completedAt: at(200) },
  };
  const alerts = (extra: ThreadOverrides) =>
    classifyHomeThreadNotification(thread({ ...card, ...extra }), 400) !== null;
  expect(alerts({})).toBe(kind !== "report");
  expect(alerts({ snoozedUntil: AUTO_SNOOZE_UNTIL })).toBe(true);
  expect(alerts({ snoozedAt: at(300) })).toBe(approval || guest);
  expect(alerts({ homeAskReadKey: key })).toBe(false);
  expect(alerts({ snoozedUntil: at(350) })).toBe(true);
});

it("treats a question and the waiting copy a normal message turns it into as one", () => {
  const ask = (homeAskKey: string, homeAskReadKey: string | null = null) =>
    classifyHomeThreadNotification(
      thread({ homeNeedsYou: true, hasPendingUserInput: true, homeAskKey, homeAskReadKey }),
      0,
    );
  const live = "request-request-1:abc";
  const waiting = "request-request-1:waiting:abc";
  expect(isNewHomeNotificationEntry(ask(live), ask(waiting), true)).toBe(false);
  expect(isNewHomeNotificationEntry(ask(waiting), ask("request-request-2:abc"), true)).toBe(true);
  expect(ask(waiting, live)).toBeNull();
  expect(ask("request-request-1:waiting:def", live)).toBeNull();
  expect(ask("run-1:waiting:abc", "run-1:abc")).not.toBeNull();
});

describe("classifyHomeThreadNotification", () => {
  it("alerts for a current Maxi ask while work continues", () => {
    expect(
      classifyHomeThreadNotification(
        thread({
          homeNeedsYou: true,
          homeDashboardSection: "needs",
          homeAskText: "Review this build",
        }),
        0,
      ),
    ).toMatchObject({ kind: "needs", body: "Review this build" });
  });

  it("stays quiet for an ask marked as read until a new ask arrives", () => {
    const ask = {
      homeNeedsYou: true,
      homeDashboardSection: "needs" as const,
      homeAskText: "Review this build",
      homeAskKey: "run-1:abc",
    };
    expect(
      classifyHomeThreadNotification(thread({ ...ask, homeAskReadKey: "run-1:abc" }), 0),
    ).toBeNull();
    expect(
      classifyHomeThreadNotification(
        thread({ ...ask, homeAskKey: "run-2:def", homeAskReadKey: "run-1:abc" }),
        0,
      ),
    ).toMatchObject({ kind: "needs" });
  });

  it("ignores a stale ask while a newer run is active", () => {
    expect(
      classifyHomeThreadNotification(
        thread({ homeAskText: "Old ask", latestRun: { runId: "run-2", status: "running" } }),
        0,
      ),
    ).toBeNull();
  });

  it("alerts for done only when no wait, successor or child remains", () => {
    const done = thread({
      latestRun: { runId: "run-1", status: "completed" },
      homeDashboardSection: "done",
      homeDoneText: "Build finished",
    });
    expect(classifyHomeThreadNotification(done, 0)).toMatchObject({
      kind: "done",
      body: "Done: Build finished",
    });
    expect(
      classifyHomeThreadNotification(
        {
          ...done,
          homeFirstNextStep: "T3: WAIT on [Build](https://app.t3.codes/threads/env/thread)",
        },
        0,
      ),
    ).toBeNull();
    expect(classifyHomeThreadNotification({ ...done, homeHandedOff: true }, 0)).toBeNull();
    expect(
      classifyHomeThreadNotification(
        {
          ...done,
          pendingBackgroundTasks: [{ kind: "subagent" }],
        } as unknown as EnvironmentThreadShell,
        0,
      ),
    ).toBeNull();
  });
});

it("alerts for a different request without an intervening working snapshot", () => {
  const ask = (key: string, read?: string) =>
    classifyHomeThreadNotification(
      thread({ homeNeedsYou: true, homeAskKey: key, homeAskReadKey: read ?? null }),
      0,
    );
  const first = ask("request-item:1:abc");
  const waiting = ask("request-item:1:waiting:def");
  const second = ask("request-item:2:abc");
  expect(isNewHomeNotificationEntry(first, second, true)).toBe(true);
  expect(isNewHomeNotificationEntry(first, waiting, true)).toBe(false);
  expect(isNewHomeNotificationEntry(waiting, second, true)).toBe(true);
  expect(isNewHomeNotificationEntry(first, ask("request-item:1:def"), true)).toBe(false);
  expect(ask("request-item:1:waiting:def", "request-item:1:abc")).toBeNull();
});

it("notifies once on entry, including from a prior non-attention snapshot", () => {
  const needs = { kind: "needs", body: "Review", runId: "run-1" } as const;
  const done = { kind: "done", body: "Done: Ready", runId: "run-1" } as const;
  expect(isNewHomeNotificationEntry(null, needs, false)).toBe(false);
  expect(isNewHomeNotificationEntry(null, needs, true)).toBe(true);
  expect(isNewHomeNotificationEntry(needs, { ...needs, body: "Updated wording" }, true)).toBe(
    false,
  );
  const ask = (homeAskKey: string) =>
    classifyHomeThreadNotification(thread({ homeNeedsYou: true, homeAskKey }), 0);
  const first = ask("request-1:abc");
  expect(isNewHomeNotificationEntry(first, ask("request-1:abc"), true)).toBe(false);
  expect(isNewHomeNotificationEntry(first, ask("request-2:abc"), true)).toBe(true);
  expect(isNewHomeNotificationEntry(null, done, true)).toBe(true);
  expect(isNewHomeNotificationEntry(done, done, true)).toBe(false);
  expect(isNewHomeNotificationEntry(done, { ...done, runId: "run-2" }, true)).toBe(true);
});
