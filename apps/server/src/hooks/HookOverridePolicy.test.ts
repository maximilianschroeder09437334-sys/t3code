import { describe, expect, it } from "@effect/vitest";
import { HookOverridePolicy } from "./HookOverridePolicy.ts";

const hook = {
  id: "file-guard",
  event: "before_file_write" as const,
  scope: "project" as const,
  projectId: "project-a",
  scriptSha256: "a".repeat(64),
};
const action = {
  hook,
  threadId: "thread-a",
  runId: "run-a",
  actionId: "action-a",
  providerSessionId: "session-a",
  caller: "root" as const,
  verifiedSubagentAncestors: [],
};

describe("hook override scopes", () => {
  it("allows one approved action exactly once, without authorizing another action or run", () => {
    const policy = new HookOverridePolicy();
    policy.approve({
      id: "grant-a",
      hook,
      ownerThreadId: "thread-a",
      scope: "once",
      runId: "run-a",
      actionId: "action-a",
      providerSessionId: "session-a",
      caller: "root",
    });
    expect(policy.consume({ ...action, actionId: "action-b" })).toBe(false);
    expect(policy.consume({ ...action, runId: "run-b" })).toBe(false);
    expect(policy.consume({ ...action, providerSessionId: "session-b" })).toBe(false);
    expect(policy.consume({ ...action, caller: "subagent" })).toBe(false);
    expect(policy.consume(action)).toBe(true);
    expect(policy.consume(action)).toBe(false);
  });
  it("does not spend a one-time approval on an unidentified caller", () => {
    const policy = new HookOverridePolicy();
    policy.approve({
      id: "once-unknown",
      hook,
      ownerThreadId: "thread-a",
      scope: "once",
      runId: "run-a",
      actionId: "action-a",
      providerSessionId: "session-a",
      caller: "root",
    });
    expect(policy.consume({ ...action, caller: "unknown" })).toBe(false);
    expect(policy.consume(action)).toBe(true);
  });
  it("allows only the chat for a chat-only approval, refusing unknown or child callers", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "grant-chat", hook, ownerThreadId: "thread-a", scope: "chat" });
    expect(policy.consume(action)).toBe(true);
    expect(policy.consume({ ...action, caller: "unknown" })).toBe(false);
    expect(policy.consume({ ...action, caller: "subagent" })).toBe(false);
    expect(
      policy.consume({
        ...action,
        threadId: "child",
        caller: "subagent",
        verifiedSubagentAncestors: ["thread-a"],
      }),
    ).toBe(false);
  });
  it("includes verified descendants only for the subagent scope", () => {
    const policy = new HookOverridePolicy();
    policy.approve({
      id: "grant-family",
      hook,
      ownerThreadId: "thread-a",
      scope: "chat_and_subagents",
    });
    expect(policy.consume(action)).toBe(true);
    expect(policy.consume({ ...action, caller: "subagent" })).toBe(true);
    expect(
      policy.consume({
        ...action,
        threadId: "child",
        caller: "subagent",
        verifiedSubagentAncestors: ["thread-a"],
      }),
    ).toBe(true);
    expect(
      policy.consume({
        ...action,
        threadId: "unrelated",
        caller: "subagent",
        verifiedSubagentAncestors: ["other"],
      }),
    ).toBe(false);
    expect(
      policy.consume({
        ...action,
        threadId: "fork",
        caller: "root",
        verifiedSubagentAncestors: ["thread-a"],
      }),
    ).toBe(false);
  });
  it("does not transfer approval to another hook, script, event, scope, or project", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "grant-identity", hook, ownerThreadId: "thread-a", scope: "chat" });
    for (const changed of [
      { id: "other" },
      { scriptSha256: "b".repeat(64) },
      { event: "turn_end" as const },
      { scope: "all-projects" as const },
      { projectId: "other-project" },
    ])
      expect(policy.consume({ ...action, hook: { ...hook, ...changed } })).toBe(false);
  });
  it("rejects reused grant ids and does not retain mutable caller-owned objects", () => {
    const policy = new HookOverridePolicy();
    const mutableHook = { ...hook };
    policy.approve({ id: "bound", hook: mutableHook, ownerThreadId: "thread-a", scope: "chat" });
    mutableHook.id = "other";
    expect(policy.consume(action)).toBe(true);
    expect(policy.consume({ ...action, hook: mutableHook })).toBe(false);
    expect(() =>
      policy.approve({ id: "bound", hook, ownerThreadId: "thread-a", scope: "chat_and_subagents" }),
    ).toThrow();
  });
  it("allows a verified shared root credential only when subagents are included", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "chat-only", hook, ownerThreadId: "thread-a", scope: "chat" });
    const shared = { ...action, caller: "root_or_native_subagent" as const };
    expect(policy.consume(shared)).toBe(false);
    policy.approve({ id: "family", hook, ownerThreadId: "thread-a", scope: "chat_and_subagents" });
    expect(policy.consume(shared)).toBe(true);
    expect(policy.consume({ ...shared, threadId: "other" })).toBe(false);
  });
  it("refuses unverified callers even for a chat-and-subagents grant", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "family", hook, ownerThreadId: "thread-a", scope: "chat_and_subagents" });
    expect(policy.consume({ ...action, caller: "unknown" })).toBe(false);
  });
  it("rejects invalid scope and malformed hook identities", () => {
    const policy = new HookOverridePolicy();
    expect(() =>
      policy.approve({
        id: "invalid",
        hook,
        ownerThreadId: "thread-a",
        scope: "everything",
      } as never),
    ).toThrow();
    expect(() =>
      policy.approve({
        id: "invalid-hash",
        hook: { ...hook, scriptSha256: "a" },
        ownerThreadId: "thread-a",
        scope: "chat",
      }),
    ).toThrow();
    expect(policy.consume(action)).toBe(false);
  });
  it("spends the single-action approval even if a broader approval also exists", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "chat", hook, ownerThreadId: "thread-a", scope: "chat" });
    policy.approve({
      id: "once",
      hook,
      ownerThreadId: "thread-a",
      scope: "once",
      runId: "run-a",
      actionId: "action-a",
      providerSessionId: "session-a",
      caller: "root",
    });
    expect(policy.consume(action)).toBe(true);
    policy.revoke("chat");
    expect(policy.consume(action)).toBe(false);
  });
  it("revokes approval without affecting a different grant", () => {
    const policy = new HookOverridePolicy();
    policy.approve({ id: "grant-1", hook, ownerThreadId: "thread-a", scope: "chat" });
    policy.approve({ id: "grant-2", hook, ownerThreadId: "thread-b", scope: "chat" });
    policy.revoke("grant-1");
    expect(policy.consume(action)).toBe(false);
    expect(policy.consume({ ...action, threadId: "thread-b" })).toBe(true);
  });
});
