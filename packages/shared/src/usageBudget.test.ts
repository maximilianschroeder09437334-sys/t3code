import * as Schema from "effect/Schema";
import { DEFAULT_SERVER_SETTINGS, ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";
import {
  budgetStatus,
  formatBudgetPercent,
  parsePercentLimit,
  percentLimitInputText,
  usageBudgetKey,
  usageBudgetNoticeThreshold,
} from "./usageBudget.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);

describe("budgetStatus", () => {
  it("warns at 80% and again at 100%, never earlier", () => {
    expect(budgetStatus(7.9, 10)).toEqual({ ratio: 0.79, level: "ok" });
    expect(budgetStatus(8, 10).level).toBe("near");
    expect(budgetStatus(9.9, 10).level).toBe("near");
    expect(budgetStatus(10, 10).level).toBe("over");
    expect(budgetStatus(25, 10)).toEqual({ ratio: 2.5, level: "over" });
  });
});

describe("usageBudgetNoticeThreshold", () => {
  it("steps at 50%, 80%, 100%, then every further 25% of the budget", () => {
    const at = (used: number) => usageBudgetNoticeThreshold(used, 4);
    expect([0, 1.9, 2, 3.1, 3.2, 3.99, 4, 4.99, 5, 5.9, 6, 7.9].map(at)).toEqual([
      null,
      null,
      50,
      50,
      80,
      80,
      100,
      100,
      125,
      125,
      150,
      175,
    ]);
    expect(usageBudgetNoticeThreshold(1, 0)).toBeNull();
  });
});

describe("parsePercentLimit", () => {
  it("reads whole and decimal percents with or without the sign", () => {
    expect(parsePercentLimit("10")).toBe(10);
    expect(parsePercentLimit("10%")).toBe(10);
    expect(parsePercentLimit(" 2.5 % ")).toBe(2.5);
    expect(parsePercentLimit("0.14")).toBe(0.1);
    expect(parsePercentLimit("100")).toBe(100);
  });

  it("rejects zero, over 100 and anything that is not a number", () => {
    for (const text of ["0", "0.04", "100.1", "101", "-5", "abc", "", "5k", "1,5"]) {
      expect(parsePercentLimit(text)).toBeNull();
    }
  });

  it("starts the editor with text that saves back to the same limit", () => {
    for (const limit of [0.5, 1, 2.5, 10, 100]) {
      expect(parsePercentLimit(percentLimitInputText(limit))).toBe(limit);
    }
  });
});

describe("formatBudgetPercent", () => {
  it("shows one decimal under 10 and whole numbers above", () => {
    expect(formatBudgetPercent(4.24)).toBe("4.2%");
    expect(formatBudgetPercent(12.4)).toBe("12%");
    expect(formatBudgetPercent(0.01)).toBe("<0.1%");
    expect(formatBudgetPercent(0)).toBe("0.0%");
  });
});

describe("usageBudgets setting", () => {
  it("decodes settings saved before budgets existed", () => {
    expect(decodeServerSettings({}).usageBudgets).toEqual({});
    expect(DEFAULT_SERVER_SETTINGS.usageBudgets).toEqual({});
    expect(usageBudgetKey("thread", "root-1")).toBe("thread:root-1");
  });

  it("keeps percent budgets and drops an earlier token budget instead of failing", () => {
    const decoded = decodeServerSettings({
      usageBudgets: {
        "thread:a": { limitPercent: 10 },
        "thread:old": { limitTokens: 500_000 },
        "project:p": { limitPercent: 0 },
      },
    });
    expect(decoded.usageBudgets["thread:a"]).toEqual({ limitPercent: 10 });
    expect(decoded.usageBudgets["thread:old"]).toBeUndefined();
    expect(decoded.usageBudgets["project:p"]).toBeUndefined();
  });
});
