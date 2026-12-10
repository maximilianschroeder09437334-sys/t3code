import { describe, expect, it } from "@effect/vitest";
import { HookOverrideRequests } from "./HookOverrideRequests.ts";
import { HookOverridePolicy } from "./HookOverridePolicy.ts";

const hook = {
  id: "guard",
  event: "before_file_write" as const,
  scope: "project" as const,
  projectId: "project",
  scriptSha256: "a".repeat(64),
};
const actor = {
  threadId: "thread",
  runId: "run",
  providerSessionId: "session",
  caller: "root" as const,
};
const action = {
  ...actor,
  hook,
  actionId: "server-action-fingerprint",
  verifiedSubagentAncestors: [],
};
const make = () => {
  const policy = new HookOverridePolicy();
  return { policy, requests: new HookOverrideRequests(policy) };
};

describe("hook override requests", () => {
  it("only offers navigation approval for the attempt that was blocked", () => {
    const { requests } = make();
    const navigationHook = { ...hook, event: "before_browser_navigation" as const };
    const firstAttempt = { ...actor, attemptId: "attempt-a" };
    const denial = requests.recordDenial({
      ...action,
      ...firstAttempt,
      hook: navigationHook,
      reason: "Use the approved Notion route.",
    });
    expect(() => requests.request(denial.id, { ...actor, attemptId: "attempt-b" })).toThrow();
    expect(() => requests.request(denial.id, actor)).toThrow();
    expect(requests.request(denial.id, firstAttempt).options).toEqual([
      "once",
      "chat",
      "chat_and_subagents",
      "decline",
    ]);
    const noAttempt = requests.recordDenial({ ...action, hook: navigationHook, reason: "Blocked." });
    expect(() => requests.request(noAttempt.id, actor)).toThrow();
  });
  it("does not grant a denied action until a human approval is resolved", () => {
    const { policy, requests } = make();
    const denial = requests.recordDenial({ ...action, reason: "Protected file." });
    expect(policy.consume(action)).toBe(false);
    const request = requests.request(denial.id, actor);
    expect(policy.consume(action)).toBe(false);
    requests.resolve(request.id, "once");
    expect(policy.consume(action)).toBe(true);
    expect(policy.consume(action)).toBe(false);
  });
  it("refuses a request from a different thread, run or provider session", () => {
    const { requests } = make();
    const denial = requests.recordDenial({ ...action, reason: "Blocked." });
    for (const altered of [
      { threadId: "other" },
      { runId: "other" },
      { providerSessionId: "other" },
    ])
      expect(() => requests.request(denial.id, { ...actor, ...altered })).toThrow();
  });
  it("claims the original denial only once for the same active run", () => {
    const { requests } = make();
    const denial = requests.recordDenial({ ...action, reason: "Use the allowed path." });
    expect(requests.claimSteer(denial.id, "other", "run")).toBeUndefined();
    expect(requests.claimSteer(denial.id, "thread", "other")).toBeUndefined();
    expect(requests.claimSteer(denial.id, "thread", "run")).toBe("Use the allowed path.");
    expect(requests.claimSteer(denial.id, "thread", "run")).toBeUndefined();
    expect(requests.request(denial.id, actor).denial.reason).toBe("Use the allowed path.");
  });
  it("bounds repeated hook corrections and forgets expired runs", () => {
    const { requests } = make();
    for (let i = 0; i < 4; i++) {
      const denial = requests.recordDenial({ ...action, reason: `Rule ${i}` });
      expect(requests.claimSteer(denial.id, "thread", "run")).toBe(i < 3 ? `Rule ${i}` : undefined);
    }
    const expired = requests.recordDenial({ ...action, reason: "Expired" });
    requests.finishRun(actor.threadId, actor.runId);
    expect(requests.claimSteer(expired.id, "thread", "run")).toBeUndefined();
  });
  it("allows a correction reference without allowing an unreviewable override", () => {
    const { requests, policy } = make();
    const denial = requests.recordDenial({
      ...action,
      reason: "Use the correct browser.",
      overridable: false,
    });
    expect(() => requests.request(denial.id, actor)).toThrow();
    expect(policy.consume(action)).toBe(false);
    expect(requests.claimSteer(denial.id, actor.threadId, actor.runId)).toBe(
      "Use the correct browser.",
    );
  });
  it("rejects repeated approvals and expired requests", () => {
    const { policy, requests } = make();
    const denial = requests.recordDenial({ ...action, reason: "Blocked." });
    const request = requests.request(denial.id, actor);
    requests.resolve(request.id, "decline");
    expect(() => requests.resolve(request.id, "chat")).toThrow();
    expect(policy.consume(action)).toBe(false);
    const second = requests.recordDenial({ ...action, reason: "Blocked again." });
    const pending = requests.request(second.id, actor);
    requests.finishRun(actor.threadId, actor.runId);
    expect(() => requests.resolve(pending.id, "once")).toThrow();
    expect(policy.consume(action)).toBe(false);
  });
  it("refuses an unidentified caller any override request", () => {
    const { policy, requests } = make();
    const unknown = { ...actor, caller: "unknown" as const };
    const denial = requests.recordDenial({ ...action, ...unknown, reason: "Blocked." });
    expect(() => requests.request(denial.id, unknown)).toThrow();
    expect(policy.consume(action)).toBe(false);
  });
  it("revokes a pending one-action grant when its run ends", () => {
    const { policy, requests } = make();
    const denial = requests.recordDenial({ ...action, reason: "Blocked." });
    const request = requests.request(denial.id, actor);
    requests.resolve(request.id, "once");
    requests.finishRun(actor.threadId, actor.runId);
    expect(policy.consume(action)).toBe(false);
  });
});
