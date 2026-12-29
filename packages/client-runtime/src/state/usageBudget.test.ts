import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import { describe, expect, it } from "vite-plus/test";
import {
  holdsChainBudget,
  pickUsageBudgetStatus,
  usageBudgetLimit,
  usageBudgetPatch,
  usageBudgetStatusInput,
  usageBudgetSummary,
} from "./usageBudget.ts";

const status = (overrides: Partial<UsageBudgetStatus>): UsageBudgetStatus => ({
  key: "thread:a",
  scope: "thread",
  id: "a",
  usedPercent: 4.2,
  byProvider: [{ provider: "claude", usedPercent: 4.2 }],
  threadCount: 3,
  ...overrides,
});

describe("usage budget summary", () => {
  it("reads a chain's share against its limit with the thread count", () => {
    const summary = usageBudgetSummary("thread", status({}), 10);
    expect(summary).toMatchObject({
      text: "5.8% of 10% weekly left",
      detail: "chain of 3 threads",
      level: "ok",
    });
    expect(summary.leftRatio).toBeCloseTo(0.58);
    expect(usageBudgetSummary("thread", status({ usedPercent: 8 }), 10).level).toBe("near");
    expect(usageBudgetSummary("thread", status({ usedPercent: 12 }), 10)).toMatchObject({
      text: "0.0% of 10% weekly left",
      leftRatio: 0,
      level: "over",
    });
  });

  it("shows the cost before a budget exists and a placeholder before the first read", () => {
    // A share of the weekly limit is no balance, so there is nothing "left" to show.
    expect(usageBudgetSummary("thread", status({ threadCount: 1, costUsd: 52.5 }), null)).toEqual({
      text: "$52.50 API estimate",
      detail: null,
      leftRatio: null,
      level: null,
    });
    // Older servers send no cost.
    expect(usageBudgetSummary("thread", status({}), null)).toMatchObject({
      text: "No budget set",
      detail: null,
    });
    expect(usageBudgetSummary("thread", null, 10).text).toBe("…");
    expect(usageBudgetSummary("thread", status({ usedPercent: null }), 10).text).toBe(
      "No weekly limit to measure against",
    );
  });

  it("labels a project's cycle and picks the status for the row's scope", () => {
    const project = status({ key: "project:p", scope: "project", id: "p" });
    expect(usageBudgetSummary("project", project, 20).detail).toBe("this week");
    expect(usageBudgetStatusInput("thread", "t")).toEqual({ threadId: "t" });
    expect(usageBudgetStatusInput("project", "p")).toEqual({ projectId: "p" });
    expect(pickUsageBudgetStatus({ budgets: [], project }, "project")).toBe(project);
    expect(pickUsageBudgetStatus({ budgets: [], project }, "thread")).toBeNull();
  });

  it("marks only a plan-sized share as an estimate", () => {
    expect(usageBudgetSummary("thread", status({ estimate: "plan" }), 10).text).toBe(
      "5.8% of 10% weekly left (estimate)",
    );
    expect(usageBudgetSummary("thread", status({ estimate: "calibrated" }), 10).text).toBe(
      "5.8% of 10% weekly left",
    );
  });

  it("finds a budget saved under a chain member, saves under the root and clears every key", () => {
    const saved = status({ storedKeys: ["thread:b"] });
    expect(usageBudgetLimit({ "thread:b": { limitPercent: 10 } }, "thread:a", saved)).toBe(10);
    expect(
      usageBudgetLimit(
        { "thread:a": { limitPercent: 20 }, "thread:b": { limitPercent: 10 } },
        "thread:a",
        saved,
      ),
    ).toBe(20);
    expect(usageBudgetLimit({}, "thread:a", null)).toBeNull();
    expect(usageBudgetPatch("thread:a", 5, saved)).toEqual({
      "thread:b": null,
      "thread:a": { limitPercent: 5 },
    });
    expect(usageBudgetPatch("thread:a", null, saved)).toEqual({
      "thread:b": null,
      "thread:a": null,
    });
  });

  it("shows a list's chain meter on the live head only", () => {
    const statuses = { budgets: [status({ headThreadId: "c" })] };
    expect(holdsChainBudget(statuses, "c")).toBe(true);
    expect(holdsChainBudget(statuses, "a")).toBe(false);
    expect(holdsChainBudget(null, "c")).toBe(false);
  });
});
