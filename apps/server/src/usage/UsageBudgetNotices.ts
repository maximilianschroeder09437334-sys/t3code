import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HookAutomation from "../hooks/HookAutomation.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageBudgetService from "./UsageBudgetService.ts";
import { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import { formatBudgetPercent, usageBudgetNoticeThreshold } from "@t3tools/shared/usageBudget";
import { forkParked } from "../serverActivation.ts";
import {
  budgetLeftPercent,
  usageBudgetNoticeId,
  usageBudgetNoticeMessage,
} from "./UsageBudgetNoticeText.ts";

/** The human hears about a budget from this share of it on; the thread hears from the first. */
const PING_FROM_THRESHOLD = 80;
const PING_TITLE_MAX = 100;
/** A run that spent tokens and then stopped or failed still counts toward the budget. */
const RUN_END_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const budgets = yield* UsageBudgetService.UsageBudgetService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const automation = yield* HookAutomation.HookAutomation;

  const recordNotice = Effect.fn("UsageBudgetNotices.recordNotice")(function* (
    headId: ThreadId,
    noticeId: TurnItemId,
    title: string,
    message: string,
  ) {
    if ((yield* threads.getTurnItem({ threadId: headId, itemId: noticeId })).item !== null) return;
    // Under the head's latest run, which its next turn reads.
    const { runs } = yield* threads.getThreadRecords(headId, ["runs"], {
      runStatuses: ["running"],
      includeLatestRun: true,
    });
    const run = runs.reduce<(typeof runs)[number] | undefined>(
      (latest, candidate) =>
        latest === undefined || candidate.ordinal > latest.ordinal ? candidate : latest,
      undefined,
    );
    if (run === undefined) return;
    const now = yield* DateTime.now;
    const item: OrchestrationV2TurnItem = {
      id: noticeId,
      threadId: headId,
      runId: run.id,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      // EventSink allocates the real position, after the run's existing items.
      ordinal: 0,
      status: "completed",
      title,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "system_notice",
      level: "warning",
      message,
    };
    const event: OrchestrationV2DomainEvent = {
      id: yield* ids.allocate.event({ threadId: headId }),
      type: "turn-item.updated",
      threadId: headId,
      runId: run.id,
      occurredAt: now,
      payload: item,
    };
    yield* eventSink.write({ events: [event] });
  });

  /** Tells the chain's head, and for 80% and over the human, once for each share of the budget used. */
  const check = Effect.fn("UsageBudgetNotices.check")(function* (threadId: ThreadId) {
    // Chains without a budget cost nothing: the status is not read at all.
    const { usageBudgets } = yield* settings.getSettings;
    if (Object.keys(usageBudgets).length === 0) return;
    const { thread: chain } = yield* budgets.status({ threadId });
    if (chain === undefined) return;
    const threshold = chainThreshold(chain);
    if (threshold === null || chain.limitPercent === undefined || chain.usedPercent === null)
      return;
    const headId = ThreadId.make(chain.headThreadId ?? threadId);
    const head = yield* threads.getThreadShell(headId);
    if (head === null) return;

    const title = threshold >= 100 ? "Usage budget exceeded" : "Usage budget";
    yield* recordNotice(
      headId,
      usageBudgetNoticeId(chain.id, threshold),
      title,
      usageBudgetNoticeMessage({
        usedPercent: chain.usedPercent,
        limitPercent: chain.limitPercent,
        threadCount: chain.threadCount,
        estimate: chain.estimate,
        threshold,
      }),
    );
    if (threshold < PING_FROM_THRESHOLD) return;
    // Rate limited or stopped pings are retried at the next turn. The key is per chain, so a
    // successor head is not pinged again for a share the human already heard about. The notice
    // itself is per head on purpose: a new head never saw it and reads it once.
    yield* automation
      .notify(headId, {
        key: `usage-budget:${chain.id}:${threshold}`,
        title: clip(
          `Usage budget: ${head.title} ${formatBudgetPercent(Math.max(0, chain.limitPercent - chain.usedPercent))} of ${formatBudgetPercent(chain.limitPercent)} left`,
          PING_TITLE_MAX,
        ),
        message: `This thread shares a weekly usage budget with the older threads it continues. The budget has ${budgetLeftPercent(chain.usedPercent, chain.limitPercent)}% left. Nothing is blocked. The thread was told to slow down.`,
      })
      .pipe(
        Effect.catchTags({
          HookAutomationError: (error) =>
            Effect.logInfo("usage budget ping not recorded", {
              threadId: headId,
              reason: error.reason,
            }),
        }),
      );
  });

  const start = Effect.fn("UsageBudgetNotices.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && RUN_END_STATUSES.has(event.payload.status)
          ? check(event.threadId).pipe(
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.interrupt
                  : Effect.logWarning("usage budget check failed", {
                      threadId: event.threadId,
                      cause,
                    }),
              ),
            )
          : Effect.void,
      ),
    );
  });

  return { check, start };
});

const chainThreshold = (chain: UsageBudgetStatus) =>
  chain.limitPercent === undefined || chain.usedPercent === null
    ? null
    : usageBudgetNoticeThreshold(chain.usedPercent, chain.limitPercent);

export const layer = Layer.effectDiscard(make.pipe(Effect.flatMap((service) => service.start())));
