import type {
  OrchestratorMcpThreadListOutput,
  OrchestratorMcpThreadListResult,
  OrchestratorMcpThreadReadInput,
  OrchestratorMcpThreadReadOutput,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadTakeoverOutput,
  OrchestratorMcpThreadTakeoverResult,
} from "@t3tools/contracts";

// Agents re-read every tool result on each later turn, so the defaults carry only what they act on.

export function compactThreadList(result: OrchestratorMcpThreadListResult) {
  return {
    ...result,
    threads: result.threads.map((thread) => ({
      threadId: thread.threadId,
      title: thread.title,
      ...(thread.link === undefined ? {} : { link: thread.link }),
      status: thread.status,
      settled: thread.settled,
      providerInstanceId: thread.providerInstanceId,
      model: thread.model,
      parentThreadId: thread.parentThreadId,
      updatedAt: thread.updatedAt,
    })),
  } satisfies OrchestratorMcpThreadListOutput;
}

export function compactThreadRead(
  result: OrchestratorMcpThreadReadResult,
  input: Pick<OrchestratorMcpThreadReadInput, "runLimit">,
) {
  const { thread, recentRuns, ...page } = result;
  return {
    ...page,
    thread: {
      threadId: thread.threadId,
      title: thread.title,
      ...(thread.link === undefined ? {} : { link: thread.link }),
      status: thread.status,
      activeRunId: thread.activeRunId,
      providerInstanceId: thread.providerInstanceId,
      model: thread.model,
      settled: thread.settled,
      parentThreadId: thread.parentThreadId,
      pendingRequestCount: thread.pendingRequestCount,
      updatedAt: thread.updatedAt,
    },
    ...(input.runLimit === undefined ? {} : { recentRuns }),
  } satisfies OrchestratorMcpThreadReadOutput;
}

export function compactThreadTakeover(
  result: OrchestratorMcpThreadTakeoverResult,
  liveChildThreadIds: ReadonlySet<string>,
) {
  return {
    transferId: result.transferId,
    state: result.state,
    migratedCount: result.migrated.length,
    running: result.migrated.filter((child) => liveChildThreadIds.has(child.childThreadId)),
    alreadyDeliveredToPredecessor: result.alreadyDeliveredToPredecessor,
    notMigrated: result.notMigrated,
  } satisfies OrchestratorMcpThreadTakeoverOutput;
}
