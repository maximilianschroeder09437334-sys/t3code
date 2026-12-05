import { DEFAULT_SERVER_SETTINGS, ServerSettings, type ChatUsage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  budgetStatus,
  parseTokenLimit,
  usageBudgetInput,
  usageBudgetKey,
  usageBudgetTotal,
} from "./usageBudget.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);

describe("budgetStatus", () => {
  it("warns at 80% and again at 100%, never earlier", () => {
    expect(budgetStatus(799, 1000)).toEqual({ ratio: 0.799, level: "ok" });
    expect(budgetStatus(800, 1000).level).toBe("near");
    expect(budgetStatus(999, 1000).level).toBe("near");
    expect(budgetStatus(1000, 1000).level).toBe("over");
    expect(budgetStatus(2500, 1000)).toEqual({ ratio: 2.5, level: "over" });
  });
});

describe("parseTokenLimit", () => {
  it("reads plain numbers and k/M suffixes", () => {
    expect(parseTokenLimit("250000")).toBe(250_000);
    expect(parseTokenLimit(" 500k ")).toBe(500_000);
    expect(parseTokenLimit("1.5M")).toBe(1_500_000);
    expect(parseTokenLimit("1,000")).toBe(1000);
    expect(parseTokenLimit("0")).toBeNull();
    expect(parseTokenLimit("abc")).toBeNull();
    expect(parseTokenLimit("")).toBeNull();
  });
});

describe("usage budget reads", () => {
  it("reads a thread's whole history and a project's last 7 days from the hour", () => {
    const now = Date.parse("2026-12-10T10:30:00.000Z");
    expect(usageBudgetInput("thread", "t1", now)).toEqual({ threadIds: ["t1"] });
    expect(usageBudgetInput("project", "p1", now)).toEqual({
      sinceTime: "2026-12-03T10:00:00.000Z",
    });
    expect(usageBudgetKey("project", "p1")).toBe("project:p1");
  });

  it("totals the named thread or project, zero when it has no usage", () => {
    const totals = (totalTokens: number) => ({
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      totalTokens,
      turns: 1,
      unreportedTurns: 0,
    });
    const usage: ChatUsage = {
      readAt: "2026-12-10T10:30:00.000Z",
      threads: [{ threadId: "t1", projectId: "p1", title: "A", totals: totals(300) }],
      threadCount: 1,
      projects: [{ projectId: "p1", title: "P", threads: 1, totals: totals(900) }],
      models: [],
    };
    expect(usageBudgetTotal(usage, "thread", "t1")).toBe(300);
    expect(usageBudgetTotal(usage, "project", "p1")).toBe(900);
    expect(usageBudgetTotal(usage, "thread", "t2")).toBe(0);
  });
});

describe("usageBudgets setting", () => {
  it("decodes settings saved before budgets existed", () => {
    expect(decodeServerSettings({}).usageBudgets).toEqual({});
    expect(DEFAULT_SERVER_SETTINGS.usageBudgets).toEqual({});
  });
});
