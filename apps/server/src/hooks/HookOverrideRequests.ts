// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import { HookOverridePolicy } from "./HookOverridePolicy.ts";

type Grant = Parameters<HookOverridePolicy["approve"]>[0];
type Actor = {
  readonly threadId: string;
  readonly runId: string;
  readonly attemptId?: string | undefined;
  readonly providerSessionId: string;
  readonly caller: "root" | "subagent" | "root_or_native_subagent" | "unknown";
};
type Denial = Actor & {
  readonly id: string;
  readonly hook: Grant["hook"];
  readonly actionId: string;
  readonly reason: string;
  readonly actionDescription?: string;
  readonly hookName?: string;
  readonly overridable?: boolean;
};
type Choice = Grant["scope"] | "decline";
type Pending = {
  readonly id: string;
  readonly denial: Denial;
  readonly options: ReadonlyArray<Choice>;
};

export class HookOverrideRequests {
  readonly #denials = new Map<string, Denial>();
  readonly #pending = new Map<string, Pending>();
  readonly #steered = new Set<string>();
  readonly #steerCounts = new Map<string, Map<string, number>>();
  readonly #singleActionGrants = new Map<
    string,
    { readonly threadId: string; readonly runId: string }
  >();
  readonly #policy: HookOverridePolicy;
  constructor(policy: HookOverridePolicy) {
    this.#policy = policy;
  }

  recordDenial(input: Omit<Denial, "id">): Denial {
    const denial = { ...input, hook: { ...input.hook }, id: NodeCrypto.randomUUID() };
    this.#denials.set(denial.id, denial);
    return { ...denial, hook: { ...denial.hook } };
  }

  claimSteer(denialId: string, threadId: string, runId: string): string | undefined {
    const denial = this.#denials.get(denialId);
    if (
      !denial ||
      denial.threadId !== threadId ||
      denial.runId !== runId ||
      this.#steered.has(denialId)
    )
      return;
    const counts = this.#steerCounts.get(threadId) ?? new Map<string, number>();
    const count = counts.get(runId) ?? 0;
    if (count >= 3) return;
    counts.set(runId, count + 1);
    this.#steerCounts.set(threadId, counts);
    this.#steered.add(denialId);
    return denial.reason;
  }

  request(denialId: string, actor: Actor): Pending {
    const denial = this.#denials.get(denialId);
    if (
      !denial ||
      denial.overridable === false ||
      actor.caller === "unknown" ||
      denial.threadId !== actor.threadId ||
      denial.runId !== actor.runId ||
      denial.providerSessionId !== actor.providerSessionId ||
      denial.caller !== actor.caller ||
      (denial.hook.event === "before_browser_navigation" &&
        (!denial.attemptId || denial.attemptId !== actor.attemptId))
    )
      throw new Error("The hook denial is not available to this run.");
    this.#denials.delete(denialId);
    this.#steered.delete(denialId);
    const options: ReadonlyArray<Choice> =
      actor.caller === "root"
        ? ["once", "chat", "chat_and_subagents", "decline"]
        : ["once", "chat_and_subagents", "decline"];
    const request = { id: NodeCrypto.randomUUID(), denial, options };
    this.#pending.set(request.id, request);
    return { ...request, denial: { ...denial, hook: { ...denial.hook } }, options: [...options] };
  }

  // Only the host's authenticated human-approval path may resolve a request.
  resolve(requestId: string, choice: Choice): void {
    const request = this.#pending.get(requestId);
    if (!request || !request.options.includes(choice))
      throw new Error("Invalid or expired hook approval.");
    this.#pending.delete(requestId);
    if (choice === "decline") return;
    const { denial } = request;
    if (denial.caller === "unknown")
      throw new Error("Unidentified callers cannot receive hook approval.");
    const id = `hook-override:${request.id}`;
    const base = { id, hook: denial.hook, ownerThreadId: denial.threadId };
    this.#policy.approve(
      choice === "once"
        ? {
            ...base,
            scope: "once",
            runId: denial.runId,
            actionId: denial.actionId,
            providerSessionId: denial.providerSessionId,
            caller: denial.caller,
          }
        : { ...base, scope: choice },
    );
    if (choice === "once")
      this.#singleActionGrants.set(id, { threadId: denial.threadId, runId: denial.runId });
  }

  cancel(requestId: string): void {
    this.#pending.delete(requestId);
  }

  finishRun(threadId: string, runId: string): void {
    for (const [id, denial] of this.#denials)
      if (denial.threadId === threadId && denial.runId === runId) {
        this.#denials.delete(id);
        this.#steered.delete(id);
      }
    const counts = this.#steerCounts.get(threadId);
    counts?.delete(runId);
    if (counts?.size === 0) this.#steerCounts.delete(threadId);
    for (const [id, request] of this.#pending)
      if (request.denial.threadId === threadId && request.denial.runId === runId)
        this.#pending.delete(id);
    for (const [id, grant] of this.#singleActionGrants) {
      if (grant.threadId === threadId && grant.runId === runId) {
        this.#policy.revoke(id);
        this.#singleActionGrants.delete(id);
      }
    }
  }
}
