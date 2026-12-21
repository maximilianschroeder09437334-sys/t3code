import { EnvironmentId, type ComputeClaimSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { formatClaimTimeLeft, pickComputeClaimIndicator } from "./computeClaimView.ts";

const idle: ComputeClaimSnapshot = {
  state: "ok",
  claim: null,
  queue: [],
  gaming: { enabled: false, until: null },
  stopRequest: null,
};
const running: ComputeClaimSnapshot = {
  ...idle,
  claim: { owner: "Pipeline", what: "scan", threadId: "t1", startedAt: 0, etaAt: 1 },
};
const env = (id: string, snapshot: ComputeClaimSnapshot | null) => ({
  environmentId: EnvironmentId.make(id),
  snapshot,
});

describe("formatClaimTimeLeft", () => {
  it("reads minutes, hours and overdue", () => {
    expect(formatClaimTimeLeft(10 * 60_000, 0)).toBe("10 min");
    expect(formatClaimTimeLeft(65 * 60_000, 0)).toBe("1 h 5 min");
    expect(formatClaimTimeLeft(120 * 60_000, 0)).toBe("2 h");
    expect(formatClaimTimeLeft(30_000, 0)).toBe("less than 1 min");
    expect(formatClaimTimeLeft(0, 60_000)).toBe("overdue");
  });
});

describe("pickComputeClaimIndicator", () => {
  it("prefers a running claim, then a gaming window, and ignores unread or disabled servers", () => {
    const gaming = { ...idle, gaming: { enabled: true, until: null } };
    expect(
      pickComputeClaimIndicator([env("a", null), env("b", { ...idle, state: "disabled" })]),
    ).toBeNull();
    expect(pickComputeClaimIndicator([env("a", idle)])).toBeNull();
    expect(pickComputeClaimIndicator([env("a", gaming), env("b", running)])?.environmentId).toBe(
      "b",
    );
    expect(pickComputeClaimIndicator([env("a", idle), env("b", gaming)])?.environmentId).toBe("b");
  });
});
