import { describe, expect, it } from "vite-plus/test";

import { deriveHomeShellFields, type HomeShellInput } from "./homeShellFields.ts";

const input = (overrides: Partial<HomeShellInput> = {}): HomeShellInput => ({
  reportTexts: [],
  pendingRuntimeRequest: null,
  pendingRequestAskText: null,
  guestRequestAskText: null,
  pendingGuestMessageCount: 0,
  hasActivityRun: true,
  blockedOnThreadWait: false,
  pendingBackgroundTasks: [],
  handedOff: false,
  ...overrides,
});

describe("deriveHomeShellFields progress", () => {
  const steps = Array.from({ length: 15 }, (_, index) => ({
    text: `step ${index} ${"x".repeat(100)}`,
    status: index < 3 ? ("completed" as const) : ("pending" as const),
  }));

  it("carries a running thread's todo list capped in size, and its context tokens", () => {
    const fields = deriveHomeShellFields(input({ planSteps: steps, contextTokens: 82_300 }));
    expect(fields.homePlanSteps).toHaveLength(12);
    expect(fields.homePlanSteps?.[0]?.text).toHaveLength(80);
    expect(fields.homePlanSteps?.[0]?.status).toBe("completed");
    expect(fields.homeContextTokens).toBe(82_000);
  });

  it("drops both once the thread no longer runs, and for an empty or missing list", () => {
    const idle = deriveHomeShellFields(
      input({ hasActivityRun: false, planSteps: steps, contextTokens: 1 }),
    );
    expect(idle.homePlanSteps).toBeNull();
    expect(idle.homeContextTokens).toBeNull();
    expect(deriveHomeShellFields(input({ planSteps: [] })).homePlanSteps).toBeNull();
    expect(deriveHomeShellFields(input()).homePlanSteps).toBeNull();
  });
});
