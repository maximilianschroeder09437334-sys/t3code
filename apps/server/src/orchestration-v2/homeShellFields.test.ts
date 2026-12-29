import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";

import { deriveHomeShellFields, type HomeShellInput } from "./homeShellFields.ts";

const input = (overrides: Partial<HomeShellInput> = {}): HomeShellInput => ({
  reportTexts: [],
  pendingRuntimeRequest: null,
  pendingRequestAskText: null,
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

  it("compares the guest and the survey with report completion before choosing the card", () => {
    const ask = (submittedAt: string) =>
      deriveHomeShellFields(
        input({
          reportTexts: [report("Review")],
          reportRunId: "run",
          reportCompletedAt: DateTime.makeUnsafe(100),
          pendingRuntimeRequest: {
            id: "old",
            kind: "user_input",
            createdAt: DateTime.makeUnsafe(10),
          } as never,
          pendingRequestAskText: "Earlier survey",
          pendingGuests: [{ id: "guest", text: "Later message", submittedAt }],
          pendingGuestMessageCount: 1,
        }),
      );
    expect(ask("1970-01-01T00:00:00.090Z").homeAskText).toBe("Review");
    expect(ask("1970-01-01T00:00:00.110Z").homeAskText).toBe("Later message");
  });

  it("keys open questions by request id and guest asks by count, so a new one is unread", () => {
    const key = (overrides: Partial<HomeShellInput>) =>
      deriveHomeShellFields(input({ reportRunId: "run-1", ...overrides })).homeAskKey;
    const question = (id: string) => ({ id, kind: "user_input" }) as never;
    expect(key({ pendingRuntimeRequest: question("req-1") })).toMatch(/^request-req-1:/u);
    expect(key({ pendingRuntimeRequest: question("req-2") })).not.toBe(
      key({ pendingRuntimeRequest: question("req-1") }),
    );
    expect(key({ pendingGuestMessageCount: 1 })).toMatch(/^guest-1:/u);
    expect(key({ pendingGuestMessageCount: 2 })).not.toBe(key({ pendingGuestMessageCount: 1 }));
    const reportTexts = [report("review A")];
    const withReport = key({ reportTexts, pendingRuntimeRequest: question("q") });
    expect(withReport).toBe(key({ reportTexts }));
    expect(withReport).not.toBe(key({ pendingRuntimeRequest: question("q") }));
    expect(deriveHomeShellFields(input()).homeAskKey).toBeNull();
  });
});
