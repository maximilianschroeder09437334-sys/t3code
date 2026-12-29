import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ChatUsage, ChatUsageTotals } from "@t3tools/contracts/chatUsage";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import { describe, expect, it } from "vite-plus/test";
import { chatUsageHint, chatUsageInput, chatUsageRows } from "./chatUsage.ts";

const totals = (totalTokens: number): ChatUsageTotals => ({
  inputTokens: totalTokens,
  cachedInputTokens: 0,
  outputTokens: 0,
  totalTokens,
  turns: 1,
  unreportedTurns: 0,
});

const usage = (threads: ChatUsage["threads"], projects: ChatUsage["projects"]): ChatUsage => ({
  readAt: "2026-12-05T00:00:00.000Z",
  threads,
  threadCount: threads.length,
  projects,
  models: [],
});

const local = {
  environmentId: EnvironmentId.make("env-a"),
  label: "This PC",
  usage: usage(
    [
      { threadId: "t1", projectId: "p1", title: "Refactor", totals: totals(300) },
      { threadId: "t2", projectId: "p1", title: "", totals: totals(100) },
    ],
    [{ projectId: "p1", title: "Alpha", threads: 2, totals: totals(400) }],
  ),
};
const remote = {
  environmentId: EnvironmentId.make("env-b"),
  label: "Laptop",
  usage: usage(
    [{ threadId: "t1", projectId: "p9", title: "Other", totals: totals(350) }],
    [{ projectId: "p9", title: "Beta", threads: 1, totals: totals(350) }],
  ),
};

describe("chatUsageRows", () => {
  it("lists chats with their project, largest first, and no environment for one source", () => {
    expect(chatUsageRows([local], "chat").map((row) => [row.title, row.detail])).toEqual([
      ["Refactor", "Alpha"],
      ["Untitled chat", "Alpha"],
    ]);
  });

  it("merges environments, keeping same chat ids apart and naming the environment", () => {
    const rows = chatUsageRows([local, remote], "chat");
    expect(rows.map((row) => [row.key, row.detail])).toEqual([
      ["env-b:t1", "Beta · Laptop"],
      ["env-a:t1", "Alpha · This PC"],
      ["env-a:t2", "Alpha · This PC"],
    ]);
  });

  it("names the budget each row is set against, none for the usage no chat includes", () => {
    const part = {
      ...local,
      usage: { ...local.usage, other: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
    };
    expect(chatUsageRows([part], "chat").map((row) => row.budget)).toEqual([
      { environmentId: local.environmentId, scope: "thread", id: "t1" },
      { environmentId: local.environmentId, scope: "thread", id: "t2" },
      null,
    ]);
    expect(chatUsageRows([part], "project").map((row) => row.budget)).toEqual([
      { environmentId: local.environmentId, scope: "project", id: "p1" },
      null,
    ]);
  });

  it("marks deleted chats and adds the usage no chat includes", () => {
    const part = {
      ...local,
      usage: {
        ...local.usage,
        threads: [{ ...local.usage.threads[0]!, deleted: true }, local.usage.threads[1]!],
        other: { inputTokens: 150, outputTokens: 50, totalTokens: 200 },
      },
    };
    expect(
      chatUsageRows([part], "chat").map((row) => [row.title, row.deleted, row.other, row.detail]),
    ).toEqual([
      ["Refactor", true, false, "Alpha"],
      ["Other (compaction, subagents)", false, true, ""],
      ["Untitled chat", false, false, "Alpha"],
    ]);
  });

  it("says how many chats the server left out", () => {
    expect(chatUsageHint([local])).toBeNull();
    const capped = { ...local, usage: { ...local.usage, threadCount: 9 } };
    expect(chatUsageHint([capped, remote])).toBe("Showing top 3 of 10 chats by tokens.");
  });

  it("ranks priced rows by cost and gives each its share of the period's cost", () => {
    const priced = (totalTokens: number, costUsd?: number): ChatUsageTotals => ({
      ...totals(totalTokens),
      ...(costUsd === undefined ? {} : { costUsd }),
    });
    const part = {
      ...local,
      usage: {
        ...usage(
          [
            { threadId: "big", projectId: "p1", title: "Cached", totals: priced(900, 1) },
            { threadId: "dear", projectId: "p1", title: "Dear", totals: priced(100, 3) },
            { threadId: "free", projectId: "p1", title: "Unpriced", totals: priced(500) },
          ],
          [{ projectId: "p1", title: "Alpha", threads: 3, totals: priced(1500, 4) }],
        ),
        threadCount: 9,
      },
    };
    expect(chatUsageRows([part], "chat").map((row) => [row.title, row.share])).toEqual([
      ["Dear", 0.75],
      ["Cached", 0.25],
      ["Unpriced", null],
    ]);
    expect(chatUsageRows([part], "project").map((row) => row.share)).toEqual([1]);
    expect(chatUsageHint([part])).toBe("Showing top 3 of 9 chats by cost.");
  });

  it("lists projects with their chat count", () => {
    expect(chatUsageRows([local, remote], "project").map((row) => [row.title, row.detail])).toEqual(
      [
        ["Alpha", "2 chats · This PC"],
        ["Beta", "1 chat · Laptop"],
      ],
    );
  });
});

const day = (value: string) => value as UsageSummaryInput["sinceDay"];

describe("chatUsageInput", () => {
  it("ends the range at local midnight after the last day", () => {
    const input = chatUsageInput({
      sinceDay: day("2026-11-30"),
      untilDay: day("2026-12-02"),
      timeZone: "UTC",
    });
    // oxlint-disable-next-line effecttsgo/global-date -- wall-clock Date for display, comparison or a fixed instant
    expect(input.sinceTime).toBe(new Date("2026-11-30T00:00:00").toISOString());
    // oxlint-disable-next-line effecttsgo/global-date -- wall-clock Date for display, comparison or a fixed instant
    expect(input.untilTime).toBe(new Date("2026-12-03T00:00:00").toISOString());
  });

  it("keeps an explicit hour window", () => {
    const input = chatUsageInput({
      sinceDay: day("2026-12-01"),
      untilDay: day("2026-12-01"),
      timeZone: "UTC",
      sinceTime: "2026-12-01T05:00:00.000Z",
      untilTime: "2026-12-01T10:00:00.000Z",
    });
    expect(input.untilTime).toBe("2026-12-01T10:00:00.000Z");
  });
});
