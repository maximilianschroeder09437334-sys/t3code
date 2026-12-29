import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

export interface AgentLaunch {
  readonly instanceId: string;
  readonly driver?: string | undefined;
  readonly model: string;
  /** What the agent wrote to the model: its brief, and the message now being sent. */
  readonly texts: ReadonlyArray<string | undefined>;
}

/**
 * The rules every provider's agents follow, answered by the server. An adapter asks before a
 * shell command starts and turns a refusal into its provider's own way of saying no. The default
 * refuses nothing.
 */
export class AgentRules extends Context.Reference<{
  /** Whether heavy commands are held back during games at all, so a provider can skip its setup. */
  readonly gameRuleEnabled: Effect.Effect<boolean>;
  /** Why this shell command may not start now, or null. */
  readonly refuseCommand: (command: string) => Effect.Effect<string | null>;
  /** Why this agent message may not reach its model, or null. */
  readonly refuseLaunch: (launch: AgentLaunch) => Effect.Effect<string | null>;
}>("@t3tools/provider-core/server/AgentRules", {
  defaultValue: () => ({
    gameRuleEnabled: Effect.succeed(false),
    refuseCommand: () => Effect.succeed(null),
    refuseLaunch: () => Effect.succeed(null),
  }),
}) {}
