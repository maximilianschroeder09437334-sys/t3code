import * as DateTime from "effect/DateTime";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { formatDuration, formatLiveDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { mSource } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";
import { formatSubagentHistoryTime } from "@t3tools/client-runtime/state/threadHistoryTime";

export function subagentCardElapsed(
  agents: ReadonlyArray<Pick<OrchestrationV2Subagent, "status" | "startedAt" | "completedAt">>,
  nowMs: number,
  resolve: MessageResolver = mSource,
  locale: string | undefined,
): string | null {
  const starts = agents.flatMap((agent) =>
    agent.startedAt ? [DateTime.toEpochMillis(agent.startedAt)] : [],
  );
  if (starts.length === 0) return null;
  const live = agents.some((agent) => isActiveSubagentStatus(agent.status));
  if (!live && agents.some((agent) => agent.completedAt === null)) return null;
  const ends = agents.flatMap((agent) =>
    agent.completedAt ? [DateTime.toEpochMillis(agent.completedAt)] : [],
  );
  const duration = (live ? nowMs : Math.max(...ends)) - Math.min(...starts);
  if (live) return formatLiveDuration(duration, resolve, locale);
  return duration > 0 ? formatDuration(duration, resolve) : null;
}

/** When a subagent finished (or started, while it runs) as a 12-hour date and time (D578). */
export function subagentCardHistoryTime(
  agent: Pick<OrchestrationV2Subagent, "startedAt" | "completedAt">,
  nowMs: number,
  resolve: MessageResolver = mSource,
): string | null {
  return formatSubagentHistoryTime(
    {
      startedAt: agent.startedAt ? DateTime.formatIso(agent.startedAt) : null,
      completedAt: agent.completedAt ? DateTime.formatIso(agent.completedAt) : null,
    },
    new Date(nowMs).toISOString(),
    undefined,
    resolve,
  );
}
