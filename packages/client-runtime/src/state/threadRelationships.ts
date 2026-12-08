import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export type ThreadRelationshipKind = "parent" | "fork" | "subagent" | "transfer";

export interface ThreadRelationshipNode {
  readonly threadId: ThreadId;
  readonly thread: OrchestrationV2ThreadShell | null;
  readonly missing: boolean;
  readonly pendingSubagents?: number;
}

export interface ThreadRelationshipEdge {
  readonly sourceThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly kind: ThreadRelationshipKind;
  readonly status: string | null;
  readonly completionPending?: boolean;
}

export interface ThreadRelationshipGraph {
  readonly nodes: ReadonlyMap<ThreadId, ThreadRelationshipNode>;
  readonly edges: ReadonlyArray<ThreadRelationshipEdge>;
}

export interface ThreadRelationshipWalkRow {
  readonly threadId: ThreadId;
  readonly fromThreadId: ThreadId;
  readonly depth: number;
  readonly edge: ThreadRelationshipEdge;
}

export function resolveMergeBackTargetThreadId(
  projection: Pick<OrchestrationV2ThreadProjection, "thread"> | null,
): ThreadId | null {
  if (projection?.thread.lineage.relationshipToParent !== "fork") return null;
  return projection.thread.forkedFrom?.type === "run"
    ? projection.thread.forkedFrom.threadId
    : projection.thread.lineage.parentThreadId;
}

function edgeKey(edge: ThreadRelationshipEdge): string {
  return `${edge.sourceThreadId}\u001f${edge.targetThreadId}\u001f${edge.kind}`;
}

export function deriveThreadRelationshipGraph(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly projection: OrchestrationV2ThreadProjection | null;
}): ThreadRelationshipGraph {
  const threadsById = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const thread of input.threads) {
    // Callers order shells from most to least authoritative. In particular,
    // live shells precede archived snapshots, which may still contain a stale
    // copy during archive refresh.
    if (!threadsById.has(thread.id)) {
      threadsById.set(thread.id, thread);
    }
  }
  const threads = [...threadsById.values()];
  const nodes = new Map<ThreadId, ThreadRelationshipNode>(
    threads.map((thread) => [thread.id, { threadId: thread.id, thread, missing: false }]),
  );
  const edgesByKey = new Map<string, ThreadRelationshipEdge>();
  const ensureNode = (threadId: ThreadId) => {
    if (!nodes.has(threadId)) {
      nodes.set(threadId, { threadId, thread: null, missing: true });
    }
  };
  const addEdge = (edge: ThreadRelationshipEdge) => {
    ensureNode(edge.sourceThreadId);
    ensureNode(edge.targetThreadId);
    edgesByKey.set(
      edgeKey(edge),
      edge.kind === "subagent" && edge.status === "rolled_back"
        ? { ...edge, status: "interrupted" }
        : edge,
    );
  };

  const selectedThread = input.projection?.thread;
  const lineageThreads =
    selectedThread !== undefined && !threadsById.has(selectedThread.id)
      ? [...threads, { ...selectedThread, activityRunStatus: null, status: null }]
      : threads;
  for (const thread of lineageThreads) {
    const parentThreadId =
      thread.forkedFrom?.type === "run"
        ? thread.forkedFrom.threadId
        : thread.lineage.parentThreadId;
    if (parentThreadId === null) continue;
    addEdge({
      sourceThreadId: parentThreadId,
      targetThreadId: thread.id,
      kind: thread.lineage.relationshipToParent === "subagent" ? "subagent" : "fork",
      status: thread.activityRunStatus ?? thread.status,
    });
  }

  if (input.projection !== null) {
    const ownerThreadId = input.projection.thread.id;
    for (const subagent of input.projection.subagents) {
      if (subagent.childThreadId === null) continue;
      const child = threadsById.get(subagent.childThreadId);
      addEdge({
        sourceThreadId: ownerThreadId,
        targetThreadId: subagent.childThreadId,
        kind: "subagent",
        completionPending:
          subagent.completionDelivery?.state === "pending" ||
          subagent.completionDelivery?.state === "claimed",
        status:
          child?.activityRunStatus ??
          (child?.latestRunId != null && !isOrchestrationV2WorkActive(subagent.status)
            ? child.status
            : subagent.status),
      });
    }
    for (const transfer of input.projection.contextTransfers) {
      if (transfer.sourceThreadId === transfer.targetThreadId) continue;
      addEdge({
        sourceThreadId: transfer.sourceThreadId,
        targetThreadId: transfer.targetThreadId,
        kind: "transfer",
        status: transfer.status,
      });
    }
  }

  if (input.projection !== null) {
    const owner = nodes.get(input.projection.thread.id);
    if (owner)
      nodes.set(owner.threadId, {
        ...owner,
        pendingSubagents: input.projection.subagents.filter(
          (task) => task.childThreadId === null && isOrchestrationV2WorkActive(task.status),
        ).length,
      });
  }
  return { nodes, edges: [...edgesByKey.values()] };
}

export function immediateThreadRelationships(
  graph: ThreadRelationshipGraph,
  threadId: ThreadId,
): ReadonlyArray<ThreadRelationshipWalkRow> {
  const visited = new Set<ThreadId>();
  const rows: ThreadRelationshipWalkRow[] = [];

  for (const edge of graph.edges) {
    const relatedId =
      edge.sourceThreadId === threadId
        ? edge.targetThreadId
        : edge.targetThreadId === threadId
          ? edge.sourceThreadId
          : null;
    if (relatedId === null || visited.has(relatedId)) continue;
    visited.add(relatedId);
    rows.push({ threadId: relatedId, fromThreadId: threadId, depth: 1, edge });
  }

  return rows;
}

export function isParentThreadRelationship(
  edge: ThreadRelationshipEdge,
  currentThreadId: ThreadId,
): boolean {
  return edge.kind !== "transfer" && edge.targetThreadId === currentThreadId;
}

export function threadRelationshipRowStatus(
  graph: ThreadRelationshipGraph,
  row: Pick<ThreadRelationshipWalkRow, "threadId" | "edge">,
): string | null {
  if (row.edge.kind === "transfer" || row.threadId === row.edge.targetThreadId) {
    return row.edge.status;
  }
  const thread = graph.nodes.get(row.threadId)?.thread;
  return thread?.activityRunStatus ?? thread?.status ?? null;
}

function threadCreatedAtMillis(node: ThreadRelationshipNode | undefined): number | null {
  const createdAt: unknown = node?.thread?.createdAt;
  if (!DateTime.isDateTime(createdAt)) return null;
  const millis = DateTime.toEpochMillis(createdAt);
  return Number.isFinite(millis) ? millis : null;
}

/**
 * Web pins the parent and distinct merge-back target before newest-created-first ordering.
 * Mobile does not share this exception; do not reuse it as the canonical relationship order.
 */
export function orderWebThreadLineageRows(input: {
  readonly graph: ThreadRelationshipGraph;
  readonly rows: ReadonlyArray<ThreadRelationshipWalkRow>;
  readonly currentThreadId: ThreadId;
  readonly mergeTargetThreadId: ThreadId | null;
}): ReadonlyArray<ThreadRelationshipWalkRow> {
  const pinRank = (row: ThreadRelationshipWalkRow): number => {
    if (isParentThreadRelationship(row.edge, input.currentThreadId)) return 0;
    if (row.threadId === input.mergeTargetThreadId) return 1;
    return 2;
  };

  return [...input.rows].sort((left, right) => {
    const rankDelta = pinRank(left) - pinRank(right);
    if (rankDelta !== 0) return rankDelta;
    const leftCreatedAt = threadCreatedAtMillis(input.graph.nodes.get(left.threadId));
    const rightCreatedAt = threadCreatedAtMillis(input.graph.nodes.get(right.threadId));
    if (leftCreatedAt !== rightCreatedAt) {
      if (leftCreatedAt === null) return 1;
      if (rightCreatedAt === null) return -1;
      return rightCreatedAt - leftCreatedAt;
    }
    return left.threadId < right.threadId ? -1 : left.threadId > right.threadId ? 1 : 0;
  });
}

export interface ThreadLineageWork {
  readonly running: boolean;
  readonly waiting: boolean;
  readonly descendantCount: number;
  readonly completionPending: boolean;
  readonly unknown: boolean;
  readonly active: boolean;
  readonly label: string | null;
}

// Shell lineage has one owner per thread; ignore duplicate edges and break malformed cycles.
export function deriveThreadLineageWork(
  graph: ThreadRelationshipGraph,
): ReadonlyMap<ThreadId, ThreadLineageWork> {
  const children = new Map<ThreadId, ThreadId[]>();
  const incoming = new Map<ThreadId, ThreadRelationshipEdge>();
  for (const edge of graph.edges) {
    if (edge.kind !== "subagent" || incoming.has(edge.targetThreadId)) continue;
    incoming.set(edge.targetThreadId, edge);
    const list = children.get(edge.sourceThreadId) ?? [];
    list.push(edge.targetThreadId);
    children.set(edge.sourceThreadId, list);
  }
  const result = new Map<ThreadId, ThreadLineageWork>();
  const visiting = new Set<ThreadId>();
  for (const id of graph.nodes.keys()) {
    const stack: Array<{ id: ThreadId; exit: boolean }> = [{ id, exit: false }];
    while (stack.length) {
      const frame = stack.pop()!;
      if (result.has(frame.id)) continue;
      if (!frame.exit) {
        if (visiting.has(frame.id)) continue;
        visiting.add(frame.id);
        stack.push({ id: frame.id, exit: true });
        for (const child of children.get(frame.id) ?? []) {
          if (!visiting.has(child)) stack.push({ id: child, exit: false });
        }
        continue;
      }
      const node = graph.nodes.get(frame.id);
      const thread = node?.thread;
      const status = thread?.activityRunStatus ?? thread?.status ?? incoming.get(frame.id)?.status;
      const stopped = thread?.latestRunStopRequested === true;
      const request = thread?.pendingRuntimeRequest;
      const blocked =
        request != null &&
        request.blocking !== false &&
        ["running", "starting", "preparing", "waiting"].includes(status ?? "");
      const running =
        !stopped && !blocked && ["running", "starting", "preparing"].includes(status ?? "");
      const waiting =
        !stopped && (blocked || ["waiting", "pending", "queued"].includes(status ?? ""));
      let descendantCount = node?.pendingSubagents ?? 0;
      let unknown = node?.missing === true || status == null;
      let completionPending = incoming.get(frame.id)?.completionPending === true;
      for (const child of children.get(frame.id) ?? []) {
        const work = result.get(child);
        if (!work) {
          unknown = true;
          continue;
        }
        descendantCount += work.descendantCount + (work.running || work.waiting ? 1 : 0);
        completionPending ||= work.completionPending;
        unknown ||= work.unknown;
      }
      const active = running || waiting || descendantCount > 0 || completionPending;
      const blockingLabel =
        waiting && blocked
          ? request?.kind === "permission"
            ? "Awaiting approval"
            : request?.kind === "user_input"
              ? "Awaiting input"
              : "Waiting"
          : null;
      const label =
        blockingLabel ??
        (running
          ? descendantCount > 0
            ? `Running · ${descendantCount} subagents`
            : "Running"
          : descendantCount > 0
            ? "Waiting on subagents"
            : completionPending
              ? "Awaiting result delivery"
              : waiting
                ? request?.kind === "permission"
                  ? "Awaiting approval"
                  : request?.kind === "user_input"
                    ? "Awaiting input"
                    : "Waiting"
                : unknown
                  ? "Status unavailable"
                  : null);
      result.set(frame.id, {
        running,
        waiting,
        descendantCount,
        completionPending,
        unknown,
        active,
        label,
      });
      visiting.delete(frame.id);
    }
  }
  return result;
}

export function activeThreadLineageRows(
  graph: ThreadRelationshipGraph,
  threadId: ThreadId,
  work: ReadonlyMap<ThreadId, ThreadLineageWork>,
): ReadonlyArray<ThreadRelationshipWalkRow> {
  const children = new Map<ThreadId, ThreadRelationshipEdge[]>();
  const incoming = new Map<ThreadId, ThreadRelationshipEdge>();
  for (const edge of graph.edges) {
    if (edge.kind !== "subagent") continue;
    if (!incoming.has(edge.targetThreadId)) incoming.set(edge.targetThreadId, edge);
    const list = children.get(edge.sourceThreadId) ?? [];
    list.push(edge);
    children.set(edge.sourceThreadId, list);
  }
  const rows: ThreadRelationshipWalkRow[] = [];
  const visited = new Set<ThreadId>([threadId]);
  let ancestor = threadId;
  let depth = 0;
  while (incoming.has(ancestor)) {
    const edge = incoming.get(ancestor)!;
    if (visited.has(edge.sourceThreadId)) break;
    visited.add(edge.sourceThreadId);
    if (work.get(edge.sourceThreadId)?.active)
      rows.push({
        threadId: edge.sourceThreadId,
        fromThreadId: ancestor,
        depth: ++depth,
        edge,
      });
    ancestor = edge.sourceThreadId;
  }
  const stack = [{ id: threadId, depth: 0 }];
  while (stack.length) {
    const parent = stack.pop()!;
    for (const edge of children.get(parent.id) ?? []) {
      if (visited.has(edge.targetThreadId)) continue;
      visited.add(edge.targetThreadId);
      if (!work.get(edge.targetThreadId)?.active) continue;
      rows.push({
        threadId: edge.targetThreadId,
        fromThreadId: parent.id,
        depth: parent.depth + 1,
        edge,
      });
      stack.push({ id: edge.targetThreadId, depth: parent.depth + 1 });
    }
  }
  return rows;
}
