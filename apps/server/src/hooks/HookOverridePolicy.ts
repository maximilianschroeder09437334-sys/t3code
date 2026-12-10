import type { HookEvent, HookScope } from "@t3tools/contracts";

type HookIdentity = {
  readonly id: string;
  readonly event: HookEvent;
  readonly scope: HookScope;
  readonly projectId: string;
  readonly scriptSha256: string;
};

type BaseGrant = {
  readonly id: string;
  readonly hook: HookIdentity;
  readonly ownerThreadId: string;
};
type Grant = BaseGrant &
  (
    | {
        readonly scope: "once";
        readonly runId: string;
        readonly actionId: string;
        readonly providerSessionId: string;
        readonly caller: "root" | "subagent" | "root_or_native_subagent";
      }
    | { readonly scope: "chat" | "chat_and_subagents" }
  );

type Action = {
  readonly hook: HookIdentity;
  readonly threadId: string;
  readonly runId: string;
  readonly actionId: string;
  readonly providerSessionId: string;
  readonly caller: "root" | "subagent" | "root_or_native_subagent" | "unknown";
  readonly verifiedSubagentAncestors: ReadonlyArray<string>;
};

const sameHook = (left: HookIdentity, right: HookIdentity) =>
  left.id === right.id &&
  left.event === right.event &&
  left.scope === right.scope &&
  left.projectId === right.projectId &&
  left.scriptSha256 === right.scriptSha256;

export class HookOverridePolicy {
  readonly #grants = new Map<string, Grant>();

  approve(grant: Grant) {
    if (
      !["once", "chat", "chat_and_subagents"].includes(grant.scope) ||
      !grant.id ||
      !grant.ownerThreadId ||
      !grant.hook.id ||
      !grant.hook.projectId ||
      !/^[a-f0-9]{64}$/.test(grant.hook.scriptSha256) ||
      this.#grants.has(grant.id) ||
      (grant.scope === "once" &&
        (!grant.runId ||
          !grant.actionId ||
          !grant.providerSessionId ||
          !["root", "subagent", "root_or_native_subagent"].includes(grant.caller)))
    )
      throw new Error("Invalid or duplicate hook override grant.");
    this.#grants.set(grant.id, { ...grant, hook: { ...grant.hook } });
  }

  revoke(id: string) {
    this.#grants.delete(id);
  }

  consume(action: Action): boolean {
    if (action.caller === "unknown") return false;
    let approvedOnce = false;
    for (const [id, grant] of this.#grants) {
      if (
        grant.scope === "once" &&
        sameHook(grant.hook, action.hook) &&
        grant.ownerThreadId === action.threadId &&
        grant.runId === action.runId &&
        grant.actionId === action.actionId &&
        grant.providerSessionId === action.providerSessionId &&
        grant.caller === action.caller
      ) {
        this.#grants.delete(id);
        approvedOnce = true;
      }
    }
    if (approvedOnce) return true;
    for (const grant of this.#grants.values()) {
      if (grant.scope === "once" || !sameHook(grant.hook, action.hook)) continue;
      if (grant.ownerThreadId === action.threadId) {
        if (action.caller === "root" || grant.scope === "chat_and_subagents") return true;
        continue;
      }
      if (
        grant.scope === "chat_and_subagents" &&
        action.caller === "subagent" &&
        action.verifiedSubagentAncestors.includes(grant.ownerThreadId)
      )
        return true;
    }
    return false;
  }
}
