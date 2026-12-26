import { describe, expect, it } from "vite-plus/test";

import {
  boardPostArgs,
  boardPostConfig,
  newlyScheduledResetPlans,
  resetPlanBoardText,
} from "./ResetPlanBoardPost.ts";

const plan = { creditId: "w", plannedAt: "2026-12-08T09:00:00.000Z" };

describe("reset plan board post", () => {
  it("announces only plans that are new or moved", () => {
    expect(newlyScheduledResetPlans({}, { a: plan })).toEqual([plan]);
    expect(newlyScheduledResetPlans({ a: plan }, { a: plan })).toEqual([]);
    expect(
      newlyScheduledResetPlans(
        { a: plan },
        { a: { ...plan, plannedAt: "2026-12-09T09:00:00.000Z" } },
      ),
    ).toHaveLength(1);
    expect(newlyScheduledResetPlans({ a: plan }, { a: { ...plan, creditId: "f" } })).toHaveLength(
      1,
    );
    expect(newlyScheduledResetPlans({ a: plan }, { a: null })).toEqual([]);
    expect(newlyScheduledResetPlans({}, undefined)).toEqual([]);
  });

  it("names the day and time in a human date", () => {
    expect(resetPlanBoardText(plan)).toMatch(
      /^Usage reset scheduled for \w{3} \d{1,2} \w{3} \d{1,2}:\d{2} [AP]M\./,
    );
    expect(resetPlanBoardText(plan)).not.toContain("2026-12-08T");
  });

  it("posts to everyone from T3 usage and turns off with an empty script setting", () => {
    expect(boardPostArgs({ script: "board.py", python: "python" }, "hi")).toEqual([
      "board.py",
      "post",
      "--from",
      "T3 usage",
      "--to",
      "all",
      "--text",
      "hi",
    ]);
    expect(boardPostConfig({ T3CODE_USAGE_BOARD_SCRIPT: "" })).toBeNull();
    expect(boardPostConfig({ T3CODE_USAGE_BOARD_SCRIPT: "C:/does/not/exist/board.py" })).toBeNull();
  });
});
