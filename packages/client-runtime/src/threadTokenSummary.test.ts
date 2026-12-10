import { describe, expect, it } from "vite-plus/test";
import { ProviderTurnId, RunAttemptId } from "@t3tools/contracts";
import { summarizeLoadedThreadTokens } from "./threadTokenSummary";

const turn = (id: string, usage?: { inputTokens: number; outputTokens: number }) => ({
  id: ProviderTurnId.make(id),
  runAttemptId: RunAttemptId.make(`attempt-${id}`),
  ...(usage
    ? {
        turnTokenUsage: {
          usageScope: "main_agent" as const,
          usageStatus: "complete" as const,
          hasSubagents: false,
          ...usage,
        },
      }
    : {}),
});

describe("loaded thread token summary", () => {
  it("sums main-agent input and output without double-counting repeated turns or children", () => {
    const child = { ...turn("child", { inputTokens: 200, outputTokens: 40 }), runAttemptId: null };
    expect(
      summarizeLoadedThreadTokens([
        turn("one", { inputTokens: 10, outputTokens: 3 }),
        turn("two", { inputTokens: 7, outputTokens: 2 }),
        turn("one", { inputTokens: 12, outputTokens: 4 }),
        child,
      ]),
    ).toEqual({ input: 19, output: 6, reported: 2, missing: 0 });
  });
  it("keeps missing values unknown and reports partial turns", () => {
    const partial = {
      id: ProviderTurnId.make("partial"),
      runAttemptId: RunAttemptId.make("a"),
      turnTokenUsage: {
        usageScope: "main_agent" as const,
        usageStatus: "partial" as const,
        hasSubagents: true,
        inputTokens: 5,
      },
    };
    expect(summarizeLoadedThreadTokens([turn("missing"), partial])).toEqual({
      input: 5,
      output: null,
      reported: 1,
      missing: 2,
    });
    expect(summarizeLoadedThreadTokens([turn("none")])).toEqual({
      input: null,
      output: null,
      reported: 0,
      missing: 1,
    });
  });
});
