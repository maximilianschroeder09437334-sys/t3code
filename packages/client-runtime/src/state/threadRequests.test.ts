import { canRespondToApproval } from "./threadRequests.ts";
import { presentThreadShell } from "./models.ts";
import { threadKey } from "./entities.ts";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ThreadId,
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { togglePendingUserInputOptionSelection } from "./pendingUserInput.ts";
import {
  applyOrchestrationV2ProjectionEvent,
  getProjectionArrayReplacementIndex,
} from "./orchestrationV2Projection.ts";
import { v2Now, v2Projection, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  createQuestionHistoryProjector,
  createChildThreadApprovalsAtom,
  type PendingThreadRequests,
  derivePendingThreadRequests,
  approvalTextParts,
  beginUserInputSubmit,
  declinePendingApprovals,
  sendApprovalFeedback,
  makeThreadRequestsResolvedAnnouncer,
  onThreadRequestsResolved,
  resolvedQuestionDraftKeys,
  appendUnsentAnswers,
  displacedCustomAnswer,
  pruneResolvedUserInputDrafts,
  seedUserInputDraftAnswers,
  unsentCustomAnswers,
  userInputDraftKey,
  type ApprovalResponder,
  type ThreadRequestsResolved,
  type ThreadPendingApproval,
} from "./threadRequests.ts";

const requestId = RuntimeRequestId.make("async-question");
const nodeId = NodeId.make("async-question-node");

describe("declining approvals before sending", () => {
  const approval: ThreadPendingApproval = {
    requestId,
    requestKind: "command",
    createdAt: "2026-10-19T00:00:00Z",
    responseCapability: "live",
  };
  const second: ThreadPendingApproval = {
    ...approval,
    requestId: RuntimeRequestId.make("second-approval"),
  };

  it("declines every pending approval before the send continues", async () => {
    let resolve!: (value: Awaited<ReturnType<ApprovalResponder>>) => void;
    const firstResponse = new Promise<Awaited<ReturnType<ApprovalResponder>>>((done) => {
      resolve = done;
    });
    const respond = vi.fn<ApprovalResponder>(async (id) =>
      id === requestId ? firstResponse : AsyncResult.success(undefined),
    );
    const send = vi.fn();
    const submission = (async () => {
      if (await declinePendingApprovals([approval, second], respond)) send();
    })();
    expect(respond).toHaveBeenCalledWith(requestId, "decline");
    expect(send).not.toHaveBeenCalled();
    resolve(AsyncResult.success(undefined));
    await submission;
    expect(respond).toHaveBeenCalledWith(second.requestId, "decline");
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([AsyncResult.failure(Cause.fail("decline failed"))])(
    "does not send when a decline is unsuccessful: %s",
    async (response) => {
      const send = vi.fn();
      if (await declinePendingApprovals([approval], async () => response)) send();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("skips approvals the provider can no longer answer", async () => {
    const respond = vi.fn(async () => AsyncResult.success(undefined));
    expect(
      await declinePendingApprovals(
        [{ ...approval, responseCapability: "not_resumable" }],
        respond,
      ),
    ).toBe(true);
    expect(respond).not.toHaveBeenCalled();
  });

  it("sends feedback only to the displayed request, leaving other approvals pending", async () => {
    const respond = vi.fn<ApprovalResponder>(async () => AsyncResult.success(undefined));
    const pending = derivePendingThreadRequests({
      runtimeRequests: [
        {
          ...projection.runtimeRequests[0]!,
          kind: "command",
          responseCapability: {
            type: "live",
            providerSessionId: ProviderSessionId.make("claude-session"),
            supportsFeedback: true,
          },
        },
        { ...projection.runtimeRequests[0]!, id: second.requestId, kind: "command" },
      ],
      turnItems: [],
    });
    expect(await sendApprovalFeedback(pending.approvals[0]!, "  Safer please.  ", respond)).toBe(
      true,
    );
    expect(respond.mock.calls).toEqual([[approval.requestId, "decline", "Safer please."]]);
  });
});

describe("pruning resolved user input drafts", () => {
  const answered = userInputDraftKey("env", "thread", "answered");
  const pending = userInputDraftKey("env", "thread", "pending");
  const otherThread = userInputDraftKey("env", "thread-2", "answered");
  const otherEnvironment = userInputDraftKey("env-2", "thread", "answered");
  const drafts = {
    [answered]: 1,
    [pending]: 2,
    [otherThread]: 3,
    [otherEnvironment]: 4,
  };

  it("drops only the thread's requests that are no longer pending", () => {
    expect(pruneResolvedUserInputDrafts(drafts, "env", "thread", ["pending"])).toEqual({
      [pending]: 2,
      [otherThread]: 3,
      [otherEnvironment]: 4,
    });
  });

  it("keeps a survey's drafts when a normal message swaps it for its waiting copy", () => {
    expect(userInputDraftKey("env", "thread", "pending:waiting")).toBe(pending);
    expect(pruneResolvedUserInputDrafts(drafts, "env", "thread", ["pending:waiting"])).toEqual({
      [pending]: 2,
      [otherThread]: 3,
      [otherEnvironment]: 4,
    });
  });
});

describe("resolved question draft keys", () => {
  const prefix = "env:question-thread-";
  const key = (request: string, question: string) =>
    `${prefix}${encodeURIComponent(JSON.stringify([request, question]))}`;

  it("keeps the attachments of a survey that became its waiting copy", () => {
    const keys = [key("pending", "first"), key("answered", "first")];
    expect(
      resolvedQuestionDraftKeys(keys, prefix, [RuntimeRequestId.make("pending:waiting")]),
    ).toEqual([key("answered", "first")]);
  });
});

describe("returning unsent answers", () => {
  it("takes only the typed answers of the unanswered requests on that thread", () => {
    const drafts = {
      [userInputDraftKey("env", "thread", "stopped")]: {
        color: { customAnswer: "  Deep teal " },
        size: { selectedOptionValues: ["Large"] },
      },
      [userInputDraftKey("env", "thread", "answered")]: { color: { customAnswer: "Red" } },
      [userInputDraftKey("env", "thread-2", "stopped")]: { color: { customAnswer: "Blue" } },
    };
    expect(unsentCustomAnswers(drafts, "env", "thread", ["stopped"])).toEqual(["Deep teal"]);
  });

  it("puts them after the composer's own text", () => {
    expect(appendUnsentAnswers("", ["Deep teal"])).toBe("Deep teal");
    expect(appendUnsentAnswers("my draft\n", ["Deep teal", "Large"])).toBe(
      "my draft\n\nDeep teal\n\nLarge",
    );
  });
});

describe("displacedCustomAnswer", () => {
  const question = {
    id: "color",
    initialAnswer: "Blue",
    options: [{ label: "Red" }, { label: "Green" }],
  };

  it("hands back typed text an option replaced", () => {
    const draft = { customAnswer: "Neither. Use a deep teal gradient. " };
    const next = togglePendingUserInputOptionSelection(question, draft, "Green");
    expect(displacedCustomAnswer(draft, next)).toBe("Neither. Use a deep teal gradient.");
  });

  it("hands back nothing when the option was not taken or nothing was typed", () => {
    const draft = { customAnswer: "teal" };
    expect(
      displacedCustomAnswer(draft, togglePendingUserInputOptionSelection(question, draft, "Blue")),
    ).toBe("");
    const blank = { customAnswer: "  " };
    expect(
      displacedCustomAnswer(blank, togglePendingUserInputOptionSelection(question, blank, "Red")),
    ).toBe("");
  });
});

describe("announcing resolved thread requests", () => {
  const environmentId = EnvironmentId.make("env");
  const threadId = v2Projection.thread.id;
  const first = RuntimeRequestId.make("first");
  const second = RuntimeRequestId.make("second");

  function record() {
    const events: ThreadRequestsResolved[] = [];
    const unsubscribe = onThreadRequestsResolved((event) => events.push(event));
    return { events, [Symbol.dispose]: unsubscribe };
  }

  it("announces the first projection, then only when a request leaves pending", () => {
    using recorder = record();
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);

    const pending = (id: RuntimeRequestId) => ({ id, status: "pending" as const });
    announce([pending(first)]);
    announce([pending(first), pending(second)]);
    announce([pending(first), pending(second)]);
    announce([{ id: first, status: "cancelled" }, pending(second)]);
    announce([
      { id: first, status: "cancelled" },
      { id: second, status: "resolved", answers: { color: "Red" } },
    ]);

    expect(recorder.events).toEqual([
      {
        environmentId,
        threadId,
        pendingRequestIds: [first],
        resolvedRequestIds: [],
        unansweredRequestIds: [],
      },
      {
        environmentId,
        threadId,
        pendingRequestIds: [second],
        resolvedRequestIds: [first],
        unansweredRequestIds: [first],
      },
      {
        environmentId,
        threadId,
        pendingRequestIds: [],
        resolvedRequestIds: [first, second],
        unansweredRequestIds: [first],
      },
    ]);
  });

  it("leaves a note in the survey a normal message replaced, however often the thread loads", () => {
    using recorder = record();
    const waiting = RuntimeRequestId.make("first:waiting");
    const drafts = {
      [userInputDraftKey(environmentId, threadId, first)]: { color: { customAnswer: "Teal" } },
    };
    let composer = "my own text";
    for (let load = 0; load < 3; load += 1) {
      makeThreadRequestsResolvedAnnouncer(
        environmentId,
        threadId,
      )([
        { id: first, status: "cancelled" },
        { id: waiting, status: "pending" },
      ]);
      composer = appendUnsentAnswers(
        composer,
        unsentCustomAnswers(
          drafts,
          environmentId,
          threadId,
          recorder.events.at(-1)!.unansweredRequestIds,
        ),
      );
    }
    expect(composer).toBe("my own text");
  });

  it("hands the note back once the survey's waiting copy closes unanswered", () => {
    using recorder = record();
    const waiting = RuntimeRequestId.make("first:waiting");
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
    announce([
      { id: first, status: "cancelled" },
      { id: waiting, status: "pending" },
    ]);
    announce([
      { id: first, status: "cancelled" },
      { id: waiting, status: "cancelled" },
    ]);

    expect(recorder.events.map((event) => event.unansweredRequestIds)).toEqual([[], [waiting]]);
  });

  it("hands the note back when a handoff closes the survey, but not after a real answer", () => {
    using recorder = record();
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
    announce([
      { id: first, status: "pending" },
      { id: second, status: "pending" },
    ]);
    announce([
      {
        id: first,
        status: "resolved",
        answers: { color: 'Moved to successor "Next" (thread thread-2); answer there.' },
      },
      { id: second, status: "resolved", answers: { color: "Teal" } },
    ]);

    expect(recorder.events.map((event) => event.unansweredRequestIds)).toEqual([[], [first]]);
  });

  describe("while this client submits the survey", () => {
    const pending = (id: RuntimeRequestId) => ({ id, status: "pending" as const });
    const moved = (id: RuntimeRequestId) => ({
      id,
      status: "resolved" as const,
      answers: { color: 'Moved to successor "Next" (thread thread-2); answer there.' },
    });
    const seen = (events: ReadonlyArray<ThreadRequestsResolved>) =>
      events.map(({ pendingRequestIds, resolvedRequestIds, unansweredRequestIds }) => ({
        pending: pendingRequestIds,
        resolved: resolvedRequestIds,
        unanswered: unansweredRequestIds,
      }));

    it("keeps the drafts until the Submit settles, then drops them once it was accepted", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first)]);
      expect(recorder.events).toHaveLength(1);

      settle(true);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [], resolved: [first], unanswered: [] },
      ]);
    });

    it("hands the note back once a refused Submit settles", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first)]);
      settle(false);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [], resolved: [first], unanswered: [first] },
      ]);
    });

    it("remembers an accepted Submit until the closed survey arrives", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first), pending(second)]);
      beginUserInputSubmit(environmentId, threadId, first)(true);
      announce([pending(first), { id: second, status: "cancelled" }]);
      announce([moved(first), { id: second, status: "cancelled" }]);
      expect(recorder.events.map((event) => event.unansweredRequestIds)).toEqual([
        [],
        [second],
        [second],
      ]);
    });

    it("forgets an accepted Submit once it was seen, so a reopened survey keeps a new note", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([{ id: first, status: "resolved", answers: { color: "Teal" } }]);
      settle(true);
      announce([pending(first)]);
      announce([moved(first)]);
      expect(recorder.events.at(-1)!.unansweredRequestIds).toEqual([first]);
    });

    it("keeps the drafts of a survey that opens during the Submit", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first)]);
      announce([moved(first), pending(second)]);
      settle(true);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [second], resolved: [first], unanswered: [] },
      ]);
    });

    it("lets another request close during the Submit without touching this one's drafts", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first), pending(second)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first), { id: second, status: "cancelled" }]);
      settle(false);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [first], resolved: [second], unanswered: [second] },
        { pending: [], resolved: [second, first], unanswered: [first, second] },
      ]);
    });

    it("tries a refused Submit again, and one accepted Submit is enough", () => {
      using recorder = record();
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([pending(first)]);
      beginUserInputSubmit(environmentId, threadId, first)(false);
      const settleHome = beginUserInputSubmit(environmentId, threadId, first);
      const settleChat = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first)]);
      settleHome(true);
      settleChat(false);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [], resolved: [first], unanswered: [] },
      ]);
    });

    it("follows the survey into its waiting copy", () => {
      using recorder = record();
      const waiting = RuntimeRequestId.make("first:waiting");
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([{ id: first, status: "cancelled" }, pending(waiting)]);
      const settle = beginUserInputSubmit(environmentId, threadId, waiting);
      announce([{ id: first, status: "cancelled" }, pending(waiting), pending(second)]);
      announce([{ id: first, status: "cancelled" }, moved(waiting), pending(second)]);
      expect(recorder.events).toHaveLength(1);
      settle(true);
      expect(recorder.events.at(-1)!.unansweredRequestIds).toEqual([]);
    });

    it("leaves a closed or replaced screen's old list alone; the next one decides", () => {
      using recorder = record();
      let current = true;
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId, () => current);
      announce([pending(first)]);
      const settle = beginUserInputSubmit(environmentId, threadId, first);
      announce([moved(first)]);
      current = false;
      settle(false);
      expect(recorder.events).toHaveLength(1);

      makeThreadRequestsResolvedAnnouncer(environmentId, threadId)([moved(first), pending(second)]);
      expect(seen(recorder.events).slice(1)).toEqual([
        { pending: [second], resolved: [first], unanswered: [first] },
      ]);
    });
  });

  it("counts an announced request that is gone as resolved until it is pending again", () => {
    using recorder = record();
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
    announce([{ id: first, status: "pending" }]);
    announce([]);
    announce([{ id: first, status: "pending" }]);
    expect(
      recorder.events.map(({ pendingRequestIds, resolvedRequestIds }) => ({
        pendingRequestIds,
        resolvedRequestIds,
      })),
    ).toEqual([
      { pendingRequestIds: [first], resolvedRequestIds: [] },
      { pendingRequestIds: [], resolvedRequestIds: [first] },
      { pendingRequestIds: [first], resolvedRequestIds: [] },
    ]);
  });

  it("counts a question that settles without answers as unanswered", () => {
    using recorder = record();
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
    const answered = { id: second, status: "resolved" as const, answers: { color: "Red" } };

    announce([
      { id: first, status: "pending" },
      { id: second, status: "pending" },
    ]);
    announce([{ id: first, status: "resolved" }, answered]);

    expect(recorder.events.at(-1)).toEqual({
      environmentId,
      threadId,
      pendingRequestIds: [],
      resolvedRequestIds: [first, second],
      unansweredRequestIds: [first],
    });
  });
});

describe("initial user input drafts", () => {
  const questions = [
    { id: "editor", initialAnswer: "  Proposed commit\n\n" },
    { id: "empty", initialAnswer: "" },
    { id: "ordinary" },
    { id: "choices", initialAnswer: "Ignore this", allowCustomAnswer: false },
  ];

  it("seeds editable answers and preserves edits and selections on later snapshots", () => {
    const seeded = seedUserInputDraftAnswers(questions, {});
    expect(seeded).toEqual({
      editor: { customAnswer: "  Proposed commit\n\n" },
      empty: { customAnswer: "" },
    });
    const edits = {
      ...seeded,
      editor: { customAnswer: "" },
      empty: { selectedOptionValues: ["empty"], customAnswer: "" },
    };
    expect(seedUserInputDraftAnswers(questions, edits)).toEqual(edits);
    expect(
      seedUserInputDraftAnswers(questions, { editor: { customAnswer: "Edited commit" } }).editor,
    ).toEqual({ customAnswer: "Edited commit" });
    expect(seedUserInputDraftAnswers(questions, {}).editor).toEqual({
      customAnswer: "  Proposed commit\n\n",
    });
  });
});
const projection: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  runtimeRequests: [
    {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "message" },
      createdAt: v2Now,
      resolvedAt: null,
    },
  ],
  turnItems: [
    {
      id: TurnItemId.make("async-question-item"),
      threadId: v2Projection.thread.id,
      runId: null,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: v2Now,
      completedAt: v2Now,
      updatedAt: v2Now,
      type: "user_input_request",
      requestId,
      responseMode: "message",
      questions: [
        {
          id: "next",
          header: "Next",
          question: "What should happen next?",
          required: true,
          allowCustomAnswer: false,
          options: [{ label: "Continue", value: "  continue  ", description: "Resume work" }],
        },
      ],
    },
  ],
};

describe("pending v2 questions", () => {
  it("keeps message responses available after the originating runtime exits", () => {
    expect(projection.providerSessions).toEqual([]);
    expect(derivePendingThreadRequests(projection).userInputs).toEqual([
      {
        requestId,
        createdAt: "2026-06-20T00:00:00.000Z",
        responseCapability: "message",
        responseMode: "message",
        dismissible: true,
        questions: [
          {
            id: "next",
            header: "Next",
            question: "What should happen next?",
            required: true,
            allowCustomAnswer: false,
            multiSelect: false,
            options: [{ label: "Continue", value: "  continue  ", description: "Resume work" }],
          },
        ],
      },
    ]);
  });

  it("marks live and asynchronous questions as dismissible, not lost ones", () => {
    const withCapability = (
      responseCapability: (typeof projection.runtimeRequests)[number]["responseCapability"],
    ) => ({
      ...projection,
      runtimeRequests: projection.runtimeRequests.map((request) => ({
        ...request,
        responseCapability,
      })),
      turnItems: projection.turnItems.map((item) =>
        item.type === "user_input_request" ? { ...item, responseMode: undefined } : item,
      ),
    });
    const live = withCapability({
      type: "live",
      providerSessionId: ProviderSessionId.make("live-session"),
    });
    expect(derivePendingThreadRequests(live).userInputs[0]?.dismissible).toBe(true);
    const lost = withCapability({ type: "not_resumable", reason: "The server restarted." });
    expect(derivePendingThreadRequests(lost).userInputs[0]?.dismissible).toBe(false);
  });
});

type QuestionItem = Extract<
  OrchestrationV2ThreadProjection["turnItems"][number],
  { readonly type: "user_input_request" }
>;

describe("question history through exact row replacements", () => {
  const baseItem = {
    threadId: v2Projection.thread.id,
    runId: null,
    nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "running" as const,
    title: null,
    startedAt: v2Now,
    completedAt: null,
    updatedAt: v2Now,
  };
  const assistantItem = (ordinal: number, text = "Hel") => ({
    ...baseItem,
    id: TurnItemId.make(`assistant-${ordinal}`),
    ordinal,
    type: "assistant_message" as const,
    messageId: MessageId.make(`message-${ordinal}`),
    text,
    streaming: true,
  });
  const localRow = (
    item: OrchestrationV2ThreadProjection["turnItems"][number],
    position: number,
  ) => ({
    item,
    position,
    sourceItemId: item.id,
    sourceThreadId: item.threadId,
    visibility: "local" as const,
  });
  const updated = (
    current: OrchestrationV2ThreadProjection,
    item: OrchestrationV2ThreadProjection["turnItems"][number],
  ) =>
    applyOrchestrationV2ProjectionEvent(current, {
      id: EventId.make(`event-${item.id}`),
      type: "turn-item.updated",
      threadId: current.thread.id,
      occurredAt: v2Now,
      payload: item,
    })!;

  it("matches a full projection through streamed rows, request changes and answers", () => {
    const question = projection.turnItems[0] as QuestionItem;
    const resolved = (answers: Record<string, string>) => ({
      ...projection.runtimeRequests[0]!,
      status: "resolved" as const,
      answers,
    });
    const explicitRequestId = RuntimeRequestId.make("explicit-question");
    const explicitAnswer = {
      requestId: explicitRequestId,
      answers: { next: "Explicit" },
      attachmentsByQuestionId: {},
      questionTextById: { next: "What should happen next?" },
    };
    const unanswered: QuestionItem = {
      ...question,
      id: TurnItemId.make("explicit-question-item"),
      ordinal: 1,
      requestId: explicitRequestId,
    };
    const explicit: QuestionItem = { ...unanswered, questionAnswer: explicitAnswer };
    const explicitRequest = {
      ...resolved({ next: "From request" }),
      id: explicitRequestId,
    };
    const stream = assistantItem(2);
    const inherited = {
      ...localRow({ ...question, id: TurnItemId.make("inherited-question-item") }, 3),
      visibility: "inherited" as const,
      sourceThreadId: ThreadId.make("parent-thread"),
    };
    const turnItems = [question, explicit, stream];
    let current: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      turnItems,
      visibleTurnItems: [...turnItems.map(localRow), inherited],
      runtimeRequests: [projection.runtimeRequests[0]!, explicitRequest],
    };
    const project = createQuestionHistoryProjector();
    const step = (next: OrchestrationV2ThreadProjection) => {
      current = next;
      const result = project(next);
      expect(result).toEqual(createQuestionHistoryProjector()(next));
      return result;
    };
    const answerOf = (rows: ReadonlyArray<{ readonly item: unknown }>, index: number) =>
      (rows[index]!.item as { readonly questionAnswer?: { readonly answers: unknown } })
        .questionAnswer?.answers;

    expect(step(current)).toBe(current.visibleTurnItems);
    expect(step(updated(current, assistantItem(2, "Hello")))).toBe(current.visibleTurnItems);

    // The last duplicate request wins, and every row asking it gets the answer.
    const answered = step({
      ...current,
      runtimeRequests: [
        projection.runtimeRequests[0]!,
        resolved({ next: "Continue" }),
        explicitRequest,
      ],
    });
    expect(answerOf(answered, 0)).toEqual({ next: "Continue" });
    expect(answerOf(answered, 1)).toEqual({ next: "Explicit" });
    expect(answerOf(answered, 3)).toEqual({ next: "Continue" });

    const whileOverlaid = step(updated(current, assistantItem(2, "Hello there")));
    expect(whileOverlaid[0]).toBe(answered[0]);
    expect(whileOverlaid[3]).toBe(answered[3]);
    expect(getProjectionArrayReplacementIndex(answered, whileOverlaid)).toBe(2);

    const changedAnswer = step({
      ...current,
      runtimeRequests: [resolved({ next: "Stop" }), explicitRequest],
    });
    expect(answerOf(changedAnswer, 0)).toEqual({ next: "Stop" });

    const reopened = step({
      ...current,
      runtimeRequests: [projection.runtimeRequests[0]!, explicitRequest],
    });
    expect(reopened).toBe(current.visibleTurnItems);

    // Dropping an explicit answer falls back to its resolved request.
    const restored = step(updated(current, unanswered));
    expect(answerOf(restored, 1)).toEqual({ next: "From request" });

    const retitled: QuestionItem = {
      ...unanswered,
      questions: [{ ...question.questions[0]!, question: "Now what?" }],
    };
    const retitledRows = step(updated(current, retitled));
    expect(retitledRows[1]!.item).toMatchObject({
      questionAnswer: { questionTextById: { next: "Now what?" } },
    });
  });
});

it("loads only child approvals and retains their destination across environments", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const parent = { environmentId: local, threadId: ThreadId.make("parent") };
  const childId = ThreadId.make("child");
  const children = Atom.make(
    [local, remote].map((environmentId) => ({
      ...presentThreadShell(environmentId, v2ThreadShell),
      id: childId,
      title: environmentId,
      hasPendingApprovals: true,
    })),
  );
  const details = Atom.family((key: string) =>
    Atom.make<PendingThreadRequests | null>({
      approvals: [
        {
          requestId: RuntimeRequestId.make(key),
          requestKind: "command",
          createdAt: "2026-10-19T00:00:00Z",
          responseCapability: "live",
        },
      ],
      userInputs: [],
    }),
  );
  const readDetails = vi.fn((ref: ScopedThreadRef) => details(threadKey(ref)));
  const approvalsAtom = createChildThreadApprovalsAtom({
    childThreadInputsAtom: () => children,
    pendingRequestsAtom: readDetails,
  });
  const registry = AtomRegistry.make();
  const unmount = registry.mount(approvalsAtom(parent));
  const pending = registry.get(approvalsAtom(parent));
  expect(pending.map((entry) => entry.thread)).toEqual(
    [local, remote].map((environmentId) => ({ environmentId, threadId: childId })),
  );
  expect(pending.map((entry) => entry.title)).toEqual(["local", "remote"]);
  registry.set(details(threadKey({ environmentId: remote, threadId: childId })), {
    approvals: [],
    userInputs: [],
  });
  expect(registry.get(approvalsAtom(parent))).toEqual([pending[0]]);
  readDetails.mockClear();
  registry.set(
    children,
    registry
      .get(children)
      .map((child) => ({ ...child, hasPendingApprovals: false, hasPendingUserInput: true })),
  );
  expect(registry.get(approvalsAtom(parent))).toEqual([]);
  expect(readDetails).not.toHaveBeenCalled();
  unmount();
  registry.dispose();
});

it("maps only bound handoff reviews and permits only one-time controls on both clients", () => {
  const id = RuntimeRequestId.make("handoff-review");
  const review = {
    type: "handoff" as const,
    requestId: id,
    sourceThreadId: ThreadId.make("source"),
    successorThreadId: ThreadId.make("successor"),
    generation: "opaque-generation",
    declaration:
      "I reviewed native and detached work manually. This decision records review only; transfer remains parked." as const,
    blockers: [],
    unknowns: [],
    children: [],
    manualReview: ["detached work"],
    sourceSequence: 1,
  };
  const request = {
    id,
    nodeId,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "permission" as const,
    status: "pending" as const,
    responseCapability: review,
    createdAt: v2Now,
    resolvedAt: null,
  };
  const mapped = derivePendingThreadRequests({ runtimeRequests: [request], turnItems: [] })
    .approvals[0]!;
  expect(mapped.handoffReview).toEqual(review);
  expect(mapped.options?.map((item) => item.decision)).toEqual(["accept", "decline", "cancel"]);
  for (const decision of ["accept", "decline", "cancel"] as const)
    expect(canRespondToApproval(mapped, decision)).toBe(true);
  expect(canRespondToApproval(mapped, "acceptForSession")).toBe(false);
  expect(
    canRespondToApproval({ ...mapped, handoffReview: { ...review, blockers: ["busy"] } }, "accept"),
  ).toBe(false);
  expect(
    canRespondToApproval(
      { ...mapped, handoffReview: { ...review, unknowns: ["failed read"] } },
      "accept",
    ),
  ).toBe(false);
  expect(
    derivePendingThreadRequests({
      runtimeRequests: [
        {
          ...request,
          responseCapability: { ...review, requestId: RuntimeRequestId.make("other") },
        },
      ],
      turnItems: [],
    }).approvals,
  ).toEqual([]);
  expect(
    derivePendingThreadRequests({
      runtimeRequests: [{ ...request, status: "resolved" }],
      turnItems: [],
    }).approvals,
  ).toEqual([]);
  expect(canRespondToApproval({ ...mapped, responseCapability: "not_resumable" }, "accept")).toBe(
    false,
  );
});

it("names the characters of an approval that a screen would not draw", () => {
  const named = (text: string) =>
    approvalTextParts(text)
      .parts.map((part) => (part.named ? `<${part.text}>` : part.text))
      .join("");
  expect(named("echo one\rtwo\r\n\tthree")).toBe("echo one<\\r>two<\\r>\n\tthree");
  expect(named("a\b\u001B[2K\u0000\u007F\u0085\u000B\u000C")).toBe(
    "a<\\b\\e>[2K<U+0000U+007FU+0085U+000BU+000C>",
  );
  expect(named("a b c‮d⁧e​f‍g\u{E0072}")).toBe(
    "a<U+2028>b<U+2029>c<U+202E>d<U+2067>e<U+200B>f<U+200D>g<U+E0072>",
  );
  expect(named("a︀ a\u{E0100} é͏ ㅤ a᠋ ᠎ ؜")).toBe(
    "a<U+FE00> a<U+E0100> é<U+034F> <U+3164> a<U+180B> <U+180E> <U+061C>",
  );
  // Every drawn character stays: plain text, accents, a line feed and a tab.
  const drawn = "git commit -m 'café é 漢字 نمی'\n\tgit push";
  expect(approvalTextParts(drawn).parts).toEqual([{ text: drawn }]);
  expect(approvalTextParts("")).toEqual({
    parts: [],
    tail: [],
    shownLength: 0,
    hiddenLength: 0,
    length: 0,
  });
});

it("shows the beginning and the end of approval text that passes its limit", () => {
  const limit = { length: 8, namedRuns: 2, tailLength: 3, tailNamedRuns: 1 };
  const read = (parts: ReadonlyArray<{ text: string; named?: true }>) =>
    parts.map((part) => (part.named ? `<${part.text}>` : part.text)).join("");
  const scan = (text: string) => {
    const { parts, tail, hiddenLength } = approvalTextParts(text, limit);
    return [read(parts), hiddenLength, read(tail)];
  };
  // Under the limit or at it, all of the text.
  expect(scan("abcdefg")).toEqual(["abcdefg", 0, ""]);
  expect(scan("abcdefgh")).toEqual(["abcdefgh", 0, ""]);
  expect(scan("a\r\rb\rc")).toEqual(["a<\\r\\r>b<\\r>c", 0, ""]);
  // Over it, the beginning and the end, which together are as long as the limit.
  expect(scan("abcdefghi")).toEqual(["abcde", 1, "ghi"]);
  expect(scan("abcdefghijklmnop sh x")).toEqual(["abcde", 13, "h x"]);
  // Neither cut falls inside a code point.
  expect(scan("abcd\u{1F469}fgh")).toEqual(["abcd", 2, "fgh"]);
  expect(scan("abcdefg\u{1F469}h")).toEqual(["abcde", 2, "\u{1F469}h"]);
  expect(scan("abcdef\u{1F469}hi")).toEqual(["abcde", 3, "hi"]);
  // Characters in the end are named like those in the beginning, and its runs are the last ones.
  expect(scan("abcdefg\r‮")).toEqual(["abcde", 1, "g<\\rU+202E>"]);
  expect(scan("abcdefg\ra\r")).toEqual(["abcde", 3, "a<\\r>"]);
  // Past the runs of the beginning, the text up to the next run and then the end.
  expect(scan("\ra\rb\rcde")).toEqual(["<\\r>a<\\r>b", 1, "cde"]);
  // An end that starts where the beginning stopped leaves nothing out, so the text is whole.
  expect(scan("a\rb\rc\rd")).toEqual(["a<\\r>b<\\r>c<\\r>d", 0, ""]);

  // Whatever the length, the two parts are the two ends of the text and no code point is split.
  const unit = "a\u{1F469}bc\u{1F4BB}";
  for (let length = 0; length <= 3 * unit.length; length += 1) {
    const text = unit
      .repeat(3)
      .slice(0, length)
      .replace(/[\uD800-\uDBFF]$/, "");
    const { parts, tail, shownLength, hiddenLength } = approvalTextParts(text, limit);
    expect(read(parts)).toBe(text.slice(0, shownLength));
    expect(read(tail)).toBe(hiddenLength > 0 ? text.slice(shownLength + hiddenLength) : "");
    expect(hiddenLength > 0).toBe(text.length > limit.length);
    expect(`${read(parts)}|${read(tail)}`).not.toMatch(/\p{Cs}/u);
  }
});
