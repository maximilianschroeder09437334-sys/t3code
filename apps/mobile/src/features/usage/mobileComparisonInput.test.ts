import { UsageDay } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { mobileComparisonInput } from "./mobileComparisonInput";

describe("mobileComparisonInput", () => {
  it("uses a valid rollout date and restores the selected window when cleared or invalid", () => {
    const window = {
      sinceDay: UsageDay.make("2026-01-01"),
      untilDay: UsageDay.make("2026-01-30"),
      timeZone: "UTC",
    };
    const selected = mobileComparisonInput(true, "2026-01-20", window);
    expect(selected.validRolloutDate).toBe(true);
    expect(selected.input).toMatchObject({
      rolloutSinceDay: "2026-01-20",
      periodB: {
        sinceDay: "2026-01-20",
        untilDay: "2026-01-30",
        timeZone: "UTC",
        resolution: "day",
      },
    });
    for (const value of ["", "2026-02-30", "2026-01-31"]) {
      const result = mobileComparisonInput(true, value, window);
      expect(result.validRolloutDate).toBe(false);
      expect(result.input?.rolloutSinceDay).toBeUndefined();
      expect(result.input?.periodB.sinceDay).toBe("2026-01-01");
    }
    expect(mobileComparisonInput(false, "2026-01-20", window).input).toBeNull();
  });
});
