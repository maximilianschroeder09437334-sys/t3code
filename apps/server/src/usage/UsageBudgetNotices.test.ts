import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HookAutomation from "../hooks/HookAutomation.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageBudgetNotices from "./UsageBudgetNotices.ts";
import * as UsageBudgetService from "./UsageBudgetService.ts";
import { EventId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import { it, expect } from "@effect/vitest";
import { usageBudgetSummary } from "./UsageBudgetNoticeText.ts";

const HEAD = ThreadId.make("thread-head");
const MEMBER = ThreadId.make("thread-member");
const HEAD_RUN = RunId.make("run-head");

const chainStatus = (
  usedPercent: number,
  extra: Partial<UsageBudgetStatus> = {},
): UsageBudgetStatus => ({
  key: "thread:thread-root",
  scope: "thread",
  id: "thread-root",
  headThreadId: HEAD,
  limitPercent: 4,
  usedPercent,
  estimate: "calibrated",
  byProvider: [{ provider: "claude", usedPercent }],
  threadCount: 3,
  ...extra,
});

function harness(input: { readonly budgets: boolean; readonly status: () => UsageBudgetStatus }) {
  const written: Array<{
    readonly id: string;
    readonly threadId: string;
    readonly message: string;
  }> = [];
  const pings: Array<{ readonly threadId: string; readonly key: string; readonly title: string }> =
    [];
  const statusReads: Array<string | undefined> = [];
  const layer = Layer.mergeAll(
    Layer.mock(Orchestrator.OrchestratorV2)({}),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getTurnItem: ({ itemId }) =>
        Effect.succeed({
          item: written.some((entry) => entry.id === itemId) ? ({ id: itemId } as never) : null,
        }),
      getThreadRecords: () => Effect.succeed({ runs: [{ id: HEAD_RUN, ordinal: 4 }] } as never),
      getThreadShell: () => Effect.succeed({ id: HEAD, title: "Budget head" } as never),
    }),
    Layer.mock(EventSink.EventSinkV2)({
      write: ({ events }) =>
        Effect.sync(() => {
          for (const event of events) {
            if (event.type !== "turn-item.updated" || event.payload.type !== "system_notice")
              continue;
            written.push({
              id: event.payload.id,
              threadId: event.threadId,
              message: event.payload.message,
            });
          }
          return {} as never;
        }),
    }),
    Layer.mock(IdAllocator.IdAllocatorV2)({
      allocate: { event: () => Effect.succeed(EventId.make("event-1")) },
    } as never),
    Layer.mock(UsageBudgetService.UsageBudgetService)({
      status: (request) =>
        Effect.sync(() => {
          statusReads.push(request.threadId);
          return { budgets: [], thread: input.status() };
        }),
    }),
    ServerSettings.layerTest({
      usageBudgets: input.budgets ? { "thread:thread-root": { limitPercent: 4 } } : {},
    }),
    Layer.mock(HookAutomation.HookAutomation)({
      notify: (threadId, ping) =>
        Effect.sync(() => void pings.push({ threadId, key: ping.key, title: ping.title })),
    }),
  );
  const check = (threadId: ThreadId) =>
    UsageBudgetNotices.make.pipe(
      Effect.flatMap((service) => service.check(threadId)),
      Effect.provide(layer),
    );
  return { check, written, pings, statusReads };
}

it.effect("a chain under half its budget hears nothing", () =>
  Effect.gen(function* () {
    const h = harness({ budgets: true, status: () => chainStatus(1.9) });
    yield* h.check(HEAD);
    expect(h.written).toEqual([]);
    expect(h.pings).toEqual([]);
  }),
);

it.effect("50% tells the head thread once and does not ping the human", () =>
  Effect.gen(function* () {
    const h = harness({ budgets: true, status: () => chainStatus(2.2) });
    yield* h.check(HEAD);
    yield* h.check(HEAD);
    expect(h.written).toHaveLength(1);
    expect(h.written[0]).toMatchObject({
      id: "usage-budget:thread-root:50",
      threadId: HEAD,
      message: expect.stringContaining(
        "Usage budget: this chain has 1.8% of its 4.0% weekly budget left (3 threads incl. subagents; calibrated estimate).",
      ),
    });
    expect(h.written[0]?.message).toContain("Budgets warn; nothing is blocked.");
    expect(h.written[0]?.message).not.toContain("over budget");
    expect(h.pings).toEqual([]);
  }),
);

it.effect("each further share is told once, and a jump past shares tells only the highest", () =>
  Effect.gen(function* () {
    let used = 2.2;
    const h = harness({ budgets: true, status: () => chainStatus(used) });
    yield* h.check(HEAD);
    used = 3.3;
    yield* h.check(HEAD);
    yield* h.check(HEAD);
    used = 5.1;
    yield* h.check(HEAD);
    expect(h.written.map((entry) => entry.id)).toEqual([
      "usage-budget:thread-root:50",
      "usage-budget:thread-root:80",
      "usage-budget:thread-root:125",
    ]);
    expect(h.written[2]?.message).toContain("You are over budget");
  }),
);

it.effect("80% and over also ping the human, titled with the thread and shares", () =>
  Effect.gen(function* () {
    let used = 3.3;
    const h = harness({ budgets: true, status: () => chainStatus(used) });
    yield* h.check(HEAD);
    used = 4.1;
    yield* h.check(HEAD);
    expect(h.pings).toEqual([
      {
        threadId: HEAD,
        key: "usage-budget:thread-root:80",
        title: "Usage budget: Budget head 0.7% of 4.0% left",
      },
      {
        threadId: HEAD,
        key: "usage-budget:thread-root:100",
        title: "Usage budget: Budget head 0.0% of 4.0% left",
      },
    ]);
  }),
);

it.effect("a turn of any chain member tells the chain's head", () =>
  Effect.gen(function* () {
    const h = harness({ budgets: true, status: () => chainStatus(2.4) });
    yield* h.check(MEMBER);
    expect(h.statusReads).toEqual([MEMBER]);
    expect(h.written).toMatchObject([{ threadId: HEAD }]);
  }),
);

it.effect("without a budget nothing is read, told or pinged", () =>
  Effect.gen(function* () {
    const none = harness({ budgets: false, status: () => chainStatus(9) });
    yield* none.check(HEAD);
    expect(none.statusReads).toEqual([]);
    expect(none.written).toEqual([]);

    // Budgets exist elsewhere, but this chain has none.
    const other = harness({
      budgets: true,
      status: () => {
        const { limitPercent: _unset, ...unset } = chainStatus(9);
        return unset;
      },
    });
    yield* other.check(HEAD);
    expect(other.statusReads).toEqual([HEAD]);
    expect(other.written).toEqual([]);
    expect(other.pings).toEqual([]);
  }),
);

it("reads a chain's budget in one line, with or without a budget", () => {
  expect(usageBudgetSummary(chainStatus(2))).toBe(
    "This chain has 2.0% of its 4.0% weekly budget left, 50% of it (3 threads incl. subagents, calibrated estimate). Budgets warn; nothing is blocked.",
  );
  const { limitPercent: _unset, ...unset } = chainStatus(1.2, { costUsd: 15 });
  expect(usageBudgetSummary(unset)).toBe(
    "No budget set. This chain's work cost $15.00 at API prices (3 threads incl. subagents).",
  );
});
