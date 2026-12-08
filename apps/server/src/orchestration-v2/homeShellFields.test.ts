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

describe("deriveHomeShellFields homeAskKey", () => {
  const report = (ask: string) =>
    `**What happened**\n- Done: x.\n\n**Next steps in order**\n1. Maxi: ${ask}`;

  it("keys a report Maxi step by run id and ask text", () => {
    const a = deriveHomeShellFields(
      input({ reportTexts: [report("review A")], reportRunId: "run-1" }),
    );
    expect(a.homeAskKey).toMatch(/^run-1:/u);
    // The card line skips the report's section title.
    expect(a.homeDoneText).toBe("- Done: x.");
    expect(
      deriveHomeShellFields(input({ reportTexts: [report("review A")], reportRunId: "run-1" }))
        .homeAskKey,
    ).toBe(a.homeAskKey);
    expect(
      deriveHomeShellFields(input({ reportTexts: [report("review A")], reportRunId: "run-2" }))
        .homeAskKey,
    ).not.toBe(a.homeAskKey);
    expect(
      deriveHomeShellFields(input({ reportTexts: [report("review B")], reportRunId: "run-1" }))
        .homeAskKey,
    ).not.toBe(a.homeAskKey);
  });

  it("is null for questions, approvals and threads without an ask", () => {
    expect(
      deriveHomeShellFields(
        input({ pendingRuntimeRequest: { kind: "user_input" } as never, reportRunId: "run-1" }),
      ).homeAskKey,
    ).toBeNull();
    expect(
      deriveHomeShellFields(input({ pendingRequestAskText: "Approve?", reportRunId: "run-1" }))
        .homeAskKey,
    ).toBeNull();
    expect(deriveHomeShellFields(input()).homeAskKey).toBeNull();
  });

  it("is null while a question, approval or guest ask is open next to a report Maxi step", () => {
    const base = { reportTexts: [report("review A")], reportRunId: "run-1" };
    expect(deriveHomeShellFields(input(base)).homeAskKey).not.toBeNull();
    for (const open of [
      { pendingRuntimeRequest: { kind: "user_input" } as never },
      { pendingRuntimeRequest: { kind: "approval" } as never },
      { pendingRequestAskText: "Approve?" },
      { guestRequestAskText: "Guest asks" },
      { pendingGuestMessageCount: 1 },
    ]) {
      expect(deriveHomeShellFields(input({ ...base, ...open })).homeAskKey).toBeNull();
    }
    expect(
      deriveHomeShellFields(
        input({ ...base, pendingRuntimeRequest: { kind: "auth_refresh" } as never }),
      ).homeAskKey,
    ).not.toBeNull();
  });
});
