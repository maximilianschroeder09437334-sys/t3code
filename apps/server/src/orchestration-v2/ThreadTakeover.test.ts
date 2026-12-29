import * as DateTime from "effect/DateTime";
import * as ThreadTakeover from "./ThreadTakeover.ts";
import { assert, it } from "@effect/vitest";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";

const now = DateTime.makeUnsafe(60_000);
const predecessorId = ThreadId.make("thread:predecessor");
const successorId = ThreadId.make("thread:successor");
const launchCommandId = CommandId.make("mcp:launch:successor");

type Relations = Parameters<typeof ThreadTakeover.admitTakeover>[0]["predecessor"];
const thread = (id: ThreadId, overrides: Partial<OrchestrationV2AppThread> = {}): Relations => ({
  id,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  archivedAt: null,
  deletedAt: null,
  ...overrides,
});
const predecessor = thread(predecessorId);
const successor = thread(successorId, {
  launchedBy: { threadId: predecessorId, commandId: launchCommandId, at: DateTime.makeUnsafe(0) },
});
const admit = (input: Partial<Parameters<typeof ThreadTakeover.admitTakeover>[0]> = {}) =>
  ThreadTakeover.admitTakeover({ predecessor, successor, now, predecessorUpstream: [], ...input });
const attempt = (
  threadId: ThreadId,
  state: "attempting" | "effective" | "timed_out",
  deadlineMs: number,
) => ({
  continuedBy: {
    threadId,
    transferId: "transfer",
    attempt: 1,
    state,
    deadlineAt: DateTime.makeUnsafe(deadlineMs),
  },
});

it("admits a successor that its predecessor launched, with a transfer id stable across restarts", () => {
  const admitted = admit();
  assert.deepEqual(admitted, {
    ok: true,
    transferId: ThreadTakeover.takeoverTransferId(predecessorId, successorId, launchCommandId),
  });
  // A restart recomputes the same id from durable state; another launch names another transfer.
  assert.deepEqual(admit(), admitted);
  assert.notEqual(
    ThreadTakeover.takeoverTransferId(predecessorId, successorId, "mcp:launch:other"),
    admitted.ok ? admitted.transferId : "",
  );
});

it("refuses a successor the predecessor did not launch as unproven", () => {
  // A user- or third-thread-created successor has no launcher, or another one, even after P sent to it.
  for (const launchedBy of [
    undefined,
    { threadId: ThreadId.make("thread:q"), commandId: launchCommandId, at: now },
  ])
    assert.include(admit({ successor: thread(successorId, launchedBy ? { launchedBy } : {}) }), {
      ok: false,
      code: "takeover_unproven",
    });
});

it("admits a coordinator-launched successor by its successorOf link, keyed by that launch", () => {
  const succeedsCommandId = CommandId.make("mcp:launch:by-coordinator");
  const coordinated = thread(successorId, {
    launchedBy: {
      threadId: ThreadId.make("thread:coordinator"),
      commandId: succeedsCommandId,
      at: now,
    },
    succeeds: { threadId: predecessorId, commandId: succeedsCommandId, at: now },
  });
  assert.deepEqual(admit({ successor: coordinated }), {
    ok: true,
    transferId: ThreadTakeover.takeoverTransferId(predecessorId, successorId, succeedsCommandId),
  });
  assert.equal(ThreadTakeover.successorPredecessorId(coordinated), predecessorId);
});

it("admits successorOf only for the caller, a thread it launched, or a thread it owns", () => {
  const caller = ThreadId.make("thread:caller");
  const reject = (
    candidate: Parameters<typeof ThreadTakeover.successorOfRejection>[0]["predecessor"],
    callerThreadId: ThreadId | null = caller,
  ) =>
    ThreadTakeover.successorOfRejection({
      callerThreadId: callerThreadId ?? undefined,
      successorThreadId: successorId,
      predecessor: candidate,
    });
  assert.isNull(reject(thread(caller)));
  assert.isNull(
    reject(
      thread(predecessorId, {
        launchedBy: { threadId: caller, commandId: launchCommandId, at: now },
      }),
    ),
  );
  assert.isNull(reject(thread(predecessorId, { ownership: { ownerThreadId: caller } as never })));
  assert.isNull(
    reject(
      thread(predecessorId, {
        lineage: { rootThreadId: caller, parentThreadId: caller, relationshipToParent: "subagent" },
      }),
    ),
  );
  for (const refused of [
    reject(predecessor),
    reject(thread(caller), null),
    reject(null),
    reject(thread(successorId)),
    reject(thread(caller, { archivedAt: now })),
    reject(thread(caller, { deletedAt: now })),
    ThreadTakeover.successorOfRejection({
      callerThreadId: caller,
      successorThreadId: successorId,
      predecessor: thread(caller),
      liveSuccessorThreadId: ThreadId.make("thread:earlier-successor"),
    }),
  ])
    assert.isString(refused);
});

it.each([
  [
    "a subagent successor",
    {
      successor: {
        ...successor,
        lineage: {
          rootThreadId: predecessorId,
          parentThreadId: predecessorId,
          relationshipToParent: "subagent" as const,
        },
      },
    },
  ],
  [
    "a side chat predecessor",
    { predecessor: { ...predecessor, lineage: { ...predecessor.lineage, sideChat: true } } },
  ],
  ["an archived predecessor", { predecessor: { ...predecessor, archivedAt: now } }],
  ["a deleted successor", { successor: { ...successor, deletedAt: now } }],
  [
    "a successor that already continues another thread",
    {
      successor: {
        ...successor,
        continues: { threadId: ThreadId.make("thread:other"), transferId: "t", at: now },
      },
    },
  ],
  ["a continues cycle", { predecessorUpstream: [ThreadId.make("thread:x"), successorId] }],
])("refuses %s", (_name, input) => {
  assert.include(admit(input), { ok: false, code: "takeover_invalid" });
});

it("refuses a thread taking over itself", () => {
  const self = thread(predecessorId, {
    launchedBy: { threadId: predecessorId, commandId: launchCommandId, at: now },
  });
  assert.include(admit({ predecessor: self, successor: self }), {
    ok: false,
    code: "takeover_invalid",
  });
});

it("refuses a predecessor another successor took over or is taking over, until its attempt expires", () => {
  const other = ThreadId.make("thread:other-successor");
  for (const record of [attempt(other, "effective", 0), attempt(other, "attempting", 120_000)])
    assert.include(admit({ predecessor: { ...predecessor, ...record } }), {
      ok: false,
      code: "takeover_conflict",
    });
  for (const record of [
    attempt(other, "timed_out", 120_000),
    attempt(other, "attempting", 30_000),
    attempt(successorId, "attempting", 120_000),
  ])
    assert.isTrue(admit({ predecessor: { ...predecessor, ...record } }).ok);
});

it("names a predecessor to take over automatically only for a successorOf launch", () => {
  assert.isUndefined(ThreadTakeover.successorPredecessorId(successor), "a plain launch names none");
  const succeeds = {
    threadId: predecessorId,
    commandId: launchCommandId,
    at: DateTime.makeUnsafe(0),
  };
  assert.equal(
    ThreadTakeover.successorPredecessorId(thread(successorId, { succeeds })),
    predecessorId,
  );
});

// The old bug: a plain launch of B by A took A's children. A takes them back through the reclaim:
// B (the "predecessor") continues A (the "successor", the caller), and B never succeeded A.
const tookOver = (overrides: Partial<OrchestrationV2AppThread> = {}) => ({
  taken: thread(predecessorId, {
    continues: { threadId: successorId, transferId: "transfer", at: now },
    ...overrides,
  }),
  caller: thread(successorId, {
    continuedBy: { ...attempt(predecessorId, "effective", 0).continuedBy, attempt: 1 },
  }),
});

it("admits a reclaim by the thread whose children a non-successor took, past the cycle guard", () => {
  const { taken, caller } = tookOver();
  const admitted = ThreadTakeover.admitTakeover({
    predecessor: taken,
    successor: caller,
    now,
    predecessorUpstream: [successorId],
  });
  assert.deepEqual(admitted, {
    ok: true,
    transferId: ThreadTakeover.takeoverTransferId(predecessorId, successorId, "reclaim:transfer"),
    reclaim: { fromTransferId: "transfer" },
  });
});

it("refuses a reclaim of a real successor, of a stranger, and of a takeover from another thread", () => {
  const reclaim = (input: { taken: Relations; caller: Relations }) =>
    ThreadTakeover.admitTakeover({
      predecessor: input.taken,
      successor: input.caller,
      now,
      predecessorUpstream: [successorId],
    });
  const real = tookOver({
    succeeds: { threadId: successorId, commandId: launchCommandId, at: DateTime.makeUnsafe(0) },
  });
  assert.include(reclaim(real), { ok: false });
  // A third thread that never launched or lost anything to the thread stays refused.
  const stranger = thread(ThreadId.make("thread:stranger"));
  assert.include(reclaim({ taken: tookOver().taken, caller: stranger }), {
    ok: false,
    code: "takeover_unproven",
  });
  // The takeover record must be the very one both threads name and must be effective.
  const mismatched = tookOver();
  assert.include(
    reclaim({
      taken: mismatched.taken,
      caller: thread(successorId, { ...attempt(predecessorId, "attempting", 1_000_000) }),
    }),
    { ok: false, code: "takeover_unproven" },
  );
  // Without a reclaim, a thread that the caller's own successor continues is still a cycle.
  assert.include(
    ThreadTakeover.admitTakeover({
      predecessor,
      successor,
      now,
      predecessorUpstream: [successorId],
    }),
    { ok: false, code: "takeover_invalid" },
  );
});
