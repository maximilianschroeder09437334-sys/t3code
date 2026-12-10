import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";

type ReportedTurn = Pick<OrchestrationV2ProviderTurn, "id" | "runAttemptId" | "turnTokenUsage">;

/** Only the main-agent turns supplied by the loaded projection; this is not a billing total. */
export function summarizeLoadedThreadTokens(turns: readonly ReportedTurn[]) {
  const latest = new Map(turns.map((turn) => [turn.id, turn] as const));
  let input: number | null = null;
  let output: number | null = null;
  let missing = 0;
  let reported = 0;
  for (const turn of latest.values()) {
    if (turn.runAttemptId === null) continue;
    const usage = turn.turnTokenUsage;
    if (!usage || usage.usageStatus !== "complete") missing++;
    if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) continue;
    reported++;
    if (usage.inputTokens !== undefined) input = (input ?? 0) + usage.inputTokens;
    if (usage.outputTokens !== undefined) output = (output ?? 0) + usage.outputTokens;
  }
  return { input, output, reported, missing };
}
